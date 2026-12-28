// "Sign in with Google": OpenID Connect's authorization-code flow with PKCE, on the server side
// (https://developers.google.com/identity/openid-connect/openid-connect).
import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';

export const randomToken = () => randomBytes(32).toString('base64url');
export const sha256 = (s) => createHash('sha256').update(s).digest('base64url');

/** Where to send the browser. `state`, `nonce` and `verifier` are fresh random tokens the caller keeps. */
export function authorizationUrl(google, { redirectUri, state, nonce, verifier, lang }) {
  const u = new URL(google.authUrl);
  u.search = new URLSearchParams({
    client_id: google.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: sha256(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
    hl: lang,
  }).toString();
  return u.toString();
}

const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

/**
 * The claims of an ID token, checked for this client, this sign-in and this moment. The token comes
 * straight from Google's token endpoint over TLS in answer to our client secret, so its signature
 * doesn't need checking (Google's documentation, "Obtain user information from the ID token").
 */
export function readIdToken(idToken, { clientId, nonce, now = Date.now() / 1000 }) {
  let c;
  try {
    c = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'));
  } catch {
    throw new Error('Google: unreadable ID token');
  }
  if (!ISSUERS.includes(c.iss)) throw new Error('Google: wrong issuer');
  if (c.aud !== clientId) throw new Error('Google: the token is for another client');
  if (!(Number(c.exp) > now - 60)) throw new Error('Google: expired token');
  if (c.nonce !== nonce) throw new Error('Google: wrong nonce');
  if (!c.sub || String(c.sub).length > 255) throw new Error('Google: no account id');
  if (!c.email || !(c.email_verified === true || c.email_verified === 'true')) throw new Error('Google: the e-mail address is not verified');
  return { sub: String(c.sub), email: String(c.email).slice(0, 320), name: String(c.given_name || c.name || '').trim().slice(0, 64) };
}

/** Exchanges the code Google sent back for the person's { sub, email, name }. */
export async function exchangeCode(google, { code, redirectUri, verifier, nonce }) {
  const res = await fetch(google.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier, client_id: google.clientId, client_secret: google.clientSecret,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.id_token) throw new Error(`Google: token request refused (HTTP ${res.status}, ${String(data.error || 'no id_token').slice(0, 60)})`);
  return readIdToken(data.id_token, { clientId: google.clientId, nonce });
}
