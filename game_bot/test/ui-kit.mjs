// The harness of the UI tests: the built Mini App (dist/) in headless Chromium, with the real endpoints
// (tgcloud/endpoints/*) behind it on the local sdk emulation. Used by ui.mjs and games-ui.mjs.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMockTelegram } from './mock-telegram.mjs';
import { rawDatabase, setupDatabase } from '../server/sdk/db.mjs';
import * as schema from '../tgcloud/schema.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'test', 'output');
fs.mkdirSync(OUT, { recursive: true });

// ---------- server side: endpoints on the sdk emulation ----------

const mock = createMockTelegram({ botId: 7200000001 });
process.env.TG_MOCK_URL = `http://127.0.0.1:${await mock.listen()}`;
setupDatabase(schema);
for (const [id, username, title] of [[-1001, 'HIDE_i_SEEK', 'Hide & Seek'], [-1002, 'Nepenthw_ir', 'Nepenthe'], [-1003, 'wangerBots', 'Wanger Bots']]) {
  mock.addChannel({ id, username, title });
}
const clock = { offset: 0 }; // server clock offset (seconds), to skip waits like the Hokm bot timer
const realNow = Date.now.bind(Date);
Date.now = () => realNow() + clock.offset * 1000;
const E = {};
for (const f of fs.readdirSync(path.join(ROOT, 'tgcloud', 'endpoints'))) E[f.replace('.js', '')] = (await import(`../tgcloud/endpoints/${f}`)).default;
const H = {};
for (const h of ['message', 'inline_query']) H[h] = (await import(`../tgcloud/handlers/${h}.js`)).default;
const errors = [];
const origError = console.error;
console.error = (...a) => { errors.push(a.join(' ')); origError(...a); };
console.warn = () => {};

const users = {
  ali: { id: 900000001, first_name: 'علی', language_code: 'fa' },
  sam: { id: 900000002, first_name: 'Sam', language_code: 'en' },
  nina: { id: 900000003, first_name: 'Nina', language_code: 'fr' },
  newbie: { id: 900000004, first_name: 'Newbie', language_code: 'ru' },
};
for (const u of [users.ali, users.sam, users.nina]) for (const ch of mock.state.channels.values()) ch.members.add(u.id);

// ---------- static server for dist/ ----------

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = path.join(ROOT, 'dist', p === '/' ? 'index.html' : p);
  if (!file.startsWith(path.join(ROOT, 'dist')) || !fs.existsSync(file)) file = path.join(ROOT, 'dist', 'index.html');
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

// ---------- browser ----------

const browser = await chromium.launch();
const pageErrors = [];

const THEMES = {
  light: { bg_color: '#ffffff', secondary_bg_color: '#f1f2f6', section_bg_color: '#ffffff', text_color: '#111322', hint_color: '#8c90a6', link_color: '#6b5cff', button_color: '#2ea6ff', button_text_color: '#ffffff' },
  dark: { bg_color: '#17212b', secondary_bg_color: '#0e1621', section_bg_color: '#17212b', text_color: '#f5f5f5', hint_color: '#708499', link_color: '#73b9f5', button_color: '#5288c1', button_text_color: '#ffffff' },
};

// Telegram's real telegram-web-app.js, so its own checks run in the tests: a method called with a
// wrong argument throws here exactly as it does inside Telegram (a stand-in once hid such a bug).
const TG_JS_FILE = path.join(OUT, 'telegram-web-app.js');
if (!fs.existsSync(TG_JS_FILE)) execFileSync('curl', ['-sS', '--max-time', '60', '-o', TG_JS_FILE, 'https://telegram.org/js/telegram-web-app.js']);
const TG_JS = fs.readFileSync(TG_JS_FILE, 'utf8');
assert.ok(TG_JS.includes('Serverless') && TG_JS.includes('switchInlineQuery'), 'telegram-web-app.js downloaded');

/**
 * Opens the Mini App as `user`, the way Telegram does: launch parameters in the URL hash (tgWebAppData
 * with the init data, version, theme), the real telegram-web-app.js, and a TelegramWebviewProxy that
 * records what the app asks of the client (page.events). Endpoint calls arrive as Telegram's script
 * sends them (POST /api/<name>, "Authorization: TMA <base64 init data>") and are answered with the
 * platform's envelope. `version` / `inline` mimic older clients and launches without inline mode.
 * `via`: 'link' = a direct link (start_param and the chat in the init data); 'button' = the bot's own
 * web_app button (APP_URL?sp=<payload>: no start_param, no chat) — how invitations open when the bot
 * has no Main Mini App.
 */
async function open(user, { start = '', chat = 'chat-1', scheme = 'light', page: pageParam = '', version = '9.1', inline = false, via = 'link' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.route('https://telegram.org/**', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: TG_JS }));
  await ctx.route('**/api/*', async (route) => {
    const req = route.request();
    const name = new URL(req.url()).pathname.slice('/api/'.length);
    const reply = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const auth = req.headers().authorization || '';
    if (!auth.startsWith('TMA ')) return reply(401, { ok: false, error_code: 401, error_type: 'UNAUTHORIZED', description: 'Unauthorized' });
    const q = new URLSearchParams(Buffer.from(auth.slice(4), 'base64').toString('utf8'));
    const initData = { user: JSON.parse(q.get('user')), auth_date: Number(q.get('auth_date')) };
    for (const k of ['chat_instance', 'chat_type', 'start_param']) if (q.get(k)) initData[k] = q.get(k);
    if (!E[name]) return reply(404, { ok: false, error_code: 404, error_type: 'NOT_FOUND', description: 'Not found' });
    try {
      const result = await E[name](JSON.parse(req.postData() || '{}'), { initData });
      return reply(200, { ok: true, result: result ?? null });
    } catch (e) {
      if (e && e.parameters) return reply(400, { ok: false, error_code: 400, error_type: 'ENDPOINT_ERROR', description: e.description, parameters: e.parameters });
      origError(e);
      return reply(500, { ok: false, error_code: 500, error_type: 'INTERNAL', description: 'Internal error' });
    }
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => pageErrors.push(`${user.first_name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(`${user.first_name} console: ${m.text()}`); });
  const events = [];
  await page.exposeFunction('__event', (type, data) => events.push({ type, data: data ? JSON.parse(data) : null }));
  await page.addInitScript(() => {
    window.TelegramWebviewProxy = { postEvent: (type, data) => window.__event(type, data) };
  });
  const init = new URLSearchParams({ user: JSON.stringify(user), auth_date: '1700000000', hash: 'test' });
  if (via === 'link') {
    init.set('chat_instance', chat);
    init.set('chat_type', 'group');
    if (start) init.set('start_param', start);
  } else {
    init.set('query_id', 'AAtest');
  }
  const launch = new URLSearchParams({ tgWebAppData: init.toString(), tgWebAppVersion: version, tgWebAppPlatform: 'android', tgWebAppThemeParams: JSON.stringify(THEMES[scheme]) });
  if (inline) launch.set('tgWebAppBotInline', '1');
  const search = new URLSearchParams();
  if (start) search.set(via === 'link' ? 'tgWebAppStartParam' : 'sp', start);
  if (pageParam) search.set('page', pageParam);
  await page.goto(`${BASE}${search.toString() ? `?${search}` : ''}#${launch}`);
  page.events = events;
  return page;
}

/** The client answering an event, e.g. the share dialog reporting that the message was sent. */
const clientSays = (page, type, data = {}) => page.evaluate(([t, d]) => window.Telegram.WebView.receiveEvent(t, d), [type, data]);

/** Waits (up to 3 s) until `fn` is true. */
async function until(fn) {
  for (let i = 0; i < 30 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 100));
  assert.ok(fn(), `timed out waiting for: ${fn}`);
}

/* A sheet lies on the screen and nothing covers its buttons (the chat bar once did). */
async function onTop(page, selector) {
  await page.waitForTimeout(350);
  const bad = await page.evaluate((sel) => {
    const sheet = document.querySelector(sel);
    const box = sheet.getBoundingClientRect();
    if (box.top < 0 || box.bottom > window.innerHeight + 1) return `outside the screen: ${box.top}-${box.bottom}`;
    return [...sheet.querySelectorAll('button')].filter((b) => {
      const r = b.getBoundingClientRect();
      return ![0.1, 0.5, 0.9].every((k) => b.contains(document.elementFromPoint(r.left + r.width * k, r.top + r.height / 2)));
    }).map((b) => `covered: ${b.textContent}`).join();
  }, selector);
  assert.equal(bad, '', selector);
}

const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const outcome = [];
/* ONLY=<regex>: run just the matching scenarios while working on one screen. */
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null;
/* SHARD=2/4: only the second of four parts, for running the parts side by side (scripts/ui-test.mjs). */
const [part, parts] = (process.env.SHARD || '1/1').split('/').map(Number);
let at = 0;
async function scenario(name, fn) {
  if (ONLY && !ONLY.test(name)) return;
  if (at++ % parts !== part - 1) return;
  try {
    await fn();
    outcome.push(true);
    console.log(`✔ ${name}`);
  } catch (err) {
    outcome.push(false);
    console.log(`✘ ${name}\n   ${String(err.stack || err).split('\n').slice(0, 6).join('\n   ')}`);
  }
}

export { mock, clock, E, H, errors, users, browser, server, pageErrors, OUT, ROOT, open, clientSays, until, onTop, shot, wait, outcome, scenario, BASE, rawDatabase, require };
