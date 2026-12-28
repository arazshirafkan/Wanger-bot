// The own server's HTTP side: the built Mini App as the website, the endpoints (POST /api/<name>, the
// same protocol as Telegram Serverless), signing in with Google (/auth/…) and the privacy page.
//
// Who is calling an endpoint:
//   "Authorization: TMA <base64 init data>"  the Mini App inside Telegram (signature checked);
//   the session cookie                       the website, after signing in with Google.
// Signing in with Google is mandatory for both: until then every endpoint answers with the code LOGIN.
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { isWebId } from '../tgcloud/lib/config.js';
import { pickLang } from '../tgcloud/lib/i18n/index.js';
import { parsePayload } from '../tgcloud/lib/payload.js';
import { getUser } from '../tgcloud/lib/store.js';
import * as accounts from './accounts.mjs';
import { authorizationUrl, exchangeCode, randomToken } from './google.mjs';
import { linkPage, pickPageLang, privacyPage, resultPage } from './pages.mjs';
import { verifyInitData } from './telegram.mjs';

const MAX_BODY = 64 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

/* Telegram Web shows the Mini App in a frame; nobody else may, and the sign-in pages are never framed. */
const APP_CSP = "default-src 'none'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org";
const pageCsp = (googleOrigin) => `default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self' ${googleOrigin}; frame-ancestors 'none'`;

/** Every file of the build, in memory, text also gzipped: { path → { type, body, gz, cache } }. */
export function loadSite(dir) {
  const files = new Map();
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const full = path.join(e.parentPath, e.name);
    const url = `/${path.relative(dir, full).split(path.sep).join('/')}`;
    const body = fs.readFileSync(full);
    const ext = path.extname(e.name);
    files.set(url, {
      type: TYPES[ext] || 'application/octet-stream',
      body,
      gz: ['.html', '.js', '.css', '.svg', '.json'].includes(ext) ? gzipSync(body, { level: 9 }) : null,
      /* the names in assets/ contain a hash of the content */
      cache: url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
  }
  if (!files.has('/index.html')) throw new Error(`${dir} has no index.html: run "npm run build" first`);
  return files;
}

/** At most `burst` at once and `perSec` on average, per key. */
function limiter(perSec, burst) {
  const seen = new Map();
  return {
    ok(key) {
      const t = Date.now() / 1000;
      const b = seen.get(key) || { left: burst, at: t };
      b.left = Math.min(burst, b.left + (t - b.at) * perSec);
      b.at = t;
      seen.set(key, b);
      if (b.left < 1) return false;
      b.left -= 1;
      return true;
    },
    sweep() {
      const t = Date.now() / 1000;
      for (const [k, b] of seen) if (t - b.at > burst / perSec) seen.delete(k);
    },
  };
}

class HttpError extends Error {
  constructor(status, type, description = type, parameters = undefined) {
    super(description);
    Object.assign(this, { status, type, description, parameters });
  }
}
const refuse = (code, extra = {}) => new HttpError(400, 'ENDPOINT_ERROR', code, { code, ...extra });

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'TOO_LARGE'));
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function cookiesOf(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/**
 * settings: readEnv()'s; endpoints: { name: fn }; site: loadSite(); botUrl(): the bot's t.me address.
 * Gives the http.Server (not listening yet) with `sweep()` for the hourly housekeeping.
 */
export function createServer({ settings, endpoints, site, botUrl = () => '', log = console }) {
  const { origin, secure, google, token } = settings;
  const redirectUri = `${origin}/auth/callback`;
  /* __Host- : the browser itself guarantees this very host set it, over https, for the whole site */
  const SESSION = secure ? '__Host-session' : 'session';
  const FLOW = secure ? '__Host-signin' : 'signin';
  const cookie = (name, value, maxAge) => `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  const PAGE_CSP = pageCsp(new URL(google.authUrl).origin);
  const apiLimit = limiter(15, 60);
  const authLimit = limiter(2, 60); /* a sign-in takes 3 or 4 requests, and mobile networks share one address among many people */

  const ipOf = (req) => (settings.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress || '';
  const langOf = (req, url) => pickPageLang(url.searchParams.get('lang') || pickLang(String(req.headers['accept-language'] || '').split(',')[0]));

  function send(res, status, headers, body) {
    res.writeHead(status, { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-length': Buffer.byteLength(body), ...headers });
    res.end(body);
  }
  const json = (res, status, data, headers = {}) => send(res, status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }, JSON.stringify(data));
  const html = (res, status, body, headers = {}) => send(res, status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': PAGE_CSP, 'referrer-policy': 'same-origin', ...headers }, body);
  const redirect = (res, to, cookies = []) => send(res, 303, { location: to, 'cache-control': 'no-store', ...(cookies.length ? { 'set-cookie': cookies } : {}) }, '');

  /* ---------- endpoints ---------- */

  /** The caller: { initData, account, web, session }; account null = not signed in with Google yet. */
  async function caller(req) {
    const auth = String(req.headers.authorization || '');
    if (auth.startsWith('TMA ')) {
      const initData = verifyInitData(Buffer.from(auth.slice(4), 'base64').toString('utf8'), token);
      if (!initData) throw new HttpError(401, 'UNAUTHORIZED', 'Unauthorized');
      return { web: false, initData, account: accounts.accountOf(initData.user.id) };
    }
    /* a page of another site can't make the browser use the cookie here (SameSite=Lax says so too) */
    if (req.headers.origin !== origin) throw new HttpError(403, 'FORBIDDEN', 'Wrong origin');
    const session = cookiesOf(req)[SESSION];
    const s = accounts.sessionAccount(session);
    if (!s) return { web: true, account: null };
    const { account } = s;
    const lang = pickLang(String(req.headers['accept-language'] || '').split(',')[0]);
    const user = { id: account.user_id, first_name: account.name || account.email.split('@')[0], language_code: lang };
    if (!isWebId(account.user_id)) {
      /* a Telegram player on the website keeps the name Telegram gave */
      const row = await getUser(account.user_id);
      if (row) Object.assign(user, { first_name: row.first_name || user.first_name, username: row.username || undefined });
    }
    return { web: true, account, session, renew: s.renew, initData: { user, auth_date: Math.floor(Date.now() / 1000) } };
  }

  /* Endpoints of this server only. */
  const own = {
    /* The link the Mini App opens in the browser to connect Google. */
    authLink: (input, who) => {
      if (who.web) throw refuse('BAD_ACTION');
      if (who.account) return { linked: true };
      const lang = pickPageLang(input.lang);
      return { linked: false, url: `${origin}/auth/telegram?lang=${lang}&t=${accounts.createTicket(who.initData.user, lang)}` };
    },
    /* The website: signs this browser out. The Mini App: disconnects Google, to connect another account. */
    authSignOut: (input, who, headers) => {
      if (who.web) {
        accounts.endSession(who.session);
        headers['set-cookie'] = cookie(SESSION, '', 0);
      } else accounts.unlinkTelegram(who.initData.user.id);
      return { ok: true };
    },
  };

  async function api(req, res, name) {
    const headers = {};
    try {
      if (req.method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED');
      const who = await caller(req);
      if (!apiLimit.ok(who.initData ? `u${who.initData.user.id}` : `ip${ipOf(req)}`)) throw new HttpError(429, 'TOO_MANY_REQUESTS');
      let input;
      try {
        input = JSON.parse((await readBody(req)) || '{}');
      } catch (err) {
        throw err instanceof HttpError ? err : new HttpError(400, 'BAD_REQUEST', 'Bad request');
      }
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'BAD_REQUEST', 'Bad request');
      if (Object.hasOwn(own, name)) {
        json(res, 200, { ok: true, result: own[name](input, who, headers) }, headers);
        return;
      }
      if (!Object.hasOwn(endpoints, name)) throw new HttpError(404, 'NOT_FOUND', 'Not found');
      if (!who.account) throw refuse('LOGIN', { web: who.web });
      if (who.renew) headers['set-cookie'] = cookie(SESSION, who.session, accounts.SESSION_SEC);
      let result = await endpoints[name](input, { initData: who.initData });
      if (name === 'boot') result = { ...result, account: { email: who.account.email, web: who.web, telegram: !isWebId(who.account.user_id) } };
      json(res, 200, { ok: true, result: result === undefined ? null : result }, headers);
    } catch (err) {
      if (err instanceof HttpError) json(res, err.status, { ok: false, error_code: err.status, error_type: err.type, description: err.description, parameters: err.parameters }, headers);
      else if (err && err.parameters && err.parameters.code) json(res, 400, { ok: false, error_code: 400, error_type: 'ENDPOINT_ERROR', description: err.description, parameters: err.parameters }, headers);
      else {
        log.error(`endpoint ${name}: ${(err && err.stack) || err}`);
        json(res, 500, { ok: false, error_code: 500, error_type: 'INTERNAL', description: 'Internal error' }, headers);
      }
    }
  }

  /* ---------- signing in ---------- */

  /* Sends the browser to Google; the cookie ties the way back to this browser. */
  function toGoogle(req, res, { telegramId = null, payload = '', lang }) {
    const old = cookiesOf(req)[FLOW];
    const browser = /^[A-Za-z0-9_-]{43}$/.test(old || '') ? old : randomToken();
    const f = accounts.startFlow({ browser, telegramId, payload, lang });
    redirect(res, authorizationUrl(google, { redirectUri, ...f, lang }), [cookie(FLOW, browser, 900)]);
  }

  async function authPages(req, res, url) {
    const lang = langOf(req, url);
    if (!authLimit.ok(ipOf(req))) {
      html(res, 429, resultPage(lang, 'failed'), { 'retry-after': '30' });
      return;
    }
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /auth/google') {
      const sp = url.searchParams.get('sp') || '';
      toGoogle(req, res, { payload: parsePayload(sp) ? sp : '', lang });
    } else if (route === 'GET /auth/telegram') {
      const ticket = url.searchParams.get('t') || '';
      const row = accounts.readTicket(ticket);
      if (row) html(res, 200, linkPage(row.lang, { name: row.name, ticket }));
      else html(res, 410, resultPage(lang, 'expired', { botUrl: botUrl() }));
    } else if (route === 'POST /auth/telegram') {
      /* only from the page that says whose account it is: another site could post its own ticket here */
      if (req.headers.origin !== origin) throw new HttpError(403, 'FORBIDDEN', 'Wrong origin');
      const row = accounts.readTicket(new URLSearchParams(await readBody(req)).get('t') || '');
      if (row) toGoogle(req, res, { telegramId: row.user_id, lang: row.lang });
      else html(res, 410, resultPage(lang, 'expired', { botUrl: botUrl() }));
    } else if (route === 'GET /auth/callback') await callback(req, res, url, lang);
    else html(res, 404, resultPage(lang, 'expired', { botUrl: botUrl() }));
  }

  async function callback(req, res, url, lang) {
    const flow = accounts.takeFlow(url.searchParams.get('state'), cookiesOf(req)[FLOW]);
    if (!flow) {
      html(res, 400, resultPage(lang, 'failed', { again: '/' }));
      return;
    }
    const sp = flow.payload ? `?sp=${flow.payload}` : '';
    const code = url.searchParams.get('code');
    let person = null;
    if (code) {
      try {
        person = await exchangeCode(google, { code, redirectUri, verifier: flow.verifier, nonce: flow.nonce });
      } catch (err) {
        log.error(String(err.message));
      }
    }
    if (flow.telegram_id === null) {
      if (person) redirect(res, `/${sp}`, [cookie(SESSION, accounts.createSession(accounts.signIn(person).id), accounts.SESSION_SEC)]);
      else redirect(res, `/${sp}${sp ? '&' : '?'}login=failed`);
      return;
    }
    const r = person ? accounts.linkTelegram(person, flow.telegram_id) : { ok: false, code: 'FAILED' };
    html(res, r.ok ? 200 : 409, resultPage(flow.lang, r.ok ? 'done' : r.code.toLowerCase(), { botUrl: botUrl() }));
  }

  /* ---------- everything else ---------- */

  function file(req, res, pathname) {
    const f = site.get(pathname === '/' ? '/index.html' : pathname);
    if (!f || !['GET', 'HEAD'].includes(req.method)) {
      send(res, f ? 405 : 404, { 'content-type': 'text/plain; charset=utf-8' }, f ? 'Method not allowed' : 'Not found');
      return;
    }
    const gz = f.gz && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    const body = gz ? f.gz : f.body;
    res.writeHead(200, {
      'content-type': f.type, 'cache-control': f.cache, 'content-length': body.length, 'x-content-type-options': 'nosniff', vary: 'accept-encoding',
      ...(gz ? { 'content-encoding': 'gzip' } : {}),
      ...(f.type.startsWith('text/html') ? { 'content-security-policy': APP_CSP, 'referrer-policy': 'no-referrer' } : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, origin);
      const p = url.pathname;
      if (p.startsWith('/api/')) await api(req, res, p.slice(5));
      else if (p === '/auth/me') {
        /* the website's first question; a host without this server (Telegram Serverless) has no such page */
        const s = accounts.sessionAccount(cookiesOf(req)[SESSION]);
        json(res, 200, { google: true, signedIn: !!s });
      } else if (p.startsWith('/auth/')) await authPages(req, res, url);
      else if (p === '/privacy') html(res, 200, privacyPage(langOf(req, url), { contact: settings.contact }));
      else if (p === '/healthz') json(res, 200, { ok: true });
      else file(req, res, p);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) log.error(`${req.method} ${String(req.url).split('?')[0]}: ${(err && err.stack) || err}`);
      if (!res.headersSent) send(res, status, { 'content-type': 'text/plain; charset=utf-8' }, status === 500 ? 'Internal error' : err.description);
      else res.end();
    }
  });
  server.requestTimeout = 30000;
  server.sweep = () => {
    apiLimit.sweep();
    authLimit.sweep();
  };
  return server;
}
