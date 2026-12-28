// The website and the Mini App on the own server, in headless Chromium: signing in with Google (a
// stand-in) in the browser and from Telegram, playing across the two, the browser's back button, sharing.
// Everything goes over https://games.test with the real cookies and Content-Security-Policy.
// Screenshots go to test/output/. Run: npm run test:site (needs the build).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initData, ORIGIN, startOwnServer } from './own-server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'test', 'output');
fs.mkdirSync(OUT, { recursive: true });
/* Telegram's real script, as in test/ui.mjs */
const TG_JS_FILE = path.join(OUT, 'telegram-web-app.js');
if (!fs.existsSync(TG_JS_FILE)) execFileSync('curl', ['-sS', '--max-time', '60', '-o', TG_JS_FILE, 'https://telegram.org/js/telegram-web-app.js']);
const TG_JS = fs.readFileSync(TG_JS_FILE, 'utf8');

const S = await startOwnServer({ tls: true });
assert.ok(S.first.ok, S.output());
const { google, mock } = S;
google.people.set('Sam', { sub: '201', email: 'sam@gmail.com', email_verified: true, given_name: 'Sam' });
google.people.set('Mina', { sub: '202', email: 'mina@gmail.com', email_verified: true, given_name: 'مینا' });
const ali = { id: 700000002, first_name: 'علی', username: 'ali_tg', language_code: 'fa' };
for (const ch of mock.state.channels.values()) ch.members.add(ali.id);

/* only this machine: a proxy set in the environment is not for these addresses */
const browser = await chromium.launch({ proxy: { server: 'http://127.0.0.1:9', bypass: '*.test,127.0.0.1' }, args: [`--host-resolver-rules=MAP games.test:443 127.0.0.1:${S.frontPort}, MAP accounts.test:443 127.0.0.1:${S.frontPort}`] });
const pageErrors = [];
const watch = (page, who) => {
  page.on('pageerror', (e) => pageErrors.push(`${who}: ${e.message}`));
  /* a refused call (not signed in yet) is an answer, not an error of the page */
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 400/.test(m.text())) pageErrors.push(`${who} console: ${m.text()}`); });
};
async function context({ locale = 'en-US', viewport = { width: 390, height: 844 }, dark = false, share = false } = {}) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, locale, viewport, deviceScaleFactor: 2, colorScheme: dark ? 'dark' : 'light', permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.route('https://telegram.org/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: TG_JS }));
  await ctx.addInitScript((on) => {
    if (on) navigator.share = async (data) => { window.__shared = data; };
    else delete Navigator.prototype.share;
  }, share);
  return ctx;
}
async function site(who, options, url = '/') {
  const ctx = await context(options);
  ctx.setDefaultTimeout(8000);
  const page = await ctx.newPage();
  watch(page, who);
  await page.goto(ORIGIN + url);
  return page;
}
/** The Mini App inside Telegram; page.events collects what it asks of the Telegram client. */
async function telegram(user) {
  const page = await (await context()).newPage();
  watch(page, user.first_name);
  page.events = [];
  await page.exposeFunction('__event', (type, data) => page.events.push({ type, data: data ? JSON.parse(data) : null }));
  await page.addInitScript(() => { window.TelegramWebviewProxy = { postEvent: (t, d) => window.__event(t, d) }; });
  const theme = { bg_color: '#17212b', secondary_bg_color: '#0e1621', section_bg_color: '#17212b', text_color: '#f5f5f5', hint_color: '#708499', link_color: '#73b9f5' };
  await page.goto(`${ORIGIN}/#${new URLSearchParams({ tgWebAppData: initData(user, { query_id: 'AAtest' }), tgWebAppVersion: '9.1', tgWebAppPlatform: 'android', tgWebAppThemeParams: JSON.stringify(theme) })}`);
  return page;
}
const shot = (page, name) => page.waitForTimeout(500).then(() => page.screenshot({ path: path.join(OUT, `${name}.png`) }));
const signIn = async (page, name) => {
  await page.locator('.btn.google').click();
  await page.waitForURL('https://accounts.test/**');
  await page.getByRole('link', { name }).click();
  await page.waitForURL(`${ORIGIN}/**`);
};

const results = [];
async function scenario(name, fn) {
  try {
    await fn();
    results.push(true);
    console.log(`✔ ${name}`);
  } catch (err) {
    results.push(false);
    console.log(`✘ ${name}\n  ${String(err.stack).split('\n').slice(0, 10).join('\n  ')}`);
  }
}

let sam;
await scenario('website: the sign-in screen first, in the visitor\'s language; cancelling says so', async () => {
  sam = await site('sam', {});
  await sam.locator('.login').waitFor();
  assert.equal(await sam.locator('.login h1').innerText(), 'Sign in to play');
  await shot(sam, '40-site-login');
  await sam.getByRole('button', { name: 'فارسی' }).click();
  assert.equal(await sam.evaluate(() => document.documentElement.dir), 'rtl');
  await shot(sam, '41-site-login-fa');
  await sam.getByRole('button', { name: 'English' }).click();
  await sam.locator('.btn.google').click();
  await sam.getByRole('link', { name: 'Cancel' }).click();
  await sam.getByText('Signing in didn\'t work').waitFor();
  assert.equal(new URL(sam.url()).search, '');
});

await scenario('website: Google, then the games; settings show the account', async () => {
  await signIn(sam, 'Sam');
  await sam.locator('.covers .cover').first().waitFor();
  assert.ok((await sam.locator('.home-head').innerText()).includes('Sam'));
  await shot(sam, '42-site-home');
  await sam.locator('.tabbar button').nth(3).click();
  await sam.getByText('sam@gmail.com').waitFor();
  await shot(sam, '43-site-settings');
  await sam.locator('.tabbar button').nth(0).click();
});

let invite = '';
await scenario('website: a room has its own address; the browser\'s back button and the page\'s own work', async () => {
  await sam.locator('.cover', { hasText: 'Tic-tac-toe' }).click();
  await sam.locator('.lobby').waitFor();
  await sam.waitForFunction(() => location.search.startsWith('?sp=t_'));
  await sam.goBack();
  await sam.locator('.covers').waitFor();
  assert.equal(new URL(sam.url()).search, '');
  await sam.locator('.cover', { hasText: 'Tic-tac-toe' }).click();
  await sam.locator('.site-back').click();
  await sam.locator('.covers').waitFor();
  await sam.waitForFunction(() => location.search === '');
  await sam.locator('.cover', { hasText: 'Tic-tac-toe' }).click();
  await sam.locator('.lobby').waitFor();
  const url = sam.url();
  await sam.reload();
  await sam.locator('.lobby').waitFor();
  assert.equal(sam.url(), url);
  await sam.getByRole('button', { name: 'Invite friends' }).click();
  invite = await sam.locator('.invite-link', { hasText: 'https://' }).innerText();
  assert.equal(invite, url, 'the invitation is the room\'s address');
  await shot(sam, '44-site-invite');
  await sam.getByRole('button', { name: 'Copy the link' }).click();
  assert.equal(await sam.evaluate(() => navigator.clipboard.readText()), invite);
  await sam.getByRole('button', { name: 'Close' }).click();
});

await scenario('website: a friend with the link signs in and lands in the room; both play', async () => {
  const mina = await site('mina', { locale: 'fa-IR', dark: true, share: true }, invite.slice(ORIGIN.length));
  await mina.locator('.login').waitFor();
  await shot(mina, '45-site-login-dark');
  await signIn(mina, 'Mina');
  const cells = (p) => p.locator('.ttt-cell');
  await Promise.all([sam, mina].map((p) => cells(p).first().waitFor()));
  for (const cell of [0, 3, 1, 4, 2]) {
    /* whoever's turn it is: their free cells are marked .open */
    const turn = await Promise.any([sam, mina].map((p) => p.locator('.ttt-board.live').waitFor({ timeout: 8000 }).then(() => p)));
    await cells(turn).nth(cell).click();
    await Promise.all([sam, mina].map((p) => p.waitForFunction((i) => !!document.querySelectorAll('.ttt-cell')[i].innerHTML, cell, { timeout: 8000 })));
  }
  await sam.locator('.sheet').waitFor({ timeout: 8000 });
  await mina.locator('.sheet').waitFor({ timeout: 8000 });
  await shot(mina, '46-site-game-over');
  await mina.goto(`${ORIGIN}/`);
  await mina.locator('.cover').nth(1).click();
  await mina.locator('.lobby').waitFor();
  await mina.locator('.lobby button', { hasText: 'دعوت' }).first().click();
  await mina.locator('.invite-sheet .btn').first().click();
  assert.match((await mina.evaluate(() => window.__shared)).url, /^https:\/\/games\.test\/\?sp=/);
});

await scenario('Telegram: the Mini App opens the browser for Google and goes on by itself', async () => {
  const app = await telegram(ali);
  await app.locator('.login').waitFor();
  await app.locator('.btn.google:not([disabled])').click();
  await app.locator('.login-wait').waitFor();
  await shot(app, '47-miniapp-login');
  const open = app.events.find((e) => e.type === 'web_app_open_link');
  assert.ok(open.data.url.startsWith(`${ORIGIN}/auth/telegram?`));
  await app.locator('.login-wait .btn').click();
  await app.getByText('هنوز وارد نشده‌ای').waitFor();
  const phone = await (await context({ locale: 'fa-IR' })).newPage();
  watch(phone, 'phone browser');
  await phone.goto(open.data.url);
  assert.ok((await phone.locator('.who').innerText()).includes('علی (@ali_tg)'));
  await shot(phone, '48-link-page');
  await phone.locator('.btn').first().click();
  await phone.waitForURL('https://accounts.test/**');
  google.people.set('Ali', { sub: '203', email: 'ali@gmail.com', email_verified: true, given_name: 'Ali' });
  await phone.reload();
  await phone.getByRole('link', { name: 'Ali' }).click();
  await phone.getByText('انجام شد!').waitFor();
  await shot(phone, '49-link-done');
  await app.locator('.covers').waitFor({ timeout: 8000 });
  await app.locator('.tabbar button').nth(3).click();
  await app.getByText('ali@gmail.com').waitFor();
  await shot(app, '50-miniapp-settings');
  await app.getByText('ورود با یک حساب گوگل دیگر').click();
  await app.locator('.login').waitFor();
});

await scenario('website: a wide window; signing out leads back to the sign-in screen', async () => {
  const page = await site('sam wide', { viewport: { width: 1280, height: 860 } });
  await page.locator('.login').waitFor();
  await shot(page, '51-site-login-wide');
  await signIn(page, 'Sam');
  await page.locator('.covers').waitFor();
  await shot(page, '52-site-home-wide');
  await page.locator('.tabbar button').nth(3).click();
  await page.getByText('Sign out').click();
  await page.locator('.login').waitFor();
  await page.reload();
  await page.locator('.login').waitFor();
});

await scenario('on Telegram Serverless the address still only opens inside Telegram', async () => {
  const index = fs.readFileSync(path.join(ROOT, 'dist', 'index.html'));
  const plain = http.createServer((req, res) => {
    const f = path.join(ROOT, 'dist', req.url);
    if (req.url.startsWith('/assets/') && fs.existsSync(f)) {
      res.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'font/woff2' });
      res.end(fs.readFileSync(f));
    } else {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(index);
    }
  });
  await new Promise((r) => { plain.listen(0, '127.0.0.1', r); });
  const page = await (await context()).newPage();
  await page.goto(`http://127.0.0.1:${plain.address().port}/`);
  await page.getByText('Open this app from Telegram.').waitFor();
  plain.closeAllConnections();
  plain.close();
});

await browser.close();
const code = await S.close();
if (code !== 0) results.push(false);
const errors = pageErrors.concat(S.output().split('\n').filter((l) => / ERROR /.test(l)));
if (errors.length) {
  results.push(false);
  console.log(`✘ errors:\n  ${errors.slice(0, 12).join('\n  ')}`);
}
console.log(`\n${results.filter(Boolean).length}/${results.length} scenarios passed`);
process.exit(results.every(Boolean) ? 0 : 1);
