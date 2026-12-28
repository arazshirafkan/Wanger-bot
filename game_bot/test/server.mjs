// The own server over HTTP: the site's files, the endpoint protocol, Telegram's signature, signing in with
// Google on the website and from the Mini App, linking and merging, updates by long polling, a broadcast
// that goes on by itself, restarts and the database copies. Run: npm run test:server (needs the build).
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initData, ORIGIN, OWNER, startOwnServer, TOKEN } from './own-server.mjs';

const S = await startOwnServer();
const { mock, google } = S;
google.people.set('sam', { sub: '101', email: 'sam@gmail.com', email_verified: true, given_name: 'Sam', name: 'Sam Doe' });
google.people.set('nina', { sub: '102', email: 'nina@gmail.com', email_verified: true, given_name: 'Nina' });
google.people.set('zoe', { sub: '103', email: 'zoe@example.com', email_verified: true, given_name: 'Zoe' });

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (fn, what) => {
  for (let i = 0; i < 80; i += 1) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`timed out: ${what}\n${S.output()}`);
};
const db = () => new DatabaseSync(path.join(S.dir, 'data', 'game.db'));
const query = (sql, ...args) => {
  const d = db();
  try {
    return d.prepare(sql).all(...args).map((r) => ({ ...r }));
  } finally {
    d.close();
  }
};

/** A browser as far as HTTP goes: one request at a time, no redirects followed, a cookie jar. */
let nextIp = 1;
function browser() {
  const jar = new Map();
  const ip = `198.51.100.${nextIp++}`;
  const request = (method, url, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const req = http.request({ host: '127.0.0.1', port: S.port, method, path: url, headers: { 'x-forwarded-for': ip, ...(cookie ? { cookie } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        for (const c of res.headers['set-cookie'] || []) {
          assert.match(c, /^__Host-[a-z]+=[^;]*; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax; Secure$/, 'cookie attributes');
          const [, k, v] = /^([^=]+)=([^;]*)/.exec(c);
          if (/Max-Age=0\b/.test(c)) jar.delete(k);
          else jar.set(k, v);
        }
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
  const post = (name, input = {}, headers = {}) => request('POST', `/api/${name}`, { headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers }, body: JSON.stringify(input) });
  return {
    jar, request, post,
    get: (url, headers) => request('GET', url, { headers }),
    /** An endpoint's result; throws its refusal code. */
    async call(name, input, headers) {
      const r = (await post(name, input, headers)).json();
      if (r.ok) return r.result;
      throw Object.assign(new Error(r.parameters?.code || r.error_type), { reply: r });
    },
    /** Continue with Google as `name`: → Google → back; gives the last answer. */
    async google(name, start = '/auth/google') {
      const a = await request('GET', start);
      assert.equal(a.status, 303, a.text);
      const back = new URL(google.agree(a.headers.location, name));
      return request('GET', back.pathname + back.search);
    },
  };
}
/** The Mini App of a Telegram user. */
function miniApp(user, extra) {
  const b = browser();
  const auth = { authorization: `TMA ${Buffer.from(initData(user, extra)).toString('base64')}` };
  return { ...b, auth, call: (name, input) => b.call(name, input, auth), post: (name, input) => b.post(name, input, auth) };
}
/** Opens a ticket link in a fresh browser and continues as `name`. */
async function link(url, name) {
  const b = browser();
  const u = new URL(url);
  assert.equal(u.origin, ORIGIN);
  const page = await b.get(u.pathname + u.search);
  if (page.status !== 200) return page;
  const t = /name="t" value="([^"]+)"/.exec(page.text)[1];
  const a = await b.request('POST', '/auth/telegram', { headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN }, body: `t=${t}` });
  assert.equal(a.status, 303);
  const back = new URL(google.agree(a.headers.location, name));
  return b.request('GET', back.pathname + back.search);
}
const refused = (p, code) => assert.rejects(p, (e) => e.message === code || assert.fail(`${e.message} instead of ${code}`));

const TG = {
  ali: { id: 700000002, first_name: 'علی', username: 'ali_tg', language_code: 'fa' },
  bob: { id: 700000003, first_name: 'Bob', language_code: 'en' },
  owner: { id: OWNER, first_name: 'Owner', language_code: 'en' },
};
for (const ch of mock.state.channels.values()) for (const u of Object.values(TG)) ch.members.add(u.id);

const results = [];
async function scenario(name, fn) {
  try {
    await fn();
    results.push(true);
    console.log(`✔ ${name}`);
  } catch (err) {
    results.push(false);
    console.log(`✘ ${name}\n  ${String(err.stack).split('\n').slice(0, 8).join('\n  ')}`);
  }
}

const sam = browser();
const ali = miniApp(TG.ali);

await scenario('starts, checks its settings and says so without printing secrets', async () => {
  assert.equal(S.first.ok, true, S.output());
  assert.deepEqual([...mock.state.tokens], [TOKEN], 'the bot token goes to the Bot API only');
  assert.ok(!S.output().includes(TOKEN) && !S.output().includes('test-secret-value'));
});

await scenario('the site: page, assets, headers, 404 and no way out of the folder', async () => {
  const b = browser();
  const home = await b.get('/');
  assert.equal(home.status, 200);
  assert.match(home.headers['content-security-policy'], /frame-ancestors 'self' https:\/\/web\.telegram\.org/);
  assert.equal(home.headers['cache-control'], 'no-cache');
  const js = /src="(\/assets\/[^"]+\.js)"/.exec(home.text)[1];
  const asset = await b.get(js, { 'accept-encoding': 'gzip' });
  assert.equal(asset.headers['content-encoding'], 'gzip');
  assert.match(asset.headers['cache-control'], /immutable/);
  assert.equal((await b.get('/thumbs/chess.png')).headers['content-type'], 'image/png');
  for (const p of ['/nope', '/../package.json', '/%2e%2e/server/main.mjs', '/.env', '/data/game.db']) assert.equal((await b.get(p)).status, 404, p);
  assert.deepEqual((await b.get('/healthz')).json(), { ok: true });
  for (const l of ['en', 'fr', 'ru', 'fa']) {
    const p = await b.get(`/privacy?lang=${l}`);
    assert.equal(p.status, 200);
    assert.ok(p.text.includes(`lang="${l}"`) && p.text.includes('mailto:owner@games.test'));
  }
});

await scenario('without a sign-in every endpoint refuses; other origins and forged init data get nothing', async () => {
  const b = browser();
  assert.deepEqual((await b.get('/auth/me')).json(), { google: true, signedIn: false });
  for (const name of fs.readdirSync('tgcloud/endpoints').map((f) => f.replace('.js', ''))) await refused(b.call(name), 'LOGIN');
  assert.equal((await b.post('boot', {}, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await b.request('POST', '/api/boot', { body: '{}' })).status, 403, 'no origin');
  const forged = (raw) => b.post('boot', {}, { authorization: `TMA ${Buffer.from(raw).toString('base64')}` });
  assert.equal((await forged(initData(TG.ali, {}, `${TOKEN}x`))).status, 401, 'signed with another token');
  assert.equal((await forged(initData(TG.ali).replace('700000002', '700000001'))).status, 401, 'another user written into it');
  assert.equal((await forged(initData(TG.ali, { auth_date: String(Math.floor(Date.now() / 1000) - 3 * 86400) }))).status, 401, 'too old');
  assert.equal((await forged('x')).status, 401);
  assert.equal((await b.request('GET', '/api/boot')).status, 405);
  await refused(ali.call('boot'), 'LOGIN');
});

await scenario('website: Google sign-in makes an account; the session cookie plays; no forced join', async () => {
  const done = await sam.google('sam', '/auth/google?lang=fr&sp=c');
  assert.equal(done.status, 303);
  assert.equal(done.headers.location, '/?sp=c', 'back to the game the link was for');
  assert.ok(sam.jar.get('__Host-session'));
  assert.deepEqual((await sam.get('/auth/me')).json(), { google: true, signedIn: true });
  const b = await sam.call('boot', {}, { 'accept-language': 'ru-RU,ru;q=0.9' });
  assert.equal(b.me.name, 'Sam');
  assert.equal(b.me.lang, 'ru');
  assert.ok(b.me.id >= 2 ** 52 && Number.isSafeInteger(b.me.id));
  assert.equal(b.me.owner, false);
  assert.deepEqual(b.join, { ok: true });
  assert.deepEqual(b.account, { email: 'sam@gmail.com', web: true, telegram: false });
  assert.equal(query('SELECT count(*) AS n FROM sessions WHERE token_hash = ?', sam.jar.get('__Host-session'))[0].n, 0, 'only a hash is stored');
  await refused(sam.call('broadcastTick', { action: 'status' }), 'OWNER_ONLY');
  await refused(sam.call('move', { room: 'x' }), 'BAD_ACTION');
  assert.equal((await sam.post('nope')).status, 404);
  assert.equal((await sam.request('POST', '/api/boot', { headers: { origin: ORIGIN }, body: '[1]' })).status, 400);
  assert.equal((await sam.request('POST', '/api/boot', { headers: { origin: ORIGIN }, body: `{"a":"${'x'.repeat(70000)}"}` })).status, 413);
});

await scenario('Google\'s answer is only accepted once, from the same browser, for this sign-in', async () => {
  const b = browser();
  const a = await b.get('/auth/google');
  const back = new URL(google.agree(a.headers.location, 'zoe'));
  const url = back.pathname + back.search;
  assert.equal((await browser().get(url)).status, 400, 'another browser (someone else\'s link)');
  assert.equal((await b.get(url.replace(/state=[^&]+/, 'state=AAAA'))).status, 400, 'an unknown state');
  assert.equal((await b.get(url)).headers.location, '/');
  assert.equal((await b.get(url)).status, 400, 'the same answer again');
  for (const [claims, what] of [[{ aud: 'someone-else' }, 'another client'], [{ nonce: 'x' }, 'another nonce'], [{ iss: 'https://evil.test' }, 'another issuer'], [{ exp: 1000 }, 'expired'], [{ email_verified: false }, 'unverified e-mail']]) {
    Object.assign(google.tamper, claims);
    const c = browser();
    const r = await c.google('zoe');
    assert.equal(r.headers.location, '/?login=failed', what);
    assert.equal(c.jar.has('__Host-session'), false, what);
    for (const k of Object.keys(claims)) delete google.tamper[k];
  }
  const c = browser();
  const start = await c.get('/auth/google?sp=c');
  const state = new URL(start.headers.location).searchParams.get('state');
  assert.equal((await c.get(`/auth/callback?error=access_denied&state=${state}`)).headers.location, '/?sp=c&login=failed', 'cancelled at Google');
  assert.equal((await b.get('/auth/google?sp=//evil.test')).status, 303, 'an invalid payload is dropped');
});

await scenario('Mini App: a one-time link connects Google to the Telegram account', async () => {
  const l = await ali.call('authLink', { lang: 'fa' });
  assert.equal(l.linked, false);
  const u = new URL(l.url);
  const page = await browser().get(u.pathname + u.search);
  assert.ok(page.text.includes('علی (@ali_tg)') && page.text.includes('dir="rtl"'), 'the page says whose Telegram account it is');
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
  const t = u.searchParams.get('t');
  for (const origin of ['https://evil.test', 'null']) {
    assert.equal((await browser().request('POST', '/auth/telegram', { headers: { 'content-type': 'application/x-www-form-urlencoded', origin }, body: `t=${t}` })).status, 403, 'only from our own page');
  }
  await refused(ali.call('boot'), 'LOGIN');
  const done = await link(l.url, 'nina');
  assert.equal(done.status, 200, done.text);
  assert.ok(done.text.includes('https://t.me/game_test_bot'));
  assert.equal(done.headers['set-cookie'], undefined, 'the link signs nobody in to the website');
  const b = await ali.call('boot');
  assert.deepEqual([b.me.id, b.me.name, b.me.lang], [TG.ali.id, 'علی', 'fa']);
  assert.deepEqual(b.account, { email: 'nina@gmail.com', web: false, telegram: true });
  assert.equal((await link(l.url, 'nina')).status, 410, 'the link is used up');
  assert.equal((await ali.call('authLink', {})).linked, true);
});

await scenario('a Google account belongs to one Telegram account; the same one on the website is the same player', async () => {
  const bob = miniApp(TG.bob);
  const { url } = await bob.call('authLink', { lang: 'en' });
  const r = await link(url, 'nina');
  assert.equal(r.status, 409);
  assert.ok(r.text.includes('Already in use'));
  await refused(bob.call('boot'), 'LOGIN');
  const web = browser();
  await web.google('nina');
  const b = await web.call('boot');
  assert.deepEqual([b.me.id, b.me.name], [TG.ali.id, 'علی'], 'the name stays the Telegram one');
  assert.deepEqual(b.account, { email: 'nina@gmail.com', web: true, telegram: true });
  assert.equal(query('SELECT username FROM users WHERE user_id = ?', TG.ali.id)[0].username, 'ali_tg');
});

await scenario('forced join applies to Telegram players on the website too', async () => {
  const ch = mock.state.channels.get(-1002);
  ch.members.delete(TG.ali.id);
  const d = db();
  d.prepare('UPDATE users SET join_ok_at = 0 WHERE user_id = ?').run(TG.ali.id);
  d.close();
  const web = browser();
  await web.google('nina');
  await refused(web.call('profile'), 'NOT_JOINED');
  ch.members.add(TG.ali.id);
  assert.equal((await web.call('checkJoin')).ok, true);
});

let room;
await scenario('a website player and a Telegram player play each other', async () => {
  room = (await sam.call('createRoom', { game: 'ttt' })).id;
  const joined = await ali.call('joinRoom', { game: 'ttt', room });
  assert.equal(joined.status, 'playing');
  assert.deepEqual(joined.seats.map((s) => s.name).sort(), ['Sam', 'علی'].sort());
  const seat = { [joined.you]: ali, [1 - joined.you]: sam };
  const cells = [0, 3, 1, 4, 2]; // the first player wins the top row
  let v = joined;
  for (const cell of cells) v = await seat[v.state.turn].call('move', { room, ver: v.ver, action: { type: 'mark', cell } });
  assert.equal(v.status, 'finished');
  const row = query('SELECT u.first_name, s.score FROM stats s JOIN users u ON u.user_id = s.user_id WHERE s.game = ? AND s.score > 0', 'ttt');
  assert.equal(row.length, 1);
  assert.equal(row[0].score, 3);
});

await scenario('signing in to Telegram with the website\'s Google account brings both together', async () => {
  const samId = (await sam.call('boot')).me.id;
  const d = db();
  d.prepare('DELETE FROM stats').run();
  const add = d.prepare('INSERT INTO stats (user_id, game, played, wins, losses, draws, score, updated_at) VALUES (?, ?, ?, ?, 0, 0, ?, 1)');
  add.run(samId, 'ttt', 2, 1, 3);
  add.run(samId, 'fusion', 4, 0, 900);
  add.run(TG.bob.id, 'ttt', 5, 2, 6);
  add.run(TG.bob.id, 'fusion', 1, 0, 1200);
  d.close();
  const open = await sam.call('createRoom', { game: 'four' });
  const bob = miniApp(TG.bob);
  const { url } = await bob.call('authLink', { lang: 'en' });
  assert.equal((await link(url, 'sam')).status, 200);
  const games = query('SELECT game, played, wins, score FROM stats WHERE user_id = ? ORDER BY game', TG.bob.id);
  assert.deepEqual(games, [{ game: 'fusion', played: 5, wins: 0, score: 1200 }, { game: 'ttt', played: 7, wins: 3, score: 9 }]);
  assert.equal(query('SELECT count(*) AS n FROM stats WHERE user_id = ?', samId)[0].n, 0);
  assert.equal(query('SELECT count(*) AS n FROM users WHERE user_id = ?', samId)[0].n, 0);
  assert.equal((await sam.call('boot')).me.id, TG.bob.id, 'the browser stays signed in, as the Telegram player');
  assert.equal((await sam.call('getState', { room: open.id, since: -1 })).you, 0, 'the open room came along');
  assert.equal((await bob.call('getState', { room: open.id, since: -1 })).you, 0);
});

await scenario('signing out: the browser alone; from the Mini App, Google is disconnected everywhere', async () => {
  const web = browser();
  await web.google('sam');
  const token = web.jar.get('__Host-session');
  await web.call('authSignOut');
  assert.equal(web.jar.has('__Host-session'), false);
  web.jar.set('__Host-session', token);
  await refused(web.call('boot'), 'LOGIN');
  await sam.call('boot');
  const bob = miniApp(TG.bob);
  await bob.call('authSignOut');
  await refused(bob.call('boot'), 'LOGIN');
  await refused(sam.call('boot'), 'LOGIN');
  const { url } = await bob.call('authLink', { lang: 'en' });
  assert.equal((await link(url, 'zoe')).status, 200, 'another Google account can be connected now');
  assert.equal((await bob.call('boot')).account.email, 'zoe@example.com');
});

await scenario('too many requests from one address are slowed down', async () => {
  const b = browser();
  const pages = await Promise.all(Array.from({ length: 80 }, () => b.get('/auth/telegram?t=x')));
  assert.ok(pages.some((r) => r.status === 429) && pages.filter((r) => r.status === 410).length >= 60);
  assert.equal((await browser().get('/auth/telegram?t=x')).status, 410, 'others are not affected');
  const calls = await Promise.all(Array.from({ length: 200 }, () => ali.post('leaderboard', { game: 'ttt' })));
  const count = (n) => calls.filter((r) => r.status === n).length;
  assert.ok(count(429) > 0 && count(200) >= 30 && count(429) + count(200) === calls.length, `${count(200)} answered, ${count(429)} refused; ${calls.find((r) => ![200, 429].includes(r.status))?.text}`);
});

await scenario('the bot: updates arrive by long polling and are answered', async () => {
  mock.state.started.add(TG.bob.id);
  mock.push({ message: { message_id: 1, date: 0, chat: { id: TG.bob.id, type: 'private' }, from: TG.bob, text: '/start t_AbCdEfGh1234' } });
  const sent = await until(() => mock.state.calls.find((c) => c.method === 'sendMessage' && c.params.chat_id === TG.bob.id && c.result.ok), 'an answer to /start');
  assert.equal(sent.params.reply_markup.inline_keyboard[0][0].web_app.url, `${ORIGIN}/?sp=t_AbCdEfGh1234`);
  assert.equal(mock.state.menuButtons.get('default').web_app.url, `${ORIGIN}/`, 'the menu button opens this server');
  mock.push({ inline_query: { id: 'q1', from: TG.bob, query: '', offset: '' } });
  const inline = await until(() => mock.state.inlineAnswers.get('q1'), 'inline results');
  assert.equal(inline.results[0].thumbnail_url.startsWith(`${ORIGIN}/thumbs/`), true);
});

await scenario('a broadcast goes on by itself', async () => {
  for (const u of [TG.ali, TG.owner]) mock.state.started.add(u.id);
  const tell = (from, id, text) => {
    mock.userMessage(from.id, id, { text, plain: text });
    mock.push({ message: { message_id: id, date: 0, chat: { id: from.id, type: 'private' }, from, text } });
  };
  const press = (data) => mock.push({ callback_query: { id: `cb${data}${Date.now()}`, from: TG.owner, data, message: { message_id: 1, chat: { id: OWNER, type: 'private' } } } });
  tell(TG.ali, 21, '/start');
  tell(TG.owner, 22, '/admin');
  const panel = await until(() => mock.state.calls.findLast((c) => c.method === 'sendMessage' && c.params.chat_id === OWNER && /"ad:b|"bc:/.test(JSON.stringify(c.params.reply_markup || ''))), 'the panel');
  const button = panel.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data).find((x) => /bc|broad/.test(x || ''));
  press(button);
  await until(() => query("SELECT value FROM settings WHERE key = 'owner_state' AND value IS NOT NULL AND value <> ''").length, 'the panel waits for the message');
  tell(TG.owner, 23, 'Hello everyone');
  const ok = await until(() => mock.state.calls.findLast((c) => /bc:ok:\d+/.test(JSON.stringify(c.params.reply_markup || ''))), 'the confirmation');
  press(/bc:ok:\d+/.exec(JSON.stringify(ok.params.reply_markup))[0]);
  await until(() => query("SELECT status FROM broadcasts WHERE status = 'done'").length, 'the broadcast finishing');
  assert.ok(mock.state.calls.some((c) => c.method === 'copyMessage' && c.params.chat_id === TG.ali.id && c.result.ok));
});

await scenario('stops cleanly, keeps everything over a restart, and makes a daily copy', async () => {
  assert.equal(await S.stop(), 0);
  assert.equal((await S.start()).ok, true);
  assert.equal((await ali.call('boot')).me.id, TG.ali.id, 'still signed in');
  assert.equal(mock.state.updates.length, 0, 'no update is handled twice');
  const copies = fs.readdirSync(path.join(S.dir, 'data', 'backup'));
  assert.equal(copies.length, 1);
  const c = new DatabaseSync(path.join(S.dir, 'data', 'backup', copies[0]));
  assert.ok(c.prepare('SELECT count(*) AS n FROM sqlite_master').get().n > 10);
  c.close();
});

await scenario('an older database gets the new tables and columns', async () => {
  await S.stop();
  const d = db();
  d.exec('DROP TABLE codeword; DROP INDEX idx_rooms_status; ALTER TABLE users DROP COLUMN join_rev;');
  d.close();
  assert.equal((await S.start()).ok, true);
  assert.equal(query("SELECT count(*) AS n FROM pragma_table_info('users') WHERE name = 'join_rev'")[0].n, 1);
  assert.equal(query("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('codeword', 'idx_rooms_status', 'uq_codeword')")[0].n, 3);
  assert.equal((await ali.call('boot')).me.id, TG.ali.id);
});

await scenario('a bot that runs elsewhere is not taken without BOT_TAKEOVER=yes', async () => {
  await S.stop();
  mock.state.webhook = 'https://somewhere.tgcloud.test/hook';
  assert.equal((await S.start()).ok, true);
  assert.match(S.output(), /still runs at somewhere\.tgcloud\.test/);
  assert.equal(mock.state.webhook, 'https://somewhere.tgcloud.test/hook');
  assert.equal((await ali.call('boot')).me.id, TG.ali.id, 'the website works meanwhile');
  await S.stop();
  await S.start({ BOT_TAKEOVER: 'yes' });
  assert.equal(mock.state.webhook, '');
});

await scenario('import:cloud copies the players of a Telegram Serverless database, once', async () => {
  const cloud = path.join(S.dir, 'cloud.db');
  fs.copyFileSync(path.join(S.dir, 'data', 'backup', fs.readdirSync(path.join(S.dir, 'data', 'backup'))[0]), cloud);
  const c = new DatabaseSync(cloud);
  c.exec("DELETE FROM users; DELETE FROM stats; INSERT INTO settings (key, value) VALUES ('main_app', '1') ON CONFLICT DO NOTHING");
  const user = c.prepare('INSERT INTO users (user_id, first_name, lang, started) VALUES (?, ?, ?, 1)');
  for (let i = 1; i <= 250; i += 1) user.run(800000000 + i, i === 7 ? 'نام \'با\' "نشانه" % & 🎲' : `Player ${i}`, 'fa');
  c.prepare("INSERT INTO stats (user_id, game, played, wins, losses, draws, score) VALUES (800000007, 'hokm', 9, 5, 4, 0, 15)").run();
  c.close();
  const env = { PATH: process.env.PATH, DATA_DIR: path.join(S.dir, 'imported'), TGCLOUD_CLI: path.resolve('test/fake-tgcloud.mjs'), FAKE_CLOUD_DB: cloud };
  const run = () => spawnSync(process.execPath, ['--no-warnings', '--import', './server/sdk/register.mjs', 'server/import-cloud.mjs'], { env, encoding: 'utf8' });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /users: 250\nstats: 1\n/);
  assert.equal(fs.existsSync('tgcloud/endpoints/zz_export.js'), false, 'the reader is gone');
  const d = new DatabaseSync(path.join(env.DATA_DIR, 'game.db'));
  assert.equal(d.prepare('SELECT count(*) AS n FROM users').get().n, 250);
  assert.equal(d.prepare('SELECT u.first_name AS name FROM stats s JOIN users u USING (user_id) WHERE s.score = 15').get().name, 'نام \'با\' "نشانه" % & 🎲');
  assert.equal(d.prepare("SELECT count(*) AS n FROM settings WHERE key IN ('setup', 'main_app')").get().n, 0);
  d.close();
  const again = run();
  assert.equal(again.status, 1);
  assert.match(again.stderr, /already has players/);
});

await scenario('refuses to start with missing or unsafe settings', async () => {
  await S.stop();
  const bad = await S.start({ GOOGLE_CLIENT_ID: '', PUBLIC_URL: 'http://games.test', BOT_TOKEN: 'nonsense' });
  assert.deepEqual(bad, { ok: false, code: 1 });
  for (const re of [/GOOGLE_CLIENT_ID is missing/, /PUBLIC_URL must start with https/, /BOT_TOKEN does not look like/]) assert.match(S.output(), re);
  await S.start();
});

const code = await S.close();
if (code !== 0) results.push(false);
const errors = S.output().split('\n').filter((l) => / ERROR /.test(l) && !/Google: |still runs at|GOOGLE_CLIENT_ID|PUBLIC_URL|BOT_TOKEN/.test(l));
if (errors.length) {
  results.push(false);
  console.log(`✘ unexpected errors in the server's log:\n  ${errors.slice(0, 10).join('\n  ')}`);
}
console.log(`\n${results.filter(Boolean).length}/${results.length} scenarios passed`);
process.exit(results.every(Boolean) ? 0 : 1);
