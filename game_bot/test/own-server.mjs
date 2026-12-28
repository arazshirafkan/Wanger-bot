// The own server (server/main.mjs) as a real process, with everything around it on this machine: the
// strict mock Bot API, a stand-in for Google's sign-in that checks what Google checks, and a TLS front so
// a browser sees https://games.test and https://accounts.test. Used by test/server.mjs and test/site.mjs.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMockTelegram } from './mock-telegram.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ORIGIN = 'https://games.test';
const BOT_ID = 7200000009;
export const TOKEN = `${BOT_ID}:${'TESTtesttoken'.repeat(3)}`;
const CLIENT = { id: 'test-client.apps.googleusercontent.com', secret: 'test-secret-value' };
export const OWNER = 700000001;

const listen = (server) => new Promise((r) => { server.listen(0, '127.0.0.1', () => r(server.address().port)); });
const freePort = async () => {
  const s = http.createServer();
  const port = await listen(s);
  await new Promise((r) => { s.close(r); });
  return port;
};
const bodyOf = async (req) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
};

/* ---------- Google ---------- */

function createGoogle() {
  const people = new Map(); // name → { sub, email, given_name, email_verified }
  const codes = new Map(); // code → the request it answers
  const tamper = {}; // claims to override in the next ID token
  const seen = { token: 0 };

  function check(url) {
    const q = new URL(url).searchParams;
    assert.equal(q.get('client_id'), CLIENT.id);
    assert.equal(q.get('redirect_uri'), `${ORIGIN}/auth/callback`, 'redirect_uri is the registered one');
    assert.equal(q.get('response_type'), 'code');
    assert.deepEqual(q.get('scope').split(' ').sort(), ['email', 'openid', 'profile']);
    assert.equal(q.get('code_challenge_method'), 'S256');
    for (const k of ['state', 'nonce', 'code_challenge']) assert.match(q.get(k), /^[A-Za-z0-9_-]{43}$/, k);
    return q;
  }
  /** The address Google sends the browser back to when `name` agrees at the authorization `url`. */
  function agree(url, name) {
    const q = check(url);
    const code = randomBytes(24).toString('base64url');
    codes.set(code, { challenge: q.get('code_challenge'), nonce: q.get('nonce'), person: people.get(name) });
    return `${q.get('redirect_uri')}?state=${q.get('state')}&code=${code}&scope=openid`;
  }

  const server = http.createServer(async (req, res) => {
    const reply = (status, type, body) => { res.writeHead(status, { 'content-type': type }); res.end(body); };
    if (req.method === 'POST' && req.url === '/token') {
      seen.token += 1;
      const p = new URLSearchParams((await bodyOf(req)).toString());
      const c = codes.get(p.get('code'));
      codes.delete(p.get('code')); // a code works once
      const good = c && p.get('client_id') === CLIENT.id && p.get('client_secret') === CLIENT.secret && p.get('grant_type') === 'authorization_code'
        && p.get('redirect_uri') === `${ORIGIN}/auth/callback` && createHash('sha256').update(p.get('code_verifier') || '').digest('base64url') === c.challenge;
      if (!good) return reply(400, 'application/json', JSON.stringify({ error: 'invalid_grant' }));
      const now = Math.floor(Date.now() / 1000);
      const claims = { iss: 'https://accounts.google.com', aud: CLIENT.id, azp: CLIENT.id, iat: now, exp: now + 3600, nonce: c.nonce, ...c.person, ...tamper };
      const part = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
      return reply(200, 'application/json', JSON.stringify({ access_token: 'x', token_type: 'Bearer', expires_in: 3599, id_token: `${part({ alg: 'RS256' })}.${part(claims)}.c2ln` }));
    }
    if (req.url.startsWith('/auth?')) {
      const url = `https://accounts.test${req.url}`;
      const q = check(url);
      const list = [...people.keys()].map((n) => `<li><a href="${agree(url, n).replace(/&/g, '&amp;')}">${n}</a></li>`).join('');
      return reply(200, 'text/html; charset=utf-8', `<!doctype html><title>Google (test)</title><h1>Choose an account</h1><ul>${list}</ul><a href="${ORIGIN}/auth/callback?error=access_denied&amp;state=${q.get('state')}">Cancel</a>`);
    }
    return reply(404, 'text/plain', 'not found');
  });
  return { people, tamper, seen, server, agree };
}

/* ---------- init data ---------- */

/** Init data for `user`, signed the way Telegram signs it (or badly, with another token). */
export function initData(user, extra = {}, token = TOKEN) {
  const fields = { user: JSON.stringify(user), auth_date: String(Math.floor(Date.now() / 1000)), ...extra };
  const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  return new URLSearchParams({ ...fields, hash: createHmac('sha256', secret).update(check).digest('hex') }).toString();
}

/* ---------- TLS front (for the browser) ---------- */

async function tlsFront(dir, routes) {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=games.test', '-addext', 'subjectAltName=DNS:games.test,DNS:accounts.test', '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`], { stdio: 'pipe' });
  const front = https.createServer({ key: fs.readFileSync(`${dir}/key.pem`), cert: fs.readFileSync(`${dir}/cert.pem`) }, (req, res) => {
    const port = routes[String(req.headers.host).split(':')[0]];
    const out = http.request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: { ...req.headers, 'x-forwarded-for': '203.0.113.9' } }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    out.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(out);
  });
  return { port: await listen(front), close: () => { front.closeAllConnections(); front.close(); } };
}

/* ---------- the whole thing ---------- */

export async function startOwnServer({ tls = false, env = {}, webhook = '' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'game-server-'));
  const mock = createMockTelegram({ botId: BOT_ID });
  mock.state.webhook = webhook;
  for (const [id, username, title] of [[-1001, 'HIDE_i_SEEK', 'Hide & Seek'], [-1002, 'Nepenthw_ir', 'Nepenthe'], [-1003, 'wangerBots', 'Wanger Bots']]) mock.addChannel({ id, username, title });
  const google = createGoogle();
  const googlePort = await listen(google.server);
  const port = await freePort();
  const settings = {
    PATH: process.env.PATH, HOME: dir, BOT_TOKEN: TOKEN, PUBLIC_URL: ORIGIN, GOOGLE_CLIENT_ID: CLIENT.id, GOOGLE_CLIENT_SECRET: CLIENT.secret, OWNER_ID: String(OWNER), CONTACT: 'owner@games.test',
    PORT: String(port), HOST: '127.0.0.1', DATA_DIR: path.join(dir, 'data'), TELEGRAM_API_ROOT: `http://127.0.0.1:${await mock.listen()}`,
    GOOGLE_AUTH_URL: 'https://accounts.test/auth', GOOGLE_TOKEN_URL: `http://127.0.0.1:${googlePort}/token`, TRUST_PROXY: '1', ...env,
  };
  let out = '';
  let child = null;
  async function start(more = {}) {
    child = spawn(process.execPath, ['--no-warnings', '--import', './server/sdk/register.mjs', 'server/main.mjs'], { cwd: ROOT, env: { ...settings, ...more } });
    const from = out.length;
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });
    const died = new Promise((r) => { child.once('exit', (code) => r(code)); });
    child.died = died;
    /* ready: it said where the bot runs (its last step), or it gave up */
    for (let i = 0; i < 200; i += 1) {
      const said = out.slice(from);
      if (/bot: @|only the website is served/.test(said)) return { ok: true };
      if (child.exitCode !== null) return { ok: false, code: child.exitCode };
      await new Promise((r) => { setTimeout(r, 50); });
    }
    throw new Error(`the server did not start:\n${out}`);
  }
  async function stop() {
    if (child && child.exitCode === null) child.kill('SIGTERM');
    return child.died;
  }
  const first = await start();
  const front = tls ? await tlsFront(dir, { 'games.test': port, 'accounts.test': googlePort }) : null;
  return {
    mock, google, dir, port, first, start, stop, frontPort: front && front.port,
    output: () => out,
    async close() {
      const code = await stop();
      if (front) front.close();
      google.server.closeAllConnections();
      google.server.close();
      mock.close();
      fs.rmSync(dir, { recursive: true, force: true });
      return code;
    },
  };
}
