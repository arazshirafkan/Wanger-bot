// End-to-end tests of Phases 1-7: the real handlers and the Mini App endpoint (tgcloud/) against a local
// emulation of the platform's sdk (test/sdk/: SQLite via node:sqlite) and a strict mock Bot API
// (test/mock-telegram.mjs). Web/Node globals the isolate lacks are removed first, the clock is fake.
// Every Persian message is checked for right-to-left marks; every button press must be answered once.
// Run: npm run test:e2e
import assert from 'node:assert/strict';
import { stubFetch } from './sdk/fetch.mjs';
import { createMockTelegram, parseHtml, TOPIC_ICONS } from './mock-telegram.mjs';
import { rawDatabase, setupDatabase } from './sdk/db.mjs';
import * as schema from '../tgcloud/schema.js';
import { APP_URL, BC_BATCH, BC_CHUNK, JOIN_CACHE_SEC, MAX_JOIN_CHANNELS, OWNER_ID, PHASE, VERSION } from '../tgcloud/lib/config.js';
import { LATEST } from '../tgcloud/lib/core/migrations.js';
import { COMMANDS_REV, DESC_REV } from '../tgcloud/lib/core/commands.js';
import { num, t } from '../tgcloud/lib/i18n/index.js';
import { dateOf, fmtTime, localMinutes, toJalali, tzOf, TZ_OFFSETS } from '../tgcloud/lib/core/clock.js';
import { utf8Bytes, utf8Text } from '../tgcloud/lib/core/util.js';
import { decodeImage, encodeJpeg, qr } from '../tgcloud/lib/core/image.js';
import { culture, fal, puzzles } from '../tgcloud/lib/engines/fun.js';
import fs from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import { Buffer } from 'node:buffer';

const FIXTURES = new URL('./fixtures/', import.meta.url).pathname; /* before the globals the isolate lacks are removed */
const BOT_ID = 7200000001;
const RLM = '\u200F';
const mock = createMockTelegram({ botId: BOT_ID });
process.env.TG_MOCK_URL = `http://127.0.0.1:${await mock.listen()}`;
setupDatabase(schema);
/* the automatic weekly backup stays off until its own scenario (it would send files to the owner in the middle of others) */
rawDatabase().prepare("INSERT INTO aegis_kv (key, value) VALUES ('abk_on', '0')").run();

// The three default forced-join channels: the bot is admin in two; @wangerBots is not (yet).
mock.addChat({ id: -1001, type: 'channel', username: 'HIDE_i_SEEK', title: 'Hide i Seek' });
mock.addChat({ id: -1002, type: 'channel', username: 'Nepenthw_ir', title: 'Nepenthe' });
mock.addChat({ id: -1003, type: 'channel', username: 'wangerBots', title: 'Wanger Bots', botAdmin: false });

for (const name of ['TextEncoder', 'TextDecoder', 'URL', 'URLSearchParams', 'Blob', 'FormData', 'Headers', 'Request', 'Response', 'fetch',
  'setTimeout', 'setInterval', 'setImmediate', 'structuredClone', 'atob', 'btoa', 'Buffer', 'Intl'] /* crypto (getRandomValues, subtle) is there: checked live */) delete globalThis[name];

const H = {};
for (const h of ['message', 'edited_message', 'callback_query', 'my_chat_member', 'chat_member', 'chat_join_request', 'channel_post',
  'edited_channel_post', 'poll', 'poll_answer', 'message_reaction_count', 'inline_query', 'pre_checkout_query']) H[h] = (await import(`../tgcloud/handlers/${h}.js`)).default;
const bcLive = (await import('../tgcloud/endpoints/bcLive.js')).default;

const errors = [];
console.error = (...a) => errors.push(a.map((x) => (x && x.stack) || String(x)).join(' '));
console.warn = () => {};
let clock = Date.UTC(2026, 9, 30, 9, 0);
Date.now = () => clock;
const tick = (sec) => { clock += sec * 1000; };

const person = (id, first_name, language_code = 'en') => ({ id, is_bot: false, first_name, language_code });
const U = {
  owner: person(OWNER_ID, 'Kimia', 'fa'),
  ali: person(800000001, 'علی', 'fa'),
  bea: person(800000002, 'Béa', 'fr'),
  ivan: person(800000003, 'Иван', 'ru'),
  li: person(800000004, '李', 'zh-hans'),
  dan: person(800000005, 'Dan <b>', 'en'),
};
const faUsers = new Set([OWNER_ID, U.ali.id]);
const join = (u, ...chans) => { for (const c of chans) mock.state.chats.get(c).members.add(u.id); };

let seq = 1;
let msgId = 1;
function checkRtl(calls) {
  for (const c of calls) {
    if (!['sendMessage', 'editMessageText'].includes(c.method) || !c.result.ok) continue;
    const cid = Number(c.params.chat_id);
    const faChat = cid < 0 && (rawDatabase().prepare('SELECT lang FROM aegis_chats WHERE chat_id = ?').get(cid) || {}).lang === 'fa';
    if (!faUsers.has(cid) && !faChat) continue;
    if (/🌐 Choose your language/.test(c.params.text)) continue; // the picker shows every language
    for (const line of c.params.text.split('\n')) if (line) assert.equal(line[0], RLM, `Persian line without RLM: ${JSON.stringify(line)}`);
  }
}
async function run(handler, payload, { updateId = seq++, expectError = false } = {}) {
  const start = mock.state.calls.length;
  const r = await handler(payload, { update: { update_id: updateId } });
  assert.ok(r && Array.isArray(r.trace), 'no trace');
  if (!expectError) assert.equal(r.error, undefined, `handler error: ${r.error}`);
  const calls = mock.state.calls.slice(start);
  assert.deepEqual(r.trace.map((e) => e.m), calls.map((c) => c.method), 'trace differs from calls');
  checkRtl(calls);
  return Object.assign(calls, { result: r });
}
async function dm(u, text, extra = {}, opts = {}) {
  mock.state.started.add(u.id);
  const id = msgId++;
  mock.userMessage(u.id, id, { text, plain: text, kind: extra.photo ? 'photo' : 'text' });
  return run(H.message, { message_id: id, from: u, chat: { id: u.id, type: 'private' }, date: 0, ...(text !== null ? { text } : {}), ...extra }, opts);
}
async function press(u, data, msg) {
  const calls = await run(H.callback_query, { id: `cb${seq++}`, from: u, chat_instance: 'x', data, message: mock.messageObject(u.id, msg) });
  const answers = calls.filter((c) => c.method === 'answerCallbackQuery');
  assert.equal(answers.length, 1, `answered ${answers.length} times: ${data}`);
  return { calls, toast: answers[0].params.text || '', alert: !!answers[0].params.show_alert };
}
async function member(chat, from, oldStatus, newStatus) {
  return run(H.my_chat_member, { chat, from, date: 0, old_chat_member: { status: oldStatus, user: mock.bot }, new_chat_member: { status: newStatus, user: mock.bot } });
}
async function endpoint(u, input) {
  try {
    return { result: await bcLive(input, { initData: { user: u, auth_date: 1 } }) };
  } catch (e) {
    if (e && e.parameters) return { code: e.parameters.code };
    throw e;
  }
}
const sent = (calls, m = 'sendMessage') => calls.filter((c) => c.method === m);
const edits = (calls) => calls.filter((c) => c.method === 'editMessageText');
const row = (q, ...p) => rawDatabase().prepare(q).get(...p);
const rows = (q, ...p) => rawDatabase().prepare(q).all(...p);
const lastBotMessage = (chatId) => [...mock.state.messages.values()].filter((m) => m.chat === chatId && m.from.id === BOT_ID).pop();
const kb = (m) => (m.markup && m.markup.inline_keyboard ? m.markup.inline_keyboard.flat() : []);
const dataOf = (m) => kb(m).map((b) => b.callback_data || b.url || (b.web_app && 'webapp'));
const midOf = (call) => call.result.result.message_id;
function findButton(m, re) {
  const b = kb(m).find((x) => re.test(x.text) || re.test(x.callback_data || ''));
  assert.ok(b, `no button ${re} in ${JSON.stringify(kb(m).map((x) => x.text))}`);
  return b.callback_data;
}

const outcome = [];
async function scenario(name, fn) {
  try {
    await fn();
    outcome.push(true);
    console.log(`✔ ${name}`);
  } catch (err) {
    outcome.push(false);
    console.log(`✘ ${name}\n   ${String(err.stack || err).split('\n').slice(0, 8).join('\n   ')}`);
  }
}

// ---------- first contact, language, forced join ----------

await scenario('first /start: data migration seeds the 3 channels, command menus are set, the 13-language picker comes first', async () => {
  const calls = await dm(U.ali, '/start');
  assert.equal(row("SELECT value FROM aegis_kv WHERE key = 'data_version'").value, String(LATEST));
  assert.deepEqual(rows('SELECT username FROM aegis_join_channels ORDER BY position').map((r) => r.username), ['HIDE_i_SEEK', 'Nepenthw_ir', 'wangerBots']);
  /* menus first, then the descriptions: four calls per private message (an update has about 3 s on the platform) */
  const SYNC = ['setMyCommands', 'setMyDefaultAdministratorRights', 'setMyDescription', 'setMyShortDescription'];
  const syncOf = (c) => c.filter((x) => SYNC.includes(x.method));
  assert.deepEqual(syncOf(calls).map((x) => x.method), ['setMyCommands', 'setMyCommands', 'setMyCommands', 'setMyCommands']);
  const all = [...calls];
  for (let k = 0; k < 20 && (row("SELECT value FROM aegis_kv WHERE key = 'desc_rev'") || {}).value !== DESC_REV; k += 1) {
    const c = await dm(U.ali, 'hello');
    assert.ok(syncOf(c).length <= 4, `${syncOf(c).length} calls in one update`);
    all.push(...c);
  }
  assert.equal(sent(all, 'setMyCommands').length, 14, 'default + one per language');
  assert.equal(sent(all, 'setMyDefaultAdministratorRights').length, 2, 'suggested admin rights for groups and channels');
  assert.equal(syncOf(all).length, 44);
  assert.ok(all.findIndex((x) => x.method === 'setMyDescription') > all.findLastIndex((x) => x.method === 'setMyDefaultAdministratorRights'), 'menus first');
  assert.equal(row("SELECT value FROM aegis_kv WHERE key = 'cmd_rev'").value, COMMANDS_REV);
  assert.equal(mock.state.defaultRights.group.can_promote_members, true);
  assert.ok(mock.state.commands.some((c) => c.language_code === 'fa' && c.commands.some((x) => x.description === 'تغییر زبان')));
  assert.equal(sent(calls, 'getChatMember').length, 0, 'no membership check before a language is chosen');
  const [pick] = sent(calls);
  for (const s of ['زبان خود را انتخاب کنید', 'Choose your language', 'Выберите язык', '请选择语言', 'Choisissez votre langue', 'اختر لغتك', 'Tilingizni tanlang', 'Elige tu idioma',
    'Оберіть мову', 'Pilih bahasa Anda', 'Wähle deine Sprache', 'Escolha seu idioma', 'Dilini seç']) assert.ok(pick.params.text.includes(s), s);
  assert.deepEqual(pick.params.reply_markup.inline_keyboard.map((r) => r.map((b) => b.callback_data)),
    [['lg:fa', 'lg:en', 'lg:ar'], ['lg:ru', 'lg:uk', 'lg:uz'], ['lg:zh', 'lg:tr', 'lg:id'], ['lg:fr', 'lg:es', 'lg:de'], ['lg:pt']]);
  assert.ok(mock.state.commands.some((c) => c.language_code === 'de' && c.commands.some((x) => x.description === 'Sprache ändern')), 'the added languages get their own menus');
  assert.ok(mock.state.commands.some((c) => c.language_code === 'ar' && c.commands.some((x) => x.description === 'تغيير اللغة')));
  assert.equal(row('SELECT started FROM aegis_users WHERE user_id = ?', U.ali.id).started, 1);
  assert.equal(sent(await dm(U.ali, 'hello'), 'setMyCommands').length, 0, 'menus are set once');
});

await scenario('the bot\'s description and short description are set once, in English (default) and each language', async () => {
  const d = mock.state.descriptions;
  assert.equal(Object.keys(d).length, 28, 'long + short × (default + 13 languages)');
  assert.match(d['short:tr'], /13 dilde/);
  assert.match(d['long:uk'], /^Aegis береже/);
  assert.match(d['long:'], /^Aegis keeps your Telegram groups and channels safe/);
  assert.match(d['short:fa'], /^مدیریت گروه و کانال/);
  assert.ok(Object.values(d).every((x) => !/\u200F/.test(x)));
  assert.equal(row("SELECT value FROM aegis_kv WHERE key = 'desc_rev'").value, DESC_REV);
  const again = await dm(U.ali, 'hello');
  assert.equal(sent(again, 'setMyDescription').length + sent(again, 'setMyShortDescription').length, 0, 'once');
});

await scenario('choosing Persian → the join screen in Persian lists only the checkable channels (the broken one is skipped)', async () => {
  const pick = lastBotMessage(U.ali.id);
  const r = await press(U.ali, 'lg:fa', pick.message_id);
  assert.equal(r.toast, `${RLM}✅ زبان: فارسی`);
  const screen = mock.get(U.ali.id, pick.message_id);
  assert.match(screen.plain, /اول عضو کانال\u200Cهای ما شوید/);
  assert.deepEqual(dataOf(screen), ['https://t.me/HIDE_i_SEEK', 'https://t.me/Nepenthw_ir', 'jc', 'lg']);
  assert.equal(row('SELECT lang, lang_set FROM aegis_users WHERE user_id = ?', U.ali.id).lang_set, 1);
  assert.equal(row("SELECT bot_admin FROM aegis_join_channels WHERE username = 'wangerBots'").bot_admin, 0);
  assert.equal(sent(r.calls).filter((c) => c.params.chat_id === OWNER_ID).length, 0, 'the owner has not started the bot yet');
});

await scenario('the owner: picker, then the welcome with the owner panel button — exempt from forced join; warned about the broken channel once', async () => {
  const c1 = await dm(U.owner, '/start');
  assert.match(sent(c1)[0].params.text, /Choose your language/);
  const r = await press(U.owner, 'lg:fa', midOf(sent(c1)[0]));
  assert.equal(sent(r.calls, 'getChatMember').length, 0, 'the owner is never checked');
  const welcome = mock.get(OWNER_ID, midOf(sent(c1)[0]));
  assert.match(welcome.plain, /Aegis رباتِ مدیریت و امنیتِ/);
  assert.ok(dataOf(welcome).includes('op'));
  assert.ok(mock.state.commands.some((c) => c.scope.type === 'chat' && c.scope.chat_id === OWNER_ID && c.commands.some((x) => x.command === 'panel')));
  const again = await dm(U.ali, '/start');
  const warn = sent(again).filter((c) => c.params.chat_id === OWNER_ID);
  assert.equal(warn.length, 1);
  assert.match(warn[0].params.text, /Wanger Bots|wangerBots/);
  assert.equal(sent(await dm(U.ali, '/start')).filter((c) => c.params.chat_id === OWNER_ID).length, 0, 'once per interval');
});

await scenario('"✅ I joined": missing → alert with the count; joined → thanks + Persian welcome; the pass is cached briefly', async () => {
  const s = sent(await dm(U.ali, '/start'))[0];
  const r1 = await press(U.ali, 'jc', midOf(s));
  assert.ok(r1.alert);
  assert.match(r1.toast, /۲ کانال/);
  join(U.ali, -1001, -1002);
  const r2 = await press(U.ali, 'jc', midOf(s));
  assert.match(r2.toast, /ممنون/);
  const welcome = mock.get(U.ali.id, midOf(s));
  assert.match(welcome.plain, /سلام \u2068علی\u2069!/);
  const d = dataOf(welcome);
  assert.deepEqual([d[0], d[3], d[4]], ['cl', 'lg', 'hp']);
  assert.match(d[1], /^https:\/\/t\.me\/aegis_test_bot\?startgroup=aegis&admin=.*promote_members/);
  assert.match(d[2], /^https:\/\/t\.me\/aegis_test_bot\?startchannel&admin=.*post_messages/);
  const cached = await dm(U.ali, '/help');
  assert.equal(sent(cached, 'getChatMember').length, 0, 'cached pass');
  assert.match(sent(cached)[0].params.text, /راهنما/);
  const site = sent(cached)[0].params.reply_markup.inline_keyboard.flat().find((x) => x.url && x.url.includes('/about#'));
  assert.ok(site && /درباره Aegis/.test(site.text), 'help links the landing page');
  const frag = Object.fromEntries(site.url.split('#')[1].split('&').map((kv) => kv.split('=').map(decodeURIComponent)));
  assert.deepEqual([frag.bot, frag.lang], ['aegis_test_bot', 'fa']);
  assert.equal(frag.g, 'change_info+delete_messages+restrict_members+invite_users+pin_messages+promote_members');
  assert.match(frag.c, /^post_messages\+/);
  assert.ok(site.url.startsWith(APP_URL));
  tick(JOIN_CACHE_SEC + 1);
  assert.equal(sent(await dm(U.ali, '/help'), 'getChatMember').length, 3, 'checked again after the cache expires');
});

await scenario('until they join, nothing else works in private — except the language picker; the French user sees French', async () => {
  const c = await dm(U.bea, '/start');
  await press(U.bea, 'lg:fr', midOf(sent(c)[0]));
  assert.match(mock.get(U.bea.id, midOf(sent(c)[0])).plain, /Rejoignez d’abord nos canaux/);
  assert.match(sent(await dm(U.bea, '/help'))[0].params.text, /Rejoignez/, '/help is gated');
  assert.match(sent(await dm(U.bea, 'aide'))[0].params.text, /Rejoignez/, 'so is its alias');
  const gated = await press(U.bea, 'hp', midOf(sent(c)[0]));
  assert.ok(gated.alert);
  assert.match(gated.toast, /pas encore rejoint/);
  for (const word of ['/language', 'زبان', 'language', 'langue']) {
    const p = sent(await dm(U.bea, word))[0];
    assert.match(p.params.text, /Choisissez votre langue/, word);
    assert.match(p.params.text, /Actuelle : <b>Français<\/b>/);
    assert.ok(p.params.reply_markup.inline_keyboard.flat().some((b) => b.text.startsWith('✓ ') && b.callback_data === 'lg:fr'));
  }
});

await scenario('Persian and English aliases both work (help / راهنما, start / شروع), with Arabic-keyboard letters too', async () => {
  for (const w of ['راهنما', 'help', 'HELP']) assert.match(sent(await dm(U.ali, w))[0].params.text, /❓ <b>راهنما<\/b>/, w);
  for (const w of ['شروع', 'start', 'منو']) assert.match(sent(await dm(U.ali, w))[0].params.text, /سلام/, w);
  assert.match(sent(await dm(U.ali, 'زبان'))[0].params.text, /Choose your language/);
  assert.equal(sent(await dm(U.ali, 'پنل'))[0].params.text.includes('پنل مالک'), false, 'not the owner: just the main menu');
});

await scenario('the owner panel is the owner\'s only: others get the main menu or a silent answer', async () => {
  const c = await dm(U.ali, '/panel');
  assert.match(sent(c)[0].params.text, /سلام/);
  const m = midOf(sent(c)[0]);
  for (const data of ['op', 'os', 'oj', 'oj:t', 'ob', 'ob:n', 'bc:go:1', 'ox']) {
    const r = await press(U.ali, data, m);
    assert.equal(r.toast, '');
    assert.equal(r.calls.filter((x) => x.method !== 'answerCallbackQuery').length, 0, `${data} did something for a non-owner`);
  }
  for (const w of ['/panel', 'پنل', 'panel', 'پنل مدیریت']) assert.match(sent(await dm(U.owner, w))[0].params.text, /پنل مالک/, w);
});

// ---------- users and chats ----------

await scenario('blocking / unblocking the bot in private is tracked; adding the bot to groups and channels records them', async () => {
  await dm(U.ivan, '/start');
  await member({ id: U.ivan.id, type: 'private', first_name: 'Иван' }, U.ivan, 'member', 'kicked');
  assert.equal(row('SELECT blocked FROM aegis_users WHERE user_id = ?', U.ivan.id).blocked, 1);
  mock.state.started.add(U.li.id);
  await member({ id: U.li.id, type: 'private' }, U.li, 'kicked', 'member');
  assert.equal(row('SELECT started, blocked FROM aegis_users WHERE user_id = ?', U.li.id).started, 1);
  mock.addChat({ id: -2001, type: 'supergroup', title: 'Group One', count: 150 });
  mock.addChat({ id: -4001, type: 'group', title: 'Small Group', count: 12 });
  mock.addChat({ id: -3001, type: 'channel', title: 'Channel One', username: 'chan_one', count: 1000 });
  const g = await member({ id: -2001, type: 'supergroup', title: 'Group One' }, U.ali, 'left', 'member');
  assert.equal(sent(g, 'getChatMemberCount').length, 1);
  assert.equal(sent(g).filter((c) => c.params.chat_id === -2001).length, 1, 'phase 2: the warning in the group');
  assert.equal(sent(g).filter((c) => c.params.chat_id === U.ali.id).length, 1, 'phase 2: and in the adding admin\'s private chat');
  await member({ id: -4001, type: 'group', title: 'Small Group' }, U.ali, 'left', 'administrator');
  await member({ id: -3001, type: 'channel', title: 'Channel One', username: 'chan_one' }, U.dan, 'left', 'administrator');
  const g1 = row('SELECT * FROM aegis_chats WHERE chat_id = -2001');
  assert.equal(g1.active, 1);
  assert.equal(g1.member_count, 150);
  assert.equal(g1.lang, 'fa', 'the language of the admin who added it');
  assert.equal(g1.added_by, U.ali.id);
  assert.equal(row('SELECT lang FROM aegis_chats WHERE chat_id = -3001').lang, 'en');
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'chat.added' AND chat_id = -3001"));
  mock.addChat({ id: -2003, type: 'supergroup', title: 'Leaving', count: 5 });
  await member({ id: -2003, type: 'supergroup', title: 'Leaving' }, U.dan, 'left', 'member');
  await member({ id: -2003, type: 'supergroup', title: 'Leaving' }, U.dan, 'member', 'left');
  assert.equal(row('SELECT active FROM aegis_chats WHERE chat_id = -2003').active, 0);
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'chat.removed' AND chat_id = -2003"));
});

await scenario('owner stats: started / active / blocked / new today & 7 days, groups, channels, total members', async () => {
  rawDatabase().prepare('UPDATE aegis_users SET started_at = ? WHERE user_id = ?').run(Math.floor(clock / 1000) - 3 * 86400, U.bea.id);
  const c = await dm(U.owner, '/panel');
  const panel = sent(c)[0];
  assert.match(panel.params.text, /گروه\u200Cها: <b>۲<\/b> · 📢 کانال\u200Cها: <b>۱<\/b>/);
  const r = await press(U.owner, 'os', midOf(panel));
  const s = mock.get(OWNER_ID, midOf(panel)).plain;
  // started: ali, owner, bea, ivan, li = 5; blocked: ivan; active: 4; new today: 4 (bea is 3 days old); 7 days: 5
  assert.match(s, /استارت کرده\u200Cاند: ۵/);
  assert.match(s, /فعال \(پیام دریافت می\u200Cکنند\): ۴/);
  assert.match(s, /بلاک کرده\u200Cاند: ۱/);
  assert.match(s, /امروز ۴ · ۷ روز اخیر ۵/);
  assert.match(s, /گروه\u200Cها: ۲ · 📢 کانال\u200Cها: ۱/);
  assert.match(s, /مجموع اعضای این چت\u200Cها: ۱۱۶۲/);
  assert.equal(sent(r.calls, 'getChatMemberCount').length, 0, 'counts are fresh');
  tick(3601);
  mock.state.chats.get(-2001).count = 200;
  const r2 = await press(U.owner, 'os', midOf(panel));
  assert.equal(sent(r2.calls, 'getChatMemberCount').length, 3, 'stale counts are refreshed');
  assert.match(mock.get(OWNER_ID, midOf(panel)).plain, /اعضای این چت\u200Cها: ۱۲۱۲/);
});

// ---------- forced-join management ----------

let joinPanel = null;
await scenario('forced-join screen: ✅ / ⚠\uFE0F per channel, a warning when the bot is not an admin, reorder / remove / add / on-off buttons', async () => {
  const c = await dm(U.owner, '/panel');
  joinPanel = midOf(sent(c)[0]);
  const r = await press(U.owner, 'oj', joinPanel);
  assert.ok(sent(r.calls, 'getChat').length >= 3, 'admin rights refreshed');
  const m = mock.get(OWNER_ID, joinPanel);
  assert.match(m.plain, /عضویت اجباری — روشن/);
  assert.match(m.plain, /کانال\u200Cها: ۳\/۱۰/);
  assert.match(m.plain, /Aegis در ۱ کانالِ علامت\u200Cخورده با ⚠\uFE0F ادمین نیست/);
  assert.match(m.plain, /۳\. ⚠\uFE0F \u2068Wanger Bots\u2069 — @wangerBots \(ربات ادمین نیست\)/);
  assert.match(m.plain, /۱\. ✅ \u2068Hide i Seek\u2069/);
  const d = dataOf(m);
  for (const x of ['oj:a', 'oj:t', 'oj:c', 'op']) assert.ok(d.includes(x), x);
  assert.equal(d.filter((x) => /^oj:[udr]:/.test(x)).length, 9);
});

await scenario('adding channels: @username, forwarded post, private with invite link, not-admin warning, bad input, duplicates, the 10 limit', async () => {
  mock.addChat({ id: -1004, type: 'channel', username: 'newchan', title: 'New Chan' });
  mock.addChat({ id: -1005, type: 'channel', title: 'Private One' });
  mock.addChat({ id: -1006, type: 'channel', username: 'noadmin', title: 'No Admin', botAdmin: false });
  mock.addChat({ id: -1007, type: 'channel', title: 'Private No Link', botAdmin: false });
  const add = async (input) => {
    await press(U.owner, 'oj:a', joinPanel);
    assert.match(mock.get(OWNER_ID, joinPanel).plain, /افزودن کانال/);
    return dm(U.owner, input.text || null, input.extra || {});
  };
  let c = await add({ text: '@newchan' });
  assert.match(sent(c)[0].params.text, /\u2068New Chan\u2069 اضافه شد/);
  c = await add({ text: null, extra: { forward_origin: { type: 'channel', chat: { id: -1005, type: 'channel', title: 'Private One' }, message_id: 7, date: 0 } } });
  assert.equal(sent(c, 'exportChatInviteLink').length, 1);
  assert.equal(row('SELECT invite_link FROM aegis_join_channels WHERE chat_id = -1005').invite_link, 'https://t.me/+inv1005');
  c = await add({ text: 'https://t.me/noadmin' });
  assert.match(sent(c)[0].params.text, /Aegis آن\u200Cجا ادمین نیست/);
  c = await add({ text: 'hello' });
  assert.match(sent(c)[0].params.text, /این یک کانال نیست/);
  c = await dm(U.owner, '-1009999999');
  assert.match(sent(c)[0].params.text, /تلگرام این چت را پیدا نمی\u200Cکند/, 'unknown id');
  c = await dm(U.owner, '-1007');
  assert.match(sent(c)[0].params.text, /این یک کانال نیست/, 'a short id is not a channel id');
  rawDatabase().prepare('DELETE FROM aegis_states').run();
  mock.state.chats.set(-1001234567, { ...mock.state.chats.get(-1007), id: -1001234567 });
  c = await add({ text: '1234567' });
  assert.match(sent(c)[0].params.text, /خصوصی است و لینک دعوتی/);
  rawDatabase().prepare('DELETE FROM aegis_states').run();
  c = await add({ text: '@HIDE_i_SEEK' });
  assert.match(sent(c)[0].params.text, /از قبل در فهرست است/);
  assert.equal(row('SELECT count(*) AS n FROM aegis_join_channels').n, 6);
  for (let i = 0; i < 4; i += 1) {
    mock.addChat({ id: -1100 - i, type: 'channel', username: `extra_${i}x`, title: `Extra ${i}` });
    await add({ text: `@extra_${i}x` });
  }
  assert.equal(row('SELECT count(*) AS n FROM aegis_join_channels').n, MAX_JOIN_CHANNELS);
  const m = mock.get(OWNER_ID, joinPanel);
  await press(U.owner, 'oj', joinPanel);
  assert.ok(!dataOf(mock.get(OWNER_ID, joinPanel)).includes('oj:a'), 'no add button at the limit');
  const r = await press(U.owner, 'oj:a', joinPanel);
  assert.ok(r.alert);
  assert.match(r.toast, /حداکثر ۱۰ کانال/);
  assert.ok(m);
  assert.equal(rows("SELECT * FROM aegis_audit WHERE action = 'join.add'").length, 7);
});

await scenario('a new channel invalidates cached passes; users see channels in the owner\'s order; remove asks first; on/off', async () => {
  join(U.ali, -1004, -1005, -1100, -1101, -1102, -1103);
  let c = await dm(U.ali, '/start');
  assert.match(sent(c).find((x) => x.params.chat_id === U.ali.id).params.text, /سلام/, 'ali joined everything checkable');
  assert.match(sent(c).find((x) => x.params.chat_id === OWNER_ID).params.text, /No Admin/, 'the owner is warned about the new non-admin channel');
  const newId = row("SELECT id FROM aegis_join_channels WHERE username = 'newchan'").id;
  mock.state.chats.get(-1004).members.delete(U.ali.id);
  rawDatabase().prepare('UPDATE aegis_users SET join_ok_at = ? WHERE user_id = ?').run(Math.floor(clock / 1000), U.ali.id);
  const up = await press(U.owner, `oj:u:${newId}`, joinPanel);
  assert.equal(up.toast, '');
  c = await dm(U.ali, '/start');
  assert.match(sent(c)[0].params.text, /سلام/, 'reordering keeps cached passes');
  const removeId = row("SELECT id FROM aegis_join_channels WHERE username = 'extra_0x'").id;
  await press(U.owner, `oj:r:${removeId}`, joinPanel);
  assert.match(mock.get(OWNER_ID, joinPanel).plain, /از عضویت اجباری حذف شود؟/);
  assert.deepEqual(dataOf(mock.get(OWNER_ID, joinPanel)), [`oj:y:${removeId}`, 'oj']);
  await press(U.owner, `oj:y:${removeId}`, joinPanel);
  assert.match(mock.get(OWNER_ID, joinPanel).plain, /حذف شد/);
  c = await dm(U.ali, '/start');
  const screen = sent(c)[0];
  assert.match(screen.params.text, /New Chan/, 'the removal bumped the revision: ali is checked again');
  const order = rows('SELECT username FROM aegis_join_channels ORDER BY position').map((r) => r.username);
  assert.equal(order.indexOf('newchan'), 2, 'moved up one place');
  await press(U.owner, 'oj:t', joinPanel);
  assert.match(mock.get(OWNER_ID, joinPanel).plain, /خاموش/);
  c = await dm(U.ali, '/start');
  assert.equal(sent(c, 'getChatMember').length, 0);
  assert.match(sent(c)[0].params.text, /سلام/);
  await press(U.owner, 'oj:t', joinPanel);
  for (const name of ['extra_1x', 'extra_2x', 'extra_3x', 'noadmin']) {
    const id = row('SELECT id FROM aegis_join_channels WHERE username = ?', name).id;
    await press(U.owner, `oj:y:${id}`, joinPanel);
  }
  join(U.ali, -1004);
  assert.match(sent(await dm(U.ali, '/start'))[0].params.text, /سلام/);
  assert.ok(rows("SELECT * FROM aegis_audit WHERE action IN ('join.remove', 'join.move', 'join.toggle')").length >= 7);
});

// ---------- broadcasts ----------

const bulk = [];
await scenario('setup: 40 more users start the bot', async () => {
  for (let i = 1; i <= 40; i += 1) {
    const u = person(810000000 + i, `User ${i}`, i % 2 ? 'en' : 'fa');
    bulk.push(u);
    await dm(u, '/start');
  }
  assert.equal(row('SELECT count(*) AS n FROM aegis_users WHERE started = 1 AND blocked = 0').n, 44);
});

let bcPanel = null;
let bcId = null;
let photoMsg = null;
await scenario('broadcast to users, copy mode: audience → mode → photo → exact preview + confirm; link buttons with validation', async () => {
  const c = await dm(U.owner, '/panel');
  bcPanel = midOf(sent(c)[0]);
  await press(U.owner, 'ob', bcPanel);
  assert.match(mock.get(OWNER_ID, bcPanel).plain, /الان چیزی در حال ارسال نیست/);
  await press(U.owner, 'ob:n', bcPanel);
  const aud = mock.get(OWNER_ID, bcPanel);
  assert.deepEqual(kb(aud).map((b) => b.text), [`${RLM}👤 کاربران ربات (۴۳)`, `${RLM}👥 همه\u200Cی گروه\u200Cها (۲)`, `${RLM}📢 همه\u200Cی کانال\u200Cها (۱)`,
    `${RLM}💝 هدیه\u200Cدهنده\u200Cها (۰)`, `${RLM}⬅\uFE0F بازگشت`]);
  await press(U.owner, 'ob:a:u', bcPanel);
  assert.match(mock.get(OWNER_ID, bcPanel).plain, /کپی — به\u200Cعنوان پیام خود Aegis/);
  await press(U.owner, 'ob:m:u:c', bcPanel);
  assert.match(mock.get(OWNER_ID, bcPanel).plain, /پیامی را که باید برای کاربران ربات \(کپی\)/);
  const p = await dm(U.owner, null, { photo: [{ file_id: 'p1' }], caption: 'Hello all' });
  photoMsg = msgId - 1;
  const preview = sent(p, 'copyMessage');
  assert.equal(preview.length, 1);
  assert.equal(preview[0].params.chat_id, OWNER_ID);
  const card = sent(p)[0];
  bcId = Number(/#([۰-۹]+)/.exec(card.params.text)[1].replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  assert.match(card.params.text, /کاربران ربات<\/b> — ۴۳ دریافت\u200Cکننده/);
  assert.match(card.params.text, /محتوا: عکس/);
  assert.deepEqual(card.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data), [`bc:go:${bcId}`, `bc:bt:${bcId}`, `bc:no:${bcId}`]);
  await press(U.owner, `bc:bt:${bcId}`, midOf(card));
  const bad = await dm(U.owner, 'Site https://example.com');
  assert.match(sent(bad)[0].params.text, /خط ۱ به شکل/);
  const good = await dm(U.owner, 'Site - https://example.com | کانال - t.me/HIDE_i_SEEK');
  assert.deepEqual(sent(good, 'copyMessage')[0].params.reply_markup.inline_keyboard, [[{ text: 'Site', url: 'https://example.com' }, { text: 'کانال', url: 'https://t.me/HIDE_i_SEEK' }]]);
  assert.match(sent(good)[0].params.text, /دکمه\u200Cهای لینک: ۲/);
  assert.ok(dataOf(lastBotMessage(OWNER_ID)).includes(`bc:rb:${bcId}`));
  bcPanel = lastBotMessage(OWNER_ID).message_id;
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'bc.create'"));
});

await scenario('sending: first batch at once; a 429 pauses for retry_after and resumes from the same user; 403s are marked blocked', async () => {
  for (const u of bulk.slice(0, 3)) mock.state.blocked.add(u.id);
  mock.state.sendsToOthers = 0;
  mock.state.floodAfter = 10;
  mock.state.floodRetry = 3;
  const r = await press(U.owner, `bc:go:${bcId}`, bcPanel);
  assert.match(r.toast, /در حال ارسال/);
  const copies = sent(r.calls, 'copyMessage');
  assert.equal(copies.filter((x) => x.result.ok).length, 10, '10 delivered');
  assert.equal(copies.filter((x) => x.result.error_code === 403).length, 3, 'three blocked the bot');
  assert.equal(copies[copies.length - 1].result.error_code, 429, 'then a 429 stops the batch');
  assert.ok(copies.every((x) => x.params.chat_id !== OWNER_ID), 'the owner is not a recipient');
  const b = row('SELECT * FROM aegis_broadcasts WHERE id = ?', bcId);
  assert.equal(b.status, 'running');
  assert.equal(b.sent, 10);
  assert.equal(b.blocked, 3);
  assert.equal(b.wait_sec, 3);
  assert.equal(row('SELECT blocked FROM aegis_users WHERE user_id = ?', bulk[0].id).blocked, 1, 'marked inactive');
  const panel = mock.get(OWNER_ID, bcPanel).plain;
  assert.match(panel, /محدودیت سرعت تلگرام: ۳ ثانیه صبر/);
  assert.match(panel, /ارسال\u200Cشده: ۱۰ · ❌ ناموفق: ۰ · ⛔\uFE0F بلاک\u200Cکرده: ۳/);
  assert.ok(dataOf(mock.get(OWNER_ID, bcPanel)).includes('webapp'), 'live sending button');
  const early = await press(U.owner, `bc:nx:${bcId}`, bcPanel);
  assert.match(early.toast, /صبر کنید/);
  assert.equal(sent(early.calls, 'copyMessage').length, 0);
  const retried = copies[copies.length - 1].params.chat_id;
  tick(4);
  const r2 = await press(U.owner, `bc:nx:${bcId}`, bcPanel);
  const c2 = sent(r2.calls, 'copyMessage');
  assert.equal(c2[0].params.chat_id, retried, 'the throttled user is retried first');
  assert.equal(c2.length, BC_BATCH);
  assert.match(r2.toast, /دسته فرستاده شد: ۲۵ پیام/);
});

await scenario('other updates move a running broadcast forward a little; it finishes with one report; nobody gets it twice', async () => {
  tick(2);
  const side = await dm(U.ali, '/help');
  assert.equal(sent(side, 'copyMessage').length, BC_CHUNK, 'a chunk on the side of an ordinary update');
  for (let i = 0; i < 5; i += 1) {
    tick(2);
    const b = row('SELECT status FROM aegis_broadcasts WHERE id = ?', bcId);
    if (b.status !== 'running') break;
    await press(U.owner, `bc:nx:${bcId}`, bcPanel);
  }
  const b = row('SELECT * FROM aegis_broadcasts WHERE id = ?', bcId);
  assert.equal(b.status, 'done');
  assert.equal(b.total, 43);
  assert.equal(b.sent, 40);
  assert.equal(b.blocked, 3);
  assert.equal(b.failed, 0);
  const reports = mock.state.calls.filter((c) => c.method === 'sendMessage' && c.params.chat_id === OWNER_ID && /پیام همگانی #۱ تمام شد/.test(c.params.text));
  assert.equal(reports.length, 1);
  assert.match(reports[0].params.text, /ارسال\u200Cشده: <b>۴۰<\/b>/);
  assert.match(reports[0].params.text, /بلاک یا حذف کرده\u200Cاند: <b>۳<\/b>/);
  const per = new Map();
  for (const c of mock.state.calls.filter((x) => x.method === 'copyMessage' && x.params.message_id === photoMsg && x.result.ok)) per.set(c.params.chat_id, (per.get(c.params.chat_id) || 0) + 1);
  assert.equal(per.get(OWNER_ID), 2, 'the owner only got the two previews');
  per.delete(OWNER_ID);
  assert.equal(per.size, 40);
  assert.ok([...per.values()].every((n) => n === 1), 'exactly one copy each');
  const one = [...mock.state.messages.values()].find((m) => m.chat === U.ali.id && m.copyOf);
  assert.deepEqual(one.markup.inline_keyboard[0].map((x) => x.text), ['Site', 'کانال']);
  assert.match(mock.get(OWNER_ID, bcPanel).plain, /تمام شد/);
  assert.equal(rows("SELECT * FROM aegis_audit WHERE action = 'bc.done'").length, 1);
});

async function newBroadcast(aud, mode, text) {
  const c = await dm(U.owner, '/panel');
  const panel = midOf(sent(c)[0]);
  await press(U.owner, `ob:m:${aud}:${mode}`, panel);
  const m = await dm(U.owner, text);
  const card = sent(m).pop();
  const id = Number(card.params.reply_markup.inline_keyboard[0][0].callback_data.split(':')[2]);
  return { id, card: midOf(card), src: msgId - 1, calls: m };
}

await scenario('forward mode to all groups, queued behind a running broadcast; migration and removal handled', async () => {
  mock.state.chats.get(-4001).migrateTo = -1004001;
  mock.addChat({ id: -1004001, type: 'supergroup', title: 'Small Group' });
  mock.addChat({ id: -2002, type: 'supergroup', title: 'Kicked Group' });
  await member({ id: -2002, type: 'supergroup', title: 'Kicked Group' }, U.dan, 'left', 'member');
  mock.state.chats.get(-2002).kicked = true;
  const a = await newBroadcast('u', 'c', 'Update A');
  const fwd = await newBroadcast('g', 'f', 'Update B');
  assert.equal(sent(fwd.calls, 'forwardMessage').length, 1, 'forward preview');
  assert.ok(!dataOf(mock.get(OWNER_ID, fwd.card)).some((d) => /^bc:bt:/.test(d)), 'no buttons for forwards');
  assert.match(mock.get(OWNER_ID, fwd.card).plain, /به پیام فورواردی نمی\u200Cشود دکمه اضافه کرد/);
  await press(U.owner, `bc:go:${a.id}`, a.card);
  const q = await press(U.owner, `bc:go:${fwd.id}`, fwd.card);
  assert.match(q.toast, /در صف/);
  assert.equal(row('SELECT status FROM aegis_broadcasts WHERE id = ?', fwd.id).status, 'queued');
  const since = mock.state.calls.length;
  for (let i = 0; i < 4 && row('SELECT status FROM aegis_broadcasts WHERE id = ?', a.id).status === 'running'; i += 1) {
    tick(2);
    await press(U.owner, `bc:nx:${a.id}`, a.card);
  }
  assert.equal(row('SELECT status FROM aegis_broadcasts WHERE id = ?', a.id).status, 'done');
  assert.notEqual(row('SELECT status FROM aegis_broadcasts WHERE id = ?', fwd.id).status, 'queued', 'the queued one started by itself');
  for (let i = 0; i < 3 && row('SELECT status FROM aegis_broadcasts WHERE id = ?', fwd.id).status === 'running'; i += 1) {
    tick(2);
    await press(U.owner, `bc:nx:${fwd.id}`, fwd.card);
  }
  const f = mock.state.calls.slice(since).filter((x) => x.method === 'forwardMessage' && x.params.message_id === fwd.src);
  assert.deepEqual(f.map((x) => x.params.chat_id).sort(), [-1004001, -4001, -2002, -2001].sort());
  const b = row('SELECT * FROM aegis_broadcasts WHERE id = ?', fwd.id);
  assert.equal(b.status, 'done');
  assert.equal(b.sent, 2);
  assert.equal(b.blocked, 1);
  assert.equal(row('SELECT type FROM aegis_chats WHERE chat_id = -1004001').type, 'supergroup', 'the row moved to the new id');
  assert.equal(row('SELECT count(*) AS n FROM aegis_chats WHERE chat_id = -4001').n, 0);
  assert.equal(row('SELECT active FROM aegis_chats WHERE chat_id = -2002').active, 0, 'a chat that removed the bot is marked inactive');
});

await scenario('pause, resume, cancel with confirmation → a "cancelled" report; nothing sent while paused', async () => {
  const c = await newBroadcast('u', 'c', 'Update C');
  await press(U.owner, `bc:go:${c.id}`, c.card);
  await press(U.owner, `bc:ps:${c.id}`, c.card);
  assert.equal(row('SELECT status FROM aegis_broadcasts WHERE id = ?', c.id).status, 'paused');
  assert.ok(dataOf(mock.get(OWNER_ID, c.card)).includes(`bc:rs:${c.id}`));
  tick(5);
  const idle = await dm(U.ali, '/help');
  assert.equal(sent(idle, 'copyMessage').length, 0, 'paused: no side chunks');
  const nx = await press(U.owner, `bc:nx:${c.id}`, c.card);
  assert.match(nx.toast, /در حال ارسال نیست/);
  await press(U.owner, `bc:rs:${c.id}`, c.card);
  assert.equal(row('SELECT status FROM aegis_broadcasts WHERE id = ?', c.id).status, 'running');
  await press(U.owner, `bc:x:${c.id}`, c.card);
  assert.match(mock.get(OWNER_ID, c.card).plain, /لغو شود؟/);
  assert.deepEqual(dataOf(mock.get(OWNER_ID, c.card)), [`bc:xy:${c.id}`, `bc:v:${c.id}`]);
  const r = await press(U.owner, `bc:xy:${c.id}`, c.card);
  assert.equal(row('SELECT status FROM aegis_broadcasts WHERE id = ?', c.id).status, 'cancelled');
  assert.match(sent(r.calls).find((x) => /لغو شد<\/b>/.test(x.params.text)).params.text, /ارسال\u200Cشده: <b>/);
  const again = await press(U.owner, `bc:xy:${c.id}`, c.card);
  assert.equal(sent(again.calls).length, 0, 'the report is sent once');
});

await scenario('the source message deleted mid-broadcast: paused with an explanation, not burned through', async () => {
  const d = await newBroadcast('u', 'c', 'Update D');
  mock.deleteMessage(OWNER_ID, d.src);
  const r = await press(U.owner, `bc:go:${d.id}`, d.card);
  const b = row('SELECT * FROM aegis_broadcasts WHERE id = ?', d.id);
  assert.equal(b.status, 'paused');
  assert.equal(b.last_error, 'source_gone');
  assert.equal(b.sent + b.failed, 0);
  assert.ok(sent(r.calls).some((x) => /پیام اصلی از این چت پاک شده/.test(x.params.text)));
  await press(U.owner, `bc:xy:${d.id}`, d.card);
});

await scenario('resumable: a batch left locked by a dead invocation is picked up from the cursor after the lock expires', async () => {
  const e = await newBroadcast('u', 'c', 'Update E');
  await press(U.owner, `bc:go:${e.id}`, e.card);
  const before = row('SELECT * FROM aegis_broadcasts WHERE id = ?', e.id);
  rawDatabase().prepare('UPDATE aegis_broadcasts SET lock_until_ms = ? WHERE id = ?').run(clock + 30000, e.id);
  tick(2);
  const locked = await press(U.owner, `bc:nx:${e.id}`, e.card);
  assert.match(locked.toast, /یک دسته در حال ارسال است/);
  tick(31);
  const r = await press(U.owner, `bc:nx:${e.id}`, e.card);
  const first = sent(r.calls, 'copyMessage')[0].params.chat_id;
  assert.ok(first > before.cursor, 'continues after the saved cursor');
  const per = new Map();
  for (const c of mock.state.calls.filter((x) => x.method === 'copyMessage' && x.params.message_id === e.src && x.result.ok)) per.set(c.params.chat_id, (per.get(c.params.chat_id) || 0) + 1);
  assert.ok([...per.values()].every((n) => n === 1));
  await press(U.owner, `bc:xy:${e.id}`, e.card);
});

await scenario('Mini App live page: owner only; ticks send batches; labels and numbers in the owner\'s language; cancel works', async () => {
  assert.equal((await endpoint(U.ali, { action: 'status' })).code, 'OWNER_ONLY');
  const idle = (await endpoint(U.owner, { action: 'status' })).result;
  assert.equal(idle.rtl, true);
  assert.equal(idle.labels.title, 'پیام همگانی');
  assert.ok(!idle.labels.hint.includes(RLM), 'plain text for the page');
  const f = await newBroadcast('u', 'f', 'Update F');
  await press(U.owner, `bc:go:${f.id}`, f.card);
  const firstBatch = row('SELECT sent + failed + blocked AS n FROM aegis_broadcasts WHERE id = ?', f.id).n;
  assert.ok(firstBatch > 0 && firstBatch <= BC_BATCH);
  const paced = (await endpoint(U.owner, { action: 'tick' })).result;
  assert.equal(paced.sent, 0, 'paced: at most one batch per second');
  const paused = (await endpoint(U.owner, { action: 'pause' })).result;
  assert.equal(paused.bc.status, 'paused');
  assert.equal(paused.bc.statusLabel, 'متوقف');
  tick(2);
  assert.equal((await endpoint(U.owner, { action: 'tick' })).result.sent, 0, 'nothing while paused');
  assert.equal((await endpoint(U.owner, { action: 'resume' })).result.bc.status, 'running');
  const start = mock.state.calls.length;
  const t1 = (await endpoint(U.owner, { action: 'tick' })).result;
  assert.ok(t1.sent > 0);
  assert.equal(mock.state.calls.slice(start).filter((c) => c.method === 'forwardMessage').length, t1.sent);
  assert.match(t1.bc.f.sent, /^[۰-۹]+$/);
  assert.equal(t1.bc.status, 'done');
  assert.equal(t1.bc.statusLabel, 'تمام شد');
  assert.ok(mock.state.calls.slice(start).some((c) => c.method === 'sendMessage' && /پیام همگانی #[۰-۹]+ تمام شد/.test(c.params.text)), 'final report');
  const g = await newBroadcast('u', 'c', 'Update G');
  await press(U.owner, `bc:go:${g.id}`, g.card);
  const before = mock.state.calls.length;
  const x = (await endpoint(U.owner, { action: 'cancel' })).result;
  assert.equal(x.bc.status, 'cancelled');
  assert.ok(mock.state.calls.slice(before).some((c) => c.method === 'sendMessage' && /لغو شد<\/b>/.test(c.params.text)));
});

// ---------- robustness ----------

await scenario('/cancel drops a pending input; while one is pending, plain words are content but slash commands interrupt', async () => {
  const c = await dm(U.owner, '/panel');
  const panel = midOf(sent(c)[0]);
  await press(U.owner, 'ob:m:u:c', panel);
  const cancelled = await dm(U.owner, '/cancel');
  assert.match(sent(cancelled)[0].params.text, /لغو شد/);
  assert.equal(row('SELECT count(*) AS n FROM aegis_states').n, 0);
  await press(U.owner, 'ob:m:u:c', panel);
  const word = await dm(U.owner, 'help');
  assert.equal(sent(word, 'copyMessage').length, 1, '"help" became the broadcast content');
  const id = Number(sent(word).pop().params.reply_markup.inline_keyboard[0][0].callback_data.split(':')[2]);
  await press(U.owner, `bc:no:${id}`, lastBotMessage(OWNER_ID).message_id);
  assert.equal(row('SELECT status FROM aegis_broadcasts WHERE id = ?', id).status, 'cancelled');
  await press(U.owner, 'oj:a', panel);
  const slash = await dm(U.owner, '/help');
  assert.match(sent(slash)[0].params.text, /راهنما/);
  assert.equal(row('SELECT count(*) AS n FROM aegis_states').n, 0, 'the slash command ended the input');
});

await scenario('idempotent updates: a redelivered update_id does nothing; one stuck "in progress" is retried after a minute', async () => {
  const payload = { message_id: msgId++, from: U.ali, chat: { id: U.ali.id, type: 'private' }, date: 0, text: '/help' };
  const first = await run(H.message, payload, { updateId: 999001 });
  assert.ok(sent(first).length >= 1);
  const dup = await run(H.message, payload, { updateId: 999001 });
  assert.equal(dup.length, 0);
  assert.equal(dup.result.duplicate, true);
  rawDatabase().prepare('UPDATE aegis_updates SET status = 0 WHERE update_id = 999001').run();
  assert.equal((await run(H.message, payload, { updateId: 999001 })).length, 0, 'in progress elsewhere');
  tick(61);
  assert.ok(sent(await run(H.message, payload, { updateId: 999001 })).length >= 1, 'retried after a crash');
});

await scenario('a failing update is recorded (aegis_errors + JSON log) and the owner is told at most every 30 minutes', async () => {
  errors.length = 0;
  const bad = { message_id: msgId++, from: { id: 'not-a-number', first_name: 'X' }, chat: { id: 5, type: 'private' }, date: 0, text: 'hi' };
  const r1 = await run(H.message, bad, { expectError: true });
  assert.ok(r1.result.error);
  assert.equal(sent(r1).filter((c) => c.params.chat_id === OWNER_ID).length, 1);
  assert.match(sent(r1)[0].params.text, /خطای Aegis/);
  const r2 = await run(H.message, bad, { expectError: true });
  assert.equal(sent(r2).filter((c) => c.params.chat_id === OWNER_ID).length, 0);
  assert.equal(row('SELECT count(*) AS n FROM aegis_errors').n, 2);
  assert.equal(row('SELECT source FROM aegis_errors ORDER BY id DESC LIMIT 1').source, 'message');
  assert.ok(errors.some((e) => /"level":"error"/.test(e)));
  rawDatabase().prepare('DELETE FROM aegis_errors').run();
  errors.length = 0;
});

await scenario('group messages: Phase 1 only records a group → supergroup migration', async () => {
  mock.addChat({ id: -5001, type: 'group', title: 'Old' });
  await member({ id: -5001, type: 'group', title: 'Old' }, U.ali, 'left', 'member');
  const c = await run(H.message, { message_id: 1, from: U.ali, chat: { id: -5001, type: 'group', title: 'Old' }, date: 0, migrate_to_chat_id: -1005001 });
  assert.equal(c.filter((x) => !['getChatMemberCount'].includes(x.method)).length, 0);
  assert.equal(row('SELECT type FROM aegis_chats WHERE chat_id = -1005001').type, 'supergroup');
  const g = await run(H.message, { message_id: 2, from: U.ali, chat: { id: -1005001, type: 'supergroup' }, date: 0, text: '/start' });
  assert.equal(sent(g).length, 1, '/start in a group answers with the group help');
  assert.match(sent(g)[0].params.text, /Aegis در این گروه/, 'in the chat\'s language');
});

await scenario('housekeeping runs on the side of updates: old update ids and expired inputs are swept', async () => {
  rawDatabase().prepare('INSERT INTO aegis_states (user_id, kind, data, expires_at) VALUES (1, ?, ?, 1)').run('x', '{}');
  tick(3 * 86400);
  const c = await dm(U.ali, '/help');
  assert.ok(c.result.gc, 'housekeeping ran');
  assert.ok(c.result.gc.updates > 0);
  assert.equal(c.result.gc.states, 1);
  assert.equal(row('SELECT count(*) AS n FROM aegis_updates WHERE update_id = 999001').n, 0);
  assert.equal((await dm(U.ali, '/help')).result.gc, undefined, 'at most once per interval');
});

// ---------- phase 2: adding the bot, configuration & access control ----------

const FSI = '\u2068';
const PDI = '\u2069';
const n = (s) => `${FSI}${s}${PDI}`; /* a name as Aegis isolates it */
const P = {
  carol: { id: 800000010, is_bot: false, first_name: 'Carol', language_code: 'en', username: 'carol_c' },
  dave: { id: 800000011, is_bot: false, first_name: 'Dave', language_code: 'en' },
  erin: { id: 800000012, is_bot: false, first_name: 'Erin', language_code: 'en' },
  frank: { id: 800000013, is_bot: false, first_name: 'Frank', language_code: 'en', username: 'frank_u' },
  gina: { id: 800000014, is_bot: false, first_name: 'Gina', language_code: 'en' },
  hank: { id: 800000015, is_bot: false, first_name: 'Hank', language_code: 'en' },
};
const ALPHA = -1009001;
const NEWS = -1009100;
const alphaChat = { id: ALPHA, type: 'supergroup', title: 'Alpha' };
const newsChat = { id: NEWS, type: 'channel', title: 'News', username: 'news_ch' };
let alpha = null;
let news = null;
let carolPanel = null;
let davePanel = null;
let frankPanel = null;

async function onboard(u, lang) {
  const c = await dm(u, '/start');
  await press(u, `lg:${lang}`, midOf(sent(c).find((x) => x.params.chat_id === u.id)));
  join(u, -1001, -1002, -1004, -1005);
}
async function botChange(chat, from, oldStatus, newStatus, rights = {}) {
  const neu = { status: newStatus, user: mock.bot };
  if (newStatus === 'administrator') Object.assign(neu, { can_be_edited: false }, rights);
  return run(H.my_chat_member, { chat, from, date: 0, old_chat_member: { status: oldStatus, user: mock.bot }, new_chat_member: neu });
}
async function gmsg(chat, from, text, extra = {}) {
  const id = msgId++;
  mock.userMessage(chat.id, id, { text, plain: text, from: from || extra.sender_chat || { id: 0 } });
  return run(H.message, { message_id: id, from, chat, date: 0, ...(text !== null ? { text } : {}), ...extra });
}
async function adminChange(chat, from, user, before, after) {
  return run(H.chat_member, { chat, from, date: 0, old_chat_member: { user, ...before }, new_chat_member: { user, ...after } });
}
const toChat = (calls, id) => sent(calls).filter((c) => c.params.chat_id === id);
const screenOf = (u, mid) => mock.get(u.id, mid);
const labelsOf = (u, mid) => kb(screenOf(u, mid)).map((b) => b.text);

await scenario('phase 2 — added as an admin with rights missing: warning in the group (its language) and the adder\'s private chat; chat registered, admins read', async () => {
  await onboard(P.carol, 'en');
  alpha = mock.addChat({ id: ALPHA, type: 'supergroup', title: 'Alpha', count: 40,
    botRights: { can_manage_chat: true, can_change_info: true, can_delete_messages: true, can_restrict_members: true, can_invite_users: true } });
  alpha.admins.set(P.carol.id, { status: 'creator', user: P.carol });
  alpha.admins.set(P.dave.id, { status: 'administrator', user: P.dave, rights: { can_manage_chat: true, can_delete_messages: true, can_restrict_members: true }, promotedBy: P.carol.id });
  for (const u of [P.erin, P.frank, P.gina, P.hank]) {
    alpha.members.add(u.id);
    alpha.people.set(u.id, u);
  }
  const c = await botChange(alphaChat, P.carol, 'left', 'administrator', alpha.botRights);
  const [w] = toChat(c, ALPHA);
  assert.ok(w, 'warning in the group');
  assert.match(w.params.text, new RegExp(`Aegis has been added to ${n('Alpha')}`));
  assert.match(w.params.text, /only the admins it appointed itself/);
  assert.match(w.params.text, /<b>through Aegis's panel<\/b>/);
  for (const ok of ['Delete messages', 'Restrict members', 'Ban members', 'Invite users via link']) assert.match(w.params.text, new RegExp(`✅ ${ok}`));
  assert.match(w.params.text, /❌ Pin messages/);
  assert.match(w.params.text, /❌ Add new admins/);
  assert.match(w.params.text, /Missing: 2/);
  assert.match(w.params.text, /Admins not appointed through Aegis \(1\)/);
  assert.match(w.params.text, new RegExp(`• ${n('Dave')}`));
  const urls = w.params.reply_markup.inline_keyboard.flat().map((b) => b.url);
  assert.equal(urls[0], `https://t.me/aegis_test_bot?start=c_${ALPHA}`);
  assert.match(urls[1], /\?startgroup=aegis&admin=.*pin_messages\+promote_members$/);
  const [pm] = toChat(c, P.carol.id);
  assert.ok(pm, 'warning in the adder\'s private chat');
  assert.equal(pm.params.reply_markup.inline_keyboard[0][0].callback_data, `g:${ALPHA}`);
  const ch = row('SELECT * FROM aegis_chats WHERE chat_id = ?', ALPHA);
  assert.equal(ch.registered, 1);
  assert.equal(ch.missing, '["pin","promote"]');
  assert.equal(ch.lang, 'en');
  assert.equal(ch.added_by, P.carol.id);
  const cached = rows('SELECT user_id, status, via_aegis FROM aegis_chat_admins WHERE chat_id = ? ORDER BY user_id', ALPHA);
  assert.deepEqual(cached.map((r) => [r.user_id, r.status, r.via_aegis]), [[P.carol.id, 'creator', 0], [P.dave.id, 'administrator', 0], [BOT_ID, 'administrator', 0]]);
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'chat.registered' AND chat_id = ?", ALPHA));
});

await scenario('phase 2 — a basic group added as a plain member by a Persian admin; a channel: private message only', async () => {
  const basic = mock.addChat({ id: -4002, type: 'group', title: 'Basic', botAdmin: false });
  basic.admins.set(U.ali.id, { status: 'creator', user: U.ali });
  const c = await botChange({ id: -4002, type: 'group', title: 'Basic' }, U.ali, 'left', 'member');
  const [w] = toChat(c, -4002);
  assert.match(w.params.text, new RegExp(`Aegis به ${n('Basic')} اضافه شد`));
  assert.equal((w.params.text.match(/❌/g) || []).length, 6, 'every required right is missing');
  assert.match(w.params.text, /گروه ساده/);
  assert.match(toChat(c, U.ali.id)[0].params.text, /گروه ساده/);
  news = mock.addChat({ id: NEWS, type: 'channel', title: 'News', username: 'news_ch', botRights: { can_manage_chat: true, can_change_info: true, can_post_messages: true,
    can_edit_messages: true, can_delete_messages: true, can_invite_users: true, can_restrict_members: true, can_promote_members: true } });
  news.admins.set(P.carol.id, { status: 'creator', user: P.carol });
  const ch = await botChange(newsChat, P.carol, 'left', 'administrator', news.botRights);
  assert.equal(toChat(ch, NEWS).length, 0, 'nothing is posted in a channel');
  assert.equal(toChat(ch, P.carol.id).length, 1);
  assert.match(toChat(ch, P.carol.id)[0].params.text, /All required permissions are granted/);
});

await scenario('phase 2 — the bot\'s rights change: a notice in the group and to whoever changed them; the same rights again say nothing', async () => {
  alpha.botRights = { ...alpha.botRights, can_pin_messages: true, can_promote_members: true };
  const c = await botChange(alphaChat, P.carol, 'administrator', 'administrator', alpha.botRights);
  assert.match(toChat(c, ALPHA)[0].params.text, /everything required is granted/);
  assert.equal(toChat(c, P.carol.id).length, 1);
  assert.equal(row('SELECT missing FROM aegis_chats WHERE chat_id = ?', ALPHA).missing, '[]');
  assert.equal(sent(await botChange(alphaChat, P.carol, 'administrator', 'administrator', alpha.botRights)).length, 0);
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'chat.rights' AND chat_id = ?", ALPHA));
});

await scenario('phase 2 — «پیکربندی» / config in the group: admins get a link to the private panel, members a short answer (at most one every 20 s)', async () => {
  tick(30);
  const fm = sent(await gmsg(alphaChat, P.frank, 'پیکربندی'));
  assert.equal(fm.length, 1, 'an ordinary member gets a short answer');
  assert.match(fm[0].params.text, /Aegis’s panel is for this group’s admins/);
  assert.equal(fm[0].params.reply_markup, undefined, 'no panel link for a member');
  assert.equal(sent(await gmsg(alphaChat, P.frank, 'panel')).length, 0, 'not again within 20 s');
  const d = await gmsg(alphaChat, P.dave, 'config');
  const [r] = sent(d);
  assert.match(r.params.text, new RegExp(`${n('Dave')}, Aegis's settings for this chat open in a private chat`));
  assert.equal(r.params.reply_markup.inline_keyboard[0][0].url, `https://t.me/aegis_test_bot?start=c_${ALPHA}`);
  assert.ok(r.params.reply_parameters, 'a reply to the command');
  assert.equal(sent(await gmsg(alphaChat, P.carol, '/config@other_bot')).length, 0, 'another bot\'s command');
  assert.equal(sent(await gmsg(alphaChat, P.carol, '/config@aegis_test_bot')).length, 1);
  assert.equal(sent(await gmsg(alphaChat, P.carol, 'تنظیمات')).length, 1, 'the other Persian alias');
  const anon = await gmsg(alphaChat, { id: 1087968824, is_bot: true, first_name: 'Group', username: 'GroupAnonymousBot' }, 'config',
    { sender_chat: { id: ALPHA, type: 'supergroup', title: 'Alpha' } });
  assert.match(sent(anon)[0].params.text, /posting anonymously/);
  assert.equal(sent(await gmsg(alphaChat, P.frank, 'hello everyone')).length, 0, 'ordinary chat: nothing');
});

await scenario('groups answer «راهنما» / help and «پنل» / panel: the help for everyone (and the admin part with a panel link for admins), the panel link for admins', async () => {
  tick(30);
  const mh = sent(await gmsg(alphaChat, P.frank, 'help'));
  assert.equal(mh.length, 1);
  assert.match(mh[0].params.text, /^🛡 <b>Aegis in this group<\/b>\n\n<b>Everyone<\/b>\n\/rules/);
  assert.doesNotMatch(mh[0].params.text, /<b>Admins<\/b>/, 'members see their part only');
  assert.deepEqual(mh[0].params.reply_markup.inline_keyboard[0].map((b) => b.url), ['https://t.me/aegis_test_bot?start=help']);
  assert.ok(mh[0].params.reply_parameters, 'a reply to the request');
  assert.equal(sent(await gmsg(alphaChat, P.dave, '/help')).length, 0, 'at most one help every 20 s in a chat');
  tick(21);
  const ah = sent(await gmsg(alphaChat, P.dave, '/help@aegis_test_bot'));
  assert.match(ah[0].params.text, /<b>Admins<\/b> \(as a reply/);
  assert.deepEqual(ah[0].params.reply_markup.inline_keyboard[0].map((b) => b.url), ['https://t.me/aegis_test_bot?start=help', `https://t.me/aegis_test_bot?start=c_${ALPHA}`]);
  assert.equal(sent(await gmsg(alphaChat, P.dave, '/help@other_bot')).length, 0, 'another bot\'s help');
  const ap = sent(await gmsg(alphaChat, P.dave, 'پنل'));
  assert.equal(ap.length, 1);
  assert.equal(ap[0].params.reply_markup.inline_keyboard[0][0].url, `https://t.me/aegis_test_bot?start=c_${ALPHA}`, '«پنل» gives an admin the panel link');
  assert.equal(sent(await gmsg(alphaChat, P.dave, 'منو')).length, 0, '«منو» (an everyday word) is not /start in a group');
  /* the «Full help» button opens the help in private */
  const pm = await dm(P.carol, '/start help');
  assert.match(toChat(pm, P.carol.id).pop().params.text, /^❓ <b>Help<\/b>/);
});

await scenario('⚡ the quick panel in a group: opened by an admin with Settings access, only the opener can switch, settings/locks/emergency lock change through the usual paths, closes itself after 5 idle minutes', async () => {
  tick(30);
  const asked = sent(await gmsg(alphaChat, P.carol, 'پنل'))[0];
  const amid = asked.result.result.message_id;
  assert.deepEqual(asked.params.reply_markup.inline_keyboard.map((r) => r.map((b) => b.url || b.callback_data)), [[`https://t.me/aegis_test_bot?start=c_${ALPHA}`], ['qp:0:o']]);
  assert.equal((await gpress(P.frank, ALPHA, 'qp:0:o', amid)).toast, 'You need Settings access to Aegis in this chat.');
  const open = await gpress(P.carol, ALPHA, 'qp:0:o', amid);
  const ed = edits(open.calls)[0];
  assert.match(ed.params.text, /^⚡ <b>Quick panel — ⁨Alpha⁩<\/b>\nOpened by ⁨Carol⁩: only they can use these switches\./);
  const qp = (code) => `qp:${P.carol.id}:t:${code}`;
  const labels = () => kb(mock.get(ALPHA, amid)).map((b) => b.text);
  assert.deepEqual(kb(mock.get(ALPHA, amid)).map((b) => b.callback_data || 'url'),
    [qp('f'), qp('m'), qp('w'), qp('j'), qp('k'), qp('n'), qp('e'), qp('p'), qp('q'), qp('r'), 'url', `qp:${P.carol.id}:x`]);
  assert.ok(labels().includes('✅ 🎮 Fun') && labels().includes('❌ 🔗 Link lock') && labels().includes('❌ 🚨 Emergency lock'), labels().join(' | '));
  /* only the opener */
  assert.equal((await gpress(P.dave, ALPHA, qp('f'), amid)).toast, 'Only ⁨Carol⁩, who opened this panel, can use it. Send «پنل» / panel to open your own.');
  /* a setting, a lock, the emergency lock (and back) */
  assert.equal((await gpress(P.carol, ALPHA, qp('f'), amid)).toast, '🎮 Fun: OFF');
  assert.equal(row("SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = 'fun_on'", ALPHA).value, '0');
  assert.ok(labels().includes('❌ 🎮 Fun'));
  assert.ok(row("SELECT id FROM aegis_audit WHERE chat_id = ? AND action = 'settings.set' AND target = 'fun_on' AND actor_id = ?", ALPHA, P.carol.id), 'logged like a panel change');
  assert.equal((await gpress(P.carol, ALPHA, qp('j'), amid)).toast, '🧹 Remove join/leave messages: ON');
  assert.deepEqual(['del_join', 'del_leave'].map((k) => row('SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = ?', ALPHA, k).value), ['1', '1']);
  assert.equal((await gpress(P.carol, ALPHA, qp('k'), amid)).toast, '🔗 Link lock: ON');
  assert.equal(row("SELECT enabled FROM aegis_locks WHERE chat_id = ? AND code = 'link'", ALPHA).enabled, 1);
  const em = await gpress(P.carol, ALPHA, qp('e'), amid);
  assert.equal(em.toast, '🚨 Emergency lock: ON');
  assert.equal(sent(em.calls, 'setChatPermissions')[0].params.permissions.can_send_messages, false);
  assert.ok(toChat(em.calls, ALPHA).some((x) => x.params.reply_markup && /ld:\d+:end/.test(JSON.stringify(x.params.reply_markup))), 'announced with «end now»');
  const off = await gpress(P.carol, ALPHA, qp('e'), amid);
  assert.equal(off.toast, '🚨 Emergency lock: OFF');
  assert.equal(sent(off.calls, 'setChatPermissions')[0].params.permissions.can_send_messages, true, 'permissions back');
  /* 5 idle minutes: it deletes itself */
  const del = row("SELECT del_at FROM aegis_msg_log WHERE chat_id = ? AND msg_id = ? AND kind = 'aegis'", ALPHA, amid);
  const nowHere = Math.floor(clock / 1000);
  assert.ok(Number(del.del_at) > nowHere + 290 && Number(del.del_at) <= nowHere + 300, String(del.del_at - nowHere));
  tick(301);
  const later = await gmsg(alphaChat, P.frank, 'hi');
  assert.ok(sent(later, 'deleteMessages').some((x) => x.params.chat_id === ALPHA && x.params.message_ids.includes(amid)), 'deleted after 5 idle minutes');
  /* a new one, closed with ✖️ */
  tick(30);
  const again = sent(await gmsg(alphaChat, P.carol, 'panel'))[0].result.result.message_id;
  await gpress(P.carol, ALPHA, 'qp:0:o', again);
  const closed = await gpress(P.carol, ALPHA, `qp:${P.carol.id}:x`, again);
  assert.ok(sent(closed.calls, 'deleteMessage').some((x) => x.params.message_id === again));
  /* back as it was */
  for (const k of ['fun_on', 'del_join', 'del_leave']) rawDatabase().prepare('DELETE FROM aegis_chat_settings WHERE chat_id = ? AND key = ?').run(ALPHA, k);
  rawDatabase().prepare("DELETE FROM aegis_locks WHERE chat_id = ? AND code = 'link'").run(ALPHA);
});

await scenario('phase 2 — «پیکربندی» in private: the chats where the user is an allowed admin', async () => {
  const c = await dm(P.carol, 'پیکربندی');
  const m = sent(c)[0];
  assert.match(m.params.text, /Your chats/);
  const btns = m.params.reply_markup.inline_keyboard.flat();
  assert.ok(btns.some((b) => b.callback_data === `g:${ALPHA}` && /👥 Alpha · Owner/.test(b.text)));
  assert.ok(btns.some((b) => b.callback_data === `g:${NEWS}` && /📢 News · Owner/.test(b.text)));
  await onboard(P.frank, 'en');
  assert.match(sent(await dm(P.frank, '/config'))[0].params.text, /No chats yet/);
});

await scenario('phase 2 — the group\'s «open panel» link survives the language picker and the join screen (configuration flow is gated by forced join)', async () => {
  const c = await dm(P.dave, `/start c_${ALPHA}`);
  assert.match(sent(c)[0].params.text, /Choose your language/);
  assert.equal(row('SELECT kind FROM aegis_states WHERE user_id = ?', P.dave.id).kind, 'resume');
  davePanel = midOf(sent(c)[0]);
  await press(P.dave, 'lg:en', davePanel);
  assert.match(screenOf(P.dave, davePanel).plain, /Join our channels first/);
  join(P.dave, -1001, -1002, -1004, -1005);
  await press(P.dave, 'jc', davePanel);
  const panel = screenOf(P.dave, davePanel).plain;
  assert.match(panel, new RegExp(`⚙\uFE0F ${n('Alpha')} · group`));
  assert.match(panel, /Your access: View/);
  assert.equal(row('SELECT count(*) AS n FROM aegis_states WHERE user_id = ?', P.dave.id).n, 0);
});

await scenario('phase 2 — the panel: level, rights, outside admins, sections; permissions screen', async () => {
  const c = await dm(P.carol, '/config');
  carolPanel = midOf(sent(c)[0]);
  await press(P.carol, `g:${ALPHA}`, carolPanel);
  const root = screenOf(P.carol, carolPanel);
  assert.match(root.plain, /Your access: Owner/);
  assert.match(root.plain, /Aegis has every permission it needs/);
  assert.match(root.plain, /Admins not appointed through Aegis: 1/);
  const s = (x) => `g:${ALPHA}:${x}`;
  const tipData = dataOf(root).slice(-2);
  assert.deepEqual(dataOf(root).slice(0, -2), [s('K'), s('S'), s('L'), s('P'), s('W'), s('B'), s('F'), s('U'), s('V'), s('T'), s('nt'), s('wz'), s('st'), s('pt'), s('ct'), s('pl'), s('qa'), s('ap'), s('fn'), s('md'), s('O'), s('p'), s('a'), s('l'), s('g'), s('r'), s('h'), s('x'), 'cl']);
  /* 💡 a «did you know» tip under the panel: the next one, then hidden (❓ Help shows them again) */
  assert.match(tipData[0], new RegExp(`^g:${ALPHA}:tp:\\d+$`));
  assert.equal(tipData[1], s('tp:h'));
  assert.match(root.plain, /💡 Did you know\? \S/);
  const tipText = root.plain.split('Did you know?')[1];
  await press(P.carol, tipData[0], carolPanel);
  const next = screenOf(P.carol, carolPanel);
  assert.notEqual(next.plain.split('Did you know?')[1], tipText, 'another tip');
  assert.equal(dataOf(next).at(-2), s(`tp:${(Number(tipData[0].split(':').pop()) % 16) + 1}`));
  await press(P.carol, s('tp:h'), carolPanel);
  const hidden = screenOf(P.carol, carolPanel);
  assert.match(hidden.plain, /^🙈 Tips are hidden\. ❓ Help can show them again\./);
  assert.ok(!/Did you know/.test(hidden.plain) && !dataOf(hidden).some((d) => d.includes(':tp:')), 'no tip, no tip buttons');
  assert.equal(row('SELECT tips FROM aegis_users WHERE user_id = ?', P.carol.id).tips, 0);
  await press(P.carol, 'hp', carolPanel);
  assert.ok(dataOf(screenOf(P.carol, carolPanel)).includes('tp:on'), '❓ Help offers the tips again');
  await press(P.carol, 'tp:on', carolPanel);
  assert.match(screenOf(P.carol, carolPanel).plain, /^💡 Tips are back in your chats' panels\./);
  assert.ok(!dataOf(screenOf(P.carol, carolPanel)).includes('tp:on'));
  assert.equal(row('SELECT tips FROM aegis_users WHERE user_id = ?', P.carol.id).tips, 1);
  await press(P.carol, `g:${ALPHA}`, carolPanel);
  assert.match(screenOf(P.carol, carolPanel).plain, /💡 Did you know\?/);
  await press(P.carol, s('p'), carolPanel);
  const perms = screenOf(P.carol, carolPanel).plain;
  assert.equal((perms.match(/✅/g) || []).length, 7);
  assert.match(perms, /Nothing is missing/);
});

await scenario('📝 notes and filters: admins save (text with buttons and placeholders, or a replied photo), everyone gets #name, /get, /name; filters reply to a word or a "phrase"; members can\'t change them; the panel section', async () => {
  tick(30);
  const say = async (u, text, extra) => toChat(await gmsg(alphaChat, u, text, extra), ALPHA);
  /* a member can't save; an admin can */
  assert.match((await say(P.frank, '/save info Be nice'))[0].params.text, /Only admins with Settings access/);
  assert.equal((await say(P.frank, 'save note info Be nice')).length, 0, 'a member\'s plain words are just a message');
  assert.match((await say(P.frank, '/rules'))[0].params.text, /rules/i, '/rules stays the group\'s rules command');
  const saved = await say(P.carol, '/save info Hello {name}, be nice in {group}!\n---\nOur site - https://example.com | FAQ - https://example.com/faq');
  assert.match(saved[0].params.text, /Note <b>#info<\/b> saved/);
  const row1 = row("SELECT * FROM aegis_notes WHERE chat_id = ? AND name = 'info'", ALPHA);
  assert.deepEqual(JSON.parse(row1.content).b, [[{ text: 'Our site', url: 'https://example.com' }, { text: 'FAQ', url: 'https://example.com/faq' }]]);
  /* everyone gets it: #name (placeholders filled, buttons), /get name, /name */
  const got = (await say(P.frank, '#info'))[0];
  assert.equal(got.params.text, 'Hello ⁨Frank⁩, be nice in Alpha!'.replace('⁨Frank⁩', 'Frank'));
  assert.equal(got.params.parse_mode, 'HTML');
  assert.equal(got.params.reply_markup.inline_keyboard[0].length, 2);
  assert.ok(got.params.reply_parameters, 'a reply to the one who asked');
  assert.match((await say(P.frank, '/get info'))[0].params.text, /^Hello Frank/);
  assert.match((await say(P.frank, '/info'))[0].params.text, /^Hello Frank/, 'a custom command');
  assert.equal((await say(P.frank, '/nothinghere')).length, 0);
  /* a replied photo as a note (Persian name) */
  const ph = msgId;
  mock.userMessage(ALPHA, ph, { from: P.carol, kind: 'photo' });
  msgId += 1;
  await say(P.carol, '/save منو', { reply_to_message: { message_id: ph, from: P.carol, chat: alphaChat, date: 0, photo: [{ file_id: 'menu-photo', file_unique_id: 'mp', width: 10, height: 10 }], caption: 'Today\'s menu' } });
  const menu = await gmsg(alphaChat, P.frank, '#منو');
  const sp = sent(menu, 'sendPhoto')[0];
  assert.deepEqual([sp.params.photo, sp.params.caption], ['menu-photo', 'Today\'s menu']);
  assert.match((await say(P.frank, '/notes'))[0].params.text, /#info[^]*#منو|#منو[^]*#info/);
  /* filters: a word, a "phrase"; members can't add */
  await say(P.carol, '/filter price Prices are in the pinned message.');
  await say(P.carol, '/filter "opening hours" We are open 9–17.');
  assert.match((await say(P.frank, 'What is the PRICE, please?'))[0].params.text, /^Prices are in the pinned message\./);
  tick(4);
  assert.match((await say(P.frank, 'opening hours?'))[0].params.text, /^We are open 9–17\./);
  tick(4);
  assert.equal((await say(P.frank, 'priceless')).length, 0, 'whole words only');
  assert.match((await say(P.frank, '/filters'))[0].params.text, /«opening hours» · «price»/);
  assert.match((await say(P.frank, '/filter spam x'))[0].params.text, /Only admins/);
  assert.match((await say(P.carol, '/stop price'))[0].params.text, /Filter «price» removed/);
  tick(4);
  assert.equal((await say(P.frank, 'price?')).length, 0);
  /* the panel section: counts, switches, delete buttons */
  const pmid = carolPanel;
  await press(P.carol, `g:${ALPHA}`, pmid);
  assert.ok(dataOf(screenOf(P.carol, pmid)).includes(`g:${ALPHA}:nt`));
  await press(P.carol, `g:${ALPHA}:nt`, pmid);
  assert.match(screenOf(P.carol, pmid).plain, /Notes: 2 · Filters: 1/);
  await press(P.carol, `g:${ALPHA}:nt:s:filters_on`, pmid);
  assert.equal(row("SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = 'filters_on'", ALPHA).value, '0');
  tick(4);
  assert.equal((await say(P.frank, 'opening hours')).length, 0, 'filters off');
  await press(P.carol, `g:${ALPHA}:nt:xn:0`, pmid);
  assert.match(screenOf(P.carol, pmid).plain, /Notes: 1 · Filters: 1/);
  assert.ok(row("SELECT id FROM aegis_audit WHERE chat_id = ? AND action = 'notes.clear'", ALPHA));
  /* back as it was */
  rawDatabase().prepare('DELETE FROM aegis_notes WHERE chat_id = ?').run(ALPHA);
  rawDatabase().prepare('DELETE FROM aegis_filters WHERE chat_id = ?').run(ALPHA);
  rawDatabase().prepare("DELETE FROM aegis_chat_settings WHERE chat_id = ? AND key = 'filters_on'").run(ALPHA);
});

await scenario('🧙 the setup wizard: what the group is for, how strict, a summary, «Apply» sets security modules, locks and settings through the logged paths', async () => {
  const cp2 = (d) => press(P.carol, d, carolPanel);
  await cp2(`g:${ALPHA}:wz`);
  assert.match(screenOf(P.carol, carolPanel).plain, /🧙 Setup wizard — ⁨Alpha⁩\n\nWhat is this group for\?/);
  assert.deepEqual(dataOf(screenOf(P.carol, carolPanel)), ['chat', 'study', 'shop', 'news'].map((x) => `g:${ALPHA}:wz:${x}`).concat(`g:${ALPHA}:cp`, `g:${ALPHA}`));
  await cp2(`g:${ALPHA}:wz:shop`);
  assert.match(screenOf(P.carol, carolPanel).plain, /Group: 🛍 Shop \/ business\n\nHow strict should Aegis be\?/);
  await cp2(`g:${ALPHA}:wz:shop:balanced`);
  const sum = screenOf(P.carol, carolPanel).plain;
  assert.match(sum, /🛍 Shop \/ business · 🟡 Balanced — recommended — this is what changes:/);
  assert.match(sum, /Anti-flood \(5 in 5 s → mute 10 min\)[^]*Notes and filters on/);
  assert.equal(row('SELECT count(*) AS n FROM aegis_guards WHERE chat_id = ?', ALPHA).n, 0, 'nothing changes before «Apply»');
  const done = await cp2(`g:${ALPHA}:wz:shop:balanced:ok`);
  assert.equal(done.toast, '✅ Applied');
  const guard = (code) => JSON.parse((row('SELECT config FROM aegis_guards WHERE chat_id = ? AND code = ?', ALPHA, code) || { config: '{"on":0}' }).config);
  assert.deepEqual([guard('flood').on, guard('flood').n, guard('flood').t], [1, 5, 5]);
  assert.deepEqual([guard('antilink').on, guard('antilink').sc], [1, 'all'], 'a shop: only admins post links');
  assert.deepEqual([guard('captcha').on, guard('captcha').mode], [1, 'button']);
  assert.equal(guard('quarantine').on, 0, 'off (unchanged default)');
  assert.deepEqual(['invite', 'masked'].map((c) => row('SELECT enabled FROM aegis_locks WHERE chat_id = ? AND code = ?', ALPHA, c).enabled), [1, 1]);
  const set = (k) => (row('SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = ?', ALPHA, k) || {}).value;
  assert.deepEqual(['fun_on', 'del_join', 'bot_kick'].map(set), ['0', '1', '1']);
  assert.ok(['notes_on', 'filters_on'].every((k) => set(k) !== '0'), 'notes and filters on (their default)');
  assert.ok(row("SELECT id FROM aegis_audit WHERE chat_id = ? AND action = 'chat.preset' AND actor_id = ?", ALPHA, P.carol.id));
  assert.ok(row("SELECT count(*) AS n FROM aegis_audit WHERE chat_id = ? AND action = 'guard.set'", ALPHA).n >= 7, 'every module change logged');
  /* back as it was (the later scenarios expect Alpha's defaults) */
  rawDatabase().prepare('DELETE FROM aegis_guards WHERE chat_id = ?').run(ALPHA);
  rawDatabase().prepare("DELETE FROM aegis_locks WHERE chat_id = ? AND code IN ('invite', 'masked')").run(ALPHA);
  for (const k of ['notes_on', 'filters_on', 'fun_on', 'del_join', 'del_leave', 'bot_kick', 'reports', 'welcome_on']) rawDatabase().prepare('DELETE FROM aegis_chat_settings WHERE chat_id = ? AND key = ?').run(ALPHA, k);
});

await scenario('phase 2 — appointing an admin through Aegis: pick (shared user), rights editor, locked rights, confirm, promoteChatMember, logged', async () => {
  await press(P.carol, `g:${ALPHA}:a`, carolPanel);
  const list = screenOf(P.carol, carolPanel);
  assert.match(list.plain, new RegExp(`👑 ${n('Carol')} — owner`));
  assert.match(list.plain, new RegExp(`⚠\uFE0F ${n('Dave')} — not through Aegis · View`));
  assert.deepEqual(dataOf(list), [`g:${ALPHA}:a:i:${P.dave.id}`, `g:${ALPHA}:a:n`, `g:${ALPHA}`]);
  const ask = await press(P.carol, `g:${ALPHA}:a:n`, carolPanel);
  assert.deepEqual(sent(ask.calls)[0].params.reply_markup.keyboard[0][0].request_users, { request_id: 1, max_quantity: 1 });
  assert.equal(row('SELECT kind FROM aegis_states WHERE user_id = ?', P.carol.id).kind, 'adm_pick');
  const sel = await dm(P.carol, null, { users_shared: { request_id: 1, users: [{ user_id: P.erin.id }] } });
  const [picked, editorMsg] = sent(sel);
  assert.match(picked.params.text, new RegExp(`Selected: ${n('Erin')}`));
  assert.deepEqual(picked.params.reply_markup, { remove_keyboard: true });
  const ed = midOf(editorMsg);
  const t = (i) => `g:${ALPHA}:a:t:${P.erin.id}:${i}`;
  assert.deepEqual(labelsOf(P.carol, ed).slice(0, 7), ['▫\uFE0F Change info', '✅ Delete messages', '✅ Ban and restrict users', '✅ Invite users', '✅ Pin messages',
    '🔒 Manage video chats', '▫\uFE0F Add new admins']);
  await press(P.carol, t(6), ed);
  assert.equal(labelsOf(P.carol, ed)[6], '✅ Add new admins');
  assert.match(screenOf(P.carol, ed).plain, /lets them appoint admins themselves/);
  await press(P.carol, t(6), ed);
  const locked = await press(P.carol, t(5), ed);
  assert.ok(locked.alert);
  assert.match(locked.toast, /can't be given/);
  await press(P.carol, `g:${ALPHA}:a:s:${P.erin.id}`, ed);
  const confirm = screenOf(P.carol, ed).plain;
  assert.match(confirm, new RegExp(`Appoint ${n('Erin')} as an admin of ${n('Alpha')} with these rights\\?`));
  assert.match(confirm, /• Delete messages\n• Ban and restrict users\n• Invite users\n• Pin messages/);
  const done = await press(P.carol, `g:${ALPHA}:a:y:${P.erin.id}`, ed);
  const [promo] = sent(done.calls, 'promoteChatMember');
  assert.deepEqual(promo.params, { chat_id: ALPHA, user_id: P.erin.id, is_anonymous: false, can_change_info: false, can_delete_messages: true, can_restrict_members: true,
    can_invite_users: true, can_pin_messages: true, can_manage_video_chats: false, can_promote_members: false, can_manage_chat: true });
  assert.equal(alpha.admins.get(P.erin.id).promotedBy, BOT_ID);
  const after = screenOf(P.carol, ed).plain;
  assert.match(after, new RegExp(`${n('Erin')} is now an admin — appointed through Aegis`));
  assert.match(after, new RegExp(`✅ ${n('Erin')} — appointed through Aegis · View`));
  assert.equal(row('SELECT kind, actor_id FROM aegis_promotions WHERE chat_id = ? AND user_id = ?', ALPHA, P.erin.id).actor_id, P.carol.id);
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'admin.promote' AND target = ?", String(P.erin.id)));
  assert.equal(row('SELECT via_aegis FROM aegis_chat_admins WHERE chat_id = ? AND user_id = ?', ALPHA, P.erin.id).via_aegis, 1);
  assert.equal(row('SELECT count(*) AS n FROM aegis_states WHERE user_id = ?', P.carol.id).n, 0);
});

await scenario('phase 2 — picking the member: bad input, unknown @username, hidden forward, non-member, outside admin; @username, numeric id', async () => {
  await press(P.carol, `g:${ALPHA}:a:n`, carolPanel);
  assert.match(sent(await dm(P.carol, 'hello'))[0].params.text, /Choose a user with the button/);
  assert.match(sent(await dm(P.carol, '@nobody_here'))[0].params.text, /look people up by @username/);
  assert.match(sent(await dm(P.carol, null, { forward_origin: { type: 'hidden_user', sender_user_name: 'Ghost', date: 0 } }))[0].params.text, /privacy settings hide/);
  assert.match(sent(await dm(P.carol, '800000099'))[0].params.text, /isn't a member of this chat/);
  assert.match(sent(await dm(P.carol, null, { forward_origin: { type: 'user', sender_user: P.dave, date: 0 } }))[0].params.text, /appointed outside Aegis/);
  const appoint = async (input, toggles) => {
    const m = await dm(P.carol, input);
    const [, editorMsg] = sent(m);
    assert.ok(editorMsg, `no editor for ${input}`);
    const ed = midOf(editorMsg);
    const target = Number(/:a:t:(\d+):/.exec(kb(screenOf(P.carol, ed))[0].callback_data)[1]);
    for (const i of toggles) await press(P.carol, `g:${ALPHA}:a:t:${target}:${i}`, ed);
    await press(P.carol, `g:${ALPHA}:a:s:${target}`, ed);
    await press(P.carol, `g:${ALPHA}:a:y:${target}`, ed);
    return target;
  };
  assert.equal(await appoint('@frank_u', [0, 1, 2, 3, 4, 6]), P.frank.id, 'a known @username');
  assert.deepEqual(alpha.admins.get(P.frank.id).rights, { can_manage_chat: true, can_change_info: true, can_promote_members: true });
  await press(P.carol, `g:${ALPHA}:a:n`, carolPanel);
  assert.equal(await appoint(String(P.gina.id), [2, 3, 4, 6]), P.gina.id, 'a numeric id');
  assert.deepEqual(alpha.admins.get(P.gina.id).rights, { can_manage_chat: true, can_delete_messages: true, can_promote_members: true });
});

await scenario('🛡 my chats in two parts: 👑 where I\'m the owner and 🛡 where I\'m an admin (with my level and what it allows); an admin who owns nothing lands on the admin part; 🔄 re-check', async () => {
  /* Carol owns Alpha: the owner part, and a button to the (empty) admin part */
  const cc = midOf(sent(await dm(P.carol, '/config'))[0]);
  const own = screenOf(P.carol, cc);
  assert.match(own.plain, /👑 Where you're the owner:/);
  assert.ok(kb(own).some((b) => b.callback_data === `g:${ALPHA}` && /Owner/.test(b.text)));
  assert.ok(kb(own).some((b) => b.callback_data === 'ca:0' && /Where I'm an admin · 0/.test(b.text)));
  await press(P.carol, 'ca:0', cc);
  assert.match(screenOf(P.carol, cc).plain, /Where you're an admin[^]*None yet[^]*👁 View — see the settings[^]*🛠 Full — everything/);
  const re = await press(P.carol, 'ca:r', cc);
  assert.match(re.toast, /Re-checked \d+ chats/);
  /* Frank is a Full admin of Alpha and owns nothing: /config opens the admin part, with his level */
  const fm = midOf(sent(await dm(P.frank, '/config'))[0]);
  const adm = screenOf(P.frank, fm);
  assert.match(adm.plain, /🛡 Where you're an admin[^]*from the rights the owner gave you/);
  assert.ok(kb(adm).some((b) => b.callback_data === `g:${ALPHA}` && /Full/.test(b.text)));
  assert.ok(kb(adm).some((b) => b.callback_data === 'cl:0' && /Where I'm the owner · 0/.test(b.text)));
});

await scenario('phase 2 — anti-escalation: locked rights are kept, equal/higher admins and the owner are out of reach, outside admins can\'t be edited', async () => {
  const fc = await dm(P.frank, '/config');
  frankPanel = midOf(sent(fc)[0]);
  assert.ok(kb(screenOf(P.frank, frankPanel)).some((b) => b.callback_data === `g:${ALPHA}` && /Full/.test(b.text)));
  await press(P.frank, `g:${ALPHA}:a`, frankPanel);
  assert.ok(dataOf(screenOf(P.frank, frankPanel)).includes(`g:${ALPHA}:a:n`), 'Full with «Add new admins» may appoint');
  await press(P.frank, `g:${ALPHA}:a:e:${P.erin.id}`, frankPanel);
  const labels = labelsOf(P.frank, frankPanel);
  assert.equal(labels[0], '▫\uFE0F Change info');
  assert.equal(labels[1], '🔒✅ Delete messages', 'Frank lacks it; Erin keeps it');
  assert.equal(labels[4], '🔒✅ Pin messages');
  assert.ok((await press(P.frank, `g:${ALPHA}:a:t:${P.erin.id}:4`, frankPanel)).alert);
  await press(P.frank, `g:${ALPHA}:a:t:${P.erin.id}:0`, frankPanel);
  await press(P.frank, `g:${ALPHA}:a:s:${P.erin.id}`, frankPanel);
  const r = await press(P.frank, `g:${ALPHA}:a:y:${P.erin.id}`, frankPanel);
  const [edit] = sent(r.calls, 'promoteChatMember');
  assert.equal(edit.params.can_change_info, true, 'given');
  assert.equal(edit.params.can_delete_messages, true, 'kept, not stripped');
  assert.equal(edit.params.can_pin_messages, true, 'kept, not stripped');
  assert.equal(edit.params.can_promote_members, false);
  assert.equal(row("SELECT kind FROM aegis_promotions WHERE user_id = ? ORDER BY id DESC LIMIT 1", P.erin.id).kind, 'edit');
  const higher = await press(P.frank, `g:${ALPHA}:a:e:${P.gina.id}`, frankPanel);
  assert.ok(higher.alert);
  assert.match(higher.toast, /equal to or higher than yours/);
  assert.match((await press(P.frank, `g:${ALPHA}:a:d:${P.carol.id}`, frankPanel)).toast, /owner can't be changed/);
  assert.match((await press(P.frank, `g:${ALPHA}:a:t:${P.gina.id}:0`, frankPanel)).toast, /expired/);
  const dn = await press(P.dave, `g:${ALPHA}:a:n`, davePanel);
  assert.ok(dn.alert);
  assert.match(dn.toast, /You need full access/);
  assert.match((await press(P.dave, `g:${ALPHA}:a:e:${P.erin.id}`, davePanel)).toast, /needs access level «Full»/);
  assert.match((await press(P.carol, `g:${ALPHA}:a:e:${P.dave.id}`, carolPanel)).toast, /appointed outside Aegis/);
  await press(P.carol, `g:${ALPHA}:a:i:${P.dave.id}`, carolPanel);
  assert.match(screenOf(P.carol, carolPanel).plain, /To fix it:/);
});

await scenario('phase 2 — removing an Aegis admin (asks first): demoted in Telegram, cache and manual level gone, logged', async () => {
  rawDatabase().prepare('INSERT INTO aegis_access (chat_id, user_id, level, set_by, set_at) VALUES (?, ?, 2, ?, 0)').run(ALPHA, P.erin.id, P.carol.id);
  await press(P.carol, `g:${ALPHA}:a:e:${P.erin.id}`, carolPanel);
  assert.ok(dataOf(screenOf(P.carol, carolPanel)).includes(`g:${ALPHA}:a:d:${P.erin.id}`));
  await press(P.carol, `g:${ALPHA}:a:d:${P.erin.id}`, carolPanel);
  assert.match(screenOf(P.carol, carolPanel).plain, new RegExp(`Remove ${n('Erin')} as an admin of ${n('Alpha')}\\?`));
  assert.ok(alpha.admins.has(P.erin.id), 'nothing happens before the confirmation');
  const r = await press(P.carol, `g:${ALPHA}:a:dy:${P.erin.id}`, carolPanel);
  const [p] = sent(r.calls, 'promoteChatMember');
  assert.equal(p.params.can_manage_chat, false);
  assert.equal(p.params.can_delete_messages, false);
  assert.equal(alpha.admins.has(P.erin.id), false);
  assert.match(screenOf(P.carol, carolPanel).plain, new RegExp(`${n('Erin')} is no longer an admin`));
  assert.equal(row('SELECT count(*) AS n FROM aegis_chat_admins WHERE chat_id = ? AND user_id = ?', ALPHA, P.erin.id).n, 0);
  assert.equal(row('SELECT count(*) AS n FROM aegis_access WHERE chat_id = ? AND user_id = ?', ALPHA, P.erin.id).n, 0);
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'admin.demote' AND target = ?", String(P.erin.id)));
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'access.revoked' AND target = ?", String(P.erin.id)));
});

await scenario('phase 2 — access levels: none locks out, settings may change settings only, full needs confirming, default; Full admins only below themselves', async () => {
  await press(P.carol, `g:${ALPHA}:l`, carolPanel);
  const al = screenOf(P.carol, carolPanel);
  assert.match(al.plain, new RegExp(`👑 ${n('Carol')} — Owner`));
  assert.match(al.plain, new RegExp(`• ${n('Dave')} — View \\(from Telegram rights\\)`));
  assert.match(al.plain, new RegExp(`• ${n('Frank')} — Full`));
  assert.deepEqual(dataOf(al).filter((d) => /:l:\d/.test(d)).sort(), [P.dave.id, P.frank.id, P.gina.id].map((id) => `g:${ALPHA}:l:${id}`).sort());
  const L = (id, v) => `g:${ALPHA}:l:${id}${v === undefined ? '' : `:${v}`}`;
  await press(P.carol, L(P.dave.id), carolPanel);
  assert.deepEqual(dataOf(screenOf(P.carol, carolPanel)).slice(0, 4), [L(P.dave.id, 3), L(P.dave.id, 2), L(P.dave.id, 1), L(P.dave.id, 0)]);
  await press(P.carol, L(P.dave.id, 0), carolPanel);
  assert.match(screenOf(P.carol, carolPanel).plain, new RegExp(`✅ ${n('Dave')}: None`));
  assert.match(sent(await gmsg(alphaChat, P.dave, 'config'))[0].params.text, /set to None/);
  await press(P.dave, `g:${ALPHA}`, davePanel);
  assert.match(screenOf(P.dave, davePanel).plain, /set to None/);
  await press(P.carol, L(P.dave.id, 2), carolPanel);
  await press(P.dave, `g:${ALPHA}`, davePanel);
  assert.match(screenOf(P.dave, davePanel).plain, /Your access: Settings/);
  assert.match((await press(P.dave, L(P.frank.id), davePanel)).toast, /needs access level «Full»/);
  await press(P.dave, `g:${ALPHA}:g:fa`, davePanel);
  assert.equal(row('SELECT lang FROM aegis_chats WHERE chat_id = ?', ALPHA).lang, 'fa');
  assert.match(sent(await gmsg(alphaChat, P.carol, 'config'))[0].params.text, /تنظیمات Aegis برای این چت/, 'the group now hears Persian');
  await press(P.carol, `g:${ALPHA}:g:en`, carolPanel);
  await press(P.carol, L(P.dave.id, 3), carolPanel);
  assert.match(screenOf(P.carol, carolPanel).plain, new RegExp(`Give ${n('Dave')} Full access\\?`));
  assert.equal(row('SELECT level FROM aegis_access WHERE chat_id = ? AND user_id = ?', ALPHA, P.dave.id).level, 2, 'not before confirming');
  await press(P.carol, L(P.dave.id, '3y'), carolPanel);
  assert.equal(row('SELECT level FROM aegis_access WHERE chat_id = ? AND user_id = ?', ALPHA, P.dave.id).level, 3);
  await press(P.carol, L(P.dave.id, 'd'), carolPanel);
  assert.equal(row('SELECT count(*) AS n FROM aegis_access WHERE chat_id = ? AND user_id = ?', ALPHA, P.dave.id).n, 0);
  assert.match(screenOf(P.carol, carolPanel).plain, new RegExp(`✅ ${n('Dave')}: View`));
  await press(P.frank, `g:${ALPHA}:l`, frankPanel);
  assert.deepEqual(dataOf(screenOf(P.frank, frankPanel)).filter((d) => /:l:\d/.test(d)), [L(P.dave.id)]);
  await press(P.frank, L(P.dave.id), frankPanel);
  assert.deepEqual(dataOf(screenOf(P.frank, frankPanel)).filter((d) => /:l:\d+:/.test(d)), [L(P.dave.id, 2), L(P.dave.id, 1), L(P.dave.id, 0)]);
  assert.match((await press(P.frank, L(P.dave.id, 3), frankPanel)).toast, /only the owner can give Full/);
  assert.match((await press(P.frank, L(P.gina.id, 1), frankPanel)).toast, /equal to or higher than yours/);
  assert.ok(rows("SELECT * FROM aegis_audit WHERE action = 'access.set' AND chat_id = ?", ALPHA).length >= 4);
});

await scenario('phase 2 — former admins lose access at once: a chat_member demotion, and a silent one caught by the live re-check', async () => {
  rawDatabase().prepare('INSERT INTO aegis_access (chat_id, user_id, level, set_by, set_at) VALUES (?, ?, 2, ?, 0)').run(ALPHA, P.dave.id, P.carol.id);
  alpha.admins.delete(P.dave.id);
  alpha.members.add(P.dave.id);
  const c = await adminChange(alphaChat, P.carol, P.dave, { status: 'administrator', can_be_edited: false, can_delete_messages: true }, { status: 'member' });
  assert.equal(sent(c).length, 0);
  assert.equal(row('SELECT count(*) AS n FROM aegis_chat_admins WHERE chat_id = ? AND user_id = ?', ALPHA, P.dave.id).n, 0);
  assert.equal(row('SELECT count(*) AS n FROM aegis_access WHERE chat_id = ? AND user_id = ?', ALPHA, P.dave.id).n, 0);
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'access.revoked' AND target = ?", String(P.dave.id)));
  assert.equal(row("SELECT actor_id FROM aegis_audit WHERE action = 'admin.outside' AND target = ?", String(P.dave.id)).actor_id, P.carol.id);
  await press(P.dave, `g:${ALPHA}`, davePanel);
  assert.match(screenOf(P.dave, davePanel).plain, new RegExp(`not an admin of ${n('Alpha')}`));
  tick(21);
  const former = sent(await gmsg(alphaChat, P.dave, 'config'));
  assert.equal(former.length, 1);
  assert.match(former[0].params.text, /panel is for this group’s admins/, 'in the group only the members\' answer now');
  assert.equal(former[0].params.reply_markup, undefined, 'no panel link any more');
  alpha.admins.delete(P.frank.id);
  alpha.members.add(P.frank.id);
  await press(P.frank, `g:${ALPHA}`, frankPanel);
  assert.match(screenOf(P.frank, frankPanel).plain, /not an admin/);
  assert.equal(row('SELECT count(*) AS n FROM aegis_chat_admins WHERE chat_id = ? AND user_id = ?', ALPHA, P.frank.id).n, 0);
  assert.match(sent(await dm(P.frank, '/config'))[0].params.text, /No chats yet/);
});

await scenario('phase 2 — reminders about admins appointed outside Aegis: right after one appears (gap 10 min), daily on activity, switchable', async () => {
  tick(601);
  alpha.admins.set(P.hank.id, { status: 'administrator', user: P.hank, rights: { can_delete_messages: true }, promotedBy: P.carol.id });
  const c = await adminChange(alphaChat, P.carol, P.hank, { status: 'member' }, { status: 'administrator', can_be_edited: false, can_delete_messages: true });
  const [rem] = toChat(c, ALPHA);
  assert.ok(rem, 'a reminder right away');
  assert.match(rem.params.text, /Admins not appointed through Aegis \(1\)/);
  assert.match(rem.params.text, new RegExp(n('Hank')));
  assert.equal(rem.params.reply_markup.inline_keyboard[0][0].url, `https://t.me/aegis_test_bot?start=c_${ALPHA}`);
  alpha.admins.set(P.erin.id, { status: 'administrator', user: P.erin, rights: { can_delete_messages: true }, promotedBy: P.carol.id });
  const c2 = await adminChange(alphaChat, P.carol, P.erin, { status: 'member' }, { status: 'administrator', can_be_edited: false, can_delete_messages: true });
  assert.equal(toChat(c2, ALPHA).length, 0, 'not again within 10 minutes');
  await press(P.carol, `g:${ALPHA}:r`, carolPanel);
  assert.match(screenOf(P.carol, carolPanel).plain, /Reminders are off/);
  tick(25 * 3600);
  assert.equal(toChat(await gmsg(alphaChat, P.gina, 'hi'), ALPHA).length, 0, 'off: nothing');
  await press(P.carol, `g:${ALPHA}:r`, carolPanel);
  const act = await gmsg(alphaChat, P.gina, 'hi again');
  assert.equal(toChat(act, ALPHA).length, 1, 'the daily reminder rides on activity');
  assert.match(toChat(act, ALPHA)[0].params.text, /Admins not appointed through Aegis \(2\)/);
  assert.equal(toChat(await gmsg(alphaChat, P.gina, 'and again'), ALPHA).length, 0, 'once a day');
  await press(P.carol, `g:${ALPHA}`, carolPanel);
  assert.match(screenOf(P.carol, carolPanel).plain, /Admins not appointed through Aegis: 2/, 'the panel always shows them');
});

await scenario('phase 2 — change log of the chat; re-check finds a right the bot lost', async () => {
  await press(P.carol, `g:${ALPHA}:h`, carolPanel);
  const log = screenOf(P.carol, carolPanel).plain;
  assert.match(log, new RegExp(`Change log of ${n('Alpha')}`));
  assert.match(log, new RegExp(`${n('Carol')}: turned reminders ON`));
  assert.match(log, new RegExp(`${n('Carol')}: changed ${n('Hank')}'s admin status outside Aegis`));
  assert.match(log, new RegExp(`Aegis: ${n('Frank')} lost access \\(no longer an admin\\)`));
  assert.ok(log.split('\n').filter((l) => l.startsWith('• ')).length <= 12);
  delete alpha.botRights.can_pin_messages;
  await press(P.carol, `g:${ALPHA}:x`, carolPanel);
  const root = screenOf(P.carol, carolPanel).plain;
  assert.match(root, /Admins and permissions re-checked/);
  assert.match(root, /Aegis is missing: Pin messages/);
  alpha.botRights.can_pin_messages = true;
  await press(P.carol, `g:${ALPHA}:p:r`, carolPanel);
  assert.match(screenOf(P.carol, carolPanel).plain, /Nothing is missing/);
});

await scenario('phase 2 — a channel\'s panel offers channel rights; a basic group can\'t appoint; a migration carries admins and levels', async () => {
  news.members.add(P.hank.id);
  news.people.set(P.hank.id, P.hank);
  await press(P.carol, `g:${NEWS}`, carolPanel);
  assert.match(screenOf(P.carol, carolPanel).plain, new RegExp(`⚙\uFE0F ${n('News')} · channel`));
  await press(P.carol, `g:${NEWS}:a:n`, carolPanel);
  const sel = await dm(P.carol, String(P.hank.id));
  const ed = midOf(sent(sel)[1]);
  assert.deepEqual(labelsOf(P.carol, ed).slice(0, 8), ['▫\uFE0F Change info', '✅ Post messages', '✅ Edit others\' messages', '✅ Delete messages', '✅ Invite users',
    '▫\uFE0F Ban and restrict users', '🔒 Manage video chats', '▫\uFE0F Add new admins']);
  assert.match(sent(await dm(P.carol, '/cancel'))[0].params.text, /Cancelled/);
  const c = await dm(U.ali, '/config');
  const aliPanel = midOf(sent(c)[0]);
  assert.ok(kb(screenOf(U.ali, aliPanel)).some((b) => b.callback_data === 'g:-4002'));
  await press(U.ali, 'g:-4002:a', aliPanel);
  const basicAdmins = screenOf(U.ali, aliPanel);
  assert.ok(!dataOf(basicAdmins).includes('g:-4002:a:n'), 'no appoint button in a basic group');
  assert.match(basicAdmins.plain, /تلگرام اجازه نمی\u200Cدهد ربات ادمین منصوب کند/);
  const nb = await press(U.ali, 'g:-4002:a:n', aliPanel);
  assert.ok(nb.alert);
  rawDatabase().prepare("INSERT INTO aegis_chat_admins (chat_id, user_id, status, via_aegis, is_bot, rights, updated_at) VALUES (-4002, 800000020, 'administrator', 0, 0, '{}', 0)").run();
  rawDatabase().prepare('INSERT INTO aegis_access (chat_id, user_id, level, set_by, set_at) VALUES (-4002, 800000020, 2, 0, 0)').run();
  await gmsg({ id: -4002, type: 'group', title: 'Basic' }, U.ali, null, { migrate_to_chat_id: -1004002 });
  assert.equal(row('SELECT type FROM aegis_chats WHERE chat_id = -1004002').type, 'supergroup');
  assert.equal(row('SELECT count(*) AS n FROM aegis_chat_admins WHERE chat_id = -1004002').n, 2);
  assert.equal(row('SELECT level FROM aegis_access WHERE chat_id = -1004002 AND user_id = 800000020').level, 2);
  assert.equal(row('SELECT count(*) AS n FROM aegis_chat_admins WHERE chat_id = -4002').n, 0);
});

await scenario('phase 2 — owner: /status; /shutdown asks, then only the owner is served (membership still recorded quietly); /activate', async () => {
  assert.ok(mock.state.commands.some((c) => c.scope.type === 'chat' && c.scope.chat_id === OWNER_ID && c.commands.some((x) => x.command === 'shutdown')));
  const st = await dm(U.owner, '/status');
  const s = sent(st)[0].params.text;
  assert.match(s, /وضعیت Aegis/);
  assert.match(s, /✅ فعال/);
  assert.ok(s.includes(`نسخه\u200Cی ${VERSION} · فاز ${num('fa', PHASE)} · داده ${num('fa', LATEST)}`), s);
  assert.match(s, /وبهوک: ۰ آپدیت در انتظار/);
  assert.equal(sent(st, 'getWebhookInfo').length, 1);
  for (const w of ['/status', 'وضعیت', '/shutdown', 'خاموش', '/activate']) assert.doesNotMatch(sent(await dm(U.ali, w))[0].params.text, /وضعیت Aegis|خاموش شود/, w);
  const ask = await dm(U.owner, 'خاموش');
  const askMsg = sent(ask)[0];
  assert.match(askMsg.params.text, /Aegis خاموش شود؟/);
  assert.equal(row("SELECT value FROM aegis_kv WHERE key = 'shutdown'").value, '0', 'not before confirming');
  await press(U.owner, 'sy:offy', midOf(askMsg));
  assert.equal(row("SELECT value FROM aegis_kv WHERE key = 'shutdown'").value, '1');
  assert.match(screenOf(U.owner, midOf(askMsg)).plain, /Aegis خاموش شد/);
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'system.shutdown'"));
  assert.equal(sent(await dm(U.ali, '/start')).length, 0, 'private messages: no answer');
  const cb = await press(U.ali, 'hp', lastBotMessage(U.ali.id).message_id);
  assert.ok(cb.alert);
  assert.match(cb.toast, /موقتاً متوقف/);
  assert.equal(sent(await gmsg(alphaChat, P.carol, 'config')).length, 0, 'groups: nothing');
  const quietRights = { can_manage_chat: true, can_delete_messages: true };
  mock.addChat({ id: -1009200, type: 'supergroup', title: 'Quiet', botRights: quietRights });
  const q = await botChange({ id: -1009200, type: 'supergroup', title: 'Quiet' }, P.carol, 'left', 'administrator', quietRights);
  assert.equal(sent(q).length, 0, 'added while shut down: recorded, nothing sent');
  assert.equal(row('SELECT registered FROM aegis_chats WHERE chat_id = -1009200').registered, 1);
  assert.match(sent(await dm(U.owner, '/panel'))[0].params.text, /Aegis خاموش است/);
  const on = await dm(U.owner, 'فعال\u200Cسازی');
  assert.match(sent(on)[0].params.text, /Aegis دوباره فعال است/);
  assert.equal(row("SELECT value FROM aegis_kv WHERE key = 'shutdown'").value, '0');
  assert.ok(sent(await dm(U.ali, '/start')).length >= 1, 'answering again');
  assert.match(sent(await dm(U.owner, '/activate'))[0].params.text, /از قبل فعال است/);
});

// ---------- phase 3: lists, punishments, warnings, anti-betrayal, Audit Mode, logs ----------

const Q = {};
for (const [i, name] of ['Olga', 'Abe', 'Ben', 'Mia', 'Max', 'Noa', 'Zed', 'Rex', 'Kai', 'Tom', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6'].entries()) {
  Q[name.toLowerCase()] = { id: 800000020 + i, is_bot: false, first_name: name, language_code: 'en', username: `${name.toLowerCase()}_q` };
}
const BETA = -1009200;
const LOGS = -1009300;
const OTHER = -1009301;
const betaChat = { id: BETA, type: 'supergroup', title: 'Beta' };
let beta = null;
let olgaPanel = null;
const nowS = () => Math.floor(clock / 1000);
const reply = (u, text = 'hi') => ({ reply_to_message: { message_id: 1, from: u, chat: betaChat, date: 0, text } });
const lastPun = () => row('SELECT * FROM aegis_punishments ORDER BY id DESC LIMIT 1');
async function gpress(u, chatId, data, mid) {
  const calls = await run(H.callback_query, { id: `cb${seq++}`, from: u, chat_instance: 'x', data, message: mock.messageObject(chatId, mid) });
  const answers = calls.filter((c) => c.method === 'answerCallbackQuery');
  assert.equal(answers.length, 1, `answered ${answers.length} times: ${data}`);
  return { calls, toast: answers[0].params.text || '', alert: !!answers[0].params.show_alert };
}
const B = (x) => `g:${BETA}:${x}`;
const olgaScreen = () => screenOf(Q.olga, olgaPanel);
async function olga(data) {
  return press(Q.olga, data, olgaPanel);
}
async function olgaSays(text, extra = {}) {
  return dm(Q.olga, text, extra);
}

await scenario('phase 3 — /ban as a reply, with a duration and a reason: banned in Telegram, notice with undo, banned list, executor and reason recorded', async () => {
  tick(120);
  await onboard(Q.olga, 'en');
  await onboard(Q.abe, 'en');
  beta = mock.addChat({ id: BETA, type: 'supergroup', title: 'Beta', count: 30, botRights: { can_manage_chat: true, can_change_info: true, can_delete_messages: true,
    can_restrict_members: true, can_invite_users: true, can_pin_messages: true, can_promote_members: true } });
  beta.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  beta.admins.set(Q.abe.id, { status: 'administrator', user: Q.abe, rights: { can_manage_chat: true, can_delete_messages: true, can_restrict_members: true }, promotedBy: Q.olga.id });
  beta.admins.set(Q.ben.id, { status: 'administrator', user: Q.ben, rights: { can_manage_chat: true, can_delete_messages: true }, promotedBy: Q.olga.id });
  beta.admins.set(Q.tom.id, { status: 'administrator', user: Q.tom, rights: { can_manage_chat: true, can_delete_messages: true, can_restrict_members: true }, promotedBy: BOT_ID });
  for (const u of ['mia', 'max', 'noa', 'zed', 'rex', 'kai', 'v1', 'v2', 'v3', 'v4', 'v5', 'v6']) {
    beta.members.add(Q[u].id);
    beta.people.set(Q[u].id, Q[u]);
  }
  await botChange(betaChat, Q.olga, 'left', 'administrator', beta.botRights);
  rawDatabase().prepare('UPDATE aegis_chats SET reminder = 0 WHERE chat_id = ?').run(BETA);
  const c = await gmsg(betaChat, Q.abe, '/ban 1d spam links', reply(Q.mia, 'buy now'));
  const ban = sent(c, 'banChatMember')[0];
  assert.ok(ban, 'banned in Telegram');
  assert.deepEqual([ban.params.user_id, ban.params.until_date], [Q.mia.id, nowS() + 86400]);
  const [notice] = toChat(c, BETA);
  assert.match(notice.params.text, new RegExp(`⛔\uFE0F <b>Ban</b>: ${n('Mia')}`));
  assert.match(notice.params.text, new RegExp(`👮 By: ${n('Abe')}`));
  assert.match(notice.params.text, /⏱ Duration: 1 d/);
  assert.match(notice.params.text, /📝 Reason: \u2068spam links\u2069/);
  const p = lastPun();
  assert.deepEqual([p.kind, p.user_id, p.actor_id, p.source, p.status, p.reason, p.notice_msg], ['ban', Q.mia.id, Q.abe.id, 'command', 'active', 'spam links', midOf(notice)]);
  assert.equal(notice.params.reply_markup.inline_keyboard[0][0].callback_data, `pu:${p.id}`);
  assert.equal(row("SELECT value FROM aegis_list_entries WHERE chat_id = ? AND list = 'ban' AND ekey = ?", BETA, String(Q.mia.id)).value, 'Mia');
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'punish.ban' AND actor_id = ? AND target = ?", Q.abe.id, String(Q.mia.id)));
  assert.equal(row('SELECT count(*) AS n FROM aegis_admin_actions WHERE actor_id = ?', Q.abe.id).n, 1, 'counted for anti-betrayal, for the person');

  const denied = await gpress(Q.max, BETA, `pu:${p.id}`, midOf(notice));
  assert.equal(denied.alert, true);
  assert.match(denied.toast, /Only the creator and admins/);
  assert.equal(sent(denied.calls, 'unbanChatMember').length, 0);
  const undo = await gpress(Q.abe, BETA, `pu:${p.id}`, midOf(notice));
  assert.equal(undo.toast, '↩\uFE0F Undone.');
  assert.equal(sent(undo.calls, 'unbanChatMember')[0].params.user_id, Q.mia.id);
  assert.equal(sent(undo.calls, 'editMessageReplyMarkup').length, 1, 'the undo button goes away');
  assert.match(toChat(undo.calls, BETA)[0].params.text, new RegExp(`↩\uFE0F Ban of ${n('Mia')} undone by ${n('Abe')}`));
  assert.equal(row('SELECT status FROM aegis_punishments WHERE id = ?', p.id).status, 'undone');
  assert.equal(row("SELECT count(*) AS n FROM aegis_list_entries WHERE chat_id = ? AND list = 'ban'", BETA).n, 0);
  const again = await gpress(Q.abe, BETA, `pu:${p.id}`, midOf(notice));
  assert.match(again.toast, /Already lifted/);
});

await scenario('phase 3 — who may moderate: ordinary members ignored, plain words need a target, «ban users» right, admins and VIPs protected, Persian words', async () => {
  const quiet = await gmsg(betaChat, Q.max, '/ban', reply(Q.mia));
  assert.equal(sent(quiet).length, 0, 'an ordinary member is never answered');
  const chat = await gmsg(betaChat, Q.abe, 'بن');
  assert.equal(chat.length, 0, 'a plain word without a target is ordinary chat: not even a status check');
  const usage = await gmsg(betaChat, Q.abe, '/mute');
  assert.match(toChat(usage, BETA)[0].params.text, /Usage: reply to the member's message with \/mute/);
  const noRight = await gmsg(betaChat, Q.ben, '/mute 1h', reply(Q.mia));
  assert.match(toChat(noRight, BETA)[0].params.text, /You need Telegram's «Ban users» right/);
  assert.equal(sent(noRight, 'restrictChatMember').length, 0);
  const benWarn = await gmsg(betaChat, Q.ben, '/warn rude', reply(Q.mia));
  assert.match(toChat(benWarn, BETA)[0].params.text, /⚠\uFE0F <b>Warning<\/b>/, 'any admin may warn');
  const admin = await gmsg(betaChat, Q.abe, '/ban', reply(Q.ben));
  assert.match(toChat(admin, BETA)[0].params.text, new RegExp(`${n('Ben')} is an admin`));
  const self = await gmsg(betaChat, Q.abe, '/mute', reply(Q.abe));
  assert.match(toChat(self, BETA)[0].params.text, /not on yourself|can't use this on yourself/);
  const bot = await gmsg(betaChat, Q.abe, '/ban', reply(mock.bot));
  assert.match(toChat(bot, BETA)[0].params.text, /I won't punish myself/);
  const unknown = await gmsg(betaChat, Q.abe, '/ban @nobody_here');
  assert.match(toChat(unknown, BETA)[0].params.text, /I don't know/);
  const badDur = await gmsg(betaChat, Q.abe, '/mute 900d', reply(Q.mia));
  assert.match(toChat(badDur, BETA)[0].params.text, /That duration isn't valid/);
  rawDatabase().prepare("INSERT INTO aegis_list_entries (chat_id, list, ekey, value, user_id, added_by, added_at, updated_by, updated_at) VALUES (?, 'vip', ?, 'Noa', ?, ?, ?, ?, ?)")
    .run(BETA, String(Q.noa.id), Q.noa.id, Q.olga.id, nowS(), Q.olga.id, nowS());
  const vip = await gmsg(betaChat, Q.abe, '/ban', reply(Q.noa));
  assert.match(toChat(vip, BETA)[0].params.text, new RegExp(`⭐ ${n('Noa')} is on the VIP list`));
  assert.equal(sent(vip, 'banChatMember').length, 0);
  const fa = await gmsg(betaChat, Q.abe, 'سکوت ۲ ساعت فلود', reply(Q.mia));
  const r = sent(fa, 'restrictChatMember')[0];
  assert.equal(r.params.until_date, nowS() + 7200);
  assert.equal(r.params.permissions.can_send_messages, false);
  assert.match(toChat(fa, BETA)[0].params.text, /🔇 <b>Mute<\/b>/);
  assert.match(toChat(fa, BETA)[0].params.text, /Reason: \u2068فلود\u2069/);
  const byName = await gmsg(betaChat, Q.abe, `/unmute @${Q.mia.username}`);
  assert.equal(toChat(byName, BETA).length, 1);
  await dm(Q.mia, '/start');
  const byUsername = await gmsg(betaChat, Q.abe, `رفع سکوت @${Q.mia.username}`);
  assert.equal(sent(byUsername, 'restrictChatMember')[0].params.permissions.can_send_messages, true, 'lifted by a known @username');
  assert.match(toChat(byUsername, BETA)[0].params.text, new RegExp(`🔊 ${n('Mia')} can talk again`));
  const tm = await gmsg(betaChat, Q.abe, '/kick Max flooding', { entities: [{ type: 'bot_command', offset: 0, length: 5 }, { type: 'text_mention', offset: 6, length: 3, user: Q.max }] });
  assert.deepEqual(sent(tm, 'banChatMember').map((x) => x.params.user_id), [Q.max.id]);
  assert.deepEqual(sent(tm, 'unbanChatMember').map((x) => x.params.only_if_banned), [true], 'a kick is a ban and an unban');
  assert.equal(lastPun().reason, 'flooding');
  assert.equal(lastPun().status, 'done');
  assert.equal(toChat(tm, BETA)[0].params.reply_markup, undefined, 'a kick has no undo');
  beta.members.add(Q.max.id);
  const anon = await gmsg(betaChat, undefined, '/ban', { ...reply(Q.mia), sender_chat: betaChat });
  assert.match(toChat(anon, BETA)[0].params.text, /posting anonymously/);
  const basic = mock.addChat({ id: -4100, type: 'group', title: 'Basic2', botRights: { can_restrict_members: true, can_delete_messages: true } });
  basic.admins.set(Q.abe.id, { status: 'creator', user: Q.abe });
  basic.members.add(Q.mia.id);
  const basicChat = { id: -4100, type: 'group', title: 'Basic2' };
  await botChange(basicChat, Q.abe, 'left', 'administrator', basic.botRights);
  const bm = await gmsg(basicChat, Q.abe, '/mute', { reply_to_message: { message_id: 1, from: Q.mia, chat: basicChat, date: 0 } });
  assert.match(toChat(bm, -4100)[0].params.text, /only in supergroups/);
  tick(120);
});

await scenario('phase 3 — warnings and steps: 3 → mute 1 d, /unwarn, 5 → ban and the warnings are cleared; /warns; undo buttons for both', async () => {
  const warn = (text = '/warn') => gmsg(betaChat, Q.abe, text, reply(Q.zed));
  await warn('/warn one');
  const two = await warn('اخطار دو');
  assert.match(toChat(two, BETA)[0].params.text, /⚠\uFE0F Warnings: 2 of 5/);
  const three = await warn('/warn three');
  const [nt] = toChat(three, BETA);
  assert.match(nt.params.text, /⚠\uFE0F Warnings: 3 of 5/);
  assert.match(nt.params.text, /🪜 Step reached: 🔇 Mute \(1 d\)/);
  const r = sent(three, 'restrictChatMember')[0];
  assert.equal(r.params.until_date, nowS() + 86400);
  const step = lastPun();
  assert.deepEqual([step.kind, step.source, step.actor_id], ['mute', 'step', 0]);
  assert.deepEqual(nt.params.reply_markup.inline_keyboard[0].map((b) => b.callback_data), [`pu:${step.id - 1}`, `pu:${step.id}`]);
  const un = await gmsg(betaChat, Q.abe, '/unwarn', reply(Q.zed));
  assert.match(toChat(un, BETA)[0].params.text, /Warnings now: 2/);
  await warn();
  await warn();
  const five = await warn('/warn five');
  assert.ok(sent(five, 'banChatMember').some((x) => x.params.user_id === Q.zed.id), 'the last step bans');
  assert.match(toChat(five, BETA)[0].params.text, /Step reached: ⛔\uFE0F Ban \(until lifted\)/);
  assert.equal(row("SELECT count(*) AS n FROM aegis_punishments WHERE chat_id = ? AND user_id = ? AND kind = 'warn' AND status = 'active'", BETA, Q.zed.id).n, 0,
    'cleared after the last step');
  const ws = await gmsg(betaChat, Q.abe, '/warns', reply(Q.zed));
  assert.match(toChat(ws, BETA)[0].params.text, new RegExp(`${n('Zed')}: 0 of 5 warnings`));
  assert.equal(row('SELECT count(*) AS n FROM aegis_admin_actions WHERE actor_id = 0').n, 0, 'automatic steps are not counted against anyone');
  tick(120);
});

await scenario('phase 3 — the panel: 19 lists; add, search, details, note, edit, remove (asks first), history, CSV export; levels', async () => {
  const c = await olgaSays('/config');
  olgaPanel = midOf(sent(c)[0]);
  await olga(`g:${BETA}`);
  assert.deepEqual(dataOf(olgaScreen()).slice(0, 21), [B('K'), B('S'), B('L'), B('P'), B('W'), B('B'), B('F'), B('U'), B('V'), B('T'), B('nt'), B('wz'), B('st'), B('pt'), B('ct'), B('pl'), B('qa'), B('ap'), B('fn'), B('md'), B('O')]);
  await olga(B('L'));
  assert.equal(dataOf(olgaScreen()).filter((d) => /:L:[a-z]{3}$/.test(d)).length, 20);
  assert.match(olgaScreen().plain, /Each list belongs to this chat only/);
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('⭐ VIP · 1'));
  await olga(B('L:bwd'));
  assert.match(olgaScreen().plain, /The list is empty/);
  assert.match(olgaScreen().plain, /Words the «Banned words» lock deletes\./);
  assert.doesNotMatch(olgaScreen().plain, /no lock or check acts on this list/, 'this list acts');
  const ask = await olga(B('L:bwd:a'));
  assert.match(sent(ask.calls)[0].params.text, /Send the words for «Banned words»/);
  const added = await olgaSays('spam\nscam\nكلمه\nکلمه\n');
  assert.match(sent(added)[0].params.text, /Added: 3 · updated: 0 · failed: 0/);
  const page = sent(added)[1];
  assert.match(page.params.text, /Entries: 3/);
  assert.equal(row("SELECT count(*) AS n FROM aegis_list_history WHERE chat_id = ? AND list = 'bwd' AND action = 'add'", BETA).n, 3);
  olgaPanel = midOf(page);
  await olga(B('L:bwd:s'));
  const found = await olgaSays('sca');
  assert.match(sent(found)[0].params.text, /«\u2068sca\u2069»: 1 found/);
  olgaPanel = midOf(sent(found)[0]);
  const scam = row("SELECT id FROM aegis_list_entries WHERE chat_id = ? AND list = 'bwd' AND ekey = 'scam'", BETA).id;
  await olga(B(`L:bwd:d:${scam}`));
  assert.match(olgaScreen().plain, /Value: \u2068scam\u2069/);
  assert.match(olgaScreen().plain, new RegExp(`Added by ${n('Olga')}`));
  await olga(B(`L:bwd:n:${scam}`));
  const note = await olgaSays('phishing wave');
  assert.match(sent(note)[0].params.text, /📝 Note saved/);
  olgaPanel = midOf(sent(note)[0]);
  await olga(B(`L:bwd:v:${scam}`));
  const val = await olgaSays('scams');
  assert.match(sent(val)[0].params.text, /✏\uFE0F Saved/);
  assert.match(sent(val)[0].params.text, /🕘 History:/);
  olgaPanel = midOf(sent(val)[0]);
  const exists = (await olga(B(`L:bwd:v:${scam}`)), await olgaSays('spam'));
  assert.match(sent(exists)[0].params.text, /already on the list/);
  await olgaSays('/cancel');
  await olga(B(`L:bwd:r:${scam}`));
  assert.match(olgaScreen().plain, /Remove \u2068scams\u2069 from «Banned words»\?/);
  await olga(B(`L:bwd:ry:${scam}`));
  assert.match(olgaScreen().plain, /🗑 \u2068scams\u2069 removed/);
  assert.match(olgaScreen().plain, /Entries: 2/);
  await olga(B('L:bwd:h'));
  assert.match(olgaScreen().plain, /removed \u2068scams\u2069/);
  assert.match(olgaScreen().plain, /changed \u2068scams\u2069/);
  const ex = await olga(B('L:bwd:x'));
  const doc = sent(ex.calls, 'sendDocument')[0];
  assert.ok(doc && doc.result.ok, 'exported');
  const file = mock.get(Q.olga.id, doc.result.result.message_id).document;
  assert.equal(file.file_name, `aegis-bwd-m${-BETA}.csv`);
  const text = file.bytes.toString('utf8');
  assert.ok(text.startsWith('\uFEFFvalue,key,user_id'), text.slice(0, 40));
  assert.match(text, /\r\nspam,spam,/);
  assert.match(text, /\r\nكلمه,کلمه,/, 'the value as typed; the key normalized');
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'lists.export' AND chat_id = ?", BETA));

  await onboard(Q.ben, 'en');
  const bc = await dm(Q.ben, '/config');
  const benPanel = midOf(sent(bc)[0]);
  await press(Q.ben, `g:${BETA}`, benPanel);
  await press(Q.ben, B('L:bwd'), benPanel);
  const deny = await press(Q.ben, B('L:bwd:a'), benPanel);
  assert.equal(deny.alert, true);
  assert.match(deny.toast, /needs access level «Settings»/);
  const benSearch = await press(Q.ben, B('L:bwd:s'), benPanel);
  assert.match(sent(benSearch.calls)[0].params.text, /What should I look for/, 'view level may search');
  await dm(Q.ben, '/cancel');
});

await scenario('phase 3 — member lists: muting from the list (id, duration, reason), removing lifts it; moderators may mute but not ban; bad lines reported', async () => {
  await olga(B('L:mut'));
  const ask = await olga(B('L:mut:a'));
  const kbd = sent(ask.calls)[0].params.reply_markup.keyboard;
  assert.deepEqual(kbd[0][0].request_users, { request_id: 11, max_quantity: 10 });
  const add = await olgaSays(`${Q.mia.id} 2h flooding\nhello\n@${Q.olga.username}`);
  const rc = sent(add, 'restrictChatMember')[0];
  assert.deepEqual([rc.params.user_id, rc.params.until_date], [Q.mia.id, nowS() + 7200]);
  const res = sent(add)[0].params.text;
  assert.match(res, /Added: 1 · updated: 0 · failed: 2/);
  assert.match(res, /Lines not understood: 2/);
  assert.match(res, new RegExp(`${n('Olga')} is an admin`));
  assert.deepEqual(sent(add)[0].params.reply_markup, { remove_keyboard: true });
  const e = row("SELECT * FROM aegis_list_entries WHERE chat_id = ? AND list = 'mut' AND ekey = ?", BETA, String(Q.mia.id));
  assert.deepEqual([e.note, e.expires_at, e.added_by], ['flooding', nowS() + 7200, Q.olga.id]);
  assert.equal(lastPun().source, 'list');
  olgaPanel = midOf(sent(add)[1]);
  assert.match(olgaScreen().plain, /⏳ 2 h left/);
  await olga(B(`L:mut:r:${e.id}`));
  assert.match(olgaScreen().plain, /also lets them talk again in Telegram/);
  const rm = await olga(B(`L:mut:ry:${e.id}`));
  assert.equal(sent(rm.calls, 'restrictChatMember')[0].params.permissions.can_send_messages, true);
  assert.equal(row('SELECT status FROM aegis_punishments WHERE id = ?', lastPun().id).status, 'undone');

  await olga(B('L:mod'));
  await olga(B('L:mod:a'));
  const shared = await olgaSays(null, { users_shared: { request_id: 11, users: [{ user_id: Q.kai.id, first_name: 'Kai' }] } });
  assert.match(sent(shared)[0].params.text, /Added: 1/);
  const kmute = await gmsg(betaChat, Q.kai, '/mute 30m', reply(Q.max));
  assert.equal(sent(kmute, 'restrictChatMember')[0].params.user_id, Q.max.id, 'a moderator may mute');
  const kban = await gmsg(betaChat, Q.kai, '/ban', reply(Q.max));
  assert.match(toChat(kban, BETA)[0].params.text, /Moderators \(the «mod» list\) can warn, unwarn and mute/);
  await olga(B('L:mod'));
  const kaiEntry = row("SELECT id FROM aegis_list_entries WHERE chat_id = ? AND list = 'mod'", BETA).id;
  await olga(B(`L:mod:ry:${kaiEntry}`));
  const after = await gmsg(betaChat, Q.kai, '/mute 30m', reply(Q.max));
  assert.equal(sent(after).length, 0, 'no longer a moderator: ignored');
  tick(120);
});

await scenario('phase 3 — punishments panel: history with executor, source and status; undo from the panel; CSV export', async () => {
  await olga(B('P'));
  const s = olgaScreen().plain;
  assert.match(s, /⚖\uFE0F Punishments in \u2068Beta\u2069/);
  assert.match(s, /🔇 Mute · \u2068Max\u2069 · active/);
  assert.match(s, /👮 \u2068Kai\u2069 · command/);
  assert.match(s, /Total: 15 \(newest first\)/);
  assert.ok(dataOf(olgaScreen()).includes(B('P:p:1')), 'paged');
  await olga(B('P:p:1'));
  const older = olgaScreen().plain;
  assert.match(older, /⛔\uFE0F Ban · \u2068Mia\u2069 · undone/);
  assert.match(older, /👢 Kick · \u2068Max\u2069 · done/);
  assert.match(older, /📝 \u2068spam links\u2069/);
  const kaiMute = row("SELECT id FROM aegis_punishments WHERE chat_id = ? AND actor_id = ? AND kind = 'mute' AND status = 'active'", BETA, Q.kai.id).id;
  const u = await olga(B(`P:u:${kaiMute}:0`));
  assert.equal(sent(u.calls, 'restrictChatMember')[0].params.user_id, Q.max.id);
  assert.match(olgaScreen().plain, new RegExp(`↩\uFE0F #${num('en', kaiMute)}: Mute of ${n('Max')} undone`));
  const ex = await olga(B('P:x'));
  const d = sent(ex.calls, 'sendDocument')[0];
  const text = mock.get(Q.olga.id, d.result.result.message_id).document.bytes.toString('utf8');
  assert.ok(text.startsWith('\uFEFFid,kind,user_id,actor_id,source,status,reason'));
  assert.match(text, /,ban,800000023,800000021,command,undone,spam links,/);
});

await scenario('phase 3 — warnings panel: expiry, reset, notices (off → the result goes privately), steps edited in Persian with errors, member warnings removed/cleared', async () => {
  await olga(B('W'));
  assert.match(olgaScreen().plain, /• 3 ⚠\uFE0F → 🔇 Mute · 1 d/);
  assert.match(olgaScreen().plain, /• 5 ⚠\uFE0F → ⛔\uFE0F Ban · until lifted/);
  await olga(B('W:t'));
  assert.match(olgaScreen().plain, /Warnings expire after: 1 d/);
  await olga(B('W:r'));
  assert.match(olgaScreen().plain, /after the last step: OFF/);
  await olga(B('W:n'));
  assert.match(olgaScreen().plain, /Notices in the group: OFF/);
  const quiet = await gmsg(betaChat, Q.abe, '/warn quiet please', reply(Q.max));
  assert.equal(toChat(quiet, BETA).length, 0, 'no notice in the group');
  assert.match(toChat(quiet, Q.abe.id)[0].params.text, /Group notices are off in \u2068Beta\u2069/);
  await olga(B('W:n'));
  const ask = await olga(B('W:s'));
  assert.match(sent(ask.calls)[0].params.text, /Send the steps, one per line/);
  const bad = await olgaSays('3 explode');
  assert.match(sent(bad)[0].params.text, /Line 1: the action must be mute, restrict, kick or ban/);
  const good = await olgaSays('۲ سکوت ۱ ساعت\n۴ بن');
  assert.match(sent(good)[0].params.text, /🪜 Steps saved/);
  assert.match(sent(good)[0].params.text, /• 2 ⚠\uFE0F → 🔇 Mute · 1 h/);
  olgaPanel = midOf(sent(good)[0]);
  assert.equal(row("SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = 'steps'", BETA).value, '[{"n":2,"a":"mute","d":3600},{"n":4,"a":"ban","d":0}]');
  const second = await gmsg(betaChat, Q.abe, '/warn', reply(Q.max));
  assert.match(toChat(second, BETA)[0].params.text, /Warnings: 2 of 4/);
  assert.match(toChat(second, BETA)[0].params.text, /Step reached: 🔇 Mute \(1 h\)/);
  await olga(B(`W:u:${Q.max.id}`));
  assert.match(olgaScreen().plain, new RegExp(`${n('Max')}: 2 of 4 warnings`));
  await olga(B(`W:m:${Q.max.id}`));
  assert.match(olgaScreen().plain, /1 of 4 warnings/);
  await olga(B(`W:c:${Q.max.id}`));
  assert.match(olgaScreen().plain, /Clear all warnings of/);
  await olga(B(`W:cy:${Q.max.id}`));
  assert.match(olgaScreen().plain, /🧹 1 warnings of \u2068Max\u2069 cleared/);
  await gmsg(betaChat, Q.abe, '/warn old', reply(Q.noa.id === 0 ? Q.max : Q.rex));
  tick(2 * 86400);
  const ws = await gmsg(betaChat, Q.abe, '/warns', reply(Q.rex));
  assert.match(toChat(ws, BETA)[0].params.text, /0 of 4 warnings/, 'expired after a day');
  await olga(B('W:sd'));
  await olga(B('W:t'));
  await olga(B('W:t'));
  await olga(B('W:t'));
  await olga(B('W:r'));
  assert.match(olgaScreen().plain, /Warnings expire after: never/);
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'settings.set' AND chat_id = ? AND target = 'steps'", BETA));
});

await scenario('phase 3 — Audit Mode: steps are only reported (nothing done in Telegram), commands still work; the panel explains it', async () => {
  await olga(B('U'));
  assert.match(olgaScreen().plain, /records and reports the punishments it would decide on its own/);
  await olga(B('U:y'));
  assert.match(olgaScreen().plain, /State: ON/);
  for (const i of [1, 2]) await gmsg(betaChat, Q.abe, `/warn ${i}`, reply(Q.v6));
  const three = await gmsg(betaChat, Q.abe, '/warn 3', reply(Q.v6));
  assert.equal(sent(three, 'restrictChatMember').length, 0, 'not done in Telegram');
  assert.match(toChat(three, BETA)[0].params.text, /Audit Mode, not done: 🔇 Mute/);
  assert.deepEqual([lastPun().kind, lastPun().status], ['mute', 'audit']);
  const manual = await gmsg(betaChat, Q.abe, '/mute 1h', reply(Q.v6));
  assert.equal(sent(manual, 'restrictChatMember').length, 1, 'a command is a human decision: done');
  await olga(`g:${BETA}`);
  assert.match(olgaScreen().plain, /Audit Mode is ON/);
  await olga(B('U:y'));
  assert.match(olgaScreen().plain, /State: OFF/);
  tick(120);
});

await scenario('phase 3 — bans in Telegram itself are recorded (and their unban too); the blacklist bans again on join', async () => {
  const tb = await adminChange(betaChat, Q.abe, Q.rex, { status: 'member' }, { status: 'kicked', until_date: 0 });
  assert.equal(sent(tb).length, 0);
  const p = lastPun();
  assert.deepEqual([p.kind, p.source, p.actor_id, p.user_id, p.status], ['ban', 'telegram', Q.abe.id, Q.rex.id, 'active']);
  assert.ok(row("SELECT id FROM aegis_list_entries WHERE chat_id = ? AND list = 'ban' AND ekey = ?", BETA, String(Q.rex.id)));
  await adminChange(betaChat, Q.abe, Q.rex, { status: 'kicked' }, { status: 'left' });
  assert.equal(row('SELECT status FROM aegis_punishments WHERE id = ?', p.id).status, 'undone');
  assert.equal(row("SELECT count(*) AS n FROM aegis_list_entries WHERE chat_id = ? AND list = 'ban' AND ekey = ?", BETA, String(Q.rex.id)).n, 0);
  await olga(B('L:blk'));
  await olga(B('L:blk:a'));
  const add = await olgaSays(`${Q.rex.id} raid`);
  assert.equal(sent(add, 'banChatMember')[0].params.user_id, Q.rex.id);
  beta.banned.delete(Q.rex.id);
  await adminChange(betaChat, Q.abe, Q.rex, { status: 'kicked' }, { status: 'left' });
  assert.ok(row("SELECT id FROM aegis_list_entries WHERE chat_id = ? AND list = 'blk' AND ekey = ?", BETA, String(Q.rex.id)), 'the blacklist stays');
  const back = await adminChange(betaChat, Q.rex, Q.rex, { status: 'left' }, { status: 'member' });
  assert.equal(sent(back, 'banChatMember')[0].params.user_id, Q.rex.id, 'banned again on join');
  assert.match(toChat(back, BETA)[0].params.text, new RegExp(`🏴 <b>Blacklist ban</b>: ${n('Rex')}`));
  assert.match(toChat(back, BETA)[0].params.text, /Reason: \u2068On the blacklist\u2069/);
  assert.deepEqual([lastPun().source, lastPun().actor_id], ['blacklist', 0]);
  assert.equal(row("SELECT note FROM aegis_list_entries WHERE chat_id = ? AND list = 'blk' AND ekey = ?", BETA, String(Q.rex.id)).note, 'raid', 'the admin\'s note is kept');
  const member = await adminChange(betaChat, Q.v1, Q.v1, { status: 'left' }, { status: 'member' });
  assert.equal(sent(member, 'banChatMember').length, 0, 'others join freely');
  tick(120);
});

await scenario('phase 3 — anti-betrayal: an Aegis admin removing 5 members in a minute is demoted; unban the victims and restore the admin from the alert', async () => {
  await olga(B('B'));
  assert.match(olgaScreen().plain, /Rule: 5 removals or demotions within 1 min/);
  await olga(B('B:n'));
  assert.match(olgaScreen().plain, /Rule: 10 removals/);
  for (let i = 0; i < 3; i += 1) await olga(B('B:n'));
  assert.match(olgaScreen().plain, /Rule: 5 removals/);
  let last = null;
  for (const v of ['v1', 'v2', 'v3', 'v4', 'v5']) last = await adminChange(betaChat, Q.tom, Q[v], { status: 'member' }, { status: 'kicked', until_date: 0 });
  const demote = sent(last, 'promoteChatMember')[0];
  assert.ok(demote, 'demoted');
  assert.equal(demote.params.user_id, Q.tom.id);
  assert.equal(demote.params.can_restrict_members, false);
  assert.ok(!beta.admins.has(Q.tom.id));
  const [alert] = toChat(last, BETA);
  assert.match(alert.params.text, /🚨 <b>Anti-betrayal — \u2068Beta\u2069<\/b>/);
  assert.match(alert.params.text, new RegExp(`${n('Tom')} removed or demoted 5 members within 1 min`));
  assert.match(alert.params.text, /⬇\uFE0F Aegis demoted them/);
  const inc = row('SELECT * FROM aegis_incidents ORDER BY id DESC LIMIT 1');
  assert.deepEqual(alert.params.reply_markup.inline_keyboard[0].map((b) => b.callback_data), [`bt:${inc.id}:v`, `bt:${inc.id}:r`]);
  assert.equal(toChat(last, Q.olga.id).length, 1, 'the creator hears about it privately');
  const extra = await adminChange(betaChat, Q.tom, Q.v6, { status: 'member' }, { status: 'kicked', until_date: 0 });
  assert.equal(toChat(extra, BETA).length, 0, 'one incident per burst');
  const notAllowed = await gpress(Q.abe, BETA, `bt:${inc.id}:v`, midOf(alert));
  assert.match(notAllowed.toast, /Only the creator and Full-access admins/);
  const free = await gpress(Q.olga, BETA, `bt:${inc.id}:v`, midOf(alert));
  assert.match(free.toast, /Unbanned: 5 · failed: 0/);
  assert.equal(sent(free.calls, 'unbanChatMember').length, 5);
  const restore = await gpress(Q.olga, BETA, `bt:${inc.id}:r`, midOf(alert));
  assert.match(restore.toast, /Admin restored/);
  const re = sent(restore.calls, 'promoteChatMember')[0];
  assert.deepEqual([re.params.can_delete_messages, re.params.can_restrict_members, re.params.can_promote_members], [true, true, false]);
  assert.ok(beta.admins.has(Q.tom.id));
  assert.equal(kb(mock.get(BETA, midOf(alert))).length, 0, 'both buttons used');
  tick(120);
  let outside = null;
  for (const v of ['v1', 'v2', 'v3', 'v4', 'v5']) outside = await adminChange(betaChat, Q.abe, Q[v], { status: 'left' }, { status: 'kicked', until_date: 0 });
  assert.equal(sent(outside, 'promoteChatMember').length, 0, 'an admin appointed elsewhere can only be reported');
  assert.match(toChat(outside, BETA)[0].params.text, /appointed outside Aegis/);
  await olga(B('B'));
  assert.match(olgaScreen().plain, /Recent incidents:/);
  assert.match(olgaScreen().plain, new RegExp(`${n('Tom')}: 5 → demoted`));
  await olga(B('B:o'));
  assert.match(olgaScreen().plain, /State: OFF/);
  await olga(B('B:o'));
  tick(120);
});

await scenario('phase 3 — log channel: picked with the chat button, checked (bot can post, you are admin there), receives punishments; categories, test, removal', async () => {
  mock.addChat({ id: LOGS, type: 'channel', title: 'Beta logs', botRights: { can_post_messages: true } }).admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  mock.addChat({ id: OTHER, type: 'channel', title: 'Not mine', botRights: { can_post_messages: true } });
  await olga(B('O'));
  assert.match(olgaScreen().plain, /Log chat: not set/);
  const ask = await olga(B('O:s'));
  assert.deepEqual(sent(ask.calls)[0].params.reply_markup.keyboard[0][0].request_chat, { request_id: 21, chat_is_channel: true, bot_is_member: true });
  const same = await olgaSays(null, { chat_shared: { request_id: 22, chat_id: BETA } });
  assert.match(sent(same)[0].params.text, /must be a different chat/);
  const notMine = await olgaSays(null, { chat_shared: { request_id: 21, chat_id: OTHER } });
  assert.match(sent(notMine)[0].params.text, /You must be an admin of that chat/);
  const ok = await olgaSays(null, { chat_shared: { request_id: 21, chat_id: LOGS } });
  assert.match(toChat(ok, LOGS)[0].params.text, /This chat now receives Aegis's logs for \u2068Beta\u2069/);
  assert.match(toChat(ok, Q.olga.id)[0].params.text, /Logs now go to \u2068Beta logs\u2069/);
  olgaPanel = midOf(toChat(ok, Q.olga.id)[1]);
  const m = await gmsg(betaChat, Q.abe, '/mute 10m noise', reply(Q.noa.id ? Q.v6 : Q.v6));
  const [log] = toChat(m, LOGS);
  assert.match(log.params.text, /🛡 <b>Aegis<\/b> · \u2068Beta\u2069\n⚖\uFE0F Punishment\n🔇 Mute · \u2068V6\u2069 · by \u2068Abe\u2069 · 10 min · \u2068noise\u2069/);
  await olga(B('O:c:punish'));
  const m2 = await gmsg(betaChat, Q.abe, '/unmute', reply(Q.v6));
  assert.equal(toChat(m2, LOGS).length, 0, 'category off');
  await olga(B('O:c:punish'));
  const t1 = await olga(B('O:t'));
  assert.equal(t1.toast, 'Sent.');
  assert.match(toChat(t1.calls, LOGS)[0].params.text, /Test message from Aegis/);
  await olga(B('O:d'));
  assert.match(olgaScreen().plain, /Log chat removed/);
  assert.equal(row("SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = 'log_chat'", BETA).value, '0');
});

await scenario('phase 3 — a Persian group: commands and notices in Persian, right-to-left on every line; a migration carries lists, settings and punishments', async () => {
  const GAMMA = -1009400;
  const g = mock.addChat({ id: GAMMA, type: 'supergroup', title: 'گاما', botRights: { can_restrict_members: true, can_delete_messages: true, can_promote_members: true } });
  g.admins.set(U.ali.id, { status: 'creator', user: U.ali });
  g.members.add(U.bea.id);
  g.people.set(U.bea.id, U.bea);
  const gammaChat = { id: GAMMA, type: 'supergroup', title: 'گاما' };
  await botChange(gammaChat, U.ali, 'left', 'administrator', g.botRights);
  assert.equal(row('SELECT lang FROM aegis_chats WHERE chat_id = ?', GAMMA).lang, 'fa');
  const c = await gmsg(gammaChat, U.ali, 'سکوت ۲ ساعت اسپم', { reply_to_message: { message_id: 1, from: U.bea, chat: gammaChat, date: 0 } });
  const [nt] = toChat(c, GAMMA);
  assert.match(nt.params.text, /🔇 <b>سکوت<\/b>/);
  assert.match(nt.params.text, /⏱ مدت: ۲ ساعت/);
  assert.equal(nt.params.reply_markup.inline_keyboard[0][0].text, '\u200F↩\uFE0F برگرداندن');
  const w = await gmsg(gammaChat, U.ali, 'اخطار', { reply_to_message: { message_id: 1, from: U.bea, chat: gammaChat, date: 0 } });
  assert.match(toChat(w, GAMMA)[0].params.text, /اخطارها: ۱ از ۵/);

  const OLD = -4200;
  const NEWID = -1009500;
  const old = mock.addChat({ id: OLD, type: 'group', title: 'Old', botRights: { can_restrict_members: true } });
  old.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  const oldChat = { id: OLD, type: 'group', title: 'Old' };
  await botChange(oldChat, Q.olga, 'left', 'administrator', old.botRights);
  await gmsg(oldChat, Q.olga, '/warn first', { reply_to_message: { message_id: 1, from: Q.mia, chat: oldChat, date: 0 } });
  rawDatabase().prepare("INSERT INTO aegis_chat_settings (chat_id, key, value, updated_by, updated_at) VALUES (?, 'audit', '1', 0, 0)").run(OLD);
  rawDatabase().prepare("INSERT INTO aegis_list_entries (chat_id, list, ekey, value, added_by, added_at, updated_by, updated_at) VALUES (?, 'bwd', 'x', 'x', 0, 0, 0, 0)").run(OLD);
  mock.addChat({ id: NEWID, type: 'supergroup', title: 'Old', botRights: { can_restrict_members: true } });
  await gmsg(oldChat, Q.olga, null, { migrate_to_chat_id: NEWID });
  for (const t of ['aegis_punishments', 'aegis_chat_settings', 'aegis_list_entries']) {
    assert.equal(row(`SELECT count(*) AS n FROM ${t} WHERE chat_id = ?`, OLD).n, 0, t);
    assert.equal(row(`SELECT count(*) AS n FROM ${t} WHERE chat_id = ?`, NEWID).n, 1, t);
  }
});

// ---------- phase 4: group locks ----------

const P4 = {};
for (const [i, nm] of ['Lia', 'Sam', 'Ada', 'Newbie', 'Nora'].entries()) {
  P4[nm.toLowerCase()] = { id: 800000060 + i, is_bot: false, first_name: nm, language_code: 'en', username: `${nm.toLowerCase()}_p4` };
}
const K = (x) => B(`K:${x}`);
const ids = (calls) => sent(calls, 'deleteMessage').map((c) => c.params.message_id);
const photoOf = (u) => gmsg(betaChat, u, null, { photo: [{ file_id: 'p', file_unique_id: 'p', width: 1, height: 1 }] });
async function lockOn(code, ...more) {
  await olga(K(`l:${code}`));
  if (!/🔒/.test(olgaScreen().plain.split('\n')[0])) await olga(K(`l:${code}:o`));
  for (const m of more) await olga(K(`l:${code}:${m}`));
}
async function lockOff(code) {
  await olga(K(`l:${code}`));
  if (/🔒/.test(olgaScreen().plain.split('\n')[0])) await olga(K(`l:${code}:o`));
}

await scenario('phase 4 — 🔐 locks: 43 in four groups; a member\'s photo is deleted with a notice (one at a time, the old one replaced); admins and VIPs are never caught', async () => {
  tick(120);
  for (const u of Object.values(P4)) {
    beta.members.add(u.id);
    beta.people.set(u.id, u);
  }
  const c = await olgaSays('/config');
  olgaPanel = midOf(sent(c)[0]);
  await olga(`g:${BETA}`);
  await olga(B('K'));
  const home = olgaScreen().plain;
  assert.match(home, /🔐 Locks of \u2068Beta\u2069/);
  for (const [nm, total] of [['🖼 Media', 14], ['🔤 Text and links', 13], ['🧹 Content', 10], ['🚦 Behaviour', 6]]) assert.ok(home.includes(`• ${nm}: 0 of ${total} on`), nm);
  assert.match(home, /«New members» means joined in the last 1 d/);
  await olga(K('c:media'));
  assert.equal(dataOf(olgaScreen()).filter((d) => d.includes(':K:l:')).length, 14);
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('🔓 🖼 Photos'));
  await olga(K('l:photo'));
  assert.match(olgaScreen().plain, /🔓 🖼 Photos — off/);
  await olga(K('l:photo:o'));
  assert.match(olgaScreen().plain, /🔒 🖼 Photos — on/);
  assert.match(olgaScreen().plain, /🗑 The message is deleted/);
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'lock.set' AND chat_id = ? AND target = 'photo'", BETA), 'logged');
  const first = msgId;
  const r = await photoOf(P4.lia);
  assert.deepEqual(ids(r), [first]);
  assert.ok(!mock.get(BETA, first), 'gone from the chat');
  assert.match(toChat(r, BETA)[0].params.text, /⛔\uFE0F \u2068Lia\u2069: «Photos» is locked here\./);
  assert.equal(row("SELECT action FROM aegis_lock_hits WHERE chat_id = ? AND code = 'photo' ORDER BY id DESC LIMIT 1", BETA).action, 'deleted');
  const quick = await photoOf(P4.lia);
  assert.equal(ids(quick).length, 1, 'deleted again');
  assert.equal(toChat(quick, BETA).length, 0, 'no second notice within 5 s');
  tick(10);
  const later = await photoOf(P4.sam);
  assert.equal(ids(later).length, 2, 'the message and the previous notice');
  assert.equal(toChat(later, BETA).length, 1);
  assert.equal(ids(await photoOf(Q.abe)).length, 0, 'admins are exempt');
  assert.equal(ids(await photoOf(Q.noa)).length, 0, 'VIPs are exempt');
  assert.equal(ids(await gmsg(betaChat, P4.lia, 'just text')).length, 0, 'other content is fine');
});

await scenario('phase 4 — a lock\'s own settings: punishment and duration, custom notice (escaped), log channel, allowed links; undo; keep instead of delete', async () => {
  tick(10);
  rawDatabase().prepare("INSERT INTO aegis_chat_settings (chat_id, key, value, updated_by, updated_at) VALUES (?, 'log_chat', ?, 0, 0) ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value")
    .run(BETA, String(LOGS));
  await lockOn('link', 'a', 'a', 'd', 'd');
  assert.match(olgaScreen().plain, /⚖\uFE0F Punishment: mute · 1 h/);
  assert.match(olgaScreen().plain, /Exceptions: the «Allowed links» list/);
  const ask = await olga(K('l:link:t'));
  assert.match(sent(ask.calls)[0].params.text, /Use \{user\} for the member and \{lock\} for the lock's name/);
  const saved = await olgaSays('No links here, {user}! <b>');
  assert.match(sent(saved)[0].params.text, /Notice saved: «No links here, \{user\}! &lt;b&gt;»/);
  olgaPanel = midOf(sent(saved)[0]);
  rawDatabase().prepare("INSERT INTO aegis_list_entries (chat_id, list, ekey, value, added_by, added_at, updated_by, updated_at) VALUES (?, 'aln', 'example.org', 'example.org', 0, 0, 0, 0)").run(BETA);
  const fine = await gmsg(betaChat, P4.lia, 'docs at https://docs.example.org/a', { entities: [{ type: 'url', offset: 8, length: 26 }] });
  assert.equal(ids(fine).length, 0, 'an allowed domain (and its subdomains)');
  const id = msgId;
  const bad = await gmsg(betaChat, P4.lia, 'buy at spam.io now', { entities: [{ type: 'url', offset: 7, length: 7 }] });
  assert.ok(ids(bad).includes(id));
  const mute = sent(bad, 'restrictChatMember')[0];
  assert.deepEqual([mute.params.user_id, mute.params.until_date], [P4.lia.id, nowS() + 3600]);
  const [nt] = toChat(bad, BETA);
  assert.match(nt.params.text, /No links here, \u2068Lia\u2069! &lt;b&gt;/);
  assert.match(nt.params.text, /🔇 Mute · 1 h/);
  const p = lastPun();
  assert.deepEqual([p.source, p.reason, p.actor_id, p.kind], ['lock', 'Lock: Links', 0, 'mute']);
  assert.equal(nt.params.reply_markup.inline_keyboard[0][0].callback_data, `pu:${p.id}`);
  const logged = toChat(bad, LOGS).map((x) => x.params.text).join('\n');
  assert.match(logged, /🔐 Deleted a message of \u2068Lia\u2069 — Links/);
  assert.match(logged, /⚖\uFE0F Punishment\n🔇 Mute · \u2068Lia\u2069 · by Aegis · 1 h/, 'the punishment is logged too');
  const undo = await gpress(Q.abe, BETA, `pu:${p.id}`, midOf(nt));
  assert.equal(undo.toast, '↩\uFE0F Undone.');
  await olga(K('l:link:x'));
  assert.match(olgaScreen().plain, /The message is kept/);
  tick(10);
  const keptId = msgId;
  const kept = await gmsg(betaChat, P4.sam, 'see spam.io', { entities: [{ type: 'url', offset: 4, length: 7 }] });
  assert.ok(!ids(kept).includes(keptId), 'kept');
  assert.equal(sent(kept, 'restrictChatMember').length, 1, 'still punished');
  assert.match(toChat(kept, LOGS).map((x) => x.params.text).join('\n'), /Caught a message of \u2068Sam\u2069 \(kept\)/);
  await olga(K('l:link:x'));
  await olga(K('l:link:a'));
  await olga(K('l:link:a'));
  await olga(K('l:link:a'));
  await olga(K('l:link:a'));
  assert.match(olgaScreen().plain, /⚖\uFE0F Punishment: none/);
  tick(10);
});

await scenario('phase 4 — language locks never delete a mixed message for one foreign word, at any sensitivity; a mostly-English message is caught', async () => {
  await lockOff('link');
  await lockOn('lang_latin');
  assert.match(olgaScreen().plain, /Sensitivity: medium — at least half of the letters/);
  const mixed = 'سلام دوستان Hello امروز خوبید؟';
  assert.equal(ids(await gmsg(betaChat, P4.lia, mixed)).length, 0);
  await olga(K('l:lang_latin:s'));
  assert.match(olgaScreen().plain, /Sensitivity: high/);
  assert.equal(ids(await gmsg(betaChat, P4.lia, mixed)).length, 0, 'not even at high sensitivity');
  assert.equal(ids(await gmsg(betaChat, P4.lia, 'سلام، لینکش اینه example.com', { entities: [{ type: 'url', offset: 17, length: 11 }] })).length, 0,
    'links are not words');
  const id = msgId;
  assert.ok(ids(await gmsg(betaChat, P4.lia, 'Hello everyone, buy my course today')).includes(id));
  await lockOff('lang_latin');
  await lockOn('lang_fa');
  const fa = msgId;
  assert.ok(ids(await gmsg(betaChat, P4.sam, 'سلام به همه دوستان')).includes(fa));
  assert.equal(ids(await gmsg(betaChat, P4.sam, 'Good morning all, merci ممنون')).length, 0, 'one Persian word in an English message');
  await lockOff('lang_fa');
  tick(10);
});

await scenario('phase 4 — exceptions: trusted list (switchable), members exempted by hand; «new members only» uses the join time', async () => {
  rawDatabase().prepare("INSERT INTO aegis_list_entries (chat_id, list, ekey, value, user_id, added_by, added_at, updated_by, updated_at) VALUES (?, 'tru', ?, 'Sam', ?, 0, 0, 0, 0)")
    .run(BETA, String(P4.sam.id), P4.sam.id);
  assert.equal(ids(await photoOf(P4.sam)).length, 0, 'trusted members are exempt by default');
  await olga(K('l:photo:et'));
  assert.match(olgaScreen().plain, /trusted list: OFF/);
  assert.ok(ids(await photoOf(P4.sam)).length >= 1, 'not any more');
  await olga(K('l:photo:et'));
  await olga(K('l:photo:e'));
  assert.match(olgaScreen().plain, /Exempt from «Photos»: 0 of 20/);
  const ask = await olga(K('l:photo:ea'));
  assert.deepEqual(sent(ask.calls)[0].params.reply_markup.keyboard[0][0].request_users, { request_id: 31, max_quantity: 10 });
  const add = await olgaSays(null, { users_shared: { request_id: 31, users: [{ user_id: P4.ada.id, first_name: 'Ada' }] } });
  assert.match(sent(add)[0].params.text, /🙋 1 added/);
  olgaPanel = midOf(sent(add)[1]);
  assert.match(olgaScreen().plain, new RegExp(`• ${n('Ada')} — ${P4.ada.id}`));
  assert.equal(ids(await photoOf(P4.ada)).length, 0, 'exempt by hand');
  await olga(K(`l:photo:er:${P4.ada.id}`));
  assert.match(olgaScreen().plain, /is no longer exempt/);
  tick(10);
  await lockOn('sticker', 'w');
  assert.match(olgaScreen().plain, /Applies to: new members only \(joined in the last 1 d\)/);
  await adminChange(betaChat, P4.newbie, P4.newbie, { status: 'left' }, { status: 'member' });
  assert.ok(row('SELECT joined_at FROM aegis_members WHERE chat_id = ? AND user_id = ?', BETA, P4.newbie.id));
  const sticker = (u) => gmsg(betaChat, u, null, { sticker: { file_id: 's', file_unique_id: 's', type: 'regular', width: 1, height: 1, is_animated: false, is_video: false } });
  assert.equal(ids(await sticker(P4.newbie)).length >= 1, true, 'a new member is caught');
  assert.equal(ids(await sticker(P4.lia)).length, 0, 'an older member is not');
  tick(25 * 3600);
  assert.equal(ids(await sticker(P4.newbie)).length, 0, 'no longer new after a day');
  await olga(K('w'));
  assert.match(olgaScreen().plain, /joined in the last 3 d/);
  assert.ok(ids(await sticker(P4.newbie)).length >= 1, 'the window is a setting');
  await olga(K('w'));
  await olga(K('w'));
  await olga(K('w'));
  await lockOff('sticker');
  tick(10);
});

await scenario('phase 4 — banned words with a warning (the step ladder applies), stretched words, sensitivity «high» and allowed words', async () => {
  await lockOn('badword', 'a');
  assert.match(olgaScreen().plain, /⚖\uFE0F Punishment: warning · —/);
  const id = msgId;
  const w = await gmsg(betaChat, P4.nora, 'this is spaaaam');
  assert.ok(ids(w).includes(id), 'stretched word, medium sensitivity');
  assert.match(toChat(w, BETA)[0].params.text, /⚠\uFE0F Warnings: 1 of 5/);
  assert.equal(lastPun().kind, 'warn');
  tick(10);
  assert.equal(ids(await gmsg(betaChat, P4.nora, 'antispam tools')).length, 0);
  await olga(K('l:badword:s'));
  assert.ok(ids(await gmsg(betaChat, P4.nora, 'antispam tools')).length >= 1, 'high: inside other words');
  rawDatabase().prepare("INSERT INTO aegis_list_entries (chat_id, list, ekey, value, added_by, added_at, updated_by, updated_at) VALUES (?, 'gwd', 'antispam', 'antispam', 0, 0, 0, 0)").run(BETA);
  tick(10);
  assert.equal(ids(await gmsg(betaChat, P4.nora, 'antispam tools')).length, 0, 'an allowed word');
  await lockOff('badword');
  tick(10);
});

await scenario('phase 4 — behaviour locks: service messages, bots added by members (allowed bots stay), edits, commands for other bots, forwards, posting as a channel', async () => {
  await lockOn('service');
  const join = msgId;
  const s = await gmsg(betaChat, P4.lia, null, { new_chat_members: [P4.nora] });
  assert.deepEqual(ids(s), [join], 'the join notice is deleted');
  await lockOn('bots');
  assert.match(olgaScreen().plain, /Exceptions: the «Allowed bots» list/);
  rawDatabase().prepare("INSERT INTO aegis_list_entries (chat_id, list, ekey, value, added_by, added_at, updated_by, updated_at) VALUES (?, 'bot', 'helper_bot', '@helper_bot', 0, 0, 0, 0)").run(BETA);
  const spam = { id: 7300000001, is_bot: true, first_name: 'Promo', username: 'spam_promo_bot' };
  const helper = { id: 7300000002, is_bot: true, first_name: 'Helper', username: 'helper_bot' };
  tick(10);
  const b = await gmsg(betaChat, P4.lia, null, { new_chat_members: [spam, helper] });
  assert.deepEqual(sent(b, 'banChatMember').map((x) => x.params.user_id), [spam.id], 'only the unwanted bot');
  assert.equal(sent(b, 'unbanChatMember')[0].params.user_id, spam.id);
  assert.match(toChat(b, BETA)[0].params.text, /\u2068Lia\u2069 added \u2068@spam_promo_bot\u2069: bots can be added only by admins/);
  const byAdmin = await gmsg(betaChat, Q.abe, null, { new_chat_members: [spam] });
  assert.equal(sent(byAdmin, 'banChatMember').length, 0, 'admins may add bots');
  await lockOff('service');
  await lockOff('bots');
  tick(10);
  await lockOn('edit');
  const e = msgId;
  await gmsg(betaChat, P4.lia, 'original');
  const ed = await run(H.edited_message, { message_id: e, from: P4.lia, chat: betaChat, date: 0, edit_date: 1, text: 'changed' });
  assert.equal(ids(ed)[0], e, 'the edited message (then the previous lock notice)');
  await lockOff('edit');
  await lockOn('invite');
  const e2 = msgId;
  await gmsg(betaChat, P4.lia, 'hello');
  tick(10);
  const ed2 = await run(H.edited_message, { message_id: e2, from: P4.lia, chat: betaChat, date: 0, edit_date: 2, text: 'join t.me/+AbCdEfGh',
    entities: [{ type: 'url', offset: 5, length: 14 }] });
  assert.deepEqual(ids(ed2).slice(0, 1), [e2], 'an edit that adds a forbidden link is caught by that lock');
  await lockOff('invite');
  tick(10);
  await lockOn('command');
  const cm = msgId;
  assert.ok(ids(await gmsg(betaChat, P4.lia, '/start@other_bot', { entities: [{ type: 'bot_command', offset: 0, length: 16 }] })).includes(cm));
  assert.equal(ids(await gmsg(betaChat, P4.lia, '/config', { entities: [{ type: 'bot_command', offset: 0, length: 7 }] })).length, 0, 'Aegis\'s own command');
  await lockOff('command');
  await lockOn('forward');
  tick(10);
  const fw = msgId;
  assert.ok(ids(await gmsg(betaChat, P4.lia, 'promo', { forward_origin: { type: 'channel', chat: { id: -1007777, type: 'channel', title: 'Promo' }, message_id: 1, date: 0 } }))
    .includes(fw));
  assert.equal(ids(await gmsg(betaChat, P4.lia, 'fwd', { forward_origin: { type: 'user', sender_user: P4.sam, date: 0 } })).length, 0, 'medium: a person\'s message is fine');
  await lockOff('forward');
  await lockOn('as_channel');
  tick(10);
  const ch = msgId;
  const asCh = await gmsg(betaChat, { id: 136817688, is_bot: true, first_name: 'Channel' }, 'buy', { sender_chat: { id: -1008888, type: 'channel', title: 'Promo' } });
  assert.ok(ids(asCh).includes(ch));
  assert.equal(sent(asCh, 'restrictChatMember').length + sent(asCh, 'banChatMember').length, 0, 'the person is hidden: nobody punished');
  assert.match(toChat(asCh, BETA)[0].params.text, /⛔\uFE0F \u2068Promo\u2069: «Posting as a channel» is locked here/);
  const anon = await gmsg(betaChat, { id: 1087968824, is_bot: true, first_name: 'Group' }, 'admin speaking', { sender_chat: betaChat });
  assert.equal(ids(anon).length, 0, 'the anonymous admin is never caught');
  await lockOff('as_channel');
  tick(10);
});

await scenario('📢 a channel writing in the group: «Posting as a channel» can ban the channel itself (no time, undo); /ban and /unban on a channel\'s message or its id; the group itself, its linked channel and other commands refused', async () => {
  await lockOn('as_channel');
  await olga(K('l:as_channel:a'));
  let m = olgaScreen();
  assert.match(m.plain, /⚖️ Punishment: ban the channel · —/);
  assert.ok(!dataOf(m).includes(K('l:as_channel:d')), 'no time for a channel');
  await olga(K('l:as_channel:a'));
  assert.match(olgaScreen().plain, /⚖️ Punishment: none · —/, 'two choices: none and ban the channel');
  await olga(K('l:as_channel:a'));
  tick(10);
  const spam = { id: -1001888800001, type: 'channel', title: 'Spam Promo' };
  mock.addChat({ ...spam });
  const asCh = (text, extra = {}) => gmsg(betaChat, { id: 136817688, is_bot: true, first_name: 'Channel' }, text, { sender_chat: spam, ...extra });
  const c1 = await asCh('buy');
  assert.equal(sent(c1, 'banChatSenderChat')[0].params.sender_chat_id, spam.id);
  assert.ok(beta.bannedSenders.has(spam.id));
  const [note] = toChat(c1, BETA);
  assert.match(note.params.text, new RegExp(`${n('Spam Promo')}[^]*until lifted`));
  const p = lastPun();
  assert.deepEqual([Number(p.user_id), p.kind, Number(p.until), p.source, p.status], [spam.id, 'ban', 0, 'lock', 'active']);
  assert.equal(note.params.reply_markup.inline_keyboard[0][0].callback_data, `pu:${p.id}`);
  assert.equal(row("SELECT value FROM aegis_list_entries WHERE chat_id = ? AND list = 'ban' AND ekey = ?", BETA, String(spam.id)).value, 'Spam Promo');
  const undo = await gpress(Q.abe, BETA, `pu:${p.id}`, midOf(note));
  assert.equal(undo.toast, '↩️ Undone.');
  assert.equal(sent(undo.calls, 'unbanChatSenderChat')[0].params.sender_chat_id, spam.id);
  assert.match(toChat(undo.calls, BETA)[0].params.text, new RegExp(`Ban of ${n('Spam Promo')} undone`));
  assert.ok(!beta.bannedSenders.has(spam.id));
  /* the linked channel's posts and the anonymous admin are never banned */
  rawDatabase().prepare('UPDATE aegis_chats SET linked_id = ? WHERE chat_id = ?').run(-1008890, BETA);
  const linked = { id: -1008890, type: 'channel', title: 'Beta News' };
  const lf = await gmsg(betaChat, { id: 777000, is_bot: true, first_name: 'Telegram' }, 'news', { sender_chat: linked, is_automatic_forward: true });
  assert.equal(sent(lf, 'banChatSenderChat').length, 0);
  const anon = await gmsg(betaChat, { id: 1087968824, is_bot: true, first_name: 'Group' }, 'admin speaking', { sender_chat: betaChat });
  assert.equal(sent(anon, 'banChatSenderChat').length, 0);
  await lockOff('as_channel');
  tick(10);
  /* commands: a reply to the channel's message, or its id */
  const onCh = { reply_to_message: { message_id: 1, from: { id: 136817688, is_bot: true, first_name: 'Channel' }, sender_chat: spam, chat: betaChat, date: 0, text: 'buy' } };
  const b = await gmsg(betaChat, Q.abe, '/ban 1d ads', onCh);
  assert.equal(sent(b, 'banChatSenderChat')[0].params.sender_chat_id, spam.id);
  const [bn] = toChat(b, BETA);
  assert.match(bn.params.text, new RegExp(`<b>Ban</b>: ${n('Spam Promo')}`));
  assert.match(toChat(b, BETA).map((x) => x.params.text).join('\n'), /no time limit: it lasts until \/unban/);
  assert.deepEqual([Number(lastPun().user_id), lastPun().actor_id, lastPun().reason, Number(lastPun().until)], [spam.id, Q.abe.id, 'ads', 0]);
  const w = await gmsg(betaChat, Q.abe, '/warn', onCh);
  assert.match(toChat(w, BETA)[0].params.text, /can only be banned \(\/ban\) or unbanned \(\/unban\)/);
  const nobody = await gmsg(betaChat, Q.max, '/ban', onCh);
  assert.equal(sent(nobody, 'banChatSenderChat').length, 0, 'a member can\'t');
  const self = await gmsg(betaChat, Q.abe, '/ban', { reply_to_message: { message_id: 1, from: { id: 1087968824, is_bot: true, first_name: 'Group' }, sender_chat: betaChat, chat: betaChat, date: 0, text: 'x' } });
  assert.match(toChat(self, BETA)[0].params.text, /from the group itself/);
  const lk = await gmsg(betaChat, Q.abe, '/ban', { reply_to_message: { message_id: 1, from: { id: 777000, is_bot: true, first_name: 'Telegram' }, sender_chat: linked, chat: betaChat, date: 0, text: 'x', is_automatic_forward: true } });
  assert.match(toChat(lk, BETA)[0].params.text, /the group's linked channel/);
  assert.equal(sent(lk, 'banChatSenderChat').length, 0);
  const ub = await gmsg(betaChat, Q.abe, `/unban ${spam.id}`);
  assert.equal(sent(ub, 'unbanChatSenderChat')[0].params.sender_chat_id, spam.id);
  assert.match(toChat(ub, BETA)[0].params.text, new RegExp(`${n('Spam Promo')} was unbanned`));
  assert.equal(row("SELECT count(*) AS n FROM aegis_list_entries WHERE chat_id = ? AND list = 'ban' AND ekey = ?", BETA, String(spam.id)).n, 0);
  const byId = await gmsg(betaChat, Q.abe, `/ban ${spam.id}`);
  assert.equal(sent(byId, 'getChat')[0].params.chat_id, spam.id, 'its title asked from Telegram');
  assert.equal(sent(byId, 'banChatSenderChat')[0].params.sender_chat_id, spam.id);
  const fed = await gmsg(betaChat, Q.abe, `/fban ${spam.id}`);
  assert.equal(sent(fed, 'banChatMember').length + sent(fed, 'banChatSenderChat').length, 0, 'federations ban people only');
  await gmsg(betaChat, Q.abe, `/unban ${spam.id}`);
  rawDatabase().prepare('UPDATE aegis_chats SET linked_id = 0 WHERE chat_id = ?').run(BETA);
  tick(10);
});

await scenario('🎭 blocked sticker packs: a sticker from a pack on the list is removed with a notice; stickers from other packs stay', async () => {
  rawDatabase().prepare("INSERT INTO aegis_list_entries (chat_id, list, ekey, value, user_id) VALUES (?, 'stk', 'badpack', 'BadPack', 0)").run(BETA);
  await lockOn('stickerpack');
  assert.match(olgaScreen().plain, /Blocked sticker packs[^]*Other stickers stay/);
  tick(10);
  const st = (set) => gmsg(betaChat, P4.lia, null, { sticker: { file_id: `s${set}`, file_unique_id: `s${set}`, width: 512, height: 512, is_animated: false, is_video: false, type: 'regular', set_name: set } });
  const bad = msgId;
  const r = await st('BadPack');
  assert.ok(ids(r).includes(bad));
  assert.match(toChat(r, BETA)[0].params.text, /«Blocked sticker packs» is locked here/);
  tick(10);
  const good = msgId;
  assert.ok(!ids(await st('GoodPack')).includes(good), 'another pack stays');
  await lockOff('stickerpack');
  rawDatabase().prepare("DELETE FROM aegis_list_entries WHERE chat_id = ? AND list = 'stk'").run(BETA);
  tick(10);
});

await scenario('phase 4 — Audit Mode: a lock only records and logs (nothing deleted, nobody punished, nothing posted in the group)', async () => {
  await olga(B('U:y'));
  await olga(K('l:photo:a'));
  const r = await photoOf(P4.lia);
  assert.equal(ids(r).length, 0);
  assert.equal(toChat(r, BETA).length, 0);
  assert.equal(sent(r, 'restrictChatMember').length, 0);
  assert.equal(row("SELECT action FROM aegis_lock_hits WHERE chat_id = ? AND code = 'photo' ORDER BY id DESC LIMIT 1", BETA).action, 'audit');
  assert.deepEqual([lastPun().kind, lastPun().status], ['warn', 'audit']);
  assert.match(toChat(r, LOGS).map((x) => x.params.text).join('\n'), /Audit Mode — would have acted on a message of \u2068Lia\u2069: Photos/);
  await olga(K('l:photo'));
  assert.match(olgaScreen().plain, /Audit Mode is on: locks only record and report/);
  await olga(B('U:y'));
  await olga(K('l:photo:a'));
  await olga(K('l:photo:a'));
  await olga(K('l:photo:a'));
  await olga(K('l:photo:a'));
  await olga(K('l:photo:a'));
  assert.match(olgaScreen().plain, /Punishment: none/);
  tick(10);
});

await scenario('phase 4 — recent catches, levels (View can\'t change locks; stronger punishments need «Ban users»), all locks off with confirmation', async () => {
  await olga(K('l:photo:h'));
  assert.match(olgaScreen().plain, /Recent catches — 🖼 Photos/);
  assert.match(olgaScreen().plain, new RegExp(`${n('Lia')}: deleted`));
  assert.match(olgaScreen().plain, new RegExp(`${n('Lia')}: audit only · Warning`));
  const bc = await dm(Q.ben, '/config');
  const benPanel = midOf(sent(bc)[0]);
  await press(Q.ben, `g:${BETA}`, benPanel);
  await press(Q.ben, K('l:photo'), benPanel);
  const deny = await press(Q.ben, K('l:photo:o'), benPanel);
  assert.match(deny.toast, /needs access level «Settings»/);
  rawDatabase().prepare('INSERT INTO aegis_access (chat_id, user_id, level, set_by, set_at) VALUES (?, ?, 2, ?, 0) ON CONFLICT(chat_id, user_id) DO UPDATE SET level = 2')
    .run(BETA, Q.ben.id, Q.olga.id);
  await press(Q.ben, K('l:photo:a'), benPanel);
  const toMute = await press(Q.ben, K('l:photo:a'), benPanel);
  assert.match(toMute.toast, /need Telegram's «Ban users» right/);
  assert.match(screenOf(Q.ben, benPanel).plain, /Punishment: none/, 'none → warning → back to none: no mute without the right');
  await olga(B('K'));
  assert.match(olgaScreen().plain, /🖼 Media: 1 of 14 on/);
  await olga(K('z'));
  assert.match(olgaScreen().plain, /Turn every lock in \u2068Beta\u2069 off\?/);
  await olga(K('zy'));
  assert.match(olgaScreen().plain, /🔓 1 locks turned off/);
  assert.match(olgaScreen().plain, /🖼 Media: 0 of 14 on/);
  assert.equal(ids(await photoOf(P4.lia)).length, 0);
});

await scenario('phase 4 — a Persian group: the lock notice in Persian, right-to-left on every line', async () => {
  const GAMMA = -1009400;
  rawDatabase().prepare("INSERT INTO aegis_locks (chat_id, code, enabled, config, updated_by, updated_at) VALUES (?, 'photo', 1, ?, 0, 0)")
    .run(GAMMA, JSON.stringify({ on: 1 }));
  const gammaChat = { id: GAMMA, type: 'supergroup', title: 'گاما' };
  const r = await gmsg(gammaChat, U.bea, null, { photo: [{ file_id: 'p', file_unique_id: 'p', width: 1, height: 1 }] });
  assert.equal(ids(r).length, 1);
  assert.match(toChat(r, GAMMA)[0].params.text, /⛔\uFE0F \u2068Béa\u2069: «عکس» در اینجا قفل است\./);
});

// ---------- phase 5: group security and federations ----------

const P5 = {};
for (const [i, nm] of ['Ivy', 'Joe', 'Kim', 'Lou', 'Moe', 'Ned', 'Oli', 'Pat', 'Ann', 'Req', 'Rex2'].entries()) {
  P5[nm.toLowerCase()] = { id: 800000080 + i, is_bot: false, first_name: nm, language_code: 'en', ...(nm === 'Ann' ? {} : { username: `${nm.toLowerCase()}_p5` }) };
}
const DELTA = -1009600;
const EPS = -1009700;
const deltaChat = { id: DELTA, type: 'supergroup', title: 'Delta', username: 'delta_group' };
let delta = null;
const S = (x) => `g:${DELTA}:S${x ? `:${x}` : ''}`;
const D = (x) => `g:${DELTA}:${x}`;
const dmsg = (u, text, extra = {}) => gmsg(deltaChat, u, text, extra);
const joinDelta = (u) => adminChange(deltaChat, u, u, { status: 'left' }, { status: 'member' });
async function moduleOn(code) {
  await olga(S(`m:${code}`));
  if (!/🟢/.test(olgaScreen().plain.split('\n')[0])) await olga(S(`m:${code}:on`));
}
async function moduleOff(code) {
  await olga(S(`m:${code}`));
  if (/🟢/.test(olgaScreen().plain.split('\n')[0])) await olga(S(`m:${code}:on`));
}

await scenario('phase 5 — 🔰 security: nine modules; anti-flood (too many messages, the same message again) — deleted, muted once, notice', async () => {
  tick(600);
  delta = mock.addChat({ id: DELTA, type: 'supergroup', title: 'Delta', username: 'delta_group', botRights: { can_manage_chat: true, can_change_info: true,
    can_delete_messages: true, can_restrict_members: true, can_invite_users: true, can_pin_messages: true, can_promote_members: true } });
  delta.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  delta.admins.set(Q.abe.id, { status: 'administrator', user: Q.abe, rights: { can_manage_chat: true, can_delete_messages: true, can_restrict_members: true }, promotedBy: Q.olga.id });
  for (const u of Object.values(P5)) {
    delta.members.add(u.id);
    delta.people.set(u.id, u);
  }
  await botChange(deltaChat, Q.olga, 'left', 'administrator', delta.botRights);
  rawDatabase().prepare('UPDATE aegis_chats SET reminder = 0 WHERE chat_id = ?').run(DELTA);
  const c = await olgaSays('/config');
  olgaPanel = midOf(sent(c)[0]);
  await olga(`g:${DELTA}`);
  await olga(S());
  const home = olgaScreen().plain;
  assert.match(home, /🔰 Security of \u2068Delta\u2069/);
  assert.equal((home.match(/⚪\uFE0F/g) || []).length, 9);
  await moduleOn('flood');
  assert.match(olgaScreen().plain, /• Limit: 5/);
  assert.match(olgaScreen().plain, /• Within: 5 s/);
  assert.match(olgaScreen().plain, /• Punishment: mute/);
  for (let i = 0; i < 5; i += 1) assert.equal(ids(await dmsg(P5.ivy, `msg ${i}`)).length, 0, `message ${i + 1} is fine`);
  const sixth = msgId;
  const f6 = await dmsg(P5.ivy, 'msg 6');
  assert.ok(ids(f6).includes(sixth));
  const mute = sent(f6, 'restrictChatMember')[0];
  assert.deepEqual([mute.params.user_id, mute.params.until_date], [P5.ivy.id, nowS() + 600]);
  assert.match(toChat(f6, DELTA)[0].params.text, /🔰 \u2068Ivy\u2069, your message was stopped: Anti-flood\./);
  assert.equal(lastPun().source, 'security');
  const f7 = await dmsg(P5.ivy, 'msg 7');
  assert.equal(ids(f7).length, 1, 'still deleted');
  assert.equal(sent(f7, 'restrictChatMember').length, 0, 'punished once per window');
  tick(30);
  await dmsg(P5.joe, 'same text');
  await dmsg(P5.joe, 'same text');
  const third = msgId;
  assert.ok(ids(await dmsg(P5.joe, 'same text')).includes(third), 'the same message a third time');
  assert.equal(ids(await dmsg(Q.abe, 'admin chatting')).length, 0);
  tick(30);
  for (const uid of ['a', 'b', 'c']) {
    assert.equal(ids(await dmsg(P5.kim, null, { photo: [{ file_id: uid, file_unique_id: `album-${uid}`, width: 1, height: 1 }] })).length, 0, 'different photos are not «the same message»');
  }
  await moduleOff('flood');
  tick(30);
});

await scenario('phase 5 — advanced anti-link: full-width letters, look-alike dots, "dot", button links; links to the group itself and allowed sites pass', async () => {
  await moduleOn('antilink');
  for (const [text, why] of [['visit ｓｐａｍ．ｃｏｍ now', 'full-width'], ['go to spam。net today', 'ideographic dot'], ['see example(dot)biz', '"dot"'],
    ['spam\u200B.io is great', 'zero-width inside']]) {
    tick(10);
    const id = msgId;
    assert.ok(ids(await dmsg(P5.joe, text)).includes(id), why);
  }
  tick(10);
  assert.equal(ids(await dmsg(P5.joe, 'our group: t.me/delta_group')).length, 0, 'a link to this group');
  rawDatabase().prepare("INSERT INTO aegis_list_entries (chat_id, list, ekey, value, added_by, added_at, updated_by, updated_at) VALUES (?, 'aln', 'docs.org', 'docs.org', 0, 0, 0, 0)").run(DELTA);
  assert.equal(ids(await dmsg(P5.joe, 'read help.docs.org please')).length, 0, 'an allowed site');
  const id = msgId;
  const btnMsg = await dmsg(P5.joe, 'tap', { via_bot: { id: 5, is_bot: true, first_name: 'x' }, reply_markup: { inline_keyboard: [[{ text: 'Go', url: 'https://promo.xyz' }]] } });
  assert.ok(ids(btnMsg).includes(id), 'a link on a button');
  await moduleOff('antilink');
  tick(30);
});

await scenario('phase 5 — anti-ads / tabchi: a new member\'s first ad; the same ad posted in another group too', async () => {
  await moduleOn('antiads');
  assert.match(olgaScreen().plain, /• Punishment: mute/);
  assert.match(olgaScreen().plain, /• Duration: 1 d/);
  await joinDelta(P5.kim);
  const id = msgId;
  const ad = await dmsg(P5.kim, 'join @promo_deals for free crypto', { entities: [{ type: 'mention', offset: 5, length: 12 }] });
  assert.ok(ids(ad).includes(id));
  assert.equal(sent(ad, 'restrictChatMember')[0].params.until_date, nowS() + 86400);
  assert.match(toChat(ad, DELTA)[0].params.text, /Anti-ads \/ tabchi/);
  tick(10);
  const eps = mock.addChat({ id: EPS, type: 'supergroup', title: 'Eps', botRights: delta.botRights });
  eps.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  eps.members.add(P5.lou.id);
  const epsChat = { id: EPS, type: 'supergroup', title: 'Eps' };
  await botChange(epsChat, Q.olga, 'left', 'administrator', eps.botRights);
  rawDatabase().prepare("INSERT INTO aegis_guards (chat_id, code, enabled, config) VALUES (?, 'antiads', 1, ?)").run(EPS, JSON.stringify({ on: 1, a: 'none', del: 1 }));
  const text = 'Best deals every day at @deal_hub';
  const ent = { entities: [{ type: 'mention', offset: 24, length: 9 }] };
  assert.equal(ids(await gmsg(epsChat, P5.lou, text, ent)).length, 0, 'once is not enough');
  tick(5);
  const xg = msgId;
  assert.ok(ids(await dmsg(P5.lou, text, ent)).includes(xg), 'the same ad in a second group');
  await moduleOff('antiads');
  tick(30);
});

await scenario('phase 5 — suspicious content: invisible characters, look-alike letters, scam text, dangerous files, the same media again', async () => {
  await moduleOn('suspicious');
  for (const [extra, why] of [[{ text: 'hello\u202Eworld' }, 'bidi override'], [{ text: 'Log in to your раypal account' }, 'look-alike letters'],
    [{ text: 'Telegram Support: verify your account here' }, 'scam text'], [{ document: { file_id: 'd', file_unique_id: 'd1', file_name: 'invoice.pdf.exe' } }, 'double extension']]) {
    tick(10);
    const id = msgId;
    assert.ok(ids(await dmsg(P5.lou, extra.text || null, extra)).includes(id), why);
  }
  tick(10);
  const photo = { photo: [{ file_id: 'p', file_unique_id: 'same-photo', width: 1, height: 1 }] };
  assert.equal(ids(await dmsg(P5.oli, null, photo)).length, 0);
  assert.equal(ids(await dmsg(P5.pat, null, photo)).length, 0);
  const third = msgId;
  assert.ok(ids(await dmsg(P5.oli, null, photo)).includes(third), 'the third time in a day');
  assert.equal(ids(await dmsg(P5.oli, 'a normal message, ممنون')).length, 0);
  await moduleOff('suspicious');
  tick(30);
});

await scenario('phase 5 — captcha: newcomers muted until they press the right emoji; wrong presses, others\' presses, admin approval, timeout → kicked', async () => {
  await moduleOn('captcha');
  const j = await joinDelta(P5.moe);
  const muted = sent(j, 'restrictChatMember')[0];
  assert.equal(muted.params.permissions.can_send_messages, false);
  assert.equal(muted.params.until_date, undefined, 'until solved');
  const [cm] = toChat(j, DELTA);
  assert.match(cm.params.text, new RegExp(`👋 <a href="tg://user\\?id=${P5.moe.id}">Moe</a>, welcome!`));
  assert.match(cm.params.text, /press (\S+)/);
  const cap = row("SELECT * FROM aegis_captchas WHERE chat_id = ? AND user_id = ? AND status = 'pending'", DELTA, P5.moe.id);
  const opts = JSON.parse(cap.options);
  const wrong = (Number(cap.answer) + 1) % opts.length;
  assert.equal(cm.params.reply_markup.inline_keyboard.flat().length, 8, 'six emoji + approve + remove');
  const other = await gpress(P5.joe, DELTA, `cp:${cap.id}:${cap.answer}`, midOf(cm));
  assert.match(other.toast, /for someone else/);
  const pending = msgId;
  assert.ok(ids(await dmsg(P5.moe, 'can I talk?')).includes(pending), 'nothing gets through before the captcha');
  const w = await gpress(P5.moe, DELTA, `cp:${cap.id}:${wrong}`, midOf(cm));
  assert.match(w.toast, /Not right/);
  const ok = await gpress(P5.moe, DELTA, `cp:${cap.id}:${cap.answer}`, midOf(cm));
  assert.match(ok.toast, /welcome/);
  assert.equal(sent(ok.calls, 'restrictChatMember')[0].params.permissions.can_send_messages, true);
  assert.ok(ids(ok.calls).includes(midOf(cm)), 'the captcha message goes away');
  assert.equal(row('SELECT status FROM aegis_captchas WHERE id = ?', cap.id).status, 'passed');
  const j2 = await joinDelta(P5.oli);
  const cap2 = row("SELECT * FROM aegis_captchas WHERE chat_id = ? AND user_id = ? AND status = 'pending'", DELTA, P5.oli.id);
  const notAdmin = await gpress(P5.joe, DELTA, `cp:${cap2.id}:ok`, midOf(toChat(j2, DELTA)[0]));
  assert.match(notAdmin.toast, /Only admins/);
  await gpress(Q.abe, DELTA, `cp:${cap2.id}:ok`, midOf(toChat(j2, DELTA)[0]));
  assert.equal(row('SELECT status FROM aegis_captchas WHERE id = ?', cap2.id).status, 'approved');
  await joinDelta(P5.ned);
  tick(200);
  const later = await dmsg(P5.joe, 'anyone here?');
  assert.deepEqual(sent(later, 'banChatMember').map((x) => x.params.user_id), [P5.ned.id], 'not solved in 3 min: kicked');
  assert.equal(sent(later, 'unbanChatMember')[0].params.user_id, P5.ned.id);
  assert.equal(row("SELECT status FROM aegis_captchas WHERE chat_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1", DELTA, P5.ned.id).status, 'expired');
  await moduleOff('captcha');
  tick(30);
});

await scenario('🌐 the shared blacklist: a newcomer banned in two other Aegis groups is reported, then banned once the punishment is set; clean newcomers pass; no outside service is asked', async () => {
  for (const code of ['captcha', 'quarantine', 'risk']) await moduleOff(code);
  const rep = { id: 830100001, is_bot: false, first_name: 'Repeat' };
  const rep2 = { id: 830100002, is_bot: false, first_name: 'Again' };
  const clean = { id: 830100003, is_bot: false, first_name: 'Clean' };
  for (const u of [rep, rep2, clean]) {
    delta.members.add(u.id);
    delta.people.set(u.id, u);
  }
  let outside = 0;
  stubFetch(async () => {
    outside += 1;
    return { ok: false, status: 404, json: async () => ({}) };
  });
  const ins = rawDatabase().prepare("INSERT INTO aegis_punishments (chat_id, user_id, kind, reason, actor_id, source, status, created_at) VALUES (?, ?, ?, 'spam', 0, 'security', ?, ?)");
  ins.run(-1007770001, rep.id, 'ban', 'active', nowS() - 3600);
  ins.run(-1007770002, rep.id, 'ban', 'active', nowS() - 7200);
  ins.run(-1007770001, rep2.id, 'kick', 'active', nowS() - 3600);
  ins.run(-1007770002, rep2.id, 'ban', 'active', nowS() - 7200);
  ins.run(-1007770003, rep2.id, 'ban', 'active', nowS() - 91 * 86400);
  ins.run(-1007770004, clean.id, 'ban', 'undone', nowS() - 3600);
  ins.run(-1007770005, clean.id, 'ban', 'active', nowS() - 3600);
  ins.run(DELTA, clean.id, 'ban', 'active', nowS() - 3600);
  await moduleOn('shared');
  assert.match(olgaScreen().plain, /Shared blacklist[^]*Banned in other Aegis groups: in 2\+ groups[^]*Punishment: none/);
  assert.doesNotMatch(olgaScreen().plain, /CAS list:/, 'the CAS toggle is gone');
  assert.match(olgaScreen().plain, /the CAS list is not checked \(its API now needs a key\)/, 'the panel says so');
  const texts = (calls) => sent(calls).map((x) => x.params.text || '');
  /* banned in two other groups: reported (action: none) */
  const j1 = await joinDelta(rep);
  assert.ok(texts(j1).some((x) => x.includes(`Shared blacklist: ⁨Repeat⁩ (${rep.id}) joined — banned or removed in 2 other groups that use Aegis (90 days).\nAction: none (only reported)`)), texts(j1).join(' | '));
  assert.equal(sent(j1, 'banChatMember').length, 0);
  /* the punishment set to «ban»: a kick and a ban elsewhere (the third is older than 90 days) → banned */
  for (let k = 0; k < 5; k += 1) await olga(S('m:shared:a'));
  assert.match(olgaScreen().plain, /Punishment: ban/);
  const j2 = await joinDelta(rep2);
  assert.equal(sent(j2, 'banChatMember')[0].params.user_id, rep2.id);
  assert.ok(texts(j2).some((x) => /banned or removed in 2 other groups that use Aegis \(90 days\)\.\nAction: ban$/.test(x)), texts(j2).join(' | '));
  assert.ok(row("SELECT id FROM aegis_audit WHERE chat_id = ? AND action = 'security.shared' AND target = ?", DELTA, String(rep2.id)));
  /* undone bans and bans in this same group do not count: one other group only → passes */
  const j3 = await joinDelta(clean);
  assert.equal(sent(j3, 'banChatMember').length, 0);
  assert.ok(!texts(j3).some((x) => x.includes('Shared blacklist')));
  assert.equal(outside, 0, 'no outside service was asked');
  /* back as it was */
  await moduleOff('shared');
  rawDatabase().prepare('DELETE FROM aegis_guards WHERE chat_id = ? AND code = ?').run(DELTA, 'shared');
  stubFetch(null);
});

await scenario('📋 copy settings from another group: only the person\'s groups where they can change settings; a summary; copied and logged once; no access, no copy', async () => {
  const TWO = -1009650;
  const twoChat = { id: TWO, type: 'supergroup', title: 'Delta Two' };
  const two = mock.addChat({ ...twoChat, botRights: delta.botRights });
  two.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  await botChange(twoChat, Q.olga, 'left', 'administrator', delta.botRights);
  rawDatabase().prepare('UPDATE aegis_chats SET reminder = 0 WHERE chat_id = ?').run(TWO);
  /* the source: Delta with anti-flood on, a setting and a lock */
  await moduleOn('flood');
  rawDatabase().prepare("INSERT INTO aegis_chat_settings (chat_id, key, value) VALUES (?, 'del_join', '1') ON CONFLICT DO UPDATE SET value = excluded.value").run(DELTA);
  const T = (x) => `g:${TWO}:${x}`;
  await olga(T('wz'));
  assert.ok(dataOf(olgaScreen()).includes(T('cp')), 'the wizard offers copying');
  await olga(T('cp'));
  const pick = olgaScreen();
  assert.match(pick.plain, /📋 Copy settings — ⁨Delta Two⁩[^]*Copied: the settings[^]*Not copied: punishments/);
  const choices = dataOf(pick);
  assert.ok(choices.includes(T(`cp:${DELTA}`)) && choices.includes(T(`cp:${BETA}`)), choices.join(' '));
  assert.ok(!choices.includes(T(`cp:${TWO}`)), 'not itself');
  assert.ok(!choices.some((d) => d.includes(`cp:${ALPHA}`)), 'not a group of someone else');
  /* a group Olga doesn't manage, typed by hand: refused, nothing copied */
  await olga(T(`cp:${ALPHA}`));
  assert.match(olgaScreen().plain, /can't change settings in that chat/);
  await olga(T(`cp:${ALPHA}:y`));
  assert.equal(row('SELECT count(*) AS n FROM aegis_guards WHERE chat_id = ?', TWO).n, 0);
  /* the summary, then the copy */
  await olga(T(`cp:${DELTA}`));
  const sum = olgaScreen().plain;
  assert.match(sum, /Copy from ⁨Delta⁩ to ⁨Delta Two⁩\?/);
  assert.match(sum, /⚙️ [1-9]\d* settings · 📋 \d+ list entries · 🔒 \d+ locks · 🛡 [1-9]\d* security modules/);
  assert.equal(row('SELECT count(*) AS n FROM aegis_guards WHERE chat_id = ?', TWO).n, 0, 'nothing before «Copy»');
  const done = await olga(T(`cp:${DELTA}:y`));
  assert.equal(done.toast, '✅ Applied');
  assert.match(olgaScreen().plain, /✅ Copied \d+ values from ⁨Delta⁩/);
  const flood = JSON.parse(row("SELECT config FROM aegis_guards WHERE chat_id = ? AND code = 'flood'", TWO).config);
  assert.equal(flood.on, 1);
  assert.equal(row("SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = 'del_join'", TWO).value, '1');
  assert.ok(row("SELECT id FROM aegis_audit WHERE chat_id = ? AND action = 'chat.copy' AND target = ?", TWO, String(DELTA)));
  /* an admin of the target without full access can't copy */
  two.admins.set(Q.abe.id, { status: 'administrator', user: Q.abe, rights: { can_manage_chat: true, can_delete_messages: true, can_restrict_members: true }, promotedBy: Q.olga.id });
  const abePanel = midOf(sent(await dm(Q.abe, '/config'))[0]);
  const abeTry = await press(Q.abe, T(`cp:${DELTA}:y`), abePanel);
  assert.ok(abeTry.alert && /Full/.test(abeTry.toast), abeTry.toast);
  assert.equal(row("SELECT count(*) AS n FROM aegis_audit WHERE chat_id = ? AND action = 'chat.copy'", TWO).n, 1, 'not copied again');
  /* back as it was: Delta's flood off, Aegis leaves the extra group */
  await moduleOff('flood');
  rawDatabase().prepare("DELETE FROM aegis_chat_settings WHERE chat_id = ? AND key = 'del_join'").run(DELTA);
  await botChange(twoChat, Q.olga, 'administrator', 'left');
});

await scenario('📬 the weekly report: the first message starts the week; after 7 days the next message sends it privately to admins with Settings access; once; off in the panel', async () => {
  rawDatabase().prepare('UPDATE aegis_chats SET weekly_at = 0 WHERE chat_id = ?').run(DELTA);
  /* Delta's (the clock sends other quiet groups' reports on the side of the same updates) */
  const reportsTo = (calls) => sent(calls).filter((x) => /📬 <b>Weekly report — \u2068Delta/.test(x.params.text || ''));
  assert.equal(reportsTo(await dmsg(P5.ivy, 'hello there')).length, 0, 'the first week starts, nothing sent');
  const start = row('SELECT weekly_at FROM aegis_chats WHERE chat_id = ?', DELTA).weekly_at;
  assert.ok(start > 0);
  tick(3 * 86400);
  assert.equal(reportsTo(await dmsg(P5.ivy, 'three days later')).length, 0, 'not before 7 days');
  rawDatabase().prepare("INSERT INTO aegis_punishments (chat_id, user_id, kind, reason, actor_id, source, status, created_at) VALUES (?, 1, 'mute', 'x', 0, 'security', 'active', ?), (?, 2, 'ban', 'x', ?, 'command', 'active', ?)")
    .run(DELTA, nowS(), DELTA, Q.olga.id, nowS());
  tick(4 * 86400 + 5);
  const due = await dmsg(P5.ivy, 'a week later');
  const sentReports = reportsTo(due);
  assert.deepEqual(sentReports.map((x) => x.params.chat_id), [Q.olga.id], 'the creator only (Abe has View access)');
  const text = sentReports[0].params.text;
  assert.match(text, /📬 <b>Weekly report — ⁨Delta⁩<\/b>\n\d{4}-\d\d-\d\d → \d{4}-\d\d-\d\d/);
  assert.match(text, /💬 Messages: \d+/);
  assert.match(text, /🛡 Stopped automatically: [1-9]\d* · 👮 Punishments by admins: [1-9]\d*/);
  assert.deepEqual(sentReports[0].params.reply_markup.inline_keyboard[0].map((b) => b.callback_data), [`g:${DELTA}`, `g:${DELTA}:st`]);
  assert.ok(row("SELECT id FROM aegis_audit WHERE chat_id = ? AND action = 'stats.weekly'", DELTA));
  assert.equal(reportsTo(await dmsg(P5.ivy, 'right after')).length, 0, 'once a week');
  /* off from the statistics screen */
  await olga(D('st'));
  assert.match(labelsOf(Q.olga, olgaPanel).join(' | '), /Weekly report to admins: (✅ )?(ON|On|on)/);
  assert.match(olgaScreen().plain, /with the group’s first message after that, or from the bot’s clock in a quiet group/);
  await olga(D('st:s:weekly_on'));
  assert.match(labelsOf(Q.olga, olgaPanel).join(' | '), /Weekly report to admins: (⚪\uFE0F? )?(OFF|Off|off)/);
  tick(8 * 86400);
  assert.equal(reportsTo(await dmsg(P5.ivy, 'next week')).length, 0, 'off: nothing sent');
  await olga(D('st:s:weekly_on'));
  rawDatabase().prepare("DELETE FROM aegis_punishments WHERE chat_id = ? AND reason = 'x'").run(DELTA);
});

await scenario('📈 the dashboard Mini App: a button on 📊 Statistics; the endpoint gives 30 days of numbers to the group\'s admins only (checked live), never to others', async () => {
  const dash = (await import('../tgcloud/endpoints/dash.js')).default;
  const code = async (fn) => {
    try {
      await fn();
      return 'ok';
    } catch (e) {
      return (e && e.parameters && e.parameters.code) || String(e);
    }
  };
  await olga(D('st'));
  const btnDash = kb(olgaScreen()).find((b) => b.web_app);
  assert.ok(btnDash && btnDash.web_app.url === `${APP_URL}dash?c=${DELTA}`, JSON.stringify(btnDash));
  const d = await dash({ chat: DELTA }, { initData: { user: Q.olga } });
  assert.equal(d.title, 'Delta');
  assert.equal(d.lang, 'en');
  assert.equal(d.hours.length, 24);
  assert.ok(d.days.length >= 1 && d.days.every((x) => /^\d{4}-\d\d-\d\d$/.test(x.day) && Number.isInteger(x.messages)));
  assert.ok(d.totals.d30.messages >= d.totals.d7.messages && d.totals.d7.messages >= d.totals.d1.messages);
  assert.ok(Array.isArray(d.top) && d.top.length >= 1 && typeof d.top[0].name === 'string');
  assert.equal(typeof d.punish, 'object');
  assert.equal(d.text.k_ban, 'Bans');
  assert.ok(Object.values(d.text).every((x) => !/[<>‏⁨⁩]/.test(x)), 'plain text for the page');
  assert.equal(await code(() => dash({ chat: DELTA }, { initData: { user: P5.ivy } })), 'NO_ACCESS', 'a member');
  assert.equal(await code(() => dash({ chat: DELTA }, { initData: { user: { id: 860000099, is_bot: false, first_name: 'X' } } })), 'NO_ACCESS', 'a stranger');
  assert.equal(await code(() => dash({ chat: DELTA }, { initData: {} })), 'NO_USER');
  assert.equal(await code(() => dash({ chat: -1 }, { initData: { user: Q.olga } })), 'GONE');
});

await scenario('📣 /tagall: an admin mentions the members who wrote this week (not themselves), with a note; once every 30 minutes; members can\'t', async () => {
  await dmsg(P5.ivy, 'still here');
  const out = await dmsg(Q.olga, '/tagall meeting at 8');
  const msgs = toChat(out, DELTA).filter((x) => /calls the/.test(x.params.text || '') || /tg:\/\/user/.test(x.params.text || ''));
  assert.equal(msgs.length, 1);
  const text = msgs[0].params.text;
  assert.match(text, /📣 ⁨Olga⁩ calls the \d+ members who wrote this week:\n<blockquote>meeting at 8<\/blockquote>\n/);
  assert.ok(text.includes(`<a href="tg://user?id=${P5.ivy.id}">`), 'Ivy is tagged');
  assert.ok(!text.includes(`tg://user?id=${Q.olga.id}"`), 'not the caller');
  assert.equal(parseHtml(text).error, undefined);
  assert.ok(row("SELECT id FROM aegis_audit WHERE chat_id = ? AND action = 'chat.tagall'", DELTA));
  assert.match(toChat(await dmsg(Q.olga, '/tagall'), DELTA)[0].params.text, /once every 30 min in a group/);
  assert.match(toChat(await dmsg(P5.ivy, '/tagall'), DELTA)[0].params.text, /admins/i, 'a member gets «admins only»');
  assert.equal(toChat(await dmsg(P5.ivy, 'tag all'), DELTA).length, 0, 'a member\'s plain words are just a message');
  tick(31 * 60);
  const again = toChat(await dmsg(Q.olga, 'tag all'), DELTA);
  assert.ok(again.some((x) => /calls the/.test(x.params.text)), 'the word form, after 30 minutes');
});

await scenario('🤡 «مسخره‌بازی»: off by default; on, «کی …؟» tags a member who wrote this week, two «کی» tag two; /notag keeps a member out; plain chat is left alone', async () => {
  const F = (x) => `g:${DELTA}:fn:${x}`;
  const tagged = (calls) => toChat(calls, DELTA).filter((x) => /^\S*🤡 /.test(x.params.text || ''));
  const idsOf = (m) => [...m.params.text.matchAll(/tg:\/\/user\?id=(\d+)/g)].map((x) => Number(x[1]));
  for (const u of [P5.ivy, P5.joe, P5.kim]) await dmsg(u, `hello from ${u.first_name}`);
  assert.equal(tagged(await dmsg(P5.joe, 'کی این کار کرد؟')).length, 0, 'off by default');
  await olga(F('f:whois'));
  assert.match(olgaScreen().plain, /Who's who \(joke\)[^]*Members who asked not to be tagged: 0/);
  await olga(F('f:whois:o'));
  tick(11);
  const [a1] = tagged(await dmsg(P5.joe, 'کی این کار کرد؟'));
  assert.match(a1.params.text, /🤡 <a href="tg:\/\/user\?id=\d+">[^<]+<\/a> این کار کرد$/);
  assert.equal(idsOf(a1).length, 1);
  assert.notEqual(idsOf(a1)[0], P5.joe.id, 'someone other than the asker');
  assert.equal(parseHtml(a1.params.text).error, undefined);
  tick(11);
  const [a2] = tagged(await dmsg(P5.kim, 'کی عاشق کیه؟'));
  assert.match(a2.params.text, /<\/a> عاشق <a href="tg:\/\/user\?id=\d+">[^<]+<\/a>$/, 'no stray «ه» after a tagged name');
  assert.equal(new Set(idsOf(a2)).size, 2, 'two different members');
  tick(11);
  const [a3] = tagged(await dmsg(P5.ivy, 'Who did this?'));
  assert.match(a3.params.text, /<\/a> did this$/);
  tick(11);
  /* an emoji after the question mark, and «کدوم یکی» / «چه کسی» are questions too */
  const [a4] = tagged(await dmsg(P5.joe, 'کی شیطونه؟😂'));
  assert.match(a4.params.text, /<\/a> شیطونه$/);
  tick(11);
  const [a5] = tagged(await dmsg(P5.kim, 'کدوم یکی دروغ میگه؟'));
  assert.match(a5.params.text, /🤡 <a href="tg:\/\/user\?id=\d+">[^<]+<\/a> دروغ میگه$/);
  tick(11);
  assert.equal(tagged(await dmsg(P5.ivy, 'کی میای')).length + tagged(await dmsg(P5.kim, 'چه خبر؟')).length, 0, 'no question mark, or no «who»: nothing');
  /* /notag and «تگم نکن» keep members out; «تگم کن» brings them back */
  assert.match(toChat(await dmsg(P5.ivy, '/notag'), DELTA)[0].params.text, /won't tag you in this group/);
  assert.match(toChat(await dmsg(P5.kim, 'تگم نکن'), DELTA)[0].params.text, /won't tag you/);
  assert.ok(row("SELECT id FROM aegis_list_entries WHERE chat_id = ? AND list = 'nwh' AND ekey = ?", DELTA, String(P5.ivy.id)));
  for (let i = 0; i < 4; i += 1) {
    tick(11);
    const [m] = tagged(await dmsg(P5.joe, 'کی این کار کرد؟'));
    if (m) assert.ok(!idsOf(m).includes(P5.ivy.id) && !idsOf(m).includes(P5.kim.id), 'never the members who opted out');
  }
  assert.equal(toChat(await dmsg(P5.joe, 'تگم کن'), DELTA).length, 0, '«تگم کن» from someone who never left: just a message');
  assert.match(toChat(await dmsg(P5.ivy, 'تگم کن'), DELTA)[0].params.text, /back in «Who's who»/);
  await olga(F('f:whois'));
  assert.match(olgaScreen().plain, /Members who asked not to be tagged: 1/);
  /* the 🎮 Fun screen has both switches right at the top */
  await olga(`g:${DELTA}:fn`);
  assert.ok(kb(olgaScreen()).some((b) => b.callback_data === F('f:whois:o')) && kb(olgaScreen()).some((b) => b.callback_data === F('f:ask:o')));
  /* off again, typed in the group: a member can't, the owner can; then nothing */
  assert.equal(toChat(await dmsg(P5.joe, 'مسخره بازی خاموش'), DELTA).length, 0, 'a member gets no answer');
  assert.match(row("SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = 'fx_whois'", DELTA).value, /^1,/);
  assert.match(toChat(await dmsg(Q.olga, 'مسخره بازی خاموش'), DELTA)[0].params.text, /is now off in this group/);
  assert.match(row("SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = 'fx_whois'", DELTA).value, /^0,/);
  tick(11);
  assert.equal(tagged(await dmsg(P5.joe, 'کی این کار کرد؟')).length, 0);
  /* a quiet group: nobody wrote this week — the admins and the asker are tagged instead of silence */
  await dmsg(Q.olga, '/whois on');
  rawDatabase().prepare('UPDATE aegis_member_stats SET last_at = 0 WHERE chat_id = ?').run(DELTA);
  tick(11);
  const [q1] = tagged(await dmsg(P5.joe, 'کی با کی دوسته؟'));
  assert.ok(q1 && idsOf(q1).length === 2, 'still two people');
  const standIns = new Set([...rows('SELECT user_id FROM aegis_chat_admins WHERE chat_id = ? AND is_bot = 0', DELTA).map((r) => Number(r.user_id)), P5.joe.id]);
  assert.ok(idsOf(q1).every((id) => standIns.has(id)), 'the admins (or the asker) stand in');
  await dmsg(Q.olga, '/whois off');
  rawDatabase().prepare("DELETE FROM aegis_list_entries WHERE chat_id = ? AND list = 'nwh'").run(DELTA);
});

await scenario('🤖 «از ربات بپرس»: only the group\'s owner switches it; without a key it says so; the owner connects Gemini from the management panel (the key\'s message is deleted); answers with sources; limits and errors', async () => {
  const F = (x) => `g:${DELTA}:fn:${x}`;
  const kvv = (k) => (row('SELECT value FROM aegis_kv WHERE key = ?', k) || {}).value;
  const Q1 = 'ایجیس میدونی رونالدو چندتا گل زده';
  assert.equal(toChat(await dmsg(P5.joe, Q1), DELTA).length, 0, 'off by default: no answer');
  /* an admin who isn't the owner can't switch it */
  const abePanel = midOf(sent(await dm(Q.abe, '/config'))[0]);
  const abeTry = await press(Q.abe, F('f:ask:o'), abePanel);
  assert.ok(abeTry.alert && /Owner/i.test(abeTry.toast), abeTry.toast);
  assert.equal(row("SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = 'fx_ask'", DELTA), undefined);
  await olga(F('f:ask'));
  assert.match(olgaScreen().plain, /Gemini isn't connected yet[^]*Only the group's owner can change/);
  await olga(F('f:ask:o'));
  tick(31);
  assert.match(toChat(await dmsg(P5.joe, Q1), DELTA)[0].params.text, /hasn't connected Gemini yet/);
  /* the bot's owner connects a key: the panel's glass button, then the key as a message */
  const KEY = 'AIzaSyTESTKEY-0123456789abcdefghijklmn';
  const net = [];
  let mode = 'ok';
  stubFetch(async (url, opts) => {
    net.push([String(url), opts]);
    const u = String(url);
    if (u.includes('/models?')) {
      return { ok: true, status: 200, json: async () => ({ models: [{ name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
        { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent', 'countTokens'] }, { name: 'models/gemini-2.5-flash-preview-tts', supportedGenerationMethods: ['generateContent'] }] }) };
    }
    if (!u.includes(':generateContent')) return { ok: false, status: 404, json: async () => ({}) };
    const q = JSON.parse(opts.body).contents[0].parts[0].text;
    if (/single word/.test(q)) return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }) };
    if (mode === 'quota') return { ok: false, status: 429, json: async () => ({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } }) };
    if (mode === 'key') return { ok: false, status: 400, json: async () => ({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.', details: [{ reason: 'API_KEY_INVALID' }] } }) };
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'کریستیانو رونالدو بیش از **۹۰۰** گل رسمی زده است.\n* در باشگاه‌ها\n* در تیم ملی پرتغال' }] }, finishReason: 'STOP',
      groundingMetadata: { groundingChunks: [{ web: { uri: 'https://example.org/ronaldo', title: 'example.org' } }] } }] }) };
  });
  const own = midOf(sent(await dm(U.owner, '/staff'))[0]);
  assert.ok(kb(mock.get(OWNER_ID, own)).some((b) => b.callback_data === 'sa:ai'), 'a glass button in the management panel');
  await press(U.owner, 'sa:ai', own);
  assert.match(mock.get(OWNER_ID, own).plain, /Gemini — برای «از ربات بپرس»[^]*وصل نیست[^]*aistudio\.google\.com/);
  await press(U.owner, 'sa:ai:k', own);
  const sentKey = await dm(U.owner, KEY);
  assert.ok(sentKey.some((x) => x.method === 'deleteMessage' && x.params.chat_id === OWNER_ID), 'the message with the key is deleted');
  assert.match(sent(sentKey).at(-1).params.text, /✅ وصل شد/);
  assert.ok(!sent(sentKey).some((x) => (x.params.text || '').includes(KEY)), 'the key is never shown in full');
  assert.deepEqual([kvv('gemini_key'), kvv('gemini_model')], [KEY, 'models/gemini-2.5-flash'], 'a text model, not embedding or speech');
  assert.ok(net.every(([u, o]) => o.headers['x-goog-api-key'] === KEY && !u.includes(KEY)), 'the key travels in a header, never in the URL');
  /* a question: the answer as a reply, Markdown turned into Telegram HTML, the sources linked */
  tick(31);
  const ans = toChat(await dmsg(P5.joe, Q1), DELTA).find((x) => /Answer for/.test(x.params.text || ''));
  assert.ok(ans, 'answered');
  assert.match(ans.params.text, /<b>۹۰۰<\/b>[^]*\n• در باشگاه‌ها\n• در تیم ملی پرتغال/);
  assert.match(ans.params.text, /🔎 Sources: <a href="https:\/\/example\.org\/ronaldo">example\.org<\/a>/);
  assert.equal(parseHtml(ans.params.text).error, undefined);
  const body = JSON.parse(net.filter(([u]) => u.includes(':generateContent')).at(-1)[1].body);
  assert.equal(body.contents[0].parts[0].text, 'رونالدو چندتا گل زده', 'only the question goes out');
  assert.deepEqual(body.tools, [{ google_search: {} }]);
  assert.match(body.system_instruction.parts[0].text, /same language as the question/);
  /* the member's cooldown; then the errors */
  assert.match(toChat(await dmsg(P5.joe, 'Aegis, do you know the capital of France?'), DELTA)[0].params.text, /Wait|wait/);
  /* called by the bot's name in any language, its @username, or Chinese without a space; «ربات میدونی» is no longer the name */
  const asked = () => JSON.parse(net.filter(([u]) => u.includes(':generateContent')).at(-1)[1].body).contents[0].parts[0].text;
  for (const [said, q] of [['@aegis_test_bot میدونی پایتخت فرانسه کجاست', 'پایتخت فرانسه کجاست'], ['Aegis你知道北京在哪里吗', '北京在哪里吗'],
    ['Эгида, ты знаешь столицу Франции?', 'столицу Франции?'], ['Aegis weißt du wie spät es ist?', 'wie spät es ist?'], ['ایجیس، میدونی چرا آسمون آبیه؟', 'چرا آسمون آبیه؟']]) {
    tick(31);
    assert.ok(toChat(await dmsg(P5.joe, said), DELTA).some((x) => /Answer for/.test(x.params.text || '')), said);
    assert.equal(asked(), q, said);
  }
  tick(31);
  assert.equal(toChat(await dmsg(P5.joe, 'ربات میدونی پایتخت فرانسه کجاست'), DELTA).length, 0, 'the old words are just a message now');
  mode = 'quota';
  tick(31);
  assert.match(toChat(await dmsg(P5.joe, Q1), DELTA)[0].params.text, /free limit is used up/);
  mode = 'key';
  tick(31);
  /* a refused key is recorded as an error, so the bot's owner hears about it */
  const kid = msgId++;
  mock.userMessage(DELTA, kid, { text: Q1, plain: Q1, from: P5.joe });
  const kr = await run(H.message, { message_id: kid, from: P5.joe, chat: deltaChat, date: 0, text: Q1 }, { expectError: true });
  assert.match(kr.result.error, /Gemini refused the key/);
  assert.match(toChat(kr, DELTA)[0].params.text, /didn't accept the bot's key/);
  assert.ok(row("SELECT id FROM aegis_errors WHERE source = 'fun.ask' ORDER BY id DESC LIMIT 1"), 'recorded for the owner');
  for (let i = errors.length - 1; i >= 0; i -= 1) if (/fun\.ask/.test(errors[i])) errors.splice(i, 1);
  assert.ok(Number(kvv('ai_n')) >= 3, 'counted against the bot-wide daily limit');
  /* the owner switches it off: silence again */
  await olga(F('f:ask:o'));
  tick(31);
  assert.equal(toChat(await dmsg(P5.joe, Q1), DELTA).length, 0);
  /* the bot's owner disconnects */
  await press(U.owner, 'sa:ai:x', own);
  await press(U.owner, 'sa:ai:x:y', own);
  assert.equal(kvv('gemini_key'), null);
  /*
   * Keys that used to be refused: pasted with words and quotes around it; a model that «thinks» and used the
   * test question's room up (MAX_TOKENS, no text); a key whose free limit is used up right now (429 on the test).
   * Each is saved; a key Google refuses is not, and the reason stays on the screen.
   */
  const connectWith = async (raw, gen) => {
    net.length = 0;
    stubFetch(async (url, opts) => {
      net.push([String(url), opts]);
      const u = String(url);
      if (u.includes('/models?')) {
        if (opts.headers['x-goog-api-key'] !== KEY) return { ok: false, status: 400, json: async () => ({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' } }) };
        return { ok: true, status: 200, json: async () => ({ models: [{ name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3-flash-preview', supportedGenerationMethods: ['generateContent'] }] }) };
      }
      return gen(JSON.parse(opts.body));
    });
    await press(U.owner, 'sa:ai:k', own);
    return dm(U.owner, raw);
  };
  const okText = { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }) };
  const pasted = await connectWith(`key: «${KEY}»`, async (b) => (b.generationConfig.maxOutputTokens < 2000 ? { ok: true, status: 200,
    json: async () => ({ candidates: [{ content: { parts: [] }, finishReason: 'MAX_TOKENS' }] }) } : okText));
  assert.match(sent(pasted).at(-1).params.text, /✅ وصل شد/, 'words around the key and a thinking model that ran out of room');
  assert.deepEqual([kvv('gemini_key'), kvv('gemini_model')], [KEY, 'models/gemini-flash-latest']);
  assert.ok(net.filter(([u]) => u.includes(':generateContent')).length >= 2, 'asked again with more room');
  const busy = await connectWith(KEY, async () => ({ ok: false, status: 429, json: async () => ({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for metric' } }) }));
  assert.match(sent(busy).at(-1).params.text, /وصل شد[^]*Quota exceeded/, 'saved, with the reason the test got no answer');
  assert.equal(kvv('gemini_key'), KEY);
  await press(U.owner, 'sa:ai:x:y', own);
  const bad = await connectWith('AIzaSyWRONGWRONGWRONGWRONGWRONGWRONG000', async () => okText);
  assert.match(sent(bad).at(-1).params.text, /گوگل این کلید را قبول نکرد: API key not valid/);
  assert.equal(kvv('gemini_key'), null);
  await press(U.owner, 'sa:ai', own);
  assert.match(mock.get(OWNER_ID, own).plain, /آخرین تلاش[^]*key: API key not valid/, 'the last refusal stays on the screen');
  stubFetch(null);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key IN ('gemini_err', 'gemini_err_at')").run();
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key IN ('gemini_key', 'gemini_model', 'gemini_at', 'ai_day', 'ai_n')").run();
  rawDatabase().prepare("DELETE FROM aegis_errors WHERE source = 'fun.ask'").run();
});

await scenario('phase 5 — join requests: the captcha in private decides the request (approve or decline)', async () => {
  await moduleOn('captcha');
  assert.match(olgaScreen().plain, /• Join requests: ON/);
  mock.joinRequest(DELTA, P5.req.id);
  const r = await run(H.chat_join_request, { chat: deltaChat, from: P5.req, user_chat_id: P5.req.id, date: 0 });
  const [pm] = toChat(r, P5.req.id);
  assert.match(pm.params.text, /You asked to join \u2068Delta\u2069/);
  const cap = row("SELECT * FROM aegis_captchas WHERE chat_id = ? AND user_id = ? AND kind = 'request'", DELTA, P5.req.id);
  const okc = await press(P5.req, `cp:${cap.id}:${cap.answer}`, midOf(pm));
  assert.equal(sent(okc.calls, 'approveChatJoinRequest')[0].params.user_id, P5.req.id);
  assert.match(edits(okc.calls)[0].params.text, /request to join \u2068Delta\u2069 was approved/);
  const j = await joinDelta(P5.req);
  assert.equal(sent(j, 'restrictChatMember').length, 0, 'no second captcha after joining');
  mock.joinRequest(DELTA, P5.rex2.id);
  const r2 = await run(H.chat_join_request, { chat: deltaChat, from: P5.rex2, user_chat_id: P5.rex2.id, date: 0 });
  const cap2 = row("SELECT * FROM aegis_captchas WHERE chat_id = ? AND user_id = ? AND kind = 'request'", DELTA, P5.rex2.id);
  const bad = (Number(cap2.answer) + 1) % JSON.parse(cap2.options).length;
  await press(P5.rex2, `cp:${cap2.id}:${bad}`, midOf(toChat(r2, P5.rex2.id)[0]));
  const no = await press(P5.rex2, `cp:${cap2.id}:${bad}`, midOf(toChat(r2, P5.rex2.id)[0]));
  assert.equal(sent(no.calls, 'declineChatJoinRequest')[0].params.user_id, P5.rex2.id);
  await moduleOff('captcha');
  tick(30);
});

await scenario('phase 5 — quarantine: newcomers send text only for an hour (Telegram lifts it)', async () => {
  await moduleOn('quarantine');
  const j = await joinDelta(P5.pat);
  const q = sent(j, 'restrictChatMember')[0];
  assert.equal(q.params.permissions.can_send_messages, true);
  assert.equal(q.params.permissions.can_send_photos, false);
  assert.equal(q.params.until_date, nowS() + 3600);
  await moduleOff('quarantine');
  tick(30);
});

await scenario('phase 5 — anti-raid: 10 joins in a minute → raid mode (captcha for newcomers), alert with «end»; emergency lock and read-only save and restore permissions', async () => {
  await moduleOn('raid');
  assert.match(olgaScreen().plain, /• During a raid: captcha/);
  tick(120);
  let last = null;
  for (let i = 0; i < 10; i += 1) {
    const u = { id: 810000000 + i, is_bot: false, first_name: `R${i}` };
    delta.members.add(u.id);
    last = await joinDelta(u);
  }
  const [alert] = toChat(last, DELTA).filter((x) => /Raid detected/.test(x.params.text));
  assert.ok(alert, 'raid alert');
  assert.match(alert.params.text, /10 joins within 1 min/);
  assert.match(alert.params.text, /Newcomers must pass a captcha/);
  assert.equal(toChat(last, Q.olga.id).length, 1, 'the creator is told privately');
  assert.ok(sent(last, 'restrictChatMember').some((x) => x.params.permissions.can_send_messages === false), 'the raid\'s own joiner gets a captcha');
  const ld = row("SELECT * FROM aegis_lockdowns WHERE chat_id = ? AND kind = 'raid' AND active = 1", DELTA);
  const end = await gpress(Q.abe, DELTA, `ld:${ld.id}:end`, midOf(alert));
  assert.equal(end.toast, '🔓 Ended.');
  assert.match(toChat(end.calls, DELTA)[0].params.text, /Raid mode ended by \u2068Abe\u2069/);
  await moduleOff('raid');

  delta.permissions = { can_send_messages: true, can_send_photos: false, can_invite_users: true };
  const lock = await dmsg(Q.abe, '/lockdown 10m spam wave');
  const set = sent(lock, 'setChatPermissions')[0];
  assert.equal(set.params.permissions.can_send_messages, false);
  const [msg] = toChat(lock, DELTA);
  assert.match(msg.params.text, /🚨 <b>Emergency lock<\/b> by \u2068Abe\u2069/);
  assert.match(msg.params.text, /Ends in 10 min/);
  assert.match(msg.params.text, /Reason: \u2068spam wave\u2069/);
  assert.equal(toChat(lock, Q.olga.id).length, 1, 'the creator hears about an emergency');
  assert.equal(sent(await dmsg(P5.joe, '/lockdown'), 'setChatPermissions').length, 0, 'members can\'t');
  const off = await dmsg(Q.abe, '/lockdown off');
  assert.deepEqual(sent(off, 'setChatPermissions')[0].params.permissions, { can_send_messages: true, can_send_photos: false, can_invite_users: true },
    'exactly the permissions it had');
  await olga(S('r'));
  assert.match(olgaScreen().plain, /Read-only mode — \u2068Delta\u2069/);
  await olga(S('r:o:0'));
  assert.match(olgaScreen().plain, /Make \u2068Delta\u2069 read-only \(10 min\)\?/);
  const ro = await olga(S('r:y:0'));
  assert.equal(sent(ro.calls, 'setChatPermissions')[0].params.permissions.can_send_messages, false);
  assert.match(toChat(ro.calls, DELTA)[0].params.text, /Read-only mode<\/b> by \u2068Olga\u2069/);
  tick(601);
  const after = await dmsg(Q.abe, 'still there?');
  assert.deepEqual(sent(after, 'setChatPermissions')[0].params.permissions, { can_send_messages: true, can_send_photos: false, can_invite_users: true },
    'put back automatically when the time is up (on the next update)');
  assert.match(toChat(after, DELTA).map((x) => x.params.text).join('\n'), /Read-only mode is over/);
  tick(30);
});

await scenario('phase 5 — risk score: explained alert for a suspicious newcomer; action above the threshold; ❌ undoes and teaches the weights', async () => {
  await moduleOn('risk');
  assert.match(olgaScreen().plain, /• Sensitivity: medium \(alert 40, act 70\)/);
  const fake = { id: 820000001, is_bot: false, first_name: 'Telegram', last_name: 'Support' };
  delta.members.add(fake.id);
  delta.people.set(fake.id, fake);
  const j = await joinDelta(fake);
  const [pm] = toChat(j, Q.olga.id);
  assert.match(pm.params.text, /⚠\uFE0F <b>Risk 50<\/b> — \u2068Telegram Support\u2069 \(alert only\)/);
  assert.match(pm.params.text, /• name imitates an admin or Telegram: \+40/);
  assert.match(pm.params.text, /• no username: \+10/);
  tick(10);
  await joinDelta(P5.ann);
  const id = msgId;
  const m = await dmsg(P5.ann, 'join @cheap_crypto for free airdrop\u200B', { entities: [{ type: 'mention', offset: 5, length: 13 }] });
  assert.ok(ids(m).includes(id));
  assert.equal(sent(m, 'restrictChatMember')[0].params.until_date, nowS() + 86400);
  const [alert] = toChat(m, Q.olga.id);
  assert.match(alert.params.text, /🚫 <b>Risk \d+<\/b> — \u2068Ann\u2069: Aegis acted/);
  assert.match(alert.params.text, /new member posting a link or contact: \+30/);
  const ev = row('SELECT * FROM aegis_risk_events WHERE chat_id = ? ORDER BY id DESC LIMIT 1', DELTA);
  const wrong = await press(Q.olga, `rk:${ev.id}:n`, midOf(alert));
  assert.match(wrong.toast, /undone where possible/);
  assert.equal(sent(wrong.calls, 'restrictChatMember')[0].params.permissions.can_send_messages, true, 'the mute is lifted');
  const w = JSON.parse(row("SELECT config FROM aegis_guards WHERE chat_id = ? AND code = 'risk'", DELTA).config).w;
  assert.equal(w.new_link, 0.8);
  const again = await press(Q.olga, `rk:${ev.id}:y`, midOf(alert));
  assert.match(again.toast, /Already done/);
  await olga(S('k'));
  assert.match(olgaScreen().plain, new RegExp(`${n('Ann')}: \\d+ → acted · wrong`));
  assert.match(olgaScreen().plain, /• new member posting a link or contact: 30 → 24/);
  await olga(S('k:wr'));
  assert.match(olgaScreen().plain, /Back to the default weights/);
  /* Dec 6: no profile photo the bot can see (+10), the group's Suspicious list (+30) */
  const shy = { id: 820000002, is_bot: false, first_name: 'Shy' };
  delta.members.add(shy.id);
  delta.people.set(shy.id, shy);
  mock.state.noPhotos = new Set([shy.id]);
  rawDatabase().prepare("INSERT INTO aegis_list_entries (chat_id, list, ekey, value, user_id) VALUES (?, 'sus', ?, 'Shy', ?)").run(DELTA, String(shy.id), shy.id);
  tick(10);
  const sj = await joinDelta(shy);
  assert.equal(sent(sj, 'getUserProfilePhotos').length, 1, 'asked once, on joining');
  const [sa] = toChat(sj, Q.olga.id);
  assert.match(sa.params.text, /⚠\uFE0F <b>Risk 50<\/b> — \u2068Shy\u2069 \(alert only\)/);
  assert.match(sa.params.text, /• on the group's Suspicious list: \+30/);
  assert.match(sa.params.text, /• no profile photo visible: \+10/);
  tick(10);
  const plain = await dmsg(shy, 'hello everyone');
  assert.equal(toChat(plain, Q.olga.id).length, 0, 'the list alone never flags an ordinary message');
  mock.state.noPhotos = new Set();
  rawDatabase().prepare("DELETE FROM aegis_list_entries WHERE chat_id = ? AND list = 'sus'").run(DELTA);
  await moduleOff('risk');
  tick(30);
});

await scenario('phase 5 — federation: create, join another group with the code, fed admin, /fban bans in every group (and again on join), /unfban, bans list, leave', async () => {
  await olga(D('F'));
  assert.match(olgaScreen().plain, /A federation is a set of groups sharing one ban list/);
  const ask = await olga(D('F:n'));
  assert.match(sent(ask.calls)[0].params.text, /Send a name for the federation/);
  const made = await olgaSays('Shield');
  assert.match(sent(made)[0].params.text, /Federation \u2068Shield\u2069 created/);
  const fed = row('SELECT * FROM aegis_feds ORDER BY id DESC LIMIT 1');
  assert.ok(sent(made)[0].params.text.includes(`<code>${fed.code}</code>`), 'the owner sees the join code');
  olgaPanel = midOf(sent(made)[0]);
  await olga(`g:${BETA}:F`);
  await olga(`g:${BETA}:F:j`);
  const bad = await olgaSays('NOPE');
  assert.match(sent(bad)[0].params.text, /No federation has that code/);
  const joined = await olgaSays(fed.code.toLowerCase());
  assert.match(sent(joined)[0].params.text, /This group joined \u2068Shield\u2069/);
  olgaPanel = midOf(sent(joined)[0]);
  await olga(D('F:a'));
  await olga(D('F:a:n'));
  const adm = await olgaSays(null, { users_shared: { request_id: 41, users: [{ user_id: Q.abe.id }] } });
  assert.match(sent(adm)[0].params.text, /\u2068Abe\u2069 is now a federation admin/);
  olgaPanel = midOf(sent(adm)[1]);
  assert.equal(sent(await dmsg(P5.joe, '/fban', reply(P5.pat))).length, 0, 'ordinary members: no answer');
  const fb = await gmsg(deltaChat, Q.abe, '/fban scammer', { reply_to_message: { message_id: 1, from: P5.pat, chat: deltaChat, date: 0 } });
  assert.deepEqual(sent(fb, 'banChatMember').map((x) => x.params.chat_id).sort(), [DELTA, BETA].sort());
  assert.match(toChat(fb, DELTA)[0].params.text, /🌐 \u2068Pat\u2069 banned in the federation \u2068Shield\u2069: banned in 2 of 2 groups\. Reason: \u2068scammer\u2069/);
  beta.members.delete(P5.pat.id);
  const back = await adminChange(betaChat, P5.pat, P5.pat, { status: 'left' }, { status: 'member' });
  assert.equal(sent(back, 'banChatMember')[0].params.user_id, P5.pat.id, 'banned again when joining a member group');
  const unf = await gmsg(deltaChat, Q.abe, `/unfban ${P5.pat.id}`);
  assert.equal(sent(unf, 'unbanChatMember').length, 2);
  assert.match(toChat(unf, DELTA)[0].params.text, /unbanned in \u2068Shield\u2069 \(2 of 2 groups\)/);
  await gmsg(deltaChat, Q.abe, '/fban spam bot', { reply_to_message: { message_id: 1, from: P5.ned, chat: deltaChat, date: 0 } });
  await olga(D('F:b'));
  assert.match(olgaScreen().plain, /Bans of \u2068Shield\u2069: 1/);
  assert.match(olgaScreen().plain, new RegExp(`${n('Ned')} — ${P5.ned.id} · \\u2068spam bot\\u2069 · by ${n('Abe')}`));
  const ex = await olga(D('F:x'));
  const doc = mock.get(Q.olga.id, sent(ex.calls, 'sendDocument')[0].result.result.message_id).document;
  assert.match(doc.bytes.toString('utf8'), new RegExp(`\\r\\n${P5.ned.id},Ned,spam bot,${Q.abe.id},`));
  await olga(D(`F:u:${P5.ned.id}`));
  assert.match(olgaScreen().plain, /unbanned in every group of the federation/);
  await olga(`g:${BETA}:F:l`);
  assert.match(olgaScreen().plain, /Take \u2068Beta\u2069 out of \u2068Shield\u2069\?/);
  await olga(`g:${BETA}:F:l:y`);
  assert.match(olgaScreen().plain, /This group left \u2068Shield\u2069/);
  assert.equal(row('SELECT count(*) AS n FROM aegis_fed_chats WHERE fed_id = ?', fed.id).n, 1);
});

await scenario('phase 5 — Audit Mode: security only records (no deletion, punishment, captcha or lock)', async () => {
  rawDatabase().prepare("INSERT INTO aegis_chat_settings (chat_id, key, value, updated_by, updated_at) VALUES (?, 'audit', '1', 0, 0) ON CONFLICT(chat_id, key) DO UPDATE SET value = '1'").run(DELTA);
  await moduleOn('suspicious');
  await moduleOn('captcha');
  tick(30);
  const r = await dmsg(P5.lou, 'Log in to your раypal account');
  assert.equal(ids(r).length, 0);
  assert.equal(toChat(r, DELTA).length, 0);
  const j = await joinDelta({ id: 830000001, is_bot: false, first_name: 'Quiet' });
  assert.equal(sent(j, 'restrictChatMember').length, 0, 'no captcha in Audit Mode');
  await moduleOff('suspicious');
  await moduleOff('captcha');
  rawDatabase().prepare("UPDATE aegis_chat_settings SET value = '0' WHERE chat_id = ? AND key = 'audit'").run(DELTA);
});

// ---------- phase 6: advanced group settings and forum topics ----------

const P6 = {};
for (const [i, nm] of ['Amy', 'Bob', 'Cid', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal', 'Ida', 'Jon'].entries()) {
  P6[nm.toLowerCase()] = { id: 800000100 + i, is_bot: false, first_name: nm, language_code: 'en', username: `${nm.toLowerCase()}_p6` };
}
const ZETA = -1009900;
const ZNEWS = -1009901;
const ZEV = -1009902;
const zetaChat = { id: ZETA, type: 'supergroup', title: 'Zeta', is_forum: true };
let zeta = null;
const Z = (x) => `g:${ZETA}:${x}`;
const V = (x) => Z(`V${x ? `:${x}` : ''}`);
const zmsg = (u, text, extra = {}) => gmsg(zetaChat, u, text, extra);
const joinZeta = (u, from = u) => {
  zeta.members.add(u.id);
  zeta.people.set(u.id, u);
  return adminChange(zetaChat, from, u, { status: 'left' }, { status: 'member' });
};
const leaveZeta = (u, from = u) => {
  zeta.members.delete(u.id);
  return adminChange(zetaChat, from, u, { status: 'member' }, { status: 'left' });
};
const bulkIds = (calls) => sent(calls, 'deleteMessages').flatMap((c) => c.params.message_ids);
const zset = (key) => (row('SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = ?', ZETA, key) || {}).value;
const resetAdv = (...keys) => { for (const k of keys) rawDatabase().prepare('DELETE FROM aegis_chat_settings WHERE chat_id = ? AND key = ?').run(ZETA, k); };
async function adv(key) {
  return olga(V(`s:${key}`));
}
/* Olga answers a prompt of the advanced panel; the screen after it comes as a new message. */
async function olgaInput(button, text, extra = {}) {
  const p = await olga(V(`i:${button}`));
  const prompt = sent(p.calls).find((x) => x.params.chat_id === Q.olga.id);
  const r = await olgaSays(text, extra);
  return { prompt: prompt && prompt.params.text, calls: r, last: sent(r).filter((x) => x.params.chat_id === Q.olga.id).pop() };
}

await scenario('phase 6 — ⚙\uFE0F advanced settings: 26 settings in four groups; join / pin notices deleted, leave notices kept', async () => {
  tick(600);
  zeta = mock.addChat({ id: ZETA, type: 'supergroup', title: 'Zeta', isForum: true, count: 25, botRights: { can_manage_chat: true, can_change_info: true,
    can_delete_messages: true, can_restrict_members: true, can_invite_users: true, can_pin_messages: true, can_promote_members: true, can_manage_topics: true } });
  zeta.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  zeta.admins.set(Q.abe.id, { status: 'administrator', user: Q.abe, rights: { can_manage_chat: true, can_delete_messages: true, can_restrict_members: true }, promotedBy: Q.olga.id });
  for (const u of Object.values(P6)) {
    zeta.members.add(u.id);
    zeta.people.set(u.id, u);
  }
  await botChange(zetaChat, Q.olga, 'left', 'administrator', zeta.botRights);
  rawDatabase().prepare('UPDATE aegis_chats SET reminder = 0 WHERE chat_id = ?').run(ZETA);
  const c = await olgaSays('/config');
  olgaPanel = midOf(sent(c)[0]);
  await olga(`g:${ZETA}`);
  await olga(V());
  const home = olgaScreen().plain;
  assert.match(home, /Advanced settings — \u2068Zeta\u2069/);
  assert.match(home, /Cleanup: 0 of 8 on/);
  assert.match(home, /Messages: 0 of 7 on/);
  assert.match(home, /Commands: 3 of 6 on/);
  assert.match(home, /Join and identity: 1 of 5 on/);
  assert.match(home, /Time zone: UTC\+00:00/);
  assert.equal(dataOf(olgaScreen()).filter((d) => /:V:g:/.test(d)).length, 4);
  let total = 0;
  for (const grp of ['clean', 'msg', 'cmd', 'join']) {
    await olga(V(`g:${grp}`));
    total += dataOf(olgaScreen()).filter((d) => /:V:(s:|u$)/.test(d)).length;
  }
  assert.equal(total, 26, 'every advanced setting has its button');
  await olga(V('g:clean'));
  assert.match(olgaScreen().plain, /Delete join notices: OFF\n\s+«X joined» notices are deleted\./);
  await adv('del_join');
  await adv('del_pin');
  assert.match(olgaScreen().plain, /Delete join notices: ON/);
  assert.equal(zset('del_join'), '1');
  const sid = msgId;
  assert.ok(ids(await zmsg(P6.amy, null, { new_chat_members: [P6.amy] })).includes(sid), 'join notice deleted');
  const pid = msgId;
  assert.ok(ids(await zmsg(Q.olga, null, { pinned_message: { message_id: 1, chat: zetaChat, date: 0 } })).includes(pid), 'pin notice deleted');
  assert.equal(ids(await zmsg(P6.amy, null, { left_chat_member: P6.amy })).length, 0, 'leave notices are kept');
  assert.equal(row("SELECT count(*) AS n FROM aegis_audit WHERE action = 'settings.set' AND chat_id = ? AND target = 'del_join'", ZETA).n, 1, 'the change is logged');
});

await scenario('phase 6 — message rules: slow mode, lines, mentions, CAPITALS, junk, length; admins exempt; Audit Mode only records; notices vanish', async () => {
  await olga(V('g:msg'));
  await adv('slow');
  await adv('max_lines');
  await adv('max_mentions');
  await adv('caps');
  await adv('junk');
  assert.match(olgaScreen().plain, /Slow mode: 10 s/);
  assert.match(olgaScreen().plain, /Max lines: 10/);
  await olga(V('g:clean'));
  await adv('notice_ttl');
  assert.match(olgaScreen().plain, /Aegis notices vanish after: 1 min/);
  tick(30);
  assert.equal(ids(await zmsg(P6.bob, 'hello')).length, 0);
  const s2 = msgId;
  const sl = await zmsg(P6.bob, 'again');
  assert.ok(ids(sl).includes(s2), 'slow mode');
  assert.match(toChat(sl, ZETA)[0].params.text, /\u2068Bob\u2069, slow mode: one message every 10 s\./);
  tick(6);
  const soon = msgId;
  assert.ok(ids(await zmsg(P6.bob, 'still too soon')).includes(soon), 'a stopped message does not restart the wait');
  tick(5);
  assert.equal(ids(await zmsg(P6.bob, 'later')).length, 0, '10 s after the last message that went through');
  tick(11);
  const many = msgId;
  assert.ok(ids(await zmsg(P6.cid, Array.from({ length: 11 }, (_, i) => `line ${i}`).join('\n'))).includes(many), 'too many lines');
  tick(11);
  const men = msgId;
  assert.ok(ids(await zmsg(P6.cid, '@aa @bb @cc @dd', { entities: [0, 4, 8, 12].map((o) => ({ type: 'mention', offset: o, length: 3 })) })).includes(men), 'mentions');
  tick(11);
  const caps = msgId;
  const capsCalls = await zmsg(P6.dee, 'WHY IS NOBODY ANSWERING ME');
  assert.ok(ids(capsCalls).includes(caps), 'shouting');
  assert.match(toChat(capsCalls, ZETA)[0].params.text, /please don't shout/);
  const notice = midOf(toChat(capsCalls, ZETA)[0]);
  tick(11);
  const junk = msgId;
  assert.ok(ids(await zmsg(P6.dee, '.....!!!')).includes(junk), 'junk');
  tick(11);
  assert.equal(ids(await zmsg(P6.dee, '👍')).length, 0, 'an emoji is content');
  tick(11);
  assert.equal(ids(await zmsg(P6.dee, 'NASA is cool')).length, 0, 'a few capitals are fine');
  assert.equal(ids(await zmsg(Q.abe, 'ADMINS MAY SHOUT AND WRITE FAST')).length, 0, 'admins are exempt');
  assert.equal(ids(await zmsg(Q.abe, 'twice')).length, 0);
  await olga(V('l'));
  await adv('min_len');
  await adv('max_len');
  assert.deepEqual(labelsOf(Q.olga, olgaPanel).slice(0, 2), ['Min characters: 2', 'Max characters: 200']);
  tick(11);
  const short1 = msgId;
  assert.ok(ids(await zmsg(P6.eve, 'k')).includes(short1), 'too short');
  tick(11);
  const long1 = msgId;
  assert.ok(ids(await zmsg(P6.eve, 'x'.repeat(201))).includes(long1), 'too long');
  tick(11);
  rawDatabase().prepare("INSERT INTO aegis_chat_settings (chat_id, key, value, updated_by, updated_at) VALUES (?, 'audit', '1', 0, 0) ON CONFLICT(chat_id, key) DO UPDATE SET value = '1'").run(ZETA);
  assert.equal(ids(await zmsg(P6.eve, 'AUDIT MODE ONLY RECORDS THIS')).length, 0, 'Audit Mode: nothing deleted');
  resetAdv('audit');
  tick(61);
  const sweep = await olgaSays('/help');
  assert.ok(bulkIds(sweep).includes(notice) || !mock.get(ZETA, notice), 'the notice vanished after a minute');
  resetAdv('slow', 'max_lines', 'max_mentions', 'caps', 'junk', 'min_len', 'max_len', 'notice_ttl');
});

await scenario('phase 6 — late edits are removed (edit window)', async () => {
  await olga(V('g:msg'));
  await adv('edit_window');
  assert.match(olgaScreen().plain, /Edits allowed for: 1 min/);
  const id = msgId;
  await zmsg(P6.fay, 'original');
  const early = await run(H.edited_message, { message_id: id, from: P6.fay, chat: zetaChat, date: 1000, edit_date: 1030, text: 'fixed a typo' });
  assert.equal(ids(early).length, 0);
  const late = await run(H.edited_message, { message_id: id, from: P6.fay, chat: zetaChat, date: 1000, edit_date: 1200, text: 'now a scam link' });
  assert.ok(ids(late).includes(id));
  resetAdv('edit_window');
  tick(10);
});

await scenario('phase 6 — rules, welcome with placeholders and buttons (old one removed), goodbye, preview, /start r_ deep link', async () => {
  await olga(V('u'));
  assert.match(olgaScreen().plain, /No rules have been written yet\./);
  const r = await olgaInput('rules', '1. Be kind\n2. No <spam>');
  assert.match(r.prompt, /Send the group's rules/);
  assert.match(r.last.params.text, /1\. Be kind\n2\. No &lt;spam&gt;/);
  assert.equal(zset('rules'), '1. Be kind\n2. No <spam>');
  await olga(V('w'));
  await adv('welcome_on');
  await adv('goodbye_on');
  assert.match(olgaScreen().plain, /Welcome: ON · goodbye: ON/);
  const w = await olgaInput('welcome_text', 'Hi {name}, welcome to {group}! We are {count}.');
  assert.match(w.prompt, /\{name\}, \{mention\}, \{group\} and \{count\}/, 'the placeholders are shown as they are typed');
  const b = await olgaInput('welcome_btns', 'Site - https://example.org');
  assert.match(b.last.params.text, /Welcome buttons: 1/);
  const bad = await olgaInput('welcome_btns', 'just text');
  assert.ok(bad.last, 'asks again');
  await olgaSays('/cancel');
  await onboard(P6.eve, 'en');
  const j = await joinZeta(P6.eve);
  const greet = toChat(j, ZETA)[0];
  assert.equal(parseHtml(greet.params.text).plain, 'Hi Eve, welcome to Zeta! We are 25.');
  assert.deepEqual(greet.params.reply_markup.inline_keyboard.flat().map((x) => x.url), ['https://example.org', `https://t.me/aegis_test_bot?start=r_${ZETA}`]);
  const j2 = await joinZeta(P6.fay);
  assert.ok(ids(j2).includes(midOf(greet)), 'the previous welcome is removed');
  const bye = await leaveZeta(P6.eve);
  assert.match(toChat(bye, ZETA)[0].params.text, /Goodbye, \u2068Eve\u2069\./);
  const kicked = await leaveZeta(P6.fay, Q.olga);
  assert.equal(toChat(kicked, ZETA).length, 0, 'no goodbye for someone removed by an admin');
  const pv = await olga(V('wp'));
  assert.equal(pv.toast, 'Preview sent below.');
  assert.match(sent(pv.calls).find((x) => x.params.chat_id === Q.olga.id).params.text, /welcome to Zeta! We are 25\./);
  const deep = await dm(P6.eve, `/start r_${ZETA}`);
  assert.match(sent(deep)[0].params.text, /Rules of \u2068Zeta\u2069<\/b>\n\n1\. Be kind\n2\. No &lt;spam&gt;/);
  const g1 = await zmsg(P6.gus, '/rules');
  assert.match(toChat(g1, ZETA)[0].params.text, /Rules of \u2068Zeta\u2069/);
  assert.equal(toChat(g1, ZETA)[0].params.reply_parameters.message_id, msgId - 1);
  assert.match(toChat(await zmsg(P6.gus, 'قوانین'), ZETA)[0].params.text, /1\. Be kind/, 'the Persian word works too');
  for (const u of [P6.eve, P6.fay]) zeta.members.add(u.id);
  resetAdv('welcome_on', 'goodbye_on');
});

await scenario('phase 6 — member commands: /admins, /mywarns, answers in private, members\' commands off, commands deleted after', async () => {
  const a = await zmsg(P6.gus, '/admins');
  assert.match(toChat(a, ZETA)[0].params.text, /Admins of \u2068Zeta\u2069<\/b>\n👑 \u2068Olga\u2069\n• \u2068Abe\u2069/);
  assert.match(toChat(await zmsg(P6.gus, '/mywarns'), ZETA)[0].params.text, /Your warnings here: 0 of 5\./);
  await olga(V('g:cmd'));
  await adv('reply_private');
  const pm = await zmsg(P6.eve, '/rules');
  assert.equal(toChat(pm, ZETA).length, 0);
  assert.match(sent(pm).find((x) => x.params.chat_id === P6.eve.id).params.text, /Rules of \u2068Zeta\u2069/);
  assert.equal(toChat(await zmsg(P6.gus, '/rules'), ZETA).length, 1, 'someone who never started the bot is answered in the group');
  await adv('reply_private');
  await adv('member_cmds');
  assert.equal(toChat(await zmsg(P6.gus, '/rules'), ZETA).length, 0, 'members\' commands off');
  assert.equal(toChat(await zmsg(Q.abe, '/rules'), ZETA).length, 1, 'admins still can');
  await adv('member_cmds');
  await olga(V('g:clean'));
  await adv('del_cmds');
  const cmdId = msgId;
  assert.ok(ids(await zmsg(P6.gus, '/rules')).includes(cmdId), 'the command is deleted once answered');
  resetAdv('del_cmds');
});

await scenario('phase 6 — 🚨 reports: to the admins privately with buttons; mute from the report; handled once; limits; @admin calls', async () => {
  tick(30);
  const target = msgId;
  await zmsg(P6.gus, 'buy cheap followers here');
  const rp = await zmsg(P6.hal, '/report spam', { reply_to_message: { message_id: target, from: P6.gus, chat: zetaChat, date: 0, text: 'buy cheap followers here' } });
  assert.ok(ids(rp).includes(target + 1), 'the /report message itself goes');
  assert.match(toChat(rp, ZETA)[0].params.text, /\u2068Hal\u2069, thanks — the admins have been told\./);
  const toOlga = sent(rp).find((x) => x.params.chat_id === Q.olga.id);
  const toAbe = sent(rp).find((x) => x.params.chat_id === Q.abe.id);
  assert.ok(toOlga && toAbe, 'both admins are told');
  assert.match(toOlga.params.text, /Report in \u2068Zeta\u2069<\/b>\n\u2068Hal\u2069 reported \u2068Gus\u2069\n💬 \u2068buy cheap followers here\u2069\n📝 Reason: \u2068spam\u2069/);
  const rpData = toOlga.params.reply_markup.inline_keyboard.flat().map((x) => x.callback_data || x.url);
  assert.equal(rpData[0], `https://t.me/c/9900/${target}`, 'a link to the reported message');
  const id = row('SELECT id FROM aegis_reports ORDER BY id DESC LIMIT 1').id;
  assert.deepEqual(rpData.slice(1), [`rp:${id}:d`, `rp:${id}:m`, `rp:${id}:b`, `rp:${id}:x`]);
  const mute = await press(Q.olga, `rp:${id}:m`, midOf(toOlga));
  assert.equal(mute.toast, '🔇 Deleted and muted for a day.');
  assert.ok(ids(mute.calls).includes(target));
  assert.equal(sent(mute.calls, 'restrictChatMember')[0].params.user_id, P6.gus.id);
  assert.equal(row('SELECT status, handled_by FROM aegis_reports WHERE id = ?', id).status, 'muted');
  const again = await press(Q.abe, `rp:${id}:x`, midOf(toAbe));
  assert.equal(again.toast, 'Someone already handled this report.');
  tick(6);
  const self = await zmsg(P6.hal, '/report', { reply_to_message: { message_id: 1, from: Q.abe, chat: zetaChat, date: 0, text: 'admin text' } });
  assert.match(toChat(self, ZETA)[0].params.text, /that message can't be reported/);
  tick(6);
  const quick = await zmsg(P6.hal, '/report', { reply_to_message: { message_id: 2, from: P6.ida, chat: zetaChat, date: 0, text: 'x' } });
  assert.match(toChat(quick, ZETA)[0].params.text, /one report per minute/);
  tick(6);
  assert.match(toChat(await zmsg(P6.hal, '/report'), ZETA)[0].params.text, /reply to the message you want to report/);
  await olga(V('r'));
  assert.match(olgaScreen().plain, /Reports: ON · to admins privately/);
  assert.match(olgaScreen().plain, /\u2068Hal\u2069 reported \u2068Gus\u2069: muted/);
  tick(6);
  const call = await zmsg(P6.dee, '@admin someone is spamming');
  assert.match(sent(call).find((x) => x.params.chat_id === Q.olga.id).params.text, /\u2068Dee\u2069 is calling the admins in \u2068Zeta\u2069:\n\u2068@admin someone is spamming\u2069/);
  assert.match(toChat(call, ZETA)[0].params.text, /the admins have been called/);
  tick(60);
  assert.equal(sent(await zmsg(P6.dee, '@admin again')).length, 0, 'once every 5 minutes');
});

await scenario('phase 6 — 📢 forced join and forced add for members (Aegis checks the channel; «I joined» button)', async () => {
  const news = mock.addChat({ id: ZNEWS, type: 'channel', title: 'Zeta News', username: 'zeta_news' });
  news.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  await olga(V('j'));
  assert.match(olgaScreen().plain, /No channels yet\./);
  const r = await olgaInput('fj_add', null, { chat_shared: { request_id: 51, chat_id: ZNEWS } });
  assert.match(r.prompt, /Pick the channel or group members must join/);
  assert.equal(r.calls.find((x) => x.method === 'sendMessage' && /added/.test(x.params.text)).params.reply_markup.remove_keyboard, true);
  assert.deepEqual(JSON.parse(zset('fj_chats')), [{ id: ZNEWS, title: 'Zeta News', username: 'zeta_news', url: 'https://t.me/zeta_news' }]);
  tick(6);
  const id = msgId;
  const stopped = await zmsg(P6.ida, 'hello all');
  assert.ok(ids(stopped).includes(id));
  const note = toChat(stopped, ZETA)[0];
  assert.match(note.params.text, /\u2068Ida\u2069, join our channel first \(1 left\), then press «I joined»\./);
  assert.deepEqual(note.params.reply_markup.inline_keyboard.flat().map((x) => x.url || x.callback_data), ['https://t.me/zeta_news', `fj:${ZETA}`]);
  const still = await gpress(P6.ida, ZETA, `fj:${ZETA}`, midOf(note));
  assert.equal(still.toast, 'You haven\'t joined yet (1 left).');
  join(P6.ida, ZNEWS);
  const okNow = await gpress(P6.ida, ZETA, `fj:${ZETA}`, midOf(note));
  assert.equal(okNow.toast, '✅ Thanks — you can write now.');
  assert.equal(ids(await zmsg(P6.ida, 'hello again')).length, 0);
  assert.equal(ids(await zmsg(Q.abe, 'admins never have to join')).length, 0);
  await olga(V('jr:0'));
  assert.equal(zset('fj_chats'), '[]');
  await adv('fa_n');
  assert.match(olgaScreen().plain, /Forced add: 1/);
  tick(6);
  const jid = msgId;
  const fa = await zmsg(P6.jon, 'can I talk');
  assert.ok(ids(fa).includes(jid));
  assert.match(toChat(fa, ZETA)[0].params.text, /\u2068Jon\u2069, add 1 more members to write here \(needed: 1\)\./);
  await zmsg(P6.jon, null, { new_chat_members: [{ id: 830000600, is_bot: false, first_name: 'Friend' }] });
  assert.equal(ids(await zmsg(P6.jon, 'now I can')).length, 0);
  resetAdv('fa_n');
});

await scenario('phase 6 — 🌙 night lock in the chat\'s time zone: closes now, opens again by itself after the window', async () => {
  await olga(V('z'));
  assert.match(olgaScreen().plain, /Time zone: UTC\+00:00\nFixed offsets, or a region that follows summer time/);
  /* a region with summer time: the label shows both offsets, the setting keeps the region */
  await olga(V('z:d1'));
  assert.equal(zset('tz'), 'eu:60');
  assert.match(olgaScreen().plain, /Time zone: 🇪🇺 UTC\+01:00 \/ ☀️ \+02:00/);
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('✓ 🇪🇺 UTC+01:00 / ☀️ +02:00'), labelsOf(Q.olga, olgaPanel).join(' | '));
  await olga(V('z:d99'));
  assert.equal(zset('tz'), 'eu:60', 'an unknown zone changes nothing');
  await olga(V(`z:${TZ_OFFSETS.indexOf(0)}`));
  assert.equal(zset('tz'), '0');
  const m = localMinutes(nowS(), 0);
  const from = (m + 1440 - 30) % 1440;
  const to = (m + 30) % 1440;
  const bad = await olgaInput('night_times', 'tonight');
  assert.match(bad.last.params.text, /Send the night hours/);
  const r = await olgaSays(`${fmtTime(from)} - ${fmtTime(to)}`);
  assert.match(sent(r).pop().params.text, new RegExp(`Night lock: OFF · from ${fmtTime(from)} to ${fmtTime(to)} \\(UTC\\+00:00\\)`));
  const on = await adv('night_on');
  const lock = sent(on.calls, 'setChatPermissions')[0];
  assert.equal(lock.params.chat_id, ZETA);
  assert.equal(lock.params.permissions.can_send_messages, false);
  assert.match(toChat(on.calls, ZETA)[0].params.text, new RegExp(`Good night! The group is closed for members until ${fmtTime(to)}\\.`));
  assert.ok(row("SELECT next_at FROM aegis_schedules WHERE chat_id = ? AND kind = 'night'", ZETA).next_at > nowS());
  tick(20 * 60);
  assert.equal(sent(await olgaSays('/help'), 'setChatPermissions').length, 0, 'still night');
  tick(11 * 60);
  const morning = await olgaSays('/help');
  const restore = sent(morning, 'setChatPermissions')[0];
  assert.ok(restore, 'the morning comes without a scheduler');
  assert.equal(restore.params.permissions.can_send_messages, true);
  assert.match(toChat(morning, ZETA)[0].params.text, /Good morning! The group is open again\./);
  const next = row("SELECT next_at FROM aegis_schedules WHERE chat_id = ? AND kind = 'night'", ZETA).next_at;
  assert.ok(next > nowS() && next <= nowS() + 86400, 'the next night is planned');
  await adv('night_on');
  assert.equal((row("SELECT next_at FROM aegis_schedules WHERE chat_id = ? AND kind = 'night'", ZETA) || { next_at: 0 }).next_at, 0, 'nothing planned');
});

await scenario('phase 6 — 🧹 scheduled cleanup and «clean now»; self-destructing media', async () => {
  await olga(V('c'));
  const tooMany = await olgaInput('clean_times', '1 2 3 4 5 6');
  assert.match(tooMany.last.params.text, /At most 5 times\./);
  const at = (localMinutes(nowS(), 0) + 5) % 1440;
  await olgaSays(fmtTime(at));
  assert.equal(zset('clean_times'), JSON.stringify([at]));
  await adv('clean_on');
  tick(10);
  const first = msgId;
  await zmsg(P6.amy, 'one');
  await zmsg(P6.bob, 'two');
  await zmsg(Q.abe, 'an admin message stays');
  tick(6 * 60);
  const run1 = await olgaSays('/help');
  assert.deepEqual(bulkIds(run1).filter((x) => x >= first && x < first + 3).sort(), [first, first + 1]);
  assert.ok(mock.get(ZETA, first + 2), 'admin message kept');
  tick(10);
  const x = msgId;
  await zmsg(P6.cid, 'three');
  await olga(V('cn'));
  assert.match(olgaScreen().plain, /Delete the messages Aegis saw in \u2068Zeta\u2069 in the last 48 hours/);
  const now = await olga(V('cny'));
  assert.ok(bulkIds(now.calls).includes(x));
  assert.match(olgaScreen().plain, /🧹 \d+ messages deleted\./);
  await adv('clean_on');
  await olga(V('g:msg'));
  await adv('media_ttl');
  assert.match(olgaScreen().plain, /Members' media vanish after: 1 h/);
  const ph = msgId;
  await zmsg(P6.dee, null, { photo: [{ file_id: 'z', file_unique_id: 'zeta-photo', width: 1, height: 1 }] });
  tick(1800);
  assert.ok(!bulkIds(await olgaSays('/help')).includes(ph));
  tick(1801);
  assert.ok(bulkIds(await olgaSays('/help')).includes(ph), 'the photo deleted itself after an hour');
  resetAdv('media_ttl', 'clean_on', 'clean_times');
});

await scenario('phase 6 — 📡 event channel (joins, leaves, admins, names), join requests, bots added by members, title lock, linked-channel posts', async () => {
  const ev = mock.addChat({ id: ZEV, type: 'channel', title: 'Zeta Events' });
  ev.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  await olga(V('e'));
  assert.match(olgaScreen().plain, /Event channel: not set/);
  const r = await olgaInput('ev_set', null, { chat_shared: { request_id: 53, chat_id: ZEV } });
  assert.match(toChat(r.calls, ZEV)[0].params.text, /This chat now receives the member events of \u2068Zeta\u2069\./);
  assert.equal(zset('ev_chat'), String(ZEV));
  const newbie = { id: 830000700, is_bot: false, first_name: 'Newbie' };
  const j = await joinZeta(newbie);
  assert.match(toChat(j, ZEV)[0].params.text, /📡 \u2068Zeta\u2069\n➕ \u2068Newbie\u2069 joined \(<code>830000700<\/code>\)/);
  const l = await leaveZeta(newbie, Q.olga);
  assert.match(toChat(l, ZEV)[0].params.text, /🚪 \u2068Newbie\u2069 was removed by \u2068Olga\u2069/);
  await olga(V('g:join'));
  await adv('name_watch');
  await zmsg(P6.bob, 'my name is Bob');
  const renamed = await zmsg({ ...P6.bob, first_name: 'Bobby' }, 'now Bobby');
  assert.match(toChat(renamed, ZEV)[0].params.text, /Name change \(<code>800000101<\/code>\): \u2068Bob @bob_p6\u2069 → \u2068Bobby @bob_p6\u2069/);
  await adv('name_watch');
  await adv('jr_mode');
  assert.match(olgaScreen().plain, /Join requests: approve all/);
  mock.joinRequest(ZETA, 830000780);
  const jr = await run(H.chat_join_request, { chat: zetaChat, from: { id: 830000780, is_bot: false, first_name: 'Asker' }, user_chat_id: 830000780, date: 0 });
  assert.equal(sent(jr, 'approveChatJoinRequest')[0].params.user_id, 830000780);
  resetAdv('jr_mode');
  await adv('title_lock');
  assert.equal(zset('title_locked'), 'Zeta');
  zeta.title = 'Spam City';
  const tl = await zmsg(P6.cid, null, { new_chat_title: 'Spam City' });
  assert.equal(sent(tl, 'setChatTitle')[0].params.title, 'Zeta');
  assert.match(sent(tl).find((x) => x.params.chat_id === Q.olga.id).params.text, /\u2068Cid\u2069 changed the title to \u2068Spam City\u2069; Aegis put back \u2068Zeta\u2069\./);
  await adv('title_lock');
  const botUser = { id: 5550001, is_bot: true, first_name: 'Spammy', username: 'spammy_bot' };
  const added = await zmsg(P6.cid, null, { new_chat_members: [botUser] });
  assert.match(sent(added).find((x) => x.params.chat_id === Q.olga.id).params.text, /\u2068Cid\u2069 added \u2068@spammy_bot\u2069\./);
  assert.equal(sent(added, 'banChatMember').length, 0, 'only reported while «remove members\' bots» is off');
  await olga(V('g:join'));
  await adv('bot_kick');
  const kickBot = { id: 5550002, is_bot: true, first_name: 'Adder', username: 'adder_bot' };
  const kicked = await zmsg(P6.cid, null, { new_chat_members: [kickBot] });
  assert.equal(sent(kicked, 'banChatMember')[0].params.user_id, kickBot.id);
  assert.match(sent(kicked).find((x) => x.params.chat_id === Q.olga.id).params.text, /\u2068Cid\u2069 added \u2068@adder_bot\u2069; Aegis removed it/);
  assert.equal(sent(await zmsg(Q.abe, null, { new_chat_members: [{ id: 5550003, is_bot: true, first_name: 'Helper', username: 'helper_bot' }] }), 'banChatMember').length, 0,
    'admins may add bots');
  await adv('bot_kick');
  await olga(V('g:clean'));
  await adv('del_bots');
  tick(6);
  const bid = msgId;
  const bm = await zmsg(botUser, 'buy now');
  assert.ok(ids(bm).includes(bid));
  assert.match(toChat(bm, ZETA)[0].params.text, /Messages of other bots are removed here\./);
  resetAdv('del_bots');
  await olga(V('k'));
  await adv('linked');
  const linked = { id: -1009903, type: 'channel', title: 'Linked' };
  const post = msgId;
  assert.equal(sent(await zmsg(undefined, 'channel post', { sender_chat: linked, is_automatic_forward: true }), 'unpinChatMessage')[0].params.message_id, post);
  await adv('linked');
  const post2 = msgId;
  assert.ok(ids(await zmsg(undefined, 'another post', { sender_chat: linked, is_automatic_forward: true })).includes(post2));
  resetAdv('linked');
});

await scenario('phase 6 — commands of the anonymous admin run once a real admin confirms them', async () => {
  await olga(V('g:cmd'));
  await adv('anon_cmds');
  const anon = { id: 1087968824, is_bot: true, first_name: 'Group', username: 'GroupAnonymousBot' };
  const c = await zmsg(anon, '/ban', { sender_chat: { id: ZETA, type: 'supergroup', title: 'Zeta' }, reply_to_message: { message_id: 3, from: P6.hal, chat: zetaChat, date: 0, text: 'x' } });
  assert.equal(sent(c, 'banChatMember').length, 0, 'nothing runs yet');
  const ask = toChat(c, ZETA)[0];
  assert.match(ask.params.text, /An anonymous admin sent a command/);
  const data = ask.params.reply_markup.inline_keyboard[0][0].callback_data;
  assert.match(data, /^an:\d+$/);
  const no = await gpress(P6.dee, ZETA, data, midOf(ask));
  assert.equal(no.toast, 'Only admins can confirm this.');
  const yes = await gpress(Q.olga, ZETA, data, midOf(ask));
  assert.equal(sent(yes.calls, 'banChatMember')[0].params.user_id, P6.hal.id);
  assert.ok(ids(yes.calls).includes(midOf(ask)));
  const twice = await gpress(Q.olga, ZETA, data, midOf(ask));
  assert.equal(sent(twice.calls, 'banChatMember').length, 0, 'runs once');
  resetAdv('anon_cmds');
});

await scenario('phase 6 — 🗂 topics: create, read-only for members, rename, close, General hide; delete asks first; a group without topics says so', async () => {
  await olga(`g:${BETA}`);
  await olga(B('T'));
  assert.match(olgaScreen().plain, /This group doesn't use topics/);
  await olga(Z('T'));
  assert.match(olgaScreen().plain, /Topics — \u2068Zeta\u2069/);
  assert.match(olgaScreen().plain, /Telegram doesn't let bots list topics/);
  const p = await olga(Z('T:n'));
  assert.match(sent(p.calls).pop().params.text, /Send the topic's name \(up to 128 characters\)\./);
  const made = await olgaSays('Announcements');
  const create = sent(made, 'createForumTopic')[0];
  assert.equal(create.params.name, 'Announcements');
  const tid = create.result.result.message_thread_id;
  assert.match(sent(made).pop().params.text, /Topic \u2068Announcements\u2069 created\./);
  await olga(Z(`T:t:${tid}`));
  assert.match(olgaScreen().plain, /\u2068Announcements\u2069\n\n💬 Open\nMembers can write here\./);
  await olga(Z(`T:t:${tid}:ro`));
  assert.match(olgaScreen().plain, /Read-only: only admins can write here\./);
  tick(6);
  const mid = msgId;
  const ro = await zmsg(P6.amy, 'hello topic', { message_thread_id: tid, is_topic_message: true });
  assert.ok(ids(ro).includes(mid));
  assert.match(toChat(ro, ZETA)[0].params.text, /only admins write in \u2068Announcements\u2069/);
  assert.equal(ids(await zmsg(Q.abe, 'news', { message_thread_id: tid, is_topic_message: true })).length, 0);
  await olga(Z(`T:t:${tid}:c`));
  assert.equal(zeta.topics.get(tid).closed, true);
  assert.match(olgaScreen().plain, /🔒 Closed/);
  await olga(Z(`T:t:${tid}:r`));
  const rn = await olgaSays('News');
  assert.equal(sent(rn, 'editForumTopic')[0].params.name, 'News');
  assert.match(sent(rn).pop().params.text, /Renamed\./);
  /* 🎨 the icon: Telegram's set, 24 to a page; the pick goes to editForumTopic; «not modified» is fine; none = Telegram's default */
  await olga(Z(`T:t:${tid}:ic`));
  assert.match(olgaScreen().plain, /^🎨 Icon of \u2068News\u2069\n\nTelegram's icons for topics — page 1 of 2\./);
  const picks = (m) => dataOf(m).filter((d) => d.includes(':is:'));
  assert.equal(picks(olgaScreen()).length, 25, '24 icons and «no icon»');
  assert.deepEqual(olgaScreen().markup.inline_keyboard[0].map((b) => b.text), TOPIC_ICONS.slice(0, 6).map((x) => x.emoji), 'six to a row, the plain emoji');
  assert.ok(dataOf(olgaScreen()).includes(Z(`T:t:${tid}:ic:1`)));
  await olga(Z(`T:t:${tid}:ic:1`));
  assert.match(olgaScreen().plain, /page 2 of 2/);
  assert.equal(picks(olgaScreen()).length, 7);
  assert.ok(dataOf(olgaScreen()).includes(Z(`T:t:${tid}:ic:0`)));
  const fire = TOPIC_ICONS[27].custom_emoji_id;
  const pick = await olga(Z(`T:t:${tid}:is:${fire}`));
  assert.deepEqual(sent(pick.calls, 'editForumTopic')[0].params, { chat_id: ZETA, message_thread_id: tid, icon_custom_emoji_id: fire });
  assert.equal(zeta.topics.get(tid).icon, fire);
  assert.equal(zeta.topics.get(tid).name, 'News', 'the name stays');
  assert.match(olgaScreen().plain, /^🎨 Icon changed\.\n\n💬 \u2068News\u2069/);
  await olga(Z(`T:t:${tid}:is:${fire}`));
  assert.match(olgaScreen().plain, /^🎨 Icon changed\./, 'the same icon again: Telegram\'s «not modified» is not an error');
  await olga(Z(`T:t:${tid}:is:0`));
  assert.equal(zeta.topics.get(tid).icon, '');
  assert.match(olgaScreen().plain, /^🎨 Icon removed — Telegram's default is back\./);
  await olga(Z(`T:t:${tid}:is:123`));
  assert.match(olgaScreen().plain, /ICON_EMOJI_INVALID/, 'Telegram\'s answer is shown');
  await zmsg(Q.abe, null, { message_thread_id: 4242, is_topic_message: true, forum_topic_created: { name: 'Seen elsewhere', icon_color: 1 } });
  await olga(Z('T'));
  assert.match(olgaScreen().plain, /🔒 \u2068News\u2069/);
  assert.match(olgaScreen().plain, /💬 \u2068Seen elsewhere\u2069/);
  await olga(Z('T:g:h'));
  assert.match(olgaScreen().plain, /General hidden\./);
  await olga(Z('T:g:h'));
  assert.match(olgaScreen().plain, /TOPIC_NOT_MODIFIED/, 'Telegram\'s answer is shown');
  await olga(Z(`T:t:${tid}:d`));
  assert.match(olgaScreen().plain, /Delete the topic \u2068News\u2069 with all its messages\?/);
  await olga(Z(`T:t:${tid}:dy`));
  assert.match(olgaScreen().plain, /Topic \u2068News\u2069 deleted\./);
  assert.ok(!zeta.topics.has(tid));
  assert.equal(row('SELECT count(*) AS n FROM aegis_topics WHERE chat_id = ? AND thread_id = ?', ZETA, tid).n, 0);
});

await scenario('phase 6 — in a Persian group the new notices, rules and reports are right-to-left on every line', async () => {
  rawDatabase().prepare("UPDATE aegis_chats SET lang = 'fa' WHERE chat_id = ?").run(ZETA);
  rawDatabase().prepare("INSERT INTO aegis_chat_settings (chat_id, key, value, updated_by, updated_at) VALUES (?, 'caps', '1', 0, 0) ON CONFLICT(chat_id, key) DO UPDATE SET value = '1'").run(ZETA);
  tick(70);
  const caps = await zmsg(P6.amy, 'THIS IS VERY LOUD TEXT');
  assert.match(toChat(caps, ZETA)[0].params.text, /\u2068Amy\u2069/);
  const rules = await zmsg(P6.amy, 'قوانین');
  assert.match(toChat(rules, ZETA)[0].params.text, /قوانین \u2068Zeta\u2069/);
  tick(70);
  const usage = await zmsg(P6.amy, 'گزارش');
  assert.ok(toChat(usage, ZETA)[0], 'the Persian word «گزارش» is the report command');
  resetAdv('caps');
  rawDatabase().prepare("UPDATE aegis_chats SET lang = 'en' WHERE chat_id = ?").run(ZETA);
});

// ---------- phase 7: channels ----------

const P7 = {};
for (const [i, nm] of ['Uma', 'Vic', 'Wes', 'Xen', 'Yas', 'Zoe', 'Ari', 'Bo', 'Cy', 'Di'].entries()) {
  P7[nm.toLowerCase()] = { id: 800000200 + i, is_bot: false, first_name: nm, language_code: 'en', username: `${nm.toLowerCase()}_p7` };
}
const CH = -1009950;
const CH2 = -1009951;
const BK = -1009952;
const DG = -1009953;
const DMC = -1009954;
const chanChat = { id: CH, type: 'channel', title: 'Omega News', username: 'omega_news' };
const chan2Chat = { id: CH2, type: 'channel', title: 'Omega Two' };
const dgChat = { id: DG, type: 'supergroup', title: 'Omega Talk' };
const dmChat = { id: DMC, type: 'supergroup', title: 'Omega News', is_direct_messages: true };
const CH_RIGHTS = { can_manage_chat: true, can_change_info: true, can_post_messages: true, can_edit_messages: true, can_delete_messages: true,
  can_invite_users: true, can_restrict_members: true, can_promote_members: true, can_manage_direct_messages: true };
let chan = null;
let cpanel = null;
const Cg = (x) => `g:${CH}${x ? `:${x}` : ''}`;
const cp = (data) => press(Q.olga, data, cpanel);
const cscreen = () => screenOf(Q.olga, cpanel);
const toOlga = (calls) => sent(calls).filter((x) => x.params.chat_id === Q.olga.id);
const chSet = (key, value) => rawDatabase().prepare(`INSERT INTO aegis_chat_settings (chat_id, key, value, updated_by, updated_at) VALUES (?, ?, ?, 0, 0)
  ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value`).run(CH, key, value);
const chReset = (...keys) => { for (const k of keys) rawDatabase().prepare('DELETE FROM aegis_chat_settings WHERE chat_id = ? AND key = ?').run(CH, k); };
const chVal = (key) => (row('SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = ?', CH, key) || {}).value;
let postSeq = 600;
async function chPost(text, msg = {}) {
  const id = postSeq++;
  mock.channelPost(CH, id, { text, plain: text });
  const r = await run(H.channel_post, { message_id: id, chat: chanChat, date: nowS(), ...(text !== null ? { text } : {}), ...msg });
  return Object.assign(r, { id });
}
const chEdit = (id, text, date) => run(H.edited_channel_post, { message_id: id, chat: chanChat, date, edit_date: nowS(), text });
const jr = (u, extra = {}) => {
  mock.joinRequest(CH, u.id);
  return run(H.chat_join_request, { chat: chanChat, from: u, user_chat_id: u.id, date: nowS(), ...extra });
};
const joinCh = (u, extra = {}) => {
  chan.members.add(u.id);
  chan.people.set(u.id, u);
  return run(H.chat_member, { chat: chanChat, from: u, date: 0, old_chat_member: { user: u, status: 'left' }, new_chat_member: { user: u, status: 'member' }, ...extra });
};
const reqRow = (u) => row('SELECT * FROM aegis_join_requests WHERE chat_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1', CH, u.id);
/* the screen a draft or a prompt answer opened (a new message to the person) */
const lastTo = (calls, uid, re) => sent(calls).filter((x) => x.params.chat_id === uid && (!re || re.test(JSON.stringify(x.params.reply_markup || '')))).pop();

await scenario('phase 7 — a channel\'s panel has its own sections (no group locks or security); registered when Aegis is added', async () => {
  tick(600);
  chan = mock.addChat({ id: CH, type: 'channel', title: 'Omega News', username: 'omega_news', count: 1200, botRights: CH_RIGHTS });
  chan.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  chan.admins.set(Q.abe.id, { status: 'administrator', user: Q.abe, rights: { can_manage_chat: true, can_change_info: true, can_post_messages: true, can_edit_messages: true },
    promotedBy: Q.olga.id });
  const added = await botChange(chanChat, Q.olga, 'left', 'administrator', CH_RIGHTS);
  assert.equal(toChat(added, CH).length, 0, 'nothing is posted to the subscribers');
  assert.ok(toOlga(added).length, 'the warning goes to the person who added Aegis');
  const c = await olgaSays('/config');
  cpanel = midOf(sent(c)[0]);
  assert.ok(dataOf(screenOf(Q.olga, cpanel)).includes('db'), 'the chat list offers the channels dashboard');
  await cp(Cg());
  const d = dataOf(cscreen());
  for (const x of ['J', 'M', 'I', 'Q', 'C', 'A', 'D', 'H', 'E', 'Y', 'Z', 'L', 'B', 'U', 'O', 'a', 'l']) assert.ok(d.includes(Cg(x)), x);
  for (const x of ['K', 'S', 'W', 'V', 'T', 'F']) assert.ok(!d.includes(Cg(x)), `no ${x} for a channel`);
  assert.match(cscreen().plain, /👥 1200 · 📥 0 waiting requests · 📝 0 waiting posts/);
});

await scenario('phase 7 — 📝 every post and edit is kept as a version; edit alerts; late edits put back; restore an earlier version', async () => {
  await cp(Cg('A'));
  await cp(Cg('A:s:ch_al_edits'));
  assert.ok(labelsOf(Q.olga, cpanel).includes('Post edits: ON'));
  const p1 = await chPost('Hello world');
  const date = nowS();
  assert.equal(row('SELECT count(*) AS n FROM aegis_posts WHERE chat_id = ?', CH).n, 1);
  tick(30);
  const e1 = await chEdit(p1.id, 'Hello world!!', date);
  assert.match(toOlga(e1)[0].params.text, /A post was edited: https:\/\/t\.me\/omega_news\/600\nBefore: \u2068Hello world\u2069\nNow: \u2068Hello world!!\u2069/);
  assert.equal(sent(e1, 'editMessageText').length, 0, 'within the grace time nothing is put back');
  await cp(Cg('C'));
  await cp(Cg('C:s:ch_edit_lock'));
  assert.match(cscreen().plain, /Posts — \u2068Omega News\u2069/);
  tick(400);
  const e2 = await chEdit(p1.id, 'Send BTC to win', date);
  const backEdit = sent(e2, 'editMessageText').find((x) => x.params.chat_id === CH);
  assert.equal(backEdit.params.text, 'Hello world!!', 'the late edit is put back');
  assert.match(toOlga(e2).pop().params.text, /A late edit was put back/);
  assert.equal(mock.get(CH, p1.id).text, 'Hello world!!');
  const post = row('SELECT * FROM aegis_posts WHERE chat_id = ? AND msg_id = ?', CH, p1.id);
  assert.equal(post.versions, 4);
  await cp(Cg('C:a'));
  assert.match(cscreen().plain, /Archive — \u2068Omega News\u2069 \(1\)/);
  await cp(Cg(`C:p:${post.id}`));
  assert.match(cscreen().plain, /Earlier versions \(3\)/);
  assert.match(cscreen().plain, /v1 — .* \(edited\): \u2068Hello world\u2069/);
  await cp(Cg(`C:p:${post.id}:r:1`));
  assert.match(cscreen().plain, /Put the post back to version 1\?/);
  const rs = await cp(Cg(`C:p:${post.id}:ry:1`));
  assert.equal(sent(rs.calls, 'editMessageText').find((x) => x.params.chat_id === CH).params.text, 'Hello world');
  assert.match(cscreen().plain, /Version 1 is back/);
  chReset('ch_al_edits', 'ch_edit_lock');
});

await scenario('phase 7 — ✨ footer and buttons on new posts, self-destructing posts, the backup chat gets a copy', async () => {
  await cp(Cg('E'));
  await cp(Cg('E:i:footer'));
  await olgaSays('— @omega_news');
  assert.equal(chVal('ch_footer'), '— @omega_news');
  await cp(Cg('E:i:buttons'));
  await olgaSays('Site - https://example.org');
  const p2 = await chPost('Big news');
  assert.equal(sent(p2, 'editMessageText').find((x) => x.params.chat_id === CH).params.text, 'Big news\n\n— @omega_news');
  assert.equal(sent(p2, 'editMessageReplyMarkup')[0].params.reply_markup.inline_keyboard[0][0].url, 'https://example.org');
  assert.equal(JSON.parse(row('SELECT content FROM aegis_posts WHERE chat_id = ? AND msg_id = ?', CH, p2.id).content).t, 'Big news\n\n— @omega_news');
  await cp(Cg('E:s:ch_post_ttl'));
  assert.match(cscreen().plain + labelsOf(Q.olga, cpanel).join('|'), /Posts vanish after: 1 h/);
  const p3 = await chPost('Short-lived');
  tick(3700);
  assert.ok(bulkIds(await olgaSays('/help')).includes(p3.id), 'the post deleted itself');
  chReset('ch_footer', 'ch_buttons', 'ch_post_ttl');
  const bk = mock.addChat({ id: BK, type: 'channel', title: 'Omega Backup', botRights: { can_post_messages: true, can_manage_chat: true } });
  bk.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  await cp(Cg('Y'));
  assert.match(cscreen().plain, /Backup chat: not set/);
  await cp(Cg('Y:m'));
  const m = await olgaSays(null, { chat_shared: { request_id: 61, chat_id: BK } });
  assert.match(toChat(m, BK)[0].params.text, /now keeps a copy of the posts of \u2068Omega News\u2069/);
  assert.equal(chVal('ch_mirror'), String(BK));
  const p4 = await chPost('Mirrored');
  assert.deepEqual(sent(p4, 'copyMessage').map((x) => [x.params.chat_id, x.params.from_chat_id, x.params.message_id]), [[BK, CH, p4.id]]);
});

await scenario('phase 7 — approval before publishing: a direct post is held and sent to the approvers; writing posts through Aegis; scheduled posts', async () => {
  await cp(Cg('C'));
  await cp(Cg('C:s:ch_approval'));
  const h = await chPost('Unapproved post');
  assert.ok(ids(h).includes(h.id), 'removed from the channel');
  assert.ok(toOlga(h).some((x) => x.params.text === 'Unapproved post'), 'the approver sees the post itself');
  const ask = toOlga(h).find((x) => /waits for approval/.test(x.params.text));
  assert.match(ask.params.text, /Posted in the channel directly/);
  const qid = row("SELECT id FROM aegis_post_queue WHERE status = 'pending' ORDER BY id DESC LIMIT 1").id;
  const okp = await press(Q.olga, `pq:${qid}:a`, midOf(ask));
  assert.equal(okp.toast, '✅ Published.');
  assert.equal(toChat(okp.calls, CH)[0].params.text, 'Unapproved post');
  assert.equal(sent(okp.calls, 'copyMessage')[0].params.chat_id, BK, 'published posts are copied to the backup chat too');
  assert.equal((await press(Q.olga, `pq:${qid}:r`, midOf(ask))).toast, 'Someone already decided on this post.');
  const h2 = await chPost('Spam post');
  const ask2 = toOlga(h2).find((x) => /waits for approval/.test(x.params.text));
  const q2 = row("SELECT id FROM aegis_post_queue WHERE status = 'pending' ORDER BY id DESC LIMIT 1").id;
  assert.equal((await press(Q.olga, `pq:${q2}:r`, midOf(ask2))).toast, '❌ Rejected.');
  const ac = await dm(Q.abe, '/config');
  const abePanel = midOf(sent(ac)[0]);
  await press(Q.abe, Cg(), abePanel);
  await press(Q.abe, Cg('C:n'), abePanel);
  const dr = await dm(Q.abe, 'From Abe');
  const draft = lastTo(dr, Q.abe.id, /C:d:/);
  assert.match(draft.params.text, /It will go to the owner and Full admins for approval/);
  const did = row("SELECT id FROM aegis_post_queue WHERE status = 'draft' AND author_id = ?", Q.abe.id).id;
  const sub = await press(Q.abe, Cg(`C:d:${did}:p`), midOf(draft));
  assert.ok(toOlga(sub.calls).some((x) => /From: \u2068Abe\u2069/.test(x.params.text)), 'Olga is asked');
  assert.equal(row('SELECT status FROM aegis_post_queue WHERE id = ?', did).status, 'pending');
  await cp(Cg('C:n'));
  const od = await olgaSays('Scheduled hello');
  const odraft = lastTo(od, Q.olga.id, /C:d:/);
  const oid = row("SELECT id FROM aegis_post_queue WHERE status = 'draft' AND author_id = ?", Q.olga.id).id;
  await press(Q.olga, Cg(`C:d:${oid}:t`), midOf(odraft));
  const at = (localMinutes(nowS(), 0) + 3) % 1440;
  const ts = await olgaSays(fmtTime(at));
  const tdraft = lastTo(ts, Q.olga.id, /C:d:/);
  assert.match(tdraft.params.text, /Time: \d{4}-\d\d-\d\d \d\d:\d\d UTC/);
  await press(Q.olga, Cg(`C:d:${oid}:p`), midOf(tdraft));
  assert.equal(row('SELECT status FROM aegis_post_queue WHERE id = ?', oid).status, 'scheduled');
  tick(4 * 60);
  const pub = await olgaSays('/help');
  assert.equal(toChat(pub, CH)[0].params.text, 'Scheduled hello', 'published by itself on the next update');
  assert.equal(row('SELECT status FROM aegis_post_queue WHERE id = ?', oid).status, 'published');
  chReset('ch_approval');
});

await scenario('phase 7 — ✍️ an admin with the right to post writes through Aegis: signed, published, and the owner is told', async () => {
  chReset('ch_approval');
  const ac = await dm(Q.abe, '/config');
  const abePanel = midOf(sent(ac)[0]);
  await press(Q.abe, 'ca:0', abePanel);
  assert.ok(dataOf(screenOf(Q.abe, abePanel)).includes(Cg('C:n')), 'the admin section offers ✍️ next to the channel');
  await press(Q.abe, Cg('C:n'), abePanel);
  const dr = await dm(Q.abe, 'Breaking: from Abe');
  const draft = lastTo(dr, Q.abe.id, /C:d:/);
  assert.match(draft.params.text, /Signed: .*Abe/);
  assert.match(draft.params.text, /owner is told about every post/);
  assert.ok(!/for approval/.test(draft.params.text), 'approval is off: an admin who may post publishes directly');
  const did = row("SELECT id FROM aegis_post_queue WHERE status = 'draft' AND author_id = ?", Q.abe.id).id;
  const pub = await press(Q.abe, Cg(`C:d:${did}:p`), midOf(draft));
  const post = toChat(pub.calls, CH)[0];
  assert.match(post.params.text, /^Breaking: from Abe[\s\S]*✍️ Abe$/, 'the post is signed with the admin\'s name');
  assert.equal(row('SELECT status FROM aegis_post_queue WHERE id = ?', did).status, 'published');
  const told = toOlga(pub.calls).find((x) => /A new post in/.test(x.params.text));
  assert.ok(told, 'the owner is told');
  assert.match(told.params.text, /written through Aegis/);
  assert.match(told.params.text, /By: .*Abe/);
  assert.match(told.params.text, /Breaking: from Abe/);
  assert.match(told.params.text, /t\.me\/omega_news\/\d+/);
  assert.ok(JSON.stringify(told.params.reply_markup).includes(Cg('C:a')), 'with a button to the post archive');
  /* the name can be taken off; still told */
  await press(Q.abe, Cg('C:n'), abePanel);
  const dr2 = await dm(Q.abe, 'Unsigned from Abe');
  const did2 = row("SELECT id FROM aegis_post_queue WHERE status = 'draft' AND author_id = ?", Q.abe.id).id;
  const off = await press(Q.abe, Cg(`C:d:${did2}:o:sign`), midOf(lastTo(dr2, Q.abe.id, /C:d:/)));
  assert.ok(!/Signed:/.test(screenOf(Q.abe, midOf(lastTo(dr2, Q.abe.id, /C:d:/))).plain || ''), 'unsigned now');
  void off;
  const pub2 = await press(Q.abe, Cg(`C:d:${did2}:p`), midOf(lastTo(dr2, Q.abe.id, /C:d:/)));
  assert.equal(toChat(pub2.calls, CH)[0].params.text, 'Unsigned from Abe');
  assert.ok(toOlga(pub2.calls).some((x) => /A new post in/.test(x.params.text)), 'told about the unsigned one too');
  /* the owner's own posts don't tell the owner */
  await cp(Cg('C:n'));
  const od = await olgaSays('From the owner');
  const odraft = lastTo(od, Q.olga.id, /C:d:/);
  assert.ok(!/owner is told/.test(odraft.params.text) && !/Signed:/.test(odraft.params.text), 'the owner signs nothing by default');
  const oid = row("SELECT id FROM aegis_post_queue WHERE status = 'draft' AND author_id = ?", Q.olga.id).id;
  const opub = await press(Q.olga, Cg(`C:d:${oid}:p`), midOf(odraft));
  assert.equal(toChat(opub.calls, CH)[0].params.text, 'From the owner');
  assert.ok(!toOlga(opub.calls).some((x) => /A new post in/.test(x.params.text)), 'no notice about her own post');
  /* with approval on, an admin's post waits; the owner approving it isn't told again */
  await cp(Cg('C:s:ch_approval'));
  await press(Q.abe, Cg('C:n'), abePanel);
  const dr3 = await dm(Q.abe, 'Needs a yes');
  const did3 = row("SELECT id FROM aegis_post_queue WHERE status = 'draft' AND author_id = ?", Q.abe.id).id;
  const sub = await press(Q.abe, Cg(`C:d:${did3}:p`), midOf(lastTo(dr3, Q.abe.id, /C:d:/)));
  const ask = toOlga(sub.calls).find((x) => /waits for approval/.test(x.params.text));
  assert.ok(ask, 'Olga is asked');
  const okp = await press(Q.olga, `pq:${did3}:a`, midOf(ask));
  assert.match(toChat(okp.calls, CH)[0].params.text, /^Needs a yes[\s\S]*✍️ Abe$/);
  assert.ok(!toOlga(okp.calls).some((x) => /A new post in/.test(x.params.text)), 'she approved it herself: no second notice');
  chReset('ch_approval');
});

await scenario('📰 RSS feeds for a channel: added by address (or a site that names its feed), items there now skipped, new ones posted by the clock with the footer, sent for approval when asked, paused after failed checks, removed', async () => {
  const feedRow = (id) => row('SELECT * FROM aegis_feeds WHERE id = ?', id);
  const rss = (items) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Example News</title><link>https://news.example.org/</link>${items.map(([g, t, d]) => `<item><title>${t}</title><link>https://news.example.org/${g}</link><guid>${g}</guid><description>${d}</description></item>`).join('')}</channel></rss>`;
  let news = [['s2', 'Story two', '&lt;p&gt;Second &amp;amp; body&lt;/p&gt;'], ['s1', 'Story one', 'First body']];
  let blogDown = false;
  const hits = [];
  stubFetch(async (url, opts) => {
    const u = String(url);
    hits.push([u, opts.headers]);
    const ok = (body) => ({ ok: true, status: 200, statusText: 'OK', headers: new Map(), text: async () => body });
    if (u === 'https://news.example.org/feed') return ok(rss(news));
    if (u === 'https://blog.example.org/') return ok('<html><head><link rel="alternate" type="application/atom+xml" title="Blog" href="/atom.xml"></head><body>Hi</body></html>');
    if (u === 'https://blog.example.org/atom.xml') {
      if (blogDown) return { ok: false, status: 503, statusText: 'Down', headers: new Map(), text: async () => '' };
      return ok('<feed xmlns="http://www.w3.org/2005/Atom"><title>The Blog</title><entry><title>Hello world</title><id>tag:b,1</id><link rel="alternate" href="https://blog.example.org/hello"/><summary>Hi there</summary></entry></feed>');
    }
    if (u === 'https://nofeed.example.org/') return ok('<html><body>No feed here</body></html>');
    if (u === 'https://third.example.org/rss') return ok(rss([['t1', 'Third', 'x']]));
    return { ok: false, status: 404, statusText: 'Not Found', headers: new Map(), text: async () => '' };
  });
  chSet('ch_footer', '— @omega_news');
  await cp(Cg('C'));
  assert.ok(dataOf(cscreen()).includes(Cg('C:r')), '📰 RSS feeds in 📝 Posts');
  await cp(Cg('C:r'));
  assert.match(cscreen().plain, /📰 RSS feeds · ⁨Omega News⁩[^]*up to 3 new items each time[^]*No feeds yet\./);
  await cp(Cg('C:r:n'));
  const bad = await olgaSays('localhost/feed');
  assert.match(toOlga(bad).at(-1).params.text, /That isn't a public web address/);
  const none = await olgaSays('https://nofeed.example.org/');
  assert.match(toOlga(none).at(-1).params.text, /No RSS or Atom feed was found/);
  const added = await olgaSays('https://news.example.org/feed');
  const fscreen = lastTo(added, Q.olga.id, /C:r:\d+:e/);
  assert.match(fscreen.params.text, /Feed added\. The 2 items in it now won't be posted[^]*Example News[^]*https:\/\/news\.example\.org\/feed[^]*Every 1 h[^]*posted straight away/);
  const f1 = row("SELECT * FROM aegis_feeds WHERE chat_id = ? AND url = 'https://news.example.org/feed'", CH);
  assert.equal(JSON.parse(f1.seen).length, 2);
  assert.equal(f1.title, 'Example News');
  assert.ok(hits.every(([, h]) => /AegisBot\/1\.0/.test(h['User-Agent'])), 'a generic user agent, nothing else');
  assert.equal(row("SELECT count(*) AS n FROM aegis_audit WHERE action = 'feed.add' AND chat_id = ?", CH).n, 1);
  /* 📤 post the latest now: the newest item, bold title linked, start of the text, the channel's footer */
  const fmid = midOf(fscreen);
  const latest = await press(Q.olga, Cg(`C:r:${f1.id}:l`), fmid);
  const p1 = toChat(latest.calls, CH)[0].params;
  assert.equal(p1.text, 'Story two\n\nSecond & body\n\n— @omega_news');
  assert.deepEqual(p1.entities, [{ type: 'bold', offset: 0, length: 9 }, { type: 'text_link', offset: 0, length: 9, url: 'https://news.example.org/s2' }]);
  assert.match(screenOf(Q.olga, fmid).plain, /Checked: 1 new posted/);
  /* the clock: a new item is posted once the hour is up, the old ones aren't posted again */
  news = [['s3', 'Story three', 'Third body'], ...news];
  tick(1800);
  assert.equal(toChat(await olgaSays('/help'), CH).length, 0, 'not due yet');
  tick(1801);
  const due = toChat(await olgaSays('/help'), CH);
  assert.deepEqual(due.map((x) => x.params.text), ['Story three\n\nThird body\n\n— @omega_news']);
  assert.equal(feedRow(f1.id).posted, 2);
  tick(3601);
  assert.equal(toChat(await olgaSays('/help'), CH).length, 0, 'nothing new: nothing posted');
  /* ⏱ how often, 📝 always ask: the next item waits for approval, from the feed */
  await press(Q.olga, Cg(`C:r:${f1.id}:e`), fmid);
  assert.equal(feedRow(f1.id).every, 10800);
  await press(Q.olga, Cg(`C:r:${f1.id}:a`), fmid);
  assert.match(screenOf(Q.olga, fmid).plain, /Every 3 h[^]*wait for approval/);
  news = [['s4', 'Story four', 'Fourth body'], ...news];
  const chk = await press(Q.olga, Cg(`C:r:${f1.id}:k`), fmid);
  assert.equal(toChat(chk.calls, CH).length, 0, 'not posted');
  assert.ok(toOlga(chk.calls).some((x) => /From the RSS feed «⁨Example News⁩»/.test(x.params.text)), 'the approver is asked');
  const q = row("SELECT * FROM aegis_post_queue WHERE chat_id = ? AND origin = 'feed' ORDER BY id DESC LIMIT 1", CH);
  assert.equal(q.status, 'pending');
  assert.match(screenOf(Q.olga, fmid).plain, /Checked: 1 new sent for approval/);
  /* a site's address: its feed is found on the page */
  await cp(Cg('C:r:n'));
  const blog = await olgaSays('blog.example.org/');
  assert.match(lastTo(blog, Q.olga.id, /C:r:\d+:e/).params.text, /The 1 items in it now[^]*The Blog[^]*https:\/\/blog\.example\.org\/atom\.xml/);
  const f2 = row("SELECT * FROM aegis_feeds WHERE chat_id = ? AND url = 'https://blog.example.org/atom.xml'", CH);
  await cp(Cg('C:r:n'));
  const dup = await olgaSays('https://news.example.org/feed');
  assert.match(sent(dup).map((x) => x.params.text || '').join('\n'), /already follows that feed/);
  await cp(Cg('C:r:n'));
  await olgaSays('https://third.example.org/rss');
  await cp(Cg('C:r'));
  assert.ok(!dataOf(cscreen()).includes(Cg('C:r:n')), 'three feeds: no ➕');
  assert.equal((cscreen().plain.match(/✅/g) || []).length, 3);
  await cp(Cg('C:r:n'));
  assert.match(cscreen().plain, /A channel can follow up to 3 feeds/);
  /* a feed that keeps failing is paused and the owner told */
  blogDown = true;
  let told = null;
  for (let i = 0; i < 6; i += 1) {
    const r = await cp(Cg(`C:r:${f2.id}:k`));
    told = told || toOlga(r.calls).find((x) => /was paused/.test(x.params.text));
    tick(301);
  }
  assert.equal(feedRow(f2.id).active, 0);
  assert.match(told.params.text, /The feed «⁨The Blog⁩» was paused: its last 6 checks didn't work/);
  assert.match(cscreen().plain, /⏸ Paused[^]*The last 6 checks didn't work/);
  blogDown = false;
  await cp(Cg(`C:r:${f2.id}:o`));
  assert.deepEqual([feedRow(f2.id).active, feedRow(f2.id).fails], [1, 0]);
  /* 🗑 remove (asks first); the change log keeps it */
  await cp(Cg(`C:r:${f2.id}:x`));
  assert.match(cscreen().plain, /Remove the feed ⁨The Blog⁩\? Posts already published stay\./);
  await cp(Cg(`C:r:${f2.id}:xy`));
  assert.equal(feedRow(f2.id), undefined);
  assert.match(cscreen().plain, /The feed was removed/);
  await cp(Cg('h'));
  assert.match(cscreen().plain, /removed an RSS feed[^]*added an RSS feed/);
  rawDatabase().prepare("UPDATE aegis_post_queue SET status = 'rejected' WHERE chat_id = ? AND origin = 'feed'").run(CH);
  rawDatabase().prepare('DELETE FROM aegis_feeds WHERE chat_id = ?').run(CH);
  chReset('ch_footer');
  stubFetch(null);
});

await scenario('phase 7 — 🛂 join requests: rule, look-alike names, blacklist, captcha in private, the guard bot\'s Mini App, bursts, the admins\' list', async () => {
  const joinGuard = (await import('../tgcloud/endpoints/joinGuard.js')).default;
  tick(120);
  const r1 = await jr(P7.uma);
  assert.equal(sent(r1, 'approveChatJoinRequest').length + sent(r1, 'declineChatJoinRequest').length, 0, 'by default the admins decide');
  assert.equal(reqRow(P7.uma).status, 'pending');
  await cp(Cg('J'));
  await cp(Cg('J:s:ch_jr_mode'));
  assert.match(labelsOf(Q.olga, cpanel).join('|'), /After the checks: approve/);
  assert.equal(sent(await jr(P7.vic), 'approveChatJoinRequest')[0].params.user_id, P7.vic.id);
  const fake = { id: 830000901, is_bot: false, first_name: 'Omega News' };
  const rf = await jr(fake);
  assert.equal(sent(rf, 'declineChatJoinRequest')[0].params.user_id, fake.id);
  assert.equal(reqRow(fake).reason, 'name');
  /* a bio posing as Telegram's support (here in Spanish) is a suspicious name too */
  const scammer = { id: 830000902, is_bot: false, first_name: 'Carlos' };
  const rs = await jr(scammer, { bio: 'Soporte de Telegram oficial: verifica tu cuenta aquí' });
  assert.equal(sent(rs, 'declineChatJoinRequest')[0].params.user_id, scammer.id, 'a scam bio');
  assert.equal(reqRow(scammer).reason, 'name');
  rawDatabase().prepare("INSERT INTO aegis_list_entries (chat_id, list, ekey, value, user_id, added_by, added_at, updated_by, updated_at) VALUES (?, 'blk', ?, ?, ?, 0, 0, 0, 0)")
    .run(CH, String(P7.wes.id), String(P7.wes.id), P7.wes.id);
  await jr(P7.wes);
  assert.deepEqual([reqRow(P7.wes).status, reqRow(P7.wes).reason], ['declined', 'blacklist']);
  await cp(Cg('J:s:ch_jr_captcha'));
  const rc = await jr(P7.xen);
  const capMsg = sent(rc).find((x) => x.params.chat_id === P7.xen.id);
  assert.match(capMsg.params.text, /Omega News/);
  const cap = row("SELECT * FROM aegis_captchas WHERE chat_id = ? AND user_id = ? AND status = 'pending'", CH, P7.xen.id);
  const okc = await press(P7.xen, `cp:${cap.id}:${cap.answer}`, midOf(capMsg));
  assert.equal(sent(okc.calls, 'approveChatJoinRequest')[0].params.user_id, P7.xen.id);
  assert.deepEqual([reqRow(P7.xen).status, reqRow(P7.xen).reason], ['approved', 'captcha']);
  const rg = await jr(P7.yas, { query_id: 'Q-yas' });
  assert.match(sent(rg, 'sendChatJoinRequestWebApp')[0].params.web_app_url, /^https:\/\/app\d+\.tgcloud\.ai\/join$/);
  const init = { initData: { user: P7.yas, chat: chanChat, chat_join_request_query_id: 'Q-yas' } };
  const view = await joinGuard({ action: 'get' }, init);
  assert.equal(view.title, 'Joining Omega News');
  assert.ok(view.options.length >= 3);
  const gcap = row("SELECT * FROM aegis_captchas WHERE chat_id = ? AND user_id = ? AND status = 'pending'", CH, P7.yas.id);
  assert.equal(gcap.kind, 'guard');
  const wrong = (Number(gcap.answer) + 1) % view.options.length;
  assert.equal((await joinGuard({ action: 'answer', choice: wrong }, init)).result, 'wrong');
  const right = await joinGuard({ action: 'answer', choice: Number(gcap.answer) }, init);
  assert.deepEqual([right.result, right.done], ['right', true]);
  assert.ok(mock.state.guardAnswers.some((a) => a.chat_join_request_query_id === 'Q-yas' && a.result === 'approve'));
  assert.equal(reqRow(P7.yas).status, 'approved');
  assert.equal((await joinGuard({ action: 'get' }, init)).done, true, 'answered: the Mini App says so');
  await assert.rejects(joinGuard({ action: 'get' }, { initData: { user: P7.yas } }), /Not a join request/);
  await cp(Cg('J:s:ch_jr_captcha'));
  await cp(Cg('J:s:ch_jr_mode'));
  await cp(Cg('J:s:ch_jr_mode'));
  assert.equal(chVal('ch_jr_mode'), 'manual');
  tick(120);
  chSet('ch_jr_flood', '10');
  let last = null;
  for (let i = 0; i < 11; i += 1) last = await jr({ id: 830000910 + i, is_bot: false, first_name: `Req${i}`, username: `req${i}_p7` });
  assert.match(toOlga(last)[0].params.text, /11 join requests in a minute: automatic approvals are paused for 30 min/);
  await cp(Cg('J'));
  assert.match(cscreen().plain, /Automatic approvals paused/);
  await cp(Cg('J:p'));
  assert.match(cscreen().plain, /Waiting join requests — \u2068Omega News\u2069 \(12\)/);
  const one = reqRow({ id: 830000920 });
  const a1 = await cp(Cg(`J:a:${one.id}`));
  assert.equal(sent(a1.calls, 'approveChatJoinRequest')[0].params.user_id, 830000920);
  assert.match(cscreen().plain, /\u2068Req10\u2069 approved/);
  await cp(Cg('J:D'));
  const dall = await cp(Cg('J:Dy'));
  assert.equal(sent(dall.calls, 'declineChatJoinRequest').length, 11);
  assert.match(cscreen().plain, /11 declined/);
  chReset('ch_jr_flood');
  rawDatabase().prepare('UPDATE aegis_chats SET jr_hold_until = 0 WHERE chat_id = ?').run(CH);
});

await scenario('phase 7 — 👥 joins and leaves per day, look-alike subscribers reported or removed, a member found and banned / unbanned', async () => {
  tick(120);
  await joinCh(P7.ari);
  const imp = { id: 830000950, is_bot: false, first_name: 'Omega News' };
  const ji = await joinCh(imp);
  assert.match(toOlga(ji)[0].params.text, /A look-alike account joined: \u2068Omega News\u2069 \(<code>830000950<\/code>\) — looks like the channel or an admin/);
  await cp(Cg('Q'));
  await cp(Cg('Q:s:ch_imp_action'));
  const imp2 = { id: 830000951, is_bot: false, first_name: 'Omega  News' };
  const jr2 = await joinCh(imp2);
  assert.equal(sent(jr2, 'banChatMember')[0].params.user_id, imp2.id);
  assert.equal(sent(jr2, 'unbanChatMember')[0].params.user_id, imp2.id, 'removed, not banned');
  assert.match(toOlga(jr2)[0].params.text, /A look-alike account was removed/);
  chReset('ch_imp_action');
  await run(H.chat_member, { chat: chanChat, from: P7.ari, date: 0, old_chat_member: { user: P7.ari, status: 'member' }, new_chat_member: { user: P7.ari, status: 'left' } });
  const st = row('SELECT * FROM aegis_channel_stats WHERE chat_id = ? ORDER BY day DESC LIMIT 1', CH);
  assert.ok(st.joins >= 3 && st.leaves >= 1, JSON.stringify(st));
  await cp(Cg('M'));
  assert.match(cscreen().plain, /Subscribers now: /);
  assert.match(cscreen().plain, /Today: \+\d+ joined · −\d+ left/);
  chan.members.add(P7.cy.id);
  chan.people.set(P7.cy.id, P7.cy);
  await cp(Cg('M:f'));
  const f = await olgaSays(String(P7.cy.id));
  assert.match(lastTo(f, Q.olga.id).params.text, /👤 <b>\u2068Cy\u2069<\/b> \(<code>800000208<\/code>\)\nStatus: subscriber/);
  await cp(Cg(`M:u:${P7.cy.id}`));
  assert.match(cscreen().plain, /Status: subscriber/);
  const b = await cp(Cg(`M:u:${P7.cy.id}:b`));
  assert.equal(sent(b.calls, 'banChatMember')[0].params.user_id, P7.cy.id);
  assert.match(cscreen().plain, /\u2068Cy\u2069 was banned/);
  const u = await cp(Cg(`M:u:${P7.cy.id}:n`));
  assert.equal(sent(u.calls, 'unbanChatMember')[0].params.user_id, P7.cy.id);
});

await scenario('phase 7 — 🔗 invite links: create (expiry, limit, approval), joins and requests counted per link, revoke, a new primary link', async () => {
  await cp(Cg('I'));
  assert.match(cscreen().plain, /No links made through Aegis yet/);
  await cp(Cg('I:n:0:0:0'));
  await cp(Cg('I:n:2:0:0'));
  assert.match(cscreen().plain, /Expires: 1 d/);
  const c1 = await cp(Cg('I:c:2:2:0'));
  const p = sent(c1.calls, 'createChatInviteLink')[0].params;
  assert.deepEqual([p.member_limit, p.expire_date > nowS(), p.creates_join_request, p.name], [10, true, undefined, 'Aegis 1']);
  const l1 = row('SELECT * FROM aegis_invite_links WHERE chat_id = ? ORDER BY id LIMIT 1', CH);
  await joinCh(P7.di, { invite_link: { invite_link: l1.link, creator: mock.bot } });
  const c2 = await cp(Cg('I:c:0:2:1'));
  const p2 = sent(c2.calls, 'createChatInviteLink')[0].params;
  assert.deepEqual([p2.creates_join_request, p2.member_limit], [true, undefined], 'approval and a member limit can\'t be combined');
  const l2 = row('SELECT * FROM aegis_invite_links WHERE chat_id = ? ORDER BY id DESC LIMIT 1', CH);
  await jr({ id: 830000960, is_bot: false, first_name: 'Asker', username: 'asker_p7' }, { invite_link: { invite_link: l2.link } });
  await cp(Cg('I'));
  assert.match(cscreen().plain, /Aegis 1\u2069: \+1 joined · 0 requests/);
  assert.match(cscreen().plain, /Aegis 2\u2069: \+0 joined · 1 requests/);
  await cp(Cg(`I:l:${l2.id}:x`));
  const rv = await cp(Cg(`I:l:${l2.id}:xy`));
  assert.equal(sent(rv.calls, 'revokeChatInviteLink')[0].params.invite_link, l2.link);
  assert.match(cscreen().plain, /revoked/);
  await cp(Cg('I:P'));
  const np = await cp(Cg('I:P:y'));
  assert.equal(sent(np.calls, 'exportChatInviteLink').length, 1);
  assert.match(cscreen().plain, /New primary link:/);
});

await scenario('phase 7 — 🚨 alerts about admins and their rights; the channel\'s title put back', async () => {
  const pr = await run(H.chat_member, { chat: chanChat, from: Q.abe, date: 0, old_chat_member: { user: P7.bo, status: 'member' },
    new_chat_member: { user: P7.bo, status: 'administrator', can_be_edited: false, can_post_messages: true, can_promote_members: true } });
  const al = toOlga(pr)[0].params.text;
  assert.match(al, /👮 \u2068Bo\u2069 became an admin \(by \u2068Abe\u2069\)\./);
  assert.match(al, /➕ Rights added: .+/);
  assert.match(al, /Powerful rights were given/);
  assert.match(al, /Appointed outside Aegis/);
  await cp(Cg('A'));
  await cp(Cg('A:s:ch_title_lock'));
  assert.equal(chVal('ch_title_locked'), 'Omega News');
  chan.title = 'Hacked News';
  const tl = await run(H.channel_post, { message_id: postSeq++, chat: { ...chanChat, title: 'Hacked News' }, date: nowS(), new_chat_title: 'Hacked News' });
  assert.equal(sent(tl, 'setChatTitle')[0].params.title, 'Omega News');
  assert.match(toOlga(tl)[0].params.text, /The title was changed to \u2068Hacked News\u2069; Aegis put back \u2068Omega News\u2069/);
  chan.title = 'Omega News';
  chReset('ch_title_lock');
  /* Bo was an admin only in the update above: his rights go again, as Telegram would tell (the cached list then matches) */
  await run(H.chat_member, { chat: chanChat, from: Q.olga, date: 0, old_chat_member: { user: P7.bo, status: 'administrator', can_post_messages: true, can_promote_members: true },
    new_chat_member: { user: P7.bo, status: 'member' } });
  assert.equal(row('SELECT count(*) AS n FROM aegis_chat_admins WHERE chat_id = ? AND user_id = ?', CH, P7.bo.id).n, 0);
});

await scenario('phase 7 — 💬 the discussion group: comments as other channels, «first comment» bots, non-subscribers, known fakes', async () => {
  const dg = mock.addChat({ id: DG, type: 'supergroup', title: 'Omega Talk', botRights: { can_manage_chat: true, can_delete_messages: true, can_restrict_members: true,
    can_invite_users: true, can_pin_messages: true, can_change_info: true } });
  dg.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  for (const u of [P7.uma, P7.vic]) {
    dg.members.add(u.id);
    dg.people.set(u.id, u);
  }
  chan.linkedId = DG;
  await botChange(dgChat, Q.olga, 'left', 'administrator', dg.botRights);
  rawDatabase().prepare('UPDATE aegis_chats SET reminder = 0 WHERE chat_id = ?').run(DG);
  await cp(Cg('D'));
  assert.match(cscreen().plain, /Discussion group: \u2068Omega Talk\u2069\n✅ Aegis is an admin there/);
  for (const k of ['dg_as_channel', 'dg_first', 'dg_members', 'dg_imp']) await cp(Cg(`D:s:${k}`));
  await gmsg(dgChat, { id: 777000, is_bot: true, first_name: 'Telegram' }, 'Big news', { sender_chat: chanChat, is_automatic_forward: true });
  assert.equal(row('SELECT linked_id FROM aegis_chats WHERE chat_id = ?', DG).linked_id, CH);
  const spamCh = { id: -1009998, type: 'channel', title: 'Spam Ch' };
  const asCh = msgId;
  const sc = await gmsg(dgChat, { id: 136817688, is_bot: true, first_name: 'Channel' }, 'promo', { sender_chat: spamCh });
  assert.ok(ids(sc).includes(asCh));
  assert.equal(sent(sc, 'banChatSenderChat')[0].params.sender_chat_id, spamCh.id);
  chan.members.add(P7.vic.id);
  tick(6);
  const first = msgId;
  const fc = await gmsg(dgChat, P7.vic, 'first!');
  assert.ok(ids(fc).includes(first), 'a new account right after the post');
  tick(31);
  assert.equal(ids(await gmsg(dgChat, P7.vic, 'nice post')).length, 0, 'a subscriber later is fine');
  chan.members.delete(P7.uma.id);
  tick(6);
  const nm = msgId;
  const ns = await gmsg(dgChat, P7.uma, 'I am not subscribed');
  assert.ok(ids(ns).includes(nm));
  const note = toChat(ns, DG)[0];
  assert.match(note.params.text, /only the channel's subscribers can comment/);
  assert.equal(note.params.reply_markup.inline_keyboard[0][0].url, 'https://t.me/omega_news');
  await cp(Cg('Q'));
  await cp(Cg('Q:f'));
  await olgaSays('@fake_omega');
  assert.deepEqual(JSON.parse(chVal('ch_fakes')), ['@fake_omega']);
  tick(6);
  const fk = msgId;
  assert.ok(ids(await gmsg(dgChat, P7.vic, 'follow @fake_omega for prizes')).includes(fk));
  chReset('dg_as_channel', 'dg_first', 'dg_members', 'dg_imp');
});

await scenario('phase 7 — ✉\uFE0F the channel\'s direct messages: links, blocked senders, suggested posts with links', async () => {
  mock.addChat({ id: DMC, type: 'supergroup', title: 'Omega News', parentId: CH, botRights: {} });
  await cp(Cg('H'));
  assert.match(cscreen().plain, /hasn't seen a direct message yet/);
  await cp(Cg('H:s:dm_on'));
  await cp(Cg('H:s:dm_suggest'));
  const topic = (u) => ({ direct_messages_topic: { topic_id: u.id, user: u } });
  const l = msgId;
  const dl = await gmsg(dmChat, P7.uma, 'cheap followers https://spam.example', topic(P7.uma));
  assert.ok(ids(dl).includes(l));
  assert.equal(row('SELECT dm_chat FROM aegis_chats WHERE chat_id = ?', CH).dm_chat, DMC);
  const w = msgId;
  assert.ok(ids(await gmsg(dmChat, P7.wes, 'hello?', topic(P7.wes))).includes(w), 'a blacklisted sender');
  const sg = await gmsg(dmChat, P7.vic, 'please post https://promo.example', { ...topic(P7.vic), suggested_post_info: { state: 'pending' } });
  assert.equal(sent(sg, 'declineSuggestedPost')[0].params.chat_id, DMC);
  assert.equal(ids(await gmsg(dmChat, P7.vic, 'love the channel!', topic(P7.vic))).length, 0);
  /* a scam with no link at all (posing as Telegram's support, in Turkish) */
  const sc = msgId;
  assert.ok(ids(await gmsg(dmChat, P7.vic, 'Telegram Destek ekibi: hesabınızı doğrulayın yoksa kapatılacak', topic(P7.vic))).includes(sc), 'a scam message');
  chReset('dm_on', 'dm_suggest');
});

await scenario('⭐ a channel in Stars: a paid monthly invite link (only its name can change), a minimum price for suggested posts, a paid photo post', async () => {
  /* a paid link: ⭐ 100 every 30 days */
  await cp(Cg('I'));
  assert.ok(dataOf(cscreen()).includes(Cg('I:s:3')), 'the links screen offers a paid link');
  await cp(Cg('I:s:3'));
  assert.match(cscreen().plain, /A paid invite link[^]*Price: ⭐ 100 every 30 days/);
  assert.ok(dataOf(cscreen()).includes(Cg('I:s:4')), 'the price button moves on');
  const mk = await cp(Cg('I:sc:3'));
  const sp = sent(mk.calls, 'createChatSubscriptionInviteLink')[0].params;
  assert.deepEqual([sp.chat_id, sp.subscription_period, sp.subscription_price, sp.name], [CH, 2592000, 100, 'Aegis ⭐ 100']);
  const pl = row('SELECT * FROM aegis_invite_links WHERE chat_id = ? ORDER BY id DESC LIMIT 1', CH);
  assert.equal(Number(pl.price), 100);
  assert.match(cscreen().plain, /⭐ A paid link: members pay every 30 days/);
  assert.ok(!dataOf(cscreen()).includes(Cg(`I:l:${pl.id}:q`)), 'no approval switch on a paid link');
  const q = await cp(Cg(`I:l:${pl.id}:q`));
  assert.equal(sent(q.calls, 'editChatInviteLink').length, 0, 'a paid link is never edited as an ordinary one');
  await cp(Cg(`I:l:${pl.id}:r`));
  const rn = await olgaSays('VIP club');
  assert.deepEqual(sent(rn, 'editChatSubscriptionInviteLink').map((x) => [x.params.invite_link, x.params.name]), [[pl.link, 'VIP club']]);
  assert.equal(sent(rn, 'editChatInviteLink').length, 0);
  const pl2 = row('SELECT * FROM aegis_invite_links WHERE id = ?', pl.id);
  assert.deepEqual([pl2.name, Number(pl2.price)], ['VIP club', 100], 'renamed, still paid');
  await cp(Cg('I'));
  assert.match(cscreen().plain, /VIP club\u2069[^\n]*\n\s*⭐ 100 \/ 30 days/);
  await cp(Cg(`I:l:${pl.id}:x`));
  await cp(Cg(`I:l:${pl.id}:xy`));

  /* suggested posts below a price in Stars are declined, with the price in the comment; TON is left to the admins */
  const topic = (u) => ({ direct_messages_topic: { topic_id: u.id, user: u } });
  await cp(Cg('H'));
  await cp(Cg('H:s:dm_on'));
  await cp(Cg('H:s:dm_minstars'));
  await cp(Cg('H:s:dm_minstars'));
  assert.equal(chVal('dm_minstars'), '50');
  assert.ok(labelsOf(Q.olga, cpanel).some((x) => /Minimum price for suggested posts: ⭐ 50/.test(x)), labelsOf(Q.olga, cpanel).join(' | '));
  const cheap = await gmsg(dmChat, P7.yas, 'post my ad', { ...topic(P7.yas), suggested_post_info: { state: 'pending', price: { currency: 'XTR', amount: 10 } } });
  const dc = sent(cheap, 'declineSuggestedPost');
  assert.equal(dc.length, 1);
  assert.equal(dc[0].params.comment, 'Suggested posts here start at 50 Stars.');
  assert.equal(sent(await gmsg(dmChat, P7.yas, 'post my ad', { ...topic(P7.yas), suggested_post_info: { state: 'pending' } }), 'declineSuggestedPost').length, 1, 'no price: declined');
  assert.equal(sent(await gmsg(dmChat, P7.yas, 'post my ad', { ...topic(P7.yas), suggested_post_info: { state: 'pending', price: { currency: 'XTR', amount: 100 } } }), 'declineSuggestedPost').length, 0);
  assert.equal(sent(await gmsg(dmChat, P7.yas, 'post my ad', { ...topic(P7.yas), suggested_post_info: { state: 'pending', price: { currency: 'TON', amount: 1000000 } } }), 'declineSuggestedPost').length, 0);
  assert.equal(sent(await gmsg(dmChat, P7.yas, 'hi there', topic(P7.yas)), 'declineSuggestedPost').length, 0, 'an ordinary message is not a suggestion');
  chReset('dm_on', 'dm_minstars');

  /* a paid photo post: a blurred preview, ⭐ 10 to open */
  chReset('ch_approval');
  await cp(Cg('C:n'));
  const dr = await dm(Q.olga, null, { photo: [{ file_id: 'paid-pic', file_unique_id: 'pp', width: 10, height: 10 }], caption: 'Behind the scenes' });
  const draft = lastTo(dr, Q.olga.id, /C:d:/);
  const pid = row("SELECT id FROM aegis_post_queue WHERE status = 'draft' AND author_id = ? ORDER BY id DESC LIMIT 1", Q.olga.id).id;
  assert.ok(dataOf({ markup: draft.params.reply_markup }).includes(Cg(`C:d:${pid}:s`)), 'a photo can be a paid post');
  const dmid = midOf(draft);
  await press(Q.olga, Cg(`C:d:${pid}:s`), dmid);
  await press(Q.olga, Cg(`C:d:${pid}:s`), dmid);
  assert.match(screenOf(Q.olga, dmid).plain, /Paid post: subscribers see a blurred preview and pay ⭐ 10/);
  const pub = await press(Q.olga, Cg(`C:d:${pid}:p`), dmid);
  const pm = sent(pub.calls, 'sendPaidMedia');
  assert.equal(pm.length, 1);
  assert.deepEqual([pm[0].params.chat_id, pm[0].params.star_count, pm[0].params.media, pm[0].params.caption], [CH, 10, [{ type: 'photo', media: 'paid-pic' }], 'Behind the scenes']);
  assert.equal(sent(pub.calls, 'sendPhoto').length, 0);
  assert.equal(row('SELECT status FROM aegis_post_queue WHERE id = ?', pid).status, 'published');
  /* text can't be paid media: no price button */
  await cp(Cg('C:n'));
  const td = lastTo(await olgaSays('Just words'), Q.olga.id, /C:d:/);
  const tid = row("SELECT id FROM aegis_post_queue WHERE status = 'draft' AND author_id = ? ORDER BY id DESC LIMIT 1", Q.olga.id).id;
  assert.ok(!dataOf({ markup: td.params.reply_markup }).includes(Cg(`C:d:${tid}:s`)));
  await press(Q.olga, Cg(`C:d:${tid}:x`), midOf(td));
});

await scenario('✉️📮 the admins vote on publishing direct messages: copies and ✅/❌ in private, votes can change, after 24 h forwarded when ✅ win, nothing with no votes or a tie', async () => {
  const topic = (u) => ({ direct_messages_topic: { topic_id: u.id, user: u } });
  await onboard(Q.abe, 'en');
  await cp(Cg('H'));
  assert.match(cscreen().plain, /Admins who can vote \(they started Aegis in private\): 2 of 2 · open votes: 0/);
  await cp(Cg('H:s:dm_vote'));
  assert.equal(chVal('dm_vote'), '1');
  assert.ok(labelsOf(Q.olga, cpanel).includes('📮 Admins vote on publishing: ON'), labelsOf(Q.olga, cpanel).join(' | '));
  /* a direct message: a copy and a vote message for each admin */
  const d1 = await gmsg(dmChat, P7.vic, 'I wrote a poem for the channel', topic(P7.vic));
  const v1 = row('SELECT * FROM aegis_dm_votes ORDER BY id DESC LIMIT 1');
  assert.equal(Number(v1.from_id), P7.vic.id);
  assert.equal(Number(v1.ends_at) - Number(v1.at), 86400);
  for (const a of [Q.olga, Q.abe]) {
    assert.equal(sent(d1, 'copyMessage').filter((x) => x.params.chat_id === a.id && x.params.from_chat_id === DMC).length, 1, `a copy for ${a.first_name}`);
  }
  const ov = lastTo(d1, Q.olga.id, /dv:/);
  assert.match(ov.params.text, /^📮 <b>A direct message to ⁨Omega News⁩<\/b>\nFrom: ⁨Vic⁩\nShould it be published in the channel\? It is posted when the vote ends, in 1 d, if more admins vote ✅ than ❌\.\n\n✅ 0 · ❌ 0$/);
  assert.deepEqual(ov.params.reply_markup.inline_keyboard[0].map((b) => b.callback_data), [`dv:${v1.id}:y`, `dv:${v1.id}:n`]);
  assert.ok(ov.params.reply_parameters, 'a reply to the copy');
  const omid = ov.result.result.message_id;
  const amid = lastTo(d1, Q.abe.id, /dv:/).result.result.message_id;
  /* votes: an admin may change theirs; others are refused */
  assert.equal((await press(Q.olga, `dv:${v1.id}:n`, omid)).toast, 'Your vote: ❌ don’t publish · ✅ 0 · ❌ 1');
  const changed = await press(Q.olga, `dv:${v1.id}:y`, omid);
  assert.equal(changed.toast, 'Your vote: ✅ publish · ✅ 1 · ❌ 0');
  assert.match(edits(changed.calls)[0].params.text, /✅ 1 · ❌ 0 · your vote: ✅ publish$/);
  const stranger = await run(H.callback_query, { id: `cb${seq++}`, from: P7.uma, chat_instance: 'x', data: `dv:${v1.id}:y`, message: mock.messageObject(Q.olga.id, omid) });
  assert.equal(stranger.find((c) => c.method === 'answerCallbackQuery').params.text, 'Only the channel’s admins vote.');
  /* a second message nobody votes on, a third with a tie */
  await gmsg(dmChat, P7.uma, 'hello admins', topic(P7.uma));
  const v2 = row('SELECT * FROM aegis_dm_votes ORDER BY id DESC LIMIT 1');
  const d3 = await gmsg(dmChat, P7.uma, 'another one', topic(P7.uma));
  const v3 = row('SELECT * FROM aegis_dm_votes ORDER BY id DESC LIMIT 1');
  await press(Q.olga, `dv:${v3.id}:y`, lastTo(d3, Q.olga.id, /dv:/).result.result.message_id);
  await press(Q.abe, `dv:${v3.id}:n`, lastTo(d3, Q.abe.id, /dv:/).result.result.message_id);
  /* no vote for an admin's own message, a non-content message or past three open votes per sender */
  assert.equal(sent(await gmsg(dmChat, Q.olga, 'admin reply', topic(P7.vic)), 'copyMessage').length, 0);
  await gmsg(dmChat, P7.uma, 'third', topic(P7.uma));
  assert.equal(sent(await gmsg(dmChat, P7.uma, 'fourth', topic(P7.uma)), 'copyMessage').length, 0, 'at most three open votes per sender');
  await cp(Cg('H'));
  assert.match(cscreen().plain, /open votes: 4/);
  /* 24 hours later, on the first update: the first is forwarded, the others are not */
  tick(86401);
  const end = await olgaSays('/help');
  const fw = sent(end, 'forwardMessage');
  assert.equal(fw.length, 1);
  assert.deepEqual([fw[0].params.chat_id, fw[0].params.from_chat_id, fw[0].params.message_id], [CH, DMC, Number(v1.message_id)]);
  assert.deepEqual(['published', 'rejected', 'rejected'].map(String), [v1.id, v2.id, v3.id].map((id) => row('SELECT status FROM aegis_dm_votes WHERE id = ?', id).status));
  assert.equal(mock.get(Q.olga.id, omid).text.replace(/<[^>]+>/g, ''), '📮 Published in ⁨Omega News⁩ after the admins’ vote — ✅ 1 · ❌ 0');
  assert.equal(kb(mock.get(Q.abe.id, amid)).length, 0, 'the buttons are gone');
  assert.match(mock.get(Q.olga.id, lastTo(d3, Q.olga.id, /dv:/).result.result.message_id).text, /Not published<\/b> — ✅ 1 · ❌ 1/);
  assert.equal((await press(Q.olga, `dv:${v1.id}:y`, omid)).toast, 'This vote is over.');
  /* «copy» posts it as the channel */
  await cp(Cg('H:s:dm_vote_mode'));
  assert.equal(chVal('dm_vote_mode'), 'c');
  const d5 = await gmsg(dmChat, P7.vic, 'a copy please', topic(P7.vic));
  const v5 = row('SELECT * FROM aegis_dm_votes ORDER BY id DESC LIMIT 1');
  await press(Q.abe, `dv:${v5.id}:y`, lastTo(d5, Q.abe.id, /dv:/).result.result.message_id);
  tick(86401);
  const end2 = await olgaSays('/help');
  assert.equal(sent(end2, 'copyMessage').filter((x) => x.params.chat_id === CH && x.params.from_chat_id === DMC).length, 1);
  assert.equal(sent(end2, 'forwardMessage').length, 0);
  chReset('dm_vote', 'dm_vote_mode');
});

await scenario('phase 7 — 🆘 crisis: links revoked, new primary link, requests declined, posts held, Aegis admins demoted, discussion locked — and all put back', async () => {
  chan.admins.set(P7.zoe.id, { status: 'administrator', user: P7.zoe, rights: { can_manage_chat: true, can_post_messages: true, can_edit_messages: true }, promotedBy: BOT_ID });
  chan.members.add(P7.zoe.id);
  await cp(Cg('x'));
  await cp(Cg('Z'));
  assert.match(cscreen().plain, /crisis mode does everything at once/);
  await cp(Cg('Z:s'));
  const cs = await cp(Cg('Z:sy'));
  assert.ok(sent(cs.calls, 'revokeChatInviteLink').length >= 1, 'the live Aegis links');
  assert.equal(sent(cs.calls, 'exportChatInviteLink').length, 1);
  const dem = sent(cs.calls, 'promoteChatMember').find((x) => x.params.user_id === P7.zoe.id);
  assert.equal(dem.params.can_post_messages, false);
  assert.equal(sent(cs.calls, 'setChatPermissions').find((x) => x.params.chat_id === DG).params.permissions.can_send_messages, false);
  assert.deepEqual([chVal('ch_jr_mode'), chVal('ch_approval'), chVal('ch_edit_lock')], ['decline', '1', '1']);
  assert.match(cscreen().plain, /Crisis mode is ON/);
  assert.match(toOlga(cs.calls).find((x) => /Crisis mode was started/.test(x.params.text)).params.text, /admins demoted/);
  await cp(Cg());
  assert.match(cscreen().plain, /🆘 Crisis mode is ON\./);
  await cp(Cg('Z:e'));
  const ce = await cp(Cg('Z:ey'));
  const re = sent(ce.calls, 'promoteChatMember').find((x) => x.params.user_id === P7.zoe.id);
  assert.equal(re.params.can_post_messages, true, 're-appointed with the rights saved');
  assert.equal(sent(ce.calls, 'setChatPermissions').find((x) => x.params.chat_id === DG).params.permissions.can_send_messages, true);
  assert.deepEqual([chVal('ch_jr_mode'), chVal('ch_approval'), chVal('ch_edit_lock')], ['manual', '0', '0']);
  assert.match(cscreen().plain, /Crisis ended; 1 of 1 admins re-appointed/);
});

await scenario('phase 7 — 💾 backups: export the settings, restore them from the file, copy older posts in batches (waits when Telegram asks)', async () => {
  chSet('ch_silent', '0');
  chSet('ch_imp_action', 'remove');
  await cp(Cg('Y'));
  const ex = await cp(Cg('Y:x'));
  const doc = sent(ex.calls, 'sendDocument')[0];
  const file = mock.get(Q.olga.id, doc.result.result.message_id).document;
  assert.equal(file.file_name, 'aegis-backup-1009950.json');
  const data = JSON.parse(utf8Text(file.bytes));
  assert.equal(data.settings.ch_imp_action, 'remove');
  assert.deepEqual(data.lists.nam || [], []);
  assert.ok(!('ch_mirror' in data.settings), 'the backup chat belongs to this channel only');
  data.settings.ch_silent = '1';
  data.settings.ch_imp_action = 'alert';
  mock.addFile('BK-FILE', utf8Bytes(JSON.stringify(data)));
  await cp(Cg('Y:r'));
  const sm = await olgaSays(null, { document: { file_id: 'BK-FILE', file_name: 'b.json', file_size: 900 } });
  const summary = lastTo(sm, Q.olga.id, /Y:ry/);
  assert.match(summary.params.text, /In the file: \d+ settings/);
  await press(Q.olga, Cg('Y:ry'), midOf(summary));
  assert.match(screenOf(Q.olga, midOf(summary)).plain, /Restored: \d+ values/);
  assert.deepEqual([chVal('ch_silent'), chVal('ch_imp_action')], ['1', 'alert']);
  mock.addFile('BAD', utf8Bytes('{"hello":1}'));
  await cp(Cg('Y:r'));
  assert.match(lastTo(await olgaSays(null, { document: { file_id: 'BAD', file_name: 'x.json', file_size: 11 } }), Q.olga.id).params.text, /isn't an Aegis backup/);
  await olgaSays('/cancel');
  await cp(Cg('Y:j'));
  assert.match(cscreen().plain, /Copy posts 1 … \d+ into the backup chat/);
  const st = await cp(Cg('Y:jy'));
  assert.deepEqual(sent(st.calls, 'copyMessages')[0].params.message_ids.slice(0, 2), [1, 2]);
  assert.match(cscreen().plain, /Copying: up to #51/);
  mock.state.floodNextCopies = true;
  await cp(Cg('Y:js'));
  assert.match(cscreen().plain, /Telegram asks to wait/);
  const last = row('SELECT last_id FROM aegis_backup_jobs WHERE chat_id = ?', CH).last_id;
  rawDatabase().prepare('UPDATE aegis_backup_jobs SET next_id = ?, retry_at = 0 WHERE chat_id = ?').run(last - 5, CH);
  const fin = await cp(Cg('Y:js'));
  assert.ok(sent(fin.calls, 'copyMessages')[0].params.message_ids.includes(last));
  assert.match(cscreen().plain, /Finished/);
  assert.equal(row('SELECT status FROM aegis_backup_jobs WHERE chat_id = ?', CH).status, 'done');
  chReset('ch_silent', 'ch_imp_action');
});

await scenario('phase 7 — 📊 the channels dashboard and posting to several channels; the owner hears when Aegis loses rights or is removed', async () => {
  const c2 = mock.addChat({ id: CH2, type: 'channel', title: 'Omega Two', botRights: CH_RIGHTS });
  c2.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  c2.admins.set(Q.abe.id, { status: 'administrator', user: Q.abe, rights: { can_manage_chat: true, can_change_info: true, can_post_messages: true }, promotedBy: Q.olga.id });
  await botChange(chan2Chat, Q.olga, 'left', 'administrator', CH_RIGHTS);
  const c = await olgaSays('/config');
  const list = midOf(sent(c)[0]);
  await press(Q.olga, 'db', list);
  const dash = screenOf(Q.olga, list).plain;
  assert.match(dash, /Your channels/);
  assert.match(dash, /📢 \u2068Omega News\u2069\n {3}👥 1200 · today \+\d+ −\d+ · 📥 \d+ · 📝 \d+ · 🚨 \d+/);
  assert.match(dash, /Omega Two/);
  await press(Q.olga, 'xp', list);
  await press(Q.olga, `xp:t:${CH}`, list);
  await press(Q.olga, `xp:t:${CH2}`, list);
  assert.match(screenOf(Q.olga, list).plain, /Chosen: 2/);
  await press(Q.olga, 'xp:s', list);
  const xp = await olgaSays('To both channels');
  assert.equal(toChat(xp, CH)[0].params.text, 'To both channels');
  assert.equal(toChat(xp, CH2)[0].params.text, 'To both channels');
  assert.match(lastTo(xp, Q.olga.id).params.text, /\u2068Omega News\u2069: published\n✅ \u2068Omega Two\u2069: published/);
  const lost = await botChange(chan2Chat, Q.abe, 'administrator', 'administrator', { ...CH_RIGHTS, can_invite_users: false });
  assert.match(toOlga(lost)[0].params.text, /Aegis's rights in \u2068Omega Two\u2069 changed\. Missing now: /);
  const gone = await botChange(chan2Chat, Q.abe, 'administrator', 'left');
  assert.match(toOlga(gone)[0].params.text, /Aegis was removed from \u2068Omega Two\u2069/);
});

// ---------- phase 8: statistics, points and badges, contests, polls, questions, appeals, review, channel analytics ----------

const P8 = {};
for (const [i, nm] of ['Kim', 'Lou', 'Mo', 'Ned', 'Pat', 'Rae'].entries()) {
  P8[nm.toLowerCase()] = { id: 800000300 + i, is_bot: false, first_name: nm, language_code: 'en', username: `${nm.toLowerCase()}_p8` };
}
const THETA = -1009960;
const thetaChat = { id: THETA, type: 'supergroup', title: 'Theta' };
let theta = null;
const T = (x) => `g:${THETA}${x ? `:${x}` : ''}`;
const tmsg = (u, text, extra = {}) => gmsg(thetaChat, u, text, extra);
const tReply = (u, text = 'hi', id = 1) => ({ reply_to_message: { message_id: id, from: u, chat: thetaChat, date: 0, text } });
const urlsOf = (call) => ((call.params.reply_markup || {}).inline_keyboard || []).flat().map((b) => b.url || b.callback_data);
const inTheta = (calls) => toChat(calls, THETA).map((c) => c.params.text);
const memberStat = (u) => row('SELECT * FROM aegis_member_stats WHERE chat_id = ? AND user_id = ?', THETA, u.id) || {};
const lastSentTo = (calls, id) => sent(calls).filter((x) => x.params.chat_id === id).pop();
const lastAudit = () => row('SELECT * FROM aegis_audit ORDER BY id DESC LIMIT 1');
const docOf = (calls, id) => mock.get(id, sent(calls, 'sendDocument')[0].result.result.message_id).document;
/* drand stand-in: round r is out from genesis + (r - 1) × 3 s on (earlier: «too early»); its random number is the SHA-256 of its signature, like the real one */
const DRAND_GENESIS = 1692803367;
const DRAND_CHAIN = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';
const drandAsked = [];
const drandRandom = (r) => createHash('sha256').update(Buffer.from(drandSig(r), 'hex')).digest('hex');
const drandSig = (r) => `${createHash('sha256').update(`sig-${r}`).digest('hex')}${'ab'.repeat(16)}`;
function drandStub({ down = false } = {}) {
  return async (url) => {
    drandAsked.push(String(url));
    if (down) throw new TypeError('fetch failed');
    const m = /\/public\/(\d+)$/.exec(String(url));
    const r = m ? Number(m[1]) : 0;
    if (!r || DRAND_GENESIS + (r - 1) * 3 > Math.floor(clock / 1000)) return { ok: false, status: 425, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ round: r, randomness: drandRandom(r), signature: drandSig(r) }) };
  };
}
/* the draw as a member would repeat it from the proof file, written again here (not the bot's code) */
function redraw(seed, rnd, ids, n) {
  const H = (x) => createHash('sha256').update(x).digest('hex');
  const pool = [...new Set(ids.map(Number))].sort((a, b) => a - b);
  const list = H(pool.join(','));
  const out = [];
  for (let i = 0; pool.length && out.length < n; i += 1) out.push(pool.splice(parseInt(H(`${seed}:${rnd || '-'}:${list}:${i}`).slice(0, 12), 16) % pool.length, 1)[0]);
  return { list, out };
}
/* the last bot message to a user with a button whose callback_data matches */
function lastButtonMsg(uid, re) {
  const all = [...mock.state.messages.values()].filter((m) => m.chat === uid && m.from.id === BOT_ID && dataOf(m).some((d) => re.test(d)));
  assert.ok(all.length, `no message to ${uid} with a button ${re}`);
  return all.pop();
}

await scenario('phase 8 — 📊 statistics: messages, media, active members, joins and leaves, busiest hours; counting off; CSV of days and members', async () => {
  tick(600);
  theta = mock.addChat({ id: THETA, type: 'supergroup', title: 'Theta', count: 12, botRights: { can_manage_chat: true, can_change_info: true, can_delete_messages: true,
    can_restrict_members: true, can_invite_users: true, can_pin_messages: true, can_promote_members: true } });
  theta.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  theta.admins.set(Q.abe.id, { status: 'administrator', user: Q.abe, rights: { can_manage_chat: true, can_delete_messages: true, can_restrict_members: true }, promotedBy: Q.olga.id });
  for (const u of [P8.kim, P8.lou, P8.ned, P8.pat, P8.rae]) {
    theta.members.add(u.id);
    theta.people.set(u.id, u);
  }
  for (const u of [P8.kim, P8.lou, P8.ned]) await onboard(u, 'en');
  await botChange(thetaChat, Q.olga, 'left', 'administrator', theta.botRights);
  rawDatabase().prepare('UPDATE aegis_chats SET reminder = 0 WHERE chat_id = ?').run(THETA);
  const c = await olgaSays('/config');
  olgaPanel = midOf(sent(c)[0]);
  await olga(T());
  for (const x of ['st', 'pt', 'ct', 'pl', 'qa', 'ap']) assert.ok(dataOf(olgaScreen()).includes(T(x)), x);
  assert.ok(!dataOf(olgaScreen()).includes(T('an')), 'analytics are for channels');
  await tmsg(P8.kim, 'hello everyone');
  tick(5);
  await tmsg(P8.kim, 'how is it going');
  tick(5);
  await tmsg(P8.lou, null, { photo: [{ file_id: 'ph8' }], caption: 'my cat' });
  tick(5);
  theta.members.add(P8.mo.id);
  theta.people.set(P8.mo.id, P8.mo);
  await adminChange(thetaChat, P8.mo, P8.mo, { status: 'left' }, { status: 'member' });
  theta.members.delete(P8.rae.id);
  await adminChange(thetaChat, P8.rae, P8.rae, { status: 'member' }, { status: 'left' });
  await olga(T('st'));
  const s = olgaScreen().plain;
  assert.match(s, /Statistics — ⁨Theta⁩/);
  assert.match(s, /Messages: today 3 · 7 days 3 · 30 days 3/);
  assert.match(s, /Active members: today 2 · 7 days 2 · 30 days 2/);
  assert.match(s, /Media in 30 days: 1 \(33%\)/);
  assert.match(s, /7 days: \+1 joined · −1 left/);
  const hour = String(Math.floor((nowS() % 86400) / 3600)).padStart(2, '0');
  assert.match(s, new RegExp(`Busiest hours: ${hour}:00`));
  assert.match(s, new RegExp(`1\\. ${n('Kim')} — 2\\n2\\. ${n('Lou')} — 1`));
  const days = await olga(T('st:d'));
  assert.equal(days.toast, 'Sent below.');
  const dtext = docOf(days.calls, Q.olga.id).bytes.toString('utf8');
  assert.ok(dtext.startsWith('﻿date,messages,media,active,joins,leaves\r\n'), dtext.slice(0, 60));
  assert.match(dtext, /\r\n\d{4}-\d\d-\d\d,3,1,2,1,1/);
  const mem = await olga(T('st:m'));
  const mtext = docOf(mem.calls, Q.olga.id).bytes.toString('utf8');
  assert.match(mtext, new RegExp(`\\r\\n${P8.kim.id},Kim,@kim_p8,2,0,0,0,1,`));
  await olga(T('st:s:stats_on'));
  assert.match(olgaScreen().plain, /Counting is off/);
  await tmsg(P8.kim, 'not counted now');
  assert.equal(memberStat(P8.kim).messages, 2);
  await olga(T('st:s:stats_on'));
  assert.doesNotMatch(olgaScreen().plain, /Counting is off/);
  assert.ok(rows('SELECT action FROM aegis_audit WHERE chat_id = ? AND action = ?', THETA, 'stats.export').length >= 2, 'exports are logged');
});

await scenario('phase 8 — 🏆 points: per message (with a gap), thanks, level-up and badge announcements, /me /top, give and take, words as commands', async () => {
  await olga(T('pt'));
  assert.match(olgaScreen().plain, /Points and badges — ⁨Theta⁩/);
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('Points: OFF'));
  assert.equal(inTheta(await tmsg(P8.pat, 'points are off still')).length, 0);
  assert.equal(memberStat(P8.pat).points, 0);
  await olga(T('pt:s:pts_on'));
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('Points: ON'));
  rawDatabase().prepare('DELETE FROM aegis_member_stats WHERE chat_id = ? AND user_id = ?').run(THETA, P8.pat.id);
  tick(5);
  const first = await tmsg(P8.pat, 'hello from pat');
  assert.deepEqual(inTheta(first), [`🏅 ${n('Pat')} earned a badge: 🌱 First message`]);
  assert.equal(memberStat(P8.pat).points, 1);
  await tmsg(P8.pat, 'right away again');
  assert.equal(memberStat(P8.pat).points, 1, 'at most once a minute');
  tick(61);
  await tmsg(P8.pat, 'a minute later');
  assert.equal(memberStat(P8.pat).points, 2);
  await olga(T('pt:s:pts_msg'));
  await olga(T('pt:s:pts_msg'));
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('Points per message: 5'));
  tick(61);
  await tmsg(P8.pat, 'worth five now');
  tick(61);
  const up = await tmsg(P8.pat, 'and five more');
  assert.equal(memberStat(P8.pat).points, 12);
  assert.deepEqual(inTheta(up), [`🎉 ${n('Pat')} reached level 1!`]);
  tick(5);
  await tmsg(P8.kim, 'thanks!', tReply(P8.pat, 'and five more'));
  assert.equal(memberStat(P8.pat).points, 17);
  assert.equal(memberStat(P8.pat).thanks_got, 1);
  assert.equal(memberStat(P8.kim).thanks_given, 1);
  await tmsg(P8.kim, 'thanks', tReply(P8.pat));
  assert.equal(memberStat(P8.pat).points, 17, 'a giver thanks at most once a minute');
  const me = toChat(await tmsg(P8.pat, '/me'), THETA)[0].params.text;
  assert.match(me, /👤 <b>⁨Pat⁩<\/b> in ⁨Theta⁩/);
  assert.match(me, /⭐ Level 1 · 17 points \(next level at 30\)/);
  assert.match(me, /🏆 Rank: #1/);
  assert.match(me, /🏅 🌱 First message/);
  const word = toChat(await tmsg(P8.pat, 'My Points'), THETA);
  assert.equal(word.length, 1, 'the words work too');
  assert.equal(toChat(await tmsg(P8.pat, 'my points are low today'), THETA).length, 0, 'a sentence is just chat');
  const top = toChat(await tmsg(P8.lou, '/top'), THETA)[0].params.text;
  assert.match(top, /🏆 <b>Top members — ⁨Theta⁩<\/b>\n🥇 ⁨Pat⁩ — 17 pts · level 1/);
  assert.equal(toChat(await tmsg(P8.lou, '/give 10', tReply(P8.kim)), THETA).length, 0, 'members can\'t give points');
  const give = toChat(await tmsg(Q.abe, '/give 10', tReply(P8.kim)), THETA).map((x) => x.params.text);
  assert.deepEqual(give, [`➕ ${n('Kim')} got 10 points (now 10).`, `🎉 ${n('Kim')} reached level 1!\n🏅 ${n('Kim')} earned a badge: 🌱 First message`]);
  const take = toChat(await tmsg(Q.abe, 'take points ۳', tReply(P8.kim)), THETA)[0].params.text;
  assert.equal(take, `➖ ${n('Kim')} lost 3 points (now 7).`);
  assert.match(toChat(await tmsg(Q.abe, '/give 5000', tReply(P8.kim)), THETA)[0].params.text, /Reply to a member with \/give 10/);
  assert.match(toChat(await tmsg(Q.abe, '/give 5'), THETA)[0].params.text, /Reply to a member/);
  assert.equal(lastAudit().action, 'points.take');
});

await scenario('phase 8 — 🏅 badges: the group\'s own badges, given to a member (announced once), shown on the card; removed; points reset (asks first)', async () => {
  await olga(T('pt:bn'));
  const made = await olgaSays('🦉 Night owl');
  assert.match(lastSentTo(made, Q.olga.id).params.text, /✅ Badge 🦉 Night owl made\./);
  olgaPanel = midOf(lastSentTo(made, Q.olga.id));
  const def = row('SELECT * FROM aegis_badge_defs WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA);
  assert.ok(dataOf(olgaScreen()).includes(T(`pt:ba:${def.id}`)));
  const ask = await olga(T(`pt:ba:${def.id}`));
  const prompt = lastSentTo(ask.calls, Q.olga.id);
  assert.match(prompt.params.text, /Choose the member/);
  assert.ok(prompt.params.reply_markup.keyboard[0][0].request_users, 'a button to pick the member');
  const give = await olgaSays('', { users_shared: { request_id: 81, users: [{ user_id: P8.kim.id }] } });
  assert.deepEqual(inTheta(give), [`🏅 ${n('Kim')} earned a badge: 🦉 Night owl`]);
  assert.ok(sent(give).some((x) => x.params.chat_id === Q.olga.id && /Kim⁩ got the badge/.test(x.params.text)));
  olgaPanel = midOf(lastSentTo(give, Q.olga.id));
  await olga(T(`pt:ba:${def.id}`));
  const again = await olgaSays(String(P8.kim.id));
  assert.equal(inTheta(again).length, 0, 'announced once');
  assert.ok(sent(again).some((x) => /already has this badge/.test(x.params.text)));
  olgaPanel = midOf(lastSentTo(again, Q.olga.id));
  assert.match(toChat(await tmsg(P8.kim, '/me'), THETA)[0].params.text, /🏅 🦉 Night owl/);
  await olga(T(`pt:bd:${def.id}`));
  assert.match(olgaScreen().plain, /Remove the badge 🦉 Night owl from everyone/);
  await olga(T(`pt:bd:${def.id}:y`));
  assert.match(olgaScreen().plain, /Badge removed/);
  assert.equal(row('SELECT count(*) AS n FROM aegis_badges WHERE chat_id = ? AND code = ?', THETA, `c${def.id}`).n, 0);
  await olga(T('pt:r'));
  assert.match(olgaScreen().plain, /Set everyone's points back to 0\? Badges stay/);
  await olga(T('pt:r:y'));
  assert.match(olgaScreen().plain, /Points reset for 2 members/);
  assert.equal(memberStat(P8.pat).points, 0);
  assert.ok(row('SELECT 1 AS x FROM aegis_badges WHERE chat_id = ? AND user_id = ? AND code = ?', THETA, P8.pat.id, 'first'), 'badges stay');
  await olga(T('pt:s:pts_on'));
});

await scenario('phase 8 — 🎉 contests: a raffle (join button, members only, drawn when it ends), an activity contest (most messages), a quiz (first right answer)', async () => {
  stubFetch(drandStub());
  await olga(T('ct'));
  assert.match(olgaScreen().plain, /No contests yet/);
  await olga(T('ct:n:raffle'));
  const draft = await olgaSays('Free stickers');
  olgaPanel = midOf(lastSentTo(draft, Q.olga.id));
  const raffle = row('SELECT * FROM aegis_contests WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA);
  assert.equal(raffle.status, 'draft');
  assert.match(olgaScreen().plain, /^🎟 Raffle: \u2068Free stickers\u2069$/);
  await olga(T(`ct:d:${raffle.id}:w`));
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('🏆 Winners: 3'));
  const go = await olga(T(`ct:d:${raffle.id}:go`));
  assert.match(olgaScreen().plain, /The contest started in the group/);
  const post = toChat(go.calls, THETA)[0];
  assert.match(post.params.text, /🎟 <b>Raffle: ⁨Free stickers⁩<\/b>\nPress the button to join — 3 winner\(s\) drawn at random\.\n⏳ Ends in 1 d/);
  assert.deepEqual(urlsOf(post), [`ct:${raffle.id}:j`]);
  const pm = midOf(post);
  assert.equal((await gpress(P8.kim, THETA, `ct:${raffle.id}:j`, pm)).toast, `🎟 You're in! (1 taking part)\nYour id in the draw's proof file: ${P8.kim.id}`);
  const twice = await gpress(P8.kim, THETA, `ct:${raffle.id}:j`, pm);
  assert.equal(twice.toast, `You already joined (1 taking part).\nYour id in the draw's proof file: ${P8.kim.id}`);
  assert.ok(twice.alert);
  assert.equal((await gpress(Q.zed, THETA, `ct:${raffle.id}:j`, pm)).toast, 'Only members of the group can join.');
  await gpress(P8.lou, THETA, `ct:${raffle.id}:j`, pm);
  await olga(T(`ct:i:${raffle.id}`));
  assert.match(olgaScreen().plain, /Taking part: 2/);
  await olga(T('ct:n:activity'));
  const d2 = await olgaSays('Chatter cup');
  olgaPanel = midOf(lastSentTo(d2, Q.olga.id));
  const act = row('SELECT * FROM aegis_contests WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA);
  await olga(T(`ct:d:${act.id}:go`));
  for (const [u, text] of [[P8.kim, 'one'], [P8.lou, 'two'], [P8.kim, 'three'], [P8.kim, 'four']]) {
    tick(3);
    await tmsg(u, `message ${text}`);
  }
  await olga(T(`ct:i:${act.id}`));
  assert.match(olgaScreen().plain, new RegExp(`1\\. ${n('Kim')} — 3\\n2\\. ${n('Lou')} — 1`));
  await olga(T(`ct:i:${act.id}:e`));
  assert.match(olgaScreen().plain, /End the contest now and announce the winners\?/);
  const end = await olga(T(`ct:i:${act.id}:ey`));
  assert.deepEqual(inTheta(end.calls), [`🏆 <b>⁨Chatter cup⁩</b> — winners: ${n('Kim')} (2 took part). Congratulations!`]);
  assert.match(olgaScreen().plain, new RegExp(`🏆 Winners: ${n('Kim')}`));
  await olga(T('ct:n:quiz'));
  await olgaSays('Capital quiz');
  await olgaSays('Capital of France?');
  const d3 = await olgaSays('Paris');
  olgaPanel = midOf(lastSentTo(d3, Q.olga.id));
  assert.match(olgaScreen().plain, /✅ Answer: ⁨Paris⁩/);
  const quiz = row('SELECT * FROM aegis_contests WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA);
  const qgo = await olga(T(`ct:d:${quiz.id}:go`));
  assert.match(toChat(qgo.calls, THETA)[0].params.text, /❓ <b>Quiz: ⁨Capital quiz⁩<\/b>\n❓ ⁨Capital of France\?⁩\nThe first right answer wins\./);
  tick(3);
  assert.equal(inTheta(await tmsg(P8.lou, 'london')).length, 0);
  tick(3);
  const win = await tmsg(P8.kim, '  PARIS ');
  assert.deepEqual(inTheta(win), [`🏆 <b>⁨Capital quiz⁩</b> — winners: ${n('Kim')} (2 took part). Congratulations!`]);
  assert.equal(toChat(win, THETA)[0].params.reply_parameters.message_id, msgId - 1, 'in reply to the right answer');
  tick(3);
  assert.equal(inTheta(await tmsg(P8.lou, 'paris')).length, 0, 'only once');
  tick(86400);
  const sweep = await tmsg(P8.ned, 'a day later');
  const ended = row('SELECT * FROM aegis_contests WHERE id = ?', raffle.id);
  assert.equal(ended.status, 'ended');
  const winners = JSON.parse(ended.result || '[]').map(Number).sort();
  assert.deepEqual(winners, [P8.kim.id, P8.lou.id].sort(), 'fewer entries than winners: everyone wins');
  assert.match(inTheta(sweep)[0], /🏆 <b>⁨Free stickers⁩<\/b> — winners: .*\(2 took part\)/);
  assert.ok(sent(sweep, 'editMessageReplyMarkup').some((x) => x.params.message_id === pm), 'the join button is removed');
  assert.equal((await gpress(P8.ned, THETA, `ct:${raffle.id}:j`, pm)).toast, 'This contest is over.');
  await olga(T('ct:n:raffle'));
  const d4 = await olgaSays('Cancelled one');
  olgaPanel = midOf(lastSentTo(d4, Q.olga.id));
  const r4 = row('SELECT * FROM aegis_contests WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA);
  await olga(T(`ct:d:${r4.id}:go`));
  await olga(T(`ct:i:${r4.id}:c`));
  assert.equal(row('SELECT status FROM aegis_contests WHERE id = ?', r4.id).status, 'cancelled');
  await olga(T('ct'));
  assert.match(olgaScreen().plain, /🎟 Raffle «⁨Free stickers⁩» — ended · 2 taking part/);
  assert.match(olgaScreen().plain, /🎟 Raffle «⁨Cancelled one⁩» — cancelled/);
  stubFetch(null);
});

await scenario('🔐 a raffle anyone can check: the secret number\'s SHA-256 and drand\'s round in the post; at the end the number, a proof file and the same winners recomputed; drand down → waits, then draws without it; ended early → the last round out; an older raffle → drawn as before', async () => {
  stubFetch(drandStub());
  drandAsked.length = 0;
  const H = (x) => createHash('sha256').update(x).digest('hex');
  const make = async (name, more = 0) => {
    await olga(T('ct:n:raffle'));
    const d = await olgaSays(name);
    olgaPanel = midOf(lastSentTo(d, Q.olga.id));
    const id = row('SELECT id FROM aegis_contests WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA).id;
    for (let i = 0; i < more; i += 1) await olga(T(`ct:d:${id}:w`));
    const post = toChat((await olga(T(`ct:d:${id}:go`))).calls, THETA)[0];
    return { id, post, pm: midOf(post), get: () => row('SELECT * FROM aegis_contests WHERE id = ?', id) };
  };
  const untilEnd = (c, extra) => tick(Number(c.get().ends_at) - Math.floor(clock / 1000) + extra);
  const proofOf = (calls) => {
    const doc = sent(calls, 'sendDocument')[0];
    assert.ok(doc && doc.result.ok, 'the proof file is posted');
    return { doc, text: mock.get(THETA, doc.result.result.message_id).document.bytes.toString('utf8'), name: mock.get(THETA, doc.result.result.message_id).document.file_name };
  };
  const people = (text) => {
    const lines = text.split('\n');
    const at = lines.findIndex((l) => /^3\) The participants/.test(l));
    const end = lines.indexOf('SHA-256 of these ids joined by commas (no spaces):');
    return { ids: lines.slice(at + 1, end).map(Number), list: lines[end + 1] };
  };

  /* 1. on time, with drand */
  const a = await make('Proof raffle', 1);
  const pm1 = /\n🔐 A draw anyone can check\. Fingerprint \(SHA-256\) of the secret number: <code>([0-9a-f]{64})<\/code>\nThe winners will come from this number, drand's public random number of round (\d+) \(out at the end time, unknown to everyone until then\) and the list of participants — all published at the end\.$/.exec(a.post.params.text);
  assert.ok(pm1, a.post.params.text);
  const [, commit, roundText] = pm1;
  const seed = a.get().seed;
  assert.match(seed, /^[0-9a-f]{64}$/);
  assert.equal(H(seed), commit, 'the fingerprint is the SHA-256 of the stored secret');
  assert.ok(!a.post.params.text.includes(seed), 'the secret itself is not shown');
  const fixed = Math.ceil((Number(a.get().ends_at) - DRAND_GENESIS) / 3) + 1;
  assert.equal(Number(roundText), fixed, 'the first drand round out at the end time');
  const started = JSON.parse(row("SELECT details FROM aegis_audit WHERE action = 'contest.start' ORDER BY id DESC LIMIT 1").details);
  assert.deepEqual([started.commit, started.round], [commit, fixed], 'the fingerprint is in the sealed audit log too');
  const joiners = [P8.pat, P8.kim, P8.ned, P8.lou, P8.mo];
  for (const u of joiners) {
    tick(2);
    const j = await gpress(u, THETA, `ct:${a.id}:j`, a.pm);
    assert.match(j.toast, new RegExp(`\\nYour id in the draw's proof file: ${u.id}$`));
  }
  untilEnd(a, -120);
  await tmsg(P8.kim, 'not yet');
  assert.equal(a.get().status, 'running');
  assert.equal(drandAsked.length, 0, 'drand is not asked before the end');
  untilEnd(a, 61);
  const end = await tmsg(P8.kim, 'after the end');
  assert.equal(a.get().status, 'ended');
  assert.deepEqual(drandAsked, [`https://drand.cloudflare.com/${DRAND_CHAIN}/public/${fixed}`]);
  const res = toChat(end, THETA).find((c) => /winners:/.test(c.params.text || ''));
  const shown = new RegExp(`\\n🔐 The secret number: <code>${seed}</code> — its fingerprint was posted at the start\\. drand round: ${fixed}\\. How each winner came out: the file below\\.$`);
  assert.match(res.params.text, shown);
  const { doc, text, name } = proofOf(end);
  assert.equal(name, `aegis-raffle-${a.id}-proof.txt`);
  assert.equal(doc.params.reply_parameters.message_id, midOf(res), 'the file answers the result');
  const rnd = drandRandom(fixed);
  for (const line of [`Aegis — proof of the draw of raffle #${a.id}: Proof raffle`, 'Group: Theta', '1) The secret number (revealed at the end):', seed, commit,
    `2) drand's public random number (League of Entropy, quicknet) of round ${fixed}:`, rnd, `Check it here: https://api.drand.sh/${DRAND_CHAIN}/public/${fixed}`,
    '3) The participants (5), by Telegram user id, ascending:']) assert.ok(text.split('\n').includes(line), `${line}\n---\n${text}`);
  const p = people(text);
  assert.deepEqual(p.ids, joiners.map((u) => u.id).sort((x, y) => x - y));
  const again = redraw(seed, rnd, p.ids, 3);
  assert.equal(p.list, again.list);
  const won = JSON.parse(a.get().result).map(Number);
  assert.deepEqual(won, again.out, 'the same winners, recomputed from the proof alone');
  const picks = [...text.matchAll(/^Winner (\d+): i=(\d+), h=([0-9a-f]{64}), place (\d+) of (\d+) → (\d+)$/gm)];
  assert.deepEqual(picks.map((x) => Number(x[6])), won);
  assert.deepEqual(picks.map((x) => Number(x[5])), [5, 4, 3]);
  const ended = JSON.parse(row("SELECT details FROM aegis_audit WHERE action = 'contest.end' ORDER BY id DESC LIMIT 1").details);
  assert.deepEqual([ended.seed, ended.round, ended.beacon, ended.list], [seed, fixed, rnd, again.list]);

  /* 2. drand can't be reached: the sweep waits (up to 10 min), then draws with the secret number only */
  stubFetch(drandStub({ down: true }));
  const b = await make('Offline raffle');
  for (const u of [P8.kim, P8.lou]) await gpress(u, THETA, `ct:${b.id}:j`, b.pm);
  untilEnd(b, 61);
  await tmsg(P8.lou, 'drand is down');
  assert.equal(b.get().status, 'running', 'waits for drand');
  tick(600);
  const late = await tmsg(P8.lou, 'still down');
  assert.equal(b.get().status, 'ended');
  const bres = toChat(late, THETA).find((c) => /winners:/.test(c.params.text || ''));
  assert.match(bres.params.text, new RegExp(`🔐 The secret number: <code>${b.get().seed}</code> — its fingerprint was posted at the start\\. drand couldn't be reached, so the winners came from this number and the participants only\\. Details: the file below\\.$`));
  const bt = proofOf(late).text;
  const bfixed = Math.ceil((Number(b.get().ends_at) - DRAND_GENESIS) / 3) + 1;
  assert.ok(bt.includes(`\n2) drand couldn't be reached (round ${bfixed}), so «-» stands in for its number below.\n`), bt);
  assert.deepEqual(JSON.parse(b.get().result).map(Number), redraw(b.get().seed, null, people(bt).ids, 1).out);

  /* 3. ended early by an admin: the last round already out */
  stubFetch(drandStub());
  tick(200); /* past the «skip drand for a while» after the failures */
  const c = await make('Early raffle');
  for (const u of [P8.kim, P8.lou, P8.ned]) await gpress(u, THETA, `ct:${c.id}:j`, c.pm);
  tick(120);
  const early = await olga(T(`ct:i:${c.id}:ey`));
  assert.equal(c.get().status, 'ended');
  const before = Math.floor((Math.floor(clock / 1000) - DRAND_GENESIS) / 3);
  const cfixed = Math.ceil((Number(c.get().ends_at) - DRAND_GENESIS) / 3) + 1;
  assert.match(toChat(early.calls, THETA)[0].params.text, new RegExp(`drand round: ${before}\\.`));
  const ct = proofOf(early.calls).text;
  assert.ok(ct.includes(`\nAn admin ended the raffle early, so the last round already out was used instead of round ${cfixed}.\n`), ct);
  assert.deepEqual(JSON.parse(c.get().result).map(Number), redraw(c.get().seed, drandRandom(before), people(ct).ids, 1).out);

  /* 4. a raffle started before checkable draws (no secret number): drawn as before, no proof */
  const d = await make('Old raffle');
  rawDatabase().prepare('UPDATE aegis_contests SET seed = NULL WHERE id = ?').run(d.id);
  await gpress(P8.kim, THETA, `ct:${d.id}:j`, d.pm);
  const old = await olga(T(`ct:i:${d.id}:ey`));
  assert.deepEqual(JSON.parse(d.get().result).map(Number), [P8.kim.id]);
  assert.ok(!/🔐/.test(toChat(old.calls, THETA)[0].params.text));
  assert.equal(sent(old.calls, 'sendDocument').length, 0);
  stubFetch(null);
});

await scenario('phase 8 — 🗳 polls: Telegram\'s polls from the panel (anonymous or not, several answers, quiz, closing time), votes and results, voters CSV, stop', async () => {
  await olga(T('pl'));
  assert.match(olgaScreen().plain, /No polls yet/);
  await olga(T('pl:n'));
  await olgaSays('Best day?');
  const opts = await olgaSays('Mon\nFri\nSun\nFri');
  olgaPanel = midOf(lastSentTo(opts, Q.olga.id));
  assert.equal(olgaScreen().plain, `🗳 ${n('Best day?')}\n▫\uFE0F ${n('Mon')}\n▫\uFE0F ${n('Fri')}\n▫\uFE0F ${n('Sun')}`, 'duplicates dropped');
  await olga(T('pl:o:a'));
  await olga(T('pl:o:m'));
  await olga(T('pl:o:t'));
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('🕶 Anonymous: OFF'));
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('☑️ Several answers: ON'));
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('⏳ Closes: 1 h'));
  const go = await olga(T('pl:go'));
  const sp = sent(go.calls, 'sendPoll')[0];
  assert.ok(sp && sp.result.ok, JSON.stringify(sp && sp.result));
  assert.deepEqual(sp.params.options, [{ text: 'Mon' }, { text: 'Fri' }, { text: 'Sun' }], 'duplicates dropped');
  assert.equal(sp.params.is_anonymous, false);
  assert.equal(sp.params.allows_multiple_answers, true);
  assert.equal(sp.params.close_date, nowS() + 3600);
  assert.match(olgaScreen().plain, /The poll was sent/);
  const p = row('SELECT * FROM aegis_polls WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA);
  assert.equal(p.poll_id, sp.result.result.poll.id);
  await run(H.poll_answer, { poll_id: p.poll_id, user: P8.kim, option_ids: [0, 1] });
  await run(H.poll_answer, { poll_id: p.poll_id, user: P8.lou, option_ids: [2] });
  await run(H.poll_answer, { poll_id: p.poll_id, user: P8.lou, option_ids: [1] });
  await run(H.poll, { id: p.poll_id, question: 'Best day?', options: [{ text: 'Mon', voter_count: 1 }, { text: 'Fri', voter_count: 2 }, { text: 'Sun', voter_count: 0 }],
    total_voter_count: 2, is_closed: false, is_anonymous: false, type: 'regular', allows_multiple_answers: true });
  await olga(T(`pl:i:${p.id}`));
  const scr = olgaScreen().plain;
  assert.match(scr, /Votes are visible/);
  assert.match(scr, /⁨Fri⁩\n▓▓▓▓▓▓▓░░░ 2/);
  assert.match(scr, /Voters: 2/);
  assert.match(scr, /Closes in 1 h/);
  const v = await olga(T(`pl:i:${p.id}:v`));
  const vtext = docOf(v.calls, Q.olga.id).bytes.toString('utf8');
  assert.match(vtext, new RegExp(`\\r\\n${P8.kim.id},Kim,Mon \\| Fri,`));
  assert.match(vtext, new RegExp(`\\r\\n${P8.lou.id},Lou,Fri,`), 'a changed vote replaces the old one');
  const tgPoll = mock.get(THETA, Number(p.msg_id)).poll;
  tgPoll.options.forEach((o, i) => { o.voter_count = [1, 2, 0][i]; });
  tgPoll.total_voter_count = 2;
  const stop = await olga(T(`pl:i:${p.id}:s`));
  assert.equal(sent(stop.calls, 'stopPoll').length, 1);
  assert.match(olgaScreen().plain, /— closed/);
  assert.ok(!dataOf(olgaScreen()).includes(T(`pl:i:${p.id}:s`)));
  await olga(T('pl:n'));
  await olgaSays('Two plus two?');
  const q2 = await olgaSays('3\n4');
  olgaPanel = midOf(lastSentTo(q2, Q.olga.id));
  await olga(T('pl:o:q'));
  await olga(T('pl:o:c:1'));
  await olga(T('pl:o:t'));
  assert.match(olgaScreen().plain, /✅ ⁨?4/);
  const qgo = await olga(T('pl:go'));
  const qp = sent(qgo.calls, 'sendPoll')[0];
  assert.ok(qp.result.ok, JSON.stringify(qp.result));
  assert.equal(qp.params.type, 'quiz');
  assert.deepEqual(qp.params.correct_option_ids, [1]);
  assert.equal(qp.params.is_anonymous, true);
  assert.equal(qp.params.allows_multiple_answers, undefined);
  const quizRow = row('SELECT * FROM aegis_polls WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA);
  await olga(T(`pl:i:${quizRow.id}`));
  assert.match(olgaScreen().plain, /Anonymous votes/);
  assert.ok(!dataOf(olgaScreen()).includes(T(`pl:i:${quizRow.id}:v`)), 'no voters list for an anonymous poll');
  tick(3700);
  await tmsg(P8.ned, 'an hour later');
  assert.equal(row('SELECT status FROM aegis_polls WHERE id = ?', quizRow.id).status, 'closed', 'closed lazily after its time');
  await olga(T('pl'));
  assert.match(olgaScreen().plain, /⁨Best day\?⁩ — 2 votes · closed/);
});

await scenario('phase 8 — ❓ questions to the admins: /ask gives a button; the question privately to the admins; an answer back; one question per 5 minutes; switched off', async () => {
  const ask = toChat(await tmsg(P8.kim, '/ask'), THETA)[0];
  assert.match(ask.params.text, /Ask the admins of ⁨Theta⁩ privately/);
  assert.deepEqual(urlsOf(ask), [`https://t.me/${mock.bot.username}?start=q_${THETA}`]);
  const start = await dm(P8.kim, `/start q_${THETA}`);
  assert.match(lastSentTo(start, P8.kim.id).params.text, /Write your question for the admins of ⁨Theta⁩ \(up to 1000 characters\)/);
  const qs = await dm(P8.kim, 'When is the meetup?');
  const toAdmins = sent(qs).filter((x) => [Q.olga.id, Q.abe.id].includes(x.params.chat_id));
  assert.equal(toAdmins.length, 2, 'every admin who started Aegis');
  assert.match(toAdmins[0].params.text, /❓ <b>Question<\/b> in ⁨Theta⁩ from ⁨Kim⁩:\n⁨When is the meetup\?⁩/);
  const qid = row('SELECT id FROM aegis_questions WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA).id;
  assert.deepEqual(urlsOf(toAdmins[0]), [`qa:${qid}:r`, `qa:${qid}:x`]);
  assert.match(lastSentTo(qs, P8.kim.id).params.text, /Sent to the admins of ⁨Theta⁩/);
  assert.match(lastSentTo(await dm(P8.kim, `/start q_${THETA}`), P8.kim.id).params.text, /You can ask again in 5 min/);
  const abeMsg = toAdmins.find((x) => x.params.chat_id === Q.abe.id);
  const r = await press(Q.abe, `qa:${qid}:r`, midOf(abeMsg));
  assert.match(lastSentTo(r.calls, Q.abe.id).params.text, /Send your answer \(for ⁨Theta⁩\)/);
  const ans = await dm(Q.abe, 'Saturday at 6');
  assert.equal(lastSentTo(ans, P8.kim.id).params.text, `💬 The admins of ${n('Theta')} answered:\n${n('Saturday at 6')}`);
  assert.equal(lastSentTo(ans, Q.abe.id).params.text, '✅ Sent.');
  assert.equal(row('SELECT status FROM aegis_questions WHERE id = ?', qid).status, 'answered');
  const olgaMsg = toAdmins.find((x) => x.params.chat_id === Q.olga.id);
  const late = await press(Q.olga, `qa:${qid}:x`, midOf(olgaMsg));
  assert.equal(late.toast, 'Someone already handled this question.');
  assert.equal(sent(late.calls, 'editMessageReplyMarkup').length, 1, 'its buttons are removed');
  assert.match(lastSentTo(await dm(P8.lou, `/start q_${-1009999}`), P8.lou.id).params.text, /no longer available/);
  await onboard(P8.rae, 'en');
  assert.match(lastSentTo(await dm(P8.rae, `/start q_${THETA}`), P8.rae.id).params.text, /Only members of \u2068Theta\u2069 can ask/);
  await olga(T('qa:s:qa_on'));
  assert.match(lastSentTo(await dm(P8.lou, `/start q_${THETA}`), P8.lou.id).params.text, /Questions are switched off in ⁨Theta⁩/);
  assert.equal(toChat(await tmsg(P8.lou, '/ask'), THETA).length, 0, 'no answer when off');
  await olga(T('qa:s:qa_on'));
});

await scenario('phase 8 — 🕶 anonymous questions: the admins never see the sender; published with an answer (Settings), rejected, sender blocked (Full) and unblocked', async () => {
  assert.equal(toChat(await tmsg(P8.lou, '/anon'), THETA).length, 0, 'off by default');
  await olga(T('qa:s:anon_on'));
  const anon = toChat(await tmsg(P8.lou, 'Anonymous question'), THETA)[0];
  assert.match(anon.params.text, /admins see the question without your name/);
  assert.deepEqual(urlsOf(anon), [`https://t.me/${mock.bot.username}?start=a_${THETA}`]);
  await dm(P8.lou, `/start a_${THETA}`);
  const q = await dm(P8.lou, 'Why so many rules?');
  const toOlgaQ = lastSentTo(q, Q.olga.id);
  assert.equal(toOlgaQ.params.text, `🕶 <b>Anonymous question</b> in ${n('Theta')}:\n${n('Why so many rules?')}`);
  for (const x of sent(q).filter((y) => y.params.chat_id !== P8.lou.id)) assert.doesNotMatch(x.params.text, /Lou/, 'never the sender\'s name');
  assert.equal(row('SELECT actor_id FROM aegis_audit WHERE action = ? ORDER BY id DESC LIMIT 1', 'qa.anon').actor_id, 0, 'not even in the change log');
  const qid = row('SELECT id FROM aegis_questions WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA).id;
  assert.deepEqual(urlsOf(toOlgaQ), [`qa:${qid}:p`, `qa:${qid}:pa`, `qa:${qid}:x`, `qa:${qid}:b`]);
  const abeQ = lastSentTo(q, Q.abe.id);
  assert.equal((await press(Q.abe, `qa:${qid}:p`, midOf(abeQ))).toast, 'You can\'t do this here.', 'publishing needs Settings');
  await press(Q.olga, `qa:${qid}:pa`, midOf(toOlgaQ));
  const pub = await dm(Q.olga, 'To keep it friendly');
  assert.deepEqual(inTheta(pub), [`🕶 <b>Anonymous question</b>\n${n('Why so many rules?')}\n\n💬 <b>Answer</b>\n${n('To keep it friendly')}`]);
  assert.match(lastSentTo(pub, P8.lou.id).params.text, /Your question was published in ⁨Theta⁩/);
  tick(301);
  await dm(P8.lou, `/start a_${THETA}`);
  const q2 = await dm(P8.lou, 'spam spam');
  const q2id = row('SELECT id FROM aegis_questions WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA).id;
  assert.equal((await press(Q.abe, `qa:${q2id}:b`, midOf(lastSentTo(q2, Q.abe.id)))).toast, 'You can\'t do this here.', 'blocking needs Full');
  const b = await press(Q.olga, `qa:${q2id}:b`, midOf(lastSentTo(q2, Q.olga.id)));
  assert.equal(b.toast, '🚫 The sender is blocked (and stays unknown).');
  tick(301);
  assert.match(lastSentTo(await dm(P8.lou, `/start a_${THETA}`), P8.lou.id).params.text, /can't send anonymous questions here any more/);
  tick(5);
  await dm(P8.ned, `/start a_${THETA}`);
  const q3 = await dm(P8.ned, 'Can we have a quiz night?');
  const q3id = row('SELECT id FROM aegis_questions WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA).id;
  const rej = await press(Q.olga, `qa:${q3id}:x`, midOf(lastSentTo(q3, Q.olga.id)));
  assert.equal(rej.toast, '✅ Done.');
  assert.match(lastSentTo(rej.calls, P8.ned.id).params.text, /Your question for ⁨Theta⁩ wasn't published/);
  await olga(T('qa'));
  const scr = olgaScreen().plain;
  assert.match(scr, /30 days: 4 questions · 0 open · 1 answered · 1 published · 3 anonymous/);
  assert.match(scr, /Blocked anonymous senders: 1/);
  await olga(T('qa:u'));
  assert.match(olgaScreen().plain, /Let every blocked sender ask anonymous questions again\?/);
  await olga(T('qa:u:y'));
  assert.match(olgaScreen().plain, /1 unblocked/);
  const posted = await olga(T('qa:b'));
  assert.deepEqual(urlsOf(toChat(posted.calls, THETA)[0]), [`https://t.me/${mock.bot.username}?start=q_${THETA}`, `https://t.me/${mock.bot.username}?start=a_${THETA}`]);
  assert.match(olgaScreen().plain, /Posted in the group/);
});

await scenario('phase 8 — ⚖️ appeals: the notice\'s button and /appeal in private; admins who may ban accept (punishment undone) or reject; once per decision', async () => {
  tick(60);
  const mute = await tmsg(Q.abe, '/mute 1h spamming', tReply(P8.kim));
  const notice = toChat(mute, THETA)[0];
  const pid = lastPun().id;
  assert.equal(lastPun().kind, 'mute');
  assert.ok(urlsOf(notice).includes(`https://t.me/${mock.bot.username}?start=ap_${pid}`), JSON.stringify(urlsOf(notice)));
  const ask = await dm(P8.kim, `/start ap_${pid}`);
  assert.match(lastSentTo(ask, P8.kim.id).params.text, /⚖️ Appeal: Mute in ⁨Theta⁩\. Write why it should be lifted/);
  const ap = await dm(P8.kim, 'I was only joking');
  const toOlgaAp = lastSentTo(ap, Q.olga.id);
  assert.equal(toOlgaAp.params.text, `⚖️ <b>Appeal</b> in ${n('Theta')} from ${n('Kim')} — Mute\nDecided by: ${n('Abe')}\n📝 Reason: ${n('spamming')}\n💬 ${n('I was only joking')}`
    .replace('📝 Reason: ', toOlgaAp.params.text.match(/\n([^\n]*)⁨spamming/)[1]));
  assert.ok(lastSentTo(ap, Q.abe.id), 'Abe may restrict members: he gets it too');
  assert.match(lastSentTo(ap, P8.kim.id).params.text, /Your appeal was sent to the admins of ⁨Theta⁩/);
  assert.match(lastSentTo(await dm(P8.kim, `/start ap_${pid}`), P8.kim.id).params.text, /You already appealed this decision/);
  const apId = row('SELECT id FROM aegis_appeals WHERE punish_id = ?', pid).id;
  const acc = await press(Q.olga, `apl:${apId}:y`, midOf(toOlgaAp));
  assert.equal(acc.toast, '✅ Accepted: the punishment was lifted.');
  assert.ok(sent(acc.calls, 'restrictChatMember').some((x) => x.params.user_id === P8.kim.id && x.params.chat_id === THETA), 'unmuted in Telegram');
  assert.match(lastSentTo(acc.calls, P8.kim.id).params.text, /Your appeal in ⁨Theta⁩ was accepted/);
  assert.equal(row('SELECT status FROM aegis_punishments WHERE id = ?', pid).status, 'undone');
  assert.equal((await press(Q.abe, `apl:${apId}:n`, midOf(lastSentTo(ap, Q.abe.id)))).toast, 'Someone already decided on this appeal.');
  tick(60);
  await tmsg(Q.abe, '/warn rude', tReply(P8.lou));
  const wid = lastPun().id;
  const list = await dm(P8.lou, '/appeal');
  const lm = lastSentTo(list, P8.lou.id);
  assert.match(lm.params.text, /Which decision do you want to appeal\?/);
  assert.deepEqual(urlsOf(lm), [`apc:${wid}`]);
  await press(P8.lou, `apc:${wid}`, midOf(lm));
  const ap2 = await dm(P8.lou, 'Not fair');
  const ap2id = row('SELECT id FROM aegis_appeals WHERE punish_id = ?', wid).id;
  const rej = await press(Q.olga, `apl:${ap2id}:n`, midOf(lastSentTo(ap2, Q.olga.id)));
  assert.equal(rej.toast, '❌ Rejected.');
  assert.match(lastSentTo(rej.calls, P8.lou.id).params.text, /Your appeal in ⁨Theta⁩ was rejected/);
  assert.match(lastSentTo(await dm(P8.lou, 'appeal'), P8.lou.id).params.text, /You have nothing to appeal right now/, 'the word works too; appealed once');
  await olga(T('ap'));
  assert.match(olgaScreen().plain, /Open appeals: 0/);
  await olga(T('ap:s:appeals_on'));
  const off = toChat(await tmsg(Q.abe, '/warn again', tReply(P8.ned)), THETA)[0];
  assert.ok(!urlsOf(off).some((u) => /start=ap_/.test(u)), 'no appeal button when appeals are off');
  assert.match(lastSentTo(await dm(P8.ned, `/start ap_${lastPun().id}`), P8.ned.id).params.text, /Appeals are switched off in ⁨Theta⁩/);
  await olga(T('ap:s:appeals_on'));
});

await scenario('phase 8 — ⚖️ review: with «Review all», decisions of admins below Full go to the Full admins; uphold or overturn (the moderator is told); the panel\'s record', async () => {
  await olga(T('ap:s:review_all'));
  tick(60);
  theta.members.add(P8.mo.id);
  const ban = await tmsg(Q.abe, '/ban 1d flooding', tReply(P8.mo));
  const pid = lastPun().id;
  const rv = lastSentTo(ban, Q.olga.id);
  assert.match(rv.params.text, /⚖️ <b>Review<\/b> in ⁨Theta⁩: Ban for ⁨Mo⁩ by ⁨Abe⁩\./);
  assert.deepEqual(urlsOf(rv), [`rv:${pid}:u`, `rv:${pid}:o`]);
  assert.ok(!lastSentTo(ban, Q.abe.id) || !/Review/.test(lastSentTo(ban, Q.abe.id).params.text), 'not to the moderator himself');
  assert.equal((await press(Q.abe, `rv:${pid}:u`, lastBotMessage(Q.abe.id).message_id)).toast, 'Only Full admins review decisions.');
  const o = await press(Q.olga, `rv:${pid}:o`, midOf(rv));
  assert.equal(o.toast, '↩️ Overturned: the punishment was lifted.');
  assert.ok(sent(o.calls, 'unbanChatMember').some((x) => x.params.user_id === P8.mo.id), 'unbanned in Telegram');
  assert.equal(lastSentTo(o.calls, Q.abe.id).params.text, `↩️ Your decision (Ban) for ${n('Mo')} in ${n('Theta')} was overturned by ${n('Olga')}.`);
  assert.equal((await press(Q.olga, `rv:${pid}:u`, midOf(rv))).toast, 'This decision was already reviewed.');
  tick(60);
  const w = await tmsg(Q.abe, '/warn off topic', tReply(P8.rae));
  const wid = lastPun().id;
  assert.equal((await press(Q.olga, `rv:${wid}:u`, midOf(lastSentTo(w, Q.olga.id)))).toast, '✅ Upheld.');
  const own = await tmsg(Q.olga, '/warn', tReply(P8.ned));
  assert.ok(!sent(own).some((x) => /Review/.test(x.params.text || '')), 'a Full admin\'s decisions are not sent for review');
  const ownId = lastPun().id;
  await olga(T('ap'));
  const scr = olgaScreen().plain;
  assert.match(scr, /Recent decisions:/);
  assert.match(scr, new RegExp(`↩️ Ban — ${n('Mo')} by ${n('Abe')}`));
  assert.match(scr, new RegExp(`✅ Warning — ${n('Rae')} by ${n('Abe')}`));
  assert.match(scr, new RegExp(`• ${n('Abe')}: \\d+ decisions · 2 appealed · 1 accepted · 1 overturned`));
  assert.ok(dataOf(olgaScreen()).includes(T(`ap:d:${ownId}`)));
  await olga(T(`ap:d:${ownId}`));
  assert.match(olgaScreen().plain, new RegExp(`⚖️ Warning — ${n('Ned')}\\nBy ${n('Olga')}`));
  await olga(T(`ap:d:${ownId}:o`));
  assert.match(olgaScreen().plain, /Overturned: the punishment was lifted/);
  assert.equal(row('SELECT status FROM aegis_punishments WHERE id = ?', ownId).status, 'undone');
  await olga(T('ap:s:review_all'));
  assert.ok(rows('SELECT action FROM aegis_audit WHERE chat_id = ? AND action IN (?, ?)', THETA, 'review.overturned', 'review.upheld').length >= 3);
});

await scenario('phase 8 — 📈 channel analytics: reactions (Telegram\'s counts), comments from the discussion group, health score and best posts; the dashboard; polls in a channel are anonymous', async () => {
  const post = await chPost('Phase 8 news');
  await run(H.message_reaction_count, { chat: chanChat, message_id: post.id, date: nowS(),
    reactions: [{ type: { type: 'emoji', emoji: '👍' }, total_count: 7 }, { type: { type: 'emoji', emoji: '🔥' }, total_count: 2 }] });
  assert.equal(row('SELECT reactions FROM aegis_posts WHERE chat_id = ? AND msg_id = ?', CH, post.id).reactions, 9);
  const auto = { message_id: 4242, chat: dgChat, date: 0, is_automatic_forward: true, sender_chat: chanChat, text: 'Phase 8 news',
    forward_origin: { type: 'channel', chat: chanChat, message_id: post.id, date: 0 } };
  await gmsg(dgChat, Q.olga, 'Great post', { reply_to_message: auto });
  assert.equal(row('SELECT comments FROM aegis_posts WHERE chat_id = ? AND msg_id = ?', CH, post.id).comments, 1);
  await cp(Cg());
  assert.ok(dataOf(cscreen()).includes(Cg('an')) && dataOf(cscreen()).includes(Cg('pl')));
  for (const x of ['st', 'pt', 'ct', 'qa', 'ap']) assert.ok(!dataOf(cscreen()).includes(Cg(x)), `no ${x} for a channel`);
  await cp(Cg('an'));
  const s = cscreen().plain;
  assert.match(s, /📈 Analytics — ⁨Omega News⁩/);
  assert.match(s, /💚 Health: \d{1,3}\/100 \([A-E]\)/);
  for (const part of ['Growth \\(7 days\\)', 'Engagement \\(14 days\\)', 'Posting \\(14 days\\)', 'Safety']) assert.match(s, new RegExp(`• ${part}: \\d+/\\d+`));
  assert.match(s, /👥 Subscribers: \d+/);
  assert.match(s, /📝 14 days: \d+ posts on \d+ days · ❤️ 9 reactions · 💬 1 comments/);
  assert.match(s, new RegExp(`Best posts \\(30 days\\):\\n• .*omega_news/${post.id}.* — ❤️ 9 · 💬 1`));
  assert.match(s, /Views aren't available to bots/);
  const csvx = await cp(Cg('an:x'));
  const text = docOf(csvx.calls, Q.olga.id).bytes.toString('utf8');
  assert.ok(text.startsWith('﻿date,subscribers,joins,leaves,posts,reactions,comments\r\n'), text.slice(0, 60));
  assert.match(text, /,9,1\r\n/);
  const dash = await olgaSays('/config');
  const dmid = midOf(sent(dash)[0]);
  await press(Q.olga, 'db', dmid);
  assert.match(screenOf(Q.olga, dmid).plain, /💚 Health \d{1,3}\/100 \([A-E]\)/);
  await cp(Cg('pl:n'));
  await olgaSays('Next topic?');
  const d = await olgaSays('Tech\nNews');
  cpanel = midOf(lastSentTo(d, Q.olga.id));
  assert.ok(!dataOf(cscreen()).includes(Cg('pl:o:a')), 'no «anonymous» switch: channel polls are always anonymous');
  const go = await cp(Cg('pl:go'));
  const sp = sent(go.calls, 'sendPoll')[0];
  assert.ok(sp.result.ok, JSON.stringify(sp.result));
  assert.equal(sp.params.chat_id, CH);
  assert.equal(sp.params.is_anonymous, true);
});

// ---------- phase 9: fun features and media tools ----------

const P9 = {};
for (const [i, nm] of ['Ivy', 'Jay', 'Kit', 'Lux', 'Nia'].entries()) {
  P9[nm.toLowerCase()] = { id: 800000400 + i, is_bot: false, first_name: nm, language_code: 'en', username: `${nm.toLowerCase()}_p9` };
}
const IOTA = -1009970;
const iotaChat = { id: IOTA, type: 'supergroup', title: 'Iota' };
let iota = null;
const I = (x) => `g:${IOTA}${x ? `:${x}` : ''}`;
const imsg = (u, text, extra = {}) => gmsg(iotaChat, u, text, extra);
const iReply = (u, id = 1, text = 'hi') => ({ reply_to_message: { message_id: id, from: u, chat: iotaChat, date: 0, text } });
const iSet = (key, value) => rawDatabase().prepare(`INSERT INTO aegis_chat_settings (chat_id, key, value, updated_by, updated_at) VALUES (?, ?, ?, 0, 0)
  ON CONFLICT(chat_id, key) DO UPDATE SET value = excluded.value`).run(IOTA, key, value);
const iVal = (key) => (row('SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = ?', IOTA, key) || {}).value;
const inIota = (calls) => toChat(calls, IOTA).map((c) => c.params.text);
const memberStat9 = (u) => (row('SELECT points FROM aegis_member_stats WHERE chat_id = ? AND user_id = ?', IOTA, u.id) || {}).points;
const lastGame = (kind) => row('SELECT * FROM aegis_fun_games WHERE chat_id = ? AND kind = ? ORDER BY id DESC LIMIT 1', IOTA, kind);
const fixture = (f) => new Uint8Array(fs.readFileSync(`${FIXTURES}${f}`));
const uploadOf = (call) => mock.get(call.params.chat_id, call.result.result.message_id).upload;
const PHOTO = [{ file_id: 'p9_s', file_unique_id: 'p9s', width: 90, height: 68 }, { file_id: 'p9_m', file_unique_id: 'p9m', width: 96, height: 72 }];
mock.addFile('p9_m', fixture('base420.jpg'));
mock.addFile('p9_s', fixture('base420.jpg'));
const mediaEndpoint = (await import('../tgcloud/endpoints/media.js')).default;

await scenario('phase 9 — 🎮 the Fun panel: 111 features in sixteen groups, each with a switch, who, cooldown, daily limit and points for a win', async () => {
  tick(600);
  iota = mock.addChat({ id: IOTA, type: 'supergroup', title: 'Iota', count: 15, botRights: { can_manage_chat: true, can_change_info: true, can_delete_messages: true,
    can_restrict_members: true, can_invite_users: true, can_pin_messages: true, can_promote_members: true } });
  iota.admins.set(Q.olga.id, { status: 'creator', user: Q.olga });
  iota.admins.set(Q.abe.id, { status: 'administrator', user: Q.abe, rights: { can_manage_chat: true, can_delete_messages: true, can_restrict_members: true }, promotedBy: Q.olga.id });
  for (const u of Object.values(P9)) {
    iota.members.add(u.id);
    iota.people.set(u.id, u);
  }
  for (const u of [P9.ivy, P9.jay]) await onboard(u, 'en');
  await botChange(iotaChat, Q.olga, 'left', 'administrator', iota.botRights);
  rawDatabase().prepare('UPDATE aegis_chats SET reminder = 0 WHERE chat_id = ?').run(IOTA);
  const c = await olgaSays('/config');
  olgaPanel = midOf(sent(c)[0]);
  await olga(I());
  assert.ok(dataOf(olgaScreen()).includes(I('fn')) && dataOf(olgaScreen()).includes(I('md')));
  await olga(I('fn'));
  assert.match(olgaScreen().plain, /🎮 Fun — \u2068Iota\u2069/);
  assert.match(olgaScreen().plain, /On: 107 of 111/);
  assert.equal(dataOf(olgaScreen()).filter((d) => /:fn:c:/.test(d)).length, 16);
  await olga(I('fn:c:dice'));
  assert.equal(dataOf(olgaScreen()).filter((d) => /:fn:f:/.test(d)).length, 6);
  assert.match(olgaScreen().plain, /✅ 🎲 Dice — everyone · cooldown 30 s · per day 20/);
  await olga(I('fn:f:dice'));
  assert.match(olgaScreen().plain, /Telegram's animated dice; a 6 wins\.\n\nCommands: \/dice/);
  for (const f of ['o', 'w', 'c', 'd', 'r']) await olga(I(`fn:f:dice:${f}`));
  assert.equal(iVal('fx_dice'), '0,d,60,30,1');
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('Points for a win: 1'));
  await olga(I('fn:s:fun_rate'));
  assert.equal(iVal('fun_rate'), '20');
  await olga(I('fn'));
  assert.match(olgaScreen().plain, /On: 106 of 111/);
  const s = row("SELECT count(*) AS n FROM aegis_audit WHERE chat_id = ? AND action = 'settings.set' AND target LIKE 'fx_%'", IOTA).n;
  assert.equal(s, 5, 'every change is logged');
});

await scenario('phase 9 — 🎲 dice games, points for a win; the anti-abuse limits: cooldown, daily limit, admins only, switched off, the chat\'s limit per minute', async () => {
  iSet('fx_dice', '1,a,30,20,2');
  iSet('pts_on', '1');
  iSet('pts_announce', '0'); /* Phase 8's level and badge announcements would mix in */
  iSet('fun_rate', '0');
  mock.state.nextDice.push(6);
  const win = await imsg(P9.ivy, '/dice');
  assert.equal(sent(win, 'sendDice')[0].params.emoji, '🎲');
  assert.deepEqual(inIota(win), [`🎲 ${n('Ivy')} rolled a 6! Six!\n⭐ +2 points (now 2)`]);
  assert.match(inIota(await imsg(P9.ivy, '/dice'))[0], /⏳ Wait 30 s\./);
  tick(31);
  mock.state.nextDice.push(2);
  assert.deepEqual(inIota(await imsg(P9.ivy, '/darts')), [`🎯 ${n('Ivy')} hit 2 of 6.`]);
  iSet('fx_coin', '1,a,0,3,0');
  for (let i = 0; i < 3; i += 1) assert.match(inIota(await imsg(P9.jay, '/coin'))[0], /🪙 \u2068Jay\u2069 flipped: <b>(heads|tails)<\/b>/);
  assert.equal(inIota(await imsg(P9.jay, '/coin'))[0], 'That\'s enough for today (3 times).');
  iSet('fx_quote', '1,d,0,0,0');
  assert.equal(inIota(await imsg(P9.jay, '/quote')).length, 0, 'admins only');
  assert.match(inIota(await imsg(Q.abe, '/quote'))[0], /^💬 /);
  iSet('fx_coin', '0,a,0,3,0');
  assert.equal(inIota(await imsg(P9.kit, '/coin')).length, 0, 'switched off');
  iSet('fun_rate', '5');
  iSet('fx_quote', '1,a,0,0,0');
  tick(61);
  const outs = [];
  for (const u of [P9.kit, P9.lux, P9.nia, P9.kit, P9.lux, P9.nia]) outs.push(inIota(await imsg(u, '/quote')).length);
  assert.deepEqual(outs, [1, 1, 1, 1, 1, 0], 'the 6th in a minute is ignored');
  tick(61);
  iSet('fun_rate', '0');
  iSet('fun_on', '0');
  assert.equal(inIota(await imsg(P9.kit, '/quote')).length, 0, 'fun off');
  iSet('fun_on', '1');
});

await scenario('phase 9 — 🍀 luck and 💬 social: random, choose, 8-ball, love meter and ratings stable all day, actions, truth or dare, would-you-rather polls, words', async () => {
  tick(61);
  const r = inIota(await imsg(P9.kit, '/rand 10 20'))[0];
  const v = Number(/<b>(\d+)<\/b>/.exec(r)[1]);
  assert.ok(v >= 10 && v <= 20, r);
  assert.match(inIota(await imsg(P9.lux, '/choose tea, coffee'))[0], /I choose: <b>\u2068(tea|coffee)\u2069<\/b>/);
  assert.equal(inIota(await imsg(P9.nia, '/ball'))[0], 'Ask a question: /ball Will it rain?');
  tick(11);
  assert.match(inIota(await imsg(P9.nia, '/ball Will it rain?'))[0], /^🎱 /);
  assert.equal(inIota(await imsg(P9.kit, '/love'))[0], 'Reply to a member\'s message with /love');
  const l1 = inIota(await imsg(P9.kit, '/love', iReply(P9.lux)))[0];
  tick(31);
  const l2 = inIota(await imsg(P9.lux, '/love', iReply(P9.kit)))[0];
  assert.equal(/<b>(\d+)%<\/b>/.exec(l1)[1], /<b>(\d+)%<\/b>/.exec(l2)[1], 'the same pair, the same day');
  const score = (x) => /<b>(\d+)\/10<\/b>/.exec(x)[1];
  const r1 = inIota(await imsg(P9.nia, '/rate pizza'))[0];
  tick(31);
  assert.equal(score(inIota(await imsg(P9.nia, '/rate PIZZA'))[0]), score(r1), 'the same thing, the same day');
  assert.equal(inIota(await imsg(P9.ivy, '/hug', iReply(P9.jay)))[0], `🤗 ${n('Ivy')} hugs ${n('Jay')}`);
  tick(11);
  assert.equal(inIota(await imsg(P9.ivy, 'wave'))[0], `👋 ${n('Ivy')} waves at everyone`);
  assert.match(inIota(await imsg(P9.jay, '/truth', iReply(P9.kit)))[0], /^🗣 Truth for \u2068Kit\u2069: /);
  const poll = await imsg(P9.lux, '/wyr');
  const sp = sent(poll, 'sendPoll')[0];
  assert.ok(sp.result.ok, JSON.stringify(sp.result));
  assert.equal(sp.params.is_anonymous, false);
  assert.equal(sp.params.options.length, 2);
  tick(31);
  assert.equal(sent(await imsg(P9.kit, 'تاس'), 'sendDice').length, 1, 'Persian words work too');
  const chat9 = inIota(await imsg(P9.kit, 'dice is fun'));
  assert.equal(chat9.length, 0, `a sentence is just chat: ${JSON.stringify(chat9)}`);
  assert.equal(inIota(await imsg(P9.kit, 'choose wisely')).length, 0, 'a word with bad arguments is just chat');
});

await scenario('phase 9 — 📅 daily bonus once a day, the couple and member of the day stay the same; birthdays saved, listed and greeted on the day', async () => {
  const d1 = inIota(await imsg(P9.kit, '/daily'))[0];
  assert.match(d1, /🎁 \u2068Kit\u2069 got \d+ points/);
  assert.equal(inIota(await imsg(P9.kit, '/daily'))[0], 'You already took today\'s bonus.');
  for (const u of [P9.lux, P9.nia]) await imsg(u, `hello from ${u.first_name}`);
  const c1 = inIota(await imsg(P9.lux, '/couple'))[0];
  tick(61);
  assert.equal(inIota(await imsg(P9.nia, '/couple'))[0], c1);
  assert.match(c1, /💑 Couple of the day: \u2068\w+\u2069 and \u2068\w+\u2069/);
  assert.match(inIota(await imsg(P9.ivy, '/motd'))[0], /👑 Member of the day: \u2068\w+\u2069/);
  assert.match(inIota(await imsg(P9.ivy, '/birthday'))[0], /You haven't saved your birthday here\.\nSave it as month-day: \/birthday 03-21/);
  tick(11);
  assert.match(inIota(await imsg(P9.ivy, '/birthday 13-40'))[0], /Save it as month-day/);
  const tomorrow = new Date((nowS() + 86400) * 1000);
  const mm = String(tomorrow.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(tomorrow.getUTCDate()).padStart(2, '0');
  tick(11);
  const saved = inIota(await imsg(P9.ivy, `/birthday ${mm}-${dd}`))[0];
  assert.match(saved, new RegExp(`🎂 Saved: \\u2068Ivy\\u2069, \\w+ ${Number(dd)}\\.`));
  tick(11);
  assert.match(inIota(await imsg(P9.jay, '/birthdays'))[0], /Next birthdays<\/b>\n• \u2068Ivy\u2069 — /);
  tick(86400);
  const greet = inIota(await imsg(P9.lux, 'good morning'));
  assert.ok(greet.includes(`🎂🎉 Happy birthday, ${n('Ivy')}!`), JSON.stringify(greet));
  assert.ok(!inIota(await imsg(P9.nia, 'morning')).some((x) => /Happy birthday/.test(x)), 'greeted once');
  iSet('bday_cal', 'j');
  tick(11);
  assert.match(inIota(await imsg(P9.jay, '/birthday 01-01'))[0], /Saved: \u2068Jay\u2069, 1 Farvardin/);
  assert.equal(row('SELECT cal FROM aegis_birthdays WHERE chat_id = ? AND user_id = ?', IOTA, P9.jay.id).cal, 'j');
  iSet('bday_cal', 'auto');
});

await scenario('phase 9 — 🧩 games: guess the number, quick math, word scramble, the typing race (pasting refused), quick click, trivia; time runs out', async () => {
  tick(120);
  await imsg(P9.ivy, '/guess');
  const g = lastGame('guess');
  const ans = Number(g.answer);
  const wrong = ans === 1 ? 2 : ans - 1;
  const hint = inIota(await imsg(P9.kit, String(wrong)))[0];
  assert.match(hint, ans > wrong ? new RegExp(`Higher than ${wrong}`) : new RegExp(`Lower than ${wrong}`), hint);
  assert.equal(inIota(await imsg(P9.kit, String(ans))).length, 0, 'one guess every 3 s');
  tick(4);
  const won = inIota(await imsg(P9.jay, String(ans)))[0];
  assert.match(won, new RegExp(`🏆 \\u2068Jay\\u2069 guessed it: <b>${ans}</b>, after 2 tries!\\n⭐ \\+5 points`));
  await imsg(P9.ivy, '/math');
  const m = lastGame('math');
  assert.equal(inIota(await imsg(P9.kit, String(Number(m.answer) + 1))).length, 0);
  assert.match(inIota(await imsg(P9.lux, ` ${m.answer} `))[0], /🏆 \u2068Lux\u2069 got it: <b>\d+<\/b> in \d+ s!\n⭐ \+2 points/);
  await imsg(P9.ivy, '/scramble');
  const sc = lastGame('scramble');
  const word = JSON.parse(sc.state).word;
  assert.match(inIota(await imsg(P9.nia, word.toUpperCase()))[0], new RegExp(`got it: <b>${word}</b>`));
  await imsg(P9.ivy, '/typing');
  const ty = lastGame('typing');
  const sentence = JSON.parse(ty.state).sentence;
  const shown = toChat(await imsg(P9.jay, 'just chatting'), IOTA);
  void shown;
  const posted = lastBotMessage(IOTA);
  void posted;
  assert.equal(inIota(await imsg(P9.kit, sentence.replace(' ', ' \u2060'))).length, 0, 'a pasted copy (with the marks) doesn\'t count');
  assert.match(inIota(await imsg(P9.lux, sentence))[0], /🏆 \u2068Lux\u2069 typed it first, in \d+ s!/);
  const ck = await imsg(P9.ivy, '/click');
  const game = lastGame('click');
  const st = JSON.parse(game.state);
  const mid = midOf(toChat(ck, IOTA)[0]);
  const right = st.pool.indexOf(st.target);
  const bad = right === 0 ? 1 : 0;
  assert.equal((await gpress(P9.kit, IOTA, `fn:${game.id}:c:${bad}`, mid)).toast, '❌ Wrong one — you\'re out of this round.');
  assert.equal((await gpress(P9.kit, IOTA, `fn:${game.id}:c:${right}`, mid)).toast, 'You\'re out of this round.');
  const hit = await gpress(P9.nia, IOTA, `fn:${game.id}:c:${right}`, mid);
  assert.equal(hit.toast, '🏆 You won!');
  assert.match(edits(hit.calls)[0].params.text, new RegExp(`🏆 \\u2068Nia\\u2069 tapped the ${st.target} first!`));
  assert.equal((await gpress(P9.lux, IOTA, `fn:${game.id}:c:${right}`, mid)).toast, 'This game is over.');
  const tq = await imsg(P9.ivy, '/trivia');
  const tp = sent(tq, 'sendPoll')[0];
  assert.equal(tp.params.type, 'quiz');
  assert.equal(tp.params.open_period, 60);
  const correct = tp.params.correct_option_ids[0];
  const pollId = tp.result.result.poll.id;
  assert.equal(inIota(await run(H.poll_answer, { poll_id: pollId, user: P9.kit, option_ids: [(correct + 1) % 4] })).length, 0);
  assert.match(inIota(await run(H.poll_answer, { poll_id: pollId, user: P9.jay, option_ids: [correct] }))[0], /🏆 \u2068Jay\u2069 answered first and right!/);
  assert.equal(inIota(await run(H.poll_answer, { poll_id: pollId, user: P9.lux, option_ids: [correct] })).length, 0, 'only the first');
  tick(61);
  await imsg(P9.kit, '/math');
  const late = lastGame('math');
  tick(200);
  const sw = await imsg(P9.nia, 'anyone?');
  assert.ok(inIota(sw).some((x) => x === `⌛ Time's up! The answer was: <b>${late.answer}</b>`), JSON.stringify(inIota(sw)));
  assert.equal(row('SELECT status FROM aegis_fun_games WHERE id = ?', late.id).status, 'expired');
});

await scenario('phase 9 — ⚔️ duels: rock-paper-scissors against Aegis and between members (accept first, hidden picks); tic-tac-toe to a win', async () => {
  tick(120);
  const solo = await imsg(P9.ivy, '/rps');
  const g1 = lastGame('rps');
  const m1 = midOf(toChat(solo, IOTA)[0]);
  assert.deepEqual(dataOf(mock.get(IOTA, m1)), [`fn:${g1.id}:r`, `fn:${g1.id}:p`, `fn:${g1.id}:s`]);
  assert.equal((await gpress(P9.jay, IOTA, `fn:${g1.id}:r`, m1)).toast, 'This isn\'t your game.');
  const res = await gpress(P9.ivy, IOTA, `fn:${g1.id}:r`, m1);
  assert.match(edits(res.calls)[0].params.text, /✊ \u2068Ivy\u2069 ✊ — (✊|✋|✌\uFE0F) Aegis\n(🤝 A draw\.|🏆 .+ wins!)/);
  const duel = await imsg(P9.jay, '/rps', iReply(P9.kit));
  const g2 = lastGame('rps');
  const m2 = midOf(toChat(duel, IOTA)[0]);
  assert.match(toChat(duel, IOTA)[0].params.text, /challenges \u2068Kit\u2069 to rock, paper, scissors/);
  assert.equal((await gpress(P9.jay, IOTA, `fn:${g2.id}:r`, m2)).toast, 'Waiting for the challenge to be accepted.');
  assert.equal((await gpress(P9.lux, IOTA, `fn:${g2.id}:a`, m2)).toast, 'This isn\'t your game.');
  await gpress(P9.kit, IOTA, `fn:${g2.id}:a`, m2);
  assert.equal((await gpress(P9.jay, IOTA, `fn:${g2.id}:r`, m2)).toast, 'Your pick is saved — waiting for the other player.');
  assert.equal((await gpress(P9.jay, IOTA, `fn:${g2.id}:p`, m2)).toast, 'Your pick is saved — waiting for the other player.', 'one pick each');
  const end = await gpress(P9.kit, IOTA, `fn:${g2.id}:s`, m2);
  assert.equal(edits(end.calls)[0].params.text, `✊ ${n('Jay')} ✊ — ✌\uFE0F ${n('Kit')}\n🏆 ${n('Jay')} wins!\n⭐ +1 points (now ${memberStat9(P9.jay)})`);
  const t = await imsg(P9.ivy, '/ttt', iReply(P9.jay));
  const g3 = lastGame('ttt');
  const m3 = midOf(toChat(t, IOTA)[0]);
  await gpress(P9.jay, IOTA, `fn:${g3.id}:a`, m3);
  assert.equal((await gpress(P9.jay, IOTA, `fn:${g3.id}:t:0`, m3)).toast, 'Not your turn.');
  await gpress(P9.ivy, IOTA, `fn:${g3.id}:t:0`, m3);
  assert.equal((await gpress(P9.jay, IOTA, `fn:${g3.id}:t:0`, m3)).toast, 'That square is taken.');
  await gpress(P9.jay, IOTA, `fn:${g3.id}:t:3`, m3);
  await gpress(P9.ivy, IOTA, `fn:${g3.id}:t:1`, m3);
  await gpress(P9.jay, IOTA, `fn:${g3.id}:t:4`, m3);
  const fin = await gpress(P9.ivy, IOTA, `fn:${g3.id}:t:2`, m3);
  assert.match(edits(fin.calls)[0].params.text, new RegExp(`❌ \\u2068Ivy\\u2069 vs ⭕ \\u2068Jay\\u2069\\n🏆 \\u2068Ivy\\u2069 wins!\\n⭐ \\+2 points`));
  assert.ok(dataOf(mock.get(IOTA, m3)).every((d) => d === 'nop'), 'the finished board can\'t be played');
  assert.equal((await gpress(P9.jay, IOTA, 'nop', m3)).toast, '');
});

await scenario('phase 9 — 🌃 Mafia: a lobby of players Aegis can reach in private, secret roles there, night moves by buttons, day votes in the group, the clock ends a phase; the town wins and gets points', async () => {
  tick(600);
  iSet('fun_rate', '0');
  for (const u of [P9.kit, P9.lux]) await onboard(u, 'en');
  const open = await imsg(P9.ivy, '/mafia');
  const g = lastGame('mafia');
  const lm = midOf(toChat(open, IOTA)[0]);
  assert.equal(toChat(open, IOTA)[0].params.text, `🌃 <b>Mafia</b> — ${n('Ivy')} is gathering players (5–15).\nPress «Join». Roles are secret and come in Aegis's private chat, so open it and press Start first.\n\nPlayers (1): ${n('Ivy')}\n⏳ The lobby closes in 10 min.`);
  assert.deepEqual(dataOf(mock.get(IOTA, lm)), [`fn:${g.id}:mj`, `fn:${g.id}:ml`, `fn:${g.id}:ms`, `fn:${g.id}:mx`, `https://t.me/${mock.bot.username}`]);
  assert.equal((await gpress(P9.nia, IOTA, `fn:${g.id}:mj`, lm)).toast, 'Open Aegis\'s private chat and press Start first — your secret role is sent there. Then press Join again.', 'roles go to private chats');
  assert.match((await gpress(P9.ivy, IOTA, `fn:${g.id}:mj`, lm)).toast, /^You're already in/);
  for (const u of [P9.jay, P9.kit, Q.olga]) assert.equal((await gpress(u, IOTA, `fn:${g.id}:mj`, lm)).toast, `You're in (${[P9.jay, P9.kit, Q.olga].indexOf(u) + 2} players).`);
  const few = await gpress(P9.ivy, IOTA, `fn:${g.id}:ms`, lm);
  assert.ok(few.alert);
  assert.equal(few.toast, 'At least 5 players are needed (4 now).');
  assert.equal((await gpress(P9.jay, IOTA, `fn:${g.id}:ms`, lm)).toast, 'Only the one who opened the game or an admin can do that.');
  for (const u of [Q.abe, P9.lux]) await gpress(u, IOTA, `fn:${g.id}:mj`, lm);
  assert.match(mock.get(IOTA, lm).plain, /Players \(6\): ⁨Ivy⁩, ⁨Jay⁩, ⁨Kit⁩, ⁨Olga⁩, ⁨Abe⁩, ⁨Lux⁩/);
  /* Lux blocked Aegis meanwhile: left out at the start, the game goes on with five */
  mock.state.blocked.add(P9.lux.id);
  const go = await gpress(P9.ivy, IOTA, `fn:${g.id}:ms`, lm);
  mock.state.blocked.delete(P9.lux.id);
  const players = [P9.ivy, P9.jay, P9.kit, Q.olga, Q.abe];
  const names = players.map((u) => n(u.first_name)).join(', ');
  assert.equal(edits(go.calls)[0].params.text, `🌃 <b>Mafia</b> begins with 5 players: 1 mafia, a doctor, a detective and 2 citizens.\nEveryone got their role in Aegis's private chat. Players: ${names}\n\n⚠️ Aegis couldn't write to ${n('Lux')} in private, so they are out. They need to open Aegis's private chat and press Start.`);
  const st = JSON.parse(lastGame('mafia').state);
  assert.equal(st.phase, 'night');
  const of = (r) => players.filter((u) => st.roles[u.id] === r);
  const [maf] = of('m');
  const [doc] = of('d');
  const [det] = of('k');
  const [c1, c2] = of('c');
  assert.ok(maf && doc && det && c1 && c2 && !st.roles[P9.lux.id], JSON.stringify(st.roles));
  const dmsOf = (calls, u) => sent(calls).filter((c) => c.params.chat_id === u.id);
  assert.equal(dmsOf(go.calls, maf)[0].params.text, `🕵️ <b>Mafia</b> in ${n('Iota')}: you are <b>Mafia</b>. Each night your team chooses a victim here; by day, blend in. Your team: ${n(maf.first_name)}.`);
  assert.match(dmsOf(go.calls, doc)[0].params.text, /you are the <b>Doctor<\/b>/);
  assert.match(dmsOf(go.calls, det)[0].params.text, /you are the <b>Detective<\/b>/);
  for (const c of [c1, c2]) assert.equal(dmsOf(go.calls, c).length, 1, 'a citizen gets the role and no night buttons');
  assert.equal(dmsOf(go.calls, P9.lux).length, 0);
  assert.equal(inIota(go.calls)[0], `🌙 <b>Night 1</b> — the town sleeps. Mafia, doctor and detective: choose in Aegis's private chat (about 1 min 30 s).\nAlive (5): ${names}`);
  const nightMsg = (calls, u) => dmsOf(calls, u).find((c) => c.params.reply_markup);
  const mm = nightMsg(go.calls, maf);
  assert.deepEqual(dataOf({ markup: mm.params.reply_markup }).sort(), players.filter((u) => u !== maf).map((u) => `fn:${g.id}:mn:1:${u.id}`).sort(), 'the mafia choose among the others');
  assert.ok(!dataOf({ markup: nightMsg(go.calls, det).params.reply_markup }).includes(`fn:${g.id}:mn:1:${det.id}`), 'the detective does not check themselves');
  assert.ok(dataOf({ markup: nightMsg(go.calls, doc).params.reply_markup }).includes(`fn:${g.id}:mn:1:${doc.id}`), 'the doctor may protect themselves');
  assert.equal(inIota(await imsg(Q.abe, '/mafia'))[0], 'A game of this kind is already running here.');
  /* night 1: the mafia choose c1, the detective finds the mafia, the doctor saves c1 */
  assert.equal((await press(c1, `fn:${g.id}:mn:1:${c2.id}`, midOf(dmsOf(go.calls, c1)[0]))).toast, 'That\'s not open now.', 'a citizen has no night move');
  assert.equal((await press(maf, `fn:${g.id}:mn:1:${c1.id}`, midOf(mm))).toast, `✅ Your choice: ${n(c1.first_name)}.`);
  assert.equal((await press(maf, `fn:${g.id}:mn:1:${c2.id}`, midOf(mm))).toast, 'You already chose tonight.');
  const chk = await press(det, `fn:${g.id}:mn:1:${maf.id}`, midOf(nightMsg(go.calls, det)));
  assert.ok(chk.alert);
  assert.equal(chk.toast, `🔎 ${n(maf.first_name)} is Mafia!`);
  assert.match(edits(chk.calls)[0].params.text, /\n\n🔎 ⁨\w+⁩ is <b>Mafia<\/b>!$/, 'the answer stays in the private chat');
  assert.equal(inIota(chk.calls).length, 0, 'the night goes on until everyone has moved');
  const save = await press(doc, `fn:${g.id}:mn:1:${c1.id}`, midOf(nightMsg(go.calls, doc)));
  assert.equal(inIota(save.calls)[0], '☀️ <b>Day 1</b>. Nobody died tonight.');
  const vote1 = toChat(save.calls, IOTA)[1];
  assert.equal(vote1.params.text, `🗳 <b>Day 1</b>: talk, then vote — who is Mafia? The most votes is out (a tie, or as many «skip» votes: nobody). About 2 min 30 s.\nAlive (5): ${names}`);
  const v1 = midOf(vote1);
  assert.deepEqual(dataOf(mock.get(IOTA, v1)), [...players.map((u) => `fn:${g.id}:mv:1:${u.id}`), `fn:${g.id}:mv:1:0`, `fn:${g.id}:mx`]);
  /* day 1: one vote and one skip — at the end of the time (the sweep), nobody is out */
  assert.equal((await gpress(P9.nia, IOTA, `fn:${g.id}:mv:1:${maf.id}`, v1)).toast, 'You\'re not playing (or you\'re out).');
  assert.equal((await gpress(c1, IOTA, `fn:${g.id}:mv:1:${c1.id}`, v1)).toast, 'Not yourself.');
  assert.equal((await gpress(c1, IOTA, `fn:${g.id}:mv:0:${maf.id}`, v1)).toast, 'That\'s not open now.', 'an old button does nothing');
  assert.equal((await gpress(c1, IOTA, `fn:${g.id}:mv:1:${maf.id}`, v1)).toast, `Your vote: ${n(maf.first_name)}.`);
  const sk = await gpress(c2, IOTA, `fn:${g.id}:mv:1:0`, v1);
  assert.equal(sk.toast, 'Your vote: skip.');
  assert.match(edits(sk.calls)[0].params.text, new RegExp(`\\n\\nVotes \\(2 of 5\\): (\\u2068${maf.first_name}\\u2069 ×1 · skip ×1|skip ×1 · \\u2068${maf.first_name}\\u2069 ×1)$`));
  tick(151);
  const sw = await imsg(P9.nia, 'is the game still on?');
  assert.deepEqual(inIota(sw).slice(0, 2), ['⚖️ No decision — nobody is out.', `🌙 <b>Night 2</b> — the town sleeps. Mafia, doctor and detective: choose in Aegis's private chat (about 1 min 30 s).\nAlive (5): ${names}`]);
  assert.deepEqual(dataOf(mock.get(IOTA, v1)), [], 'the day\'s vote is closed');
  /* night 2: the mafia choose the doctor, nobody protects; a late press ends the night */
  const m2 = nightMsg(sw, maf);
  await press(maf, `fn:${g.id}:mn:2:${doc.id}`, midOf(m2));
  tick(91);
  const late = await press(det, `fn:${g.id}:mn:2:${c1.id}`, midOf(nightMsg(sw, det)));
  assert.equal(late.toast, 'That\'s not open now.');
  assert.equal(inIota(late.calls)[0], `☀️ <b>Day 2</b>. ${n(doc.first_name)} was killed tonight. Role: 🩺 Doctor.`);
  const v2 = midOf(toChat(late.calls, IOTA)[1]);
  assert.equal(dataOf(mock.get(IOTA, v2)).length, 6, 'four alive, skip, end');
  assert.equal((await gpress(doc, IOTA, `fn:${g.id}:mv:2:${maf.id}`, v2)).toast, 'You\'re not playing (or you\'re out).', 'the dead don\'t vote');
  /* day 2: the town votes the mafia out — everyone voted, so the day ends at once */
  const before = Object.fromEntries(players.map((u) => [u.id, memberStat9(u) || 0]));
  for (const u of [det, c1, c2]) await gpress(u, IOTA, `fn:${g.id}:mv:2:${maf.id}`, v2);
  const fin = await gpress(maf, IOTA, `fn:${g.id}:mv:2:${c1.id}`, v2);
  const end = inIota(fin.calls)[0];
  assert.ok(end.startsWith(`⚖️ The town voted out ${n(maf.first_name)}. Role: 🕵️ Mafia.\n\n🏁 <b>The town wins!</b> No mafia is left.\n\nRoles:\n`), end);
  assert.ok(end.includes(`🕵️ Mafia — ${n(maf.first_name)} ✝`) && end.includes(`🩺 Doctor — ${n(doc.first_name)} ✝`) && end.includes(`🔎 Detective — ${n(det.first_name)}\n`), end);
  assert.ok(end.endsWith('\n\n🎁 +5 points to each winner.'), end);
  for (const u of [doc, det, c1, c2]) assert.equal(memberStat9(u), before[u.id] + 5, `${u.first_name} won`);
  assert.equal(memberStat9(maf) || 0, before[maf.id]);
  assert.equal(lastGame('mafia').status, 'ended');
  assert.deepEqual(dataOf(mock.get(IOTA, v2)), []);
  assert.equal((await gpress(c1, IOTA, `fn:${g.id}:mv:2:${maf.id}`, v2)).toast, 'This game is over.');
  /* a lobby cancelled by an admin; a lobby nobody started closes on the clock */
  const l2 = await imsg(P9.jay, '/mafia');
  const g2 = lastGame('mafia');
  const lm2 = midOf(toChat(l2, IOTA)[0]);
  assert.match(mock.get(IOTA, lm2).plain, /Players \(1\): ⁨Jay⁩/);
  assert.equal((await gpress(P9.kit, IOTA, `fn:${g2.id}:mx`, lm2)).toast, 'Only the one who opened the game or an admin can do that.');
  const cx = await gpress(Q.olga, IOTA, `fn:${g2.id}:mx`, lm2);
  assert.equal(edits(cx.calls)[0].params.text, '✖️ The Mafia game was cancelled.');
  assert.equal(lastGame('mafia').status, 'expired');
  const l3 = await imsg(P9.kit, '/mafia');
  const g3 = lastGame('mafia');
  tick(601);
  const sw3 = await imsg(P9.nia, 'anyone for mafia?');
  assert.equal(edits(sw3).find((c) => c.params.message_id === midOf(toChat(l3, IOTA)[0])).params.text, '⏰ The Mafia lobby closed — the game didn\'t start.');
  assert.equal(row('SELECT status FROM aegis_fun_games WHERE id = ?', g3.id).status, 'expired');
});

await scenario('🕵️ Spy: a lobby like Mafia\'s, the place in private for all but the spy, votes in the group, the spy\'s one guess; both sides can win, the clock ends the talk and the last chance', async () => {
  iSet('fun_rate', '0');
  iSet('fx_spy', '1,a,0,0,2'); /* no cooldown or daily limit: one member opens game after game here */
  const players = [P9.ivy, P9.jay, P9.kit, Q.olga];
  const names = players.map((u) => n(u.first_name)).join(', ');
  const dmsOf = (calls, u) => sent(calls).filter((c) => c.params.chat_id === u.id);
  const labels = (c) => c.params.reply_markup.inline_keyboard.flat().map((b) => b.text);
  /* a game with the four players started; { g, st, spy, others, word, card (the spy's), vote (the group's vote message id), go } */
  async function begin(checks = false) {
    const open = await imsg(P9.ivy, '/spy');
    const g = lastGame('spy');
    const lm = midOf(toChat(open, IOTA)[0]);
    if (checks) {
      assert.equal(toChat(open, IOTA)[0].params.text, `🕵️ <b>Spy</b> — ${n('Ivy')} is gathering players (3–12).\nPress «Join». Roles are secret and come in Aegis's private chat, so open it and press Start first.\n\nPlayers (1): ${n('Ivy')}\n⏳ The lobby closes in 10 min.`);
      assert.deepEqual(dataOf(mock.get(IOTA, lm)), [`fn:${g.id}:sj`, `fn:${g.id}:sl`, `fn:${g.id}:ss`, `fn:${g.id}:sx`, `https://t.me/${mock.bot.username}`]);
      assert.equal((await gpress(P9.nia, IOTA, `fn:${g.id}:sj`, lm)).toast, 'Open Aegis\'s private chat and press Start first — your secret role is sent there. Then press Join again.');
      await gpress(P9.jay, IOTA, `fn:${g.id}:sj`, lm);
      assert.equal((await gpress(P9.ivy, IOTA, `fn:${g.id}:ss`, lm)).toast, 'At least 3 players are needed (2 now).');
      assert.equal((await gpress(P9.jay, IOTA, `fn:${g.id}:ss`, lm)).toast, 'Only the one who opened the game or an admin can do that.');
      for (const u of [P9.kit, Q.olga]) await gpress(u, IOTA, `fn:${g.id}:sj`, lm);
    } else {
      for (const u of [P9.jay, P9.kit, Q.olga]) await gpress(u, IOTA, `fn:${g.id}:sj`, lm);
    }
    const go = await gpress(P9.ivy, IOTA, `fn:${g.id}:ss`, lm);
    const st = JSON.parse(lastGame('spy').state);
    const spy = players.find((u) => u.id === st.spy);
    const others = players.filter((u) => u !== spy);
    const card = dmsOf(go.calls, spy)[0];
    const word = /the place is <b>([^<]+)<\/b>/.exec(dmsOf(go.calls, others[0])[0].params.text)[1];
    return { g, st, spy, others, word, card, go, lm, vote: midOf(toChat(go.calls, IOTA).at(-1)) };
  }

  /* game 1: the players find the spy, the spy's last guess is wrong — the players win and get points */
  const a = await begin(true);
  assert.equal(edits(a.go.calls)[0].params.text, `🕵️ <b>Spy</b> begins with 4 players. Everyone got a card in Aegis's private chat: the same place for all, except the spy, who doesn't know it.\nPlayers: ${names}`);
  assert.equal(a.st.phase, 'talk');
  assert.ok(a.spy && a.st.opts.length === 8 && a.st.opts.includes(a.st.w) && new Set(a.st.opts).size === 8, JSON.stringify(a.st));
  for (const u of a.others) {
    assert.equal(dmsOf(a.go.calls, u).length, 1);
    assert.equal(dmsOf(a.go.calls, u)[0].params.text, `🗺 <b>Spy</b> in ${n('Iota')}: the place is <b>${a.word}</b>.\nOne player is the spy and doesn't know it. Find them — without giving the place away.`);
    assert.ok(!dmsOf(a.go.calls, u)[0].params.reply_markup, 'no guess buttons for the others');
  }
  assert.ok(a.card.params.text.startsWith(`🕵️ <b>Spy</b> in ${n('Iota')}: <b>you are the spy!</b> You don't know the place.`), a.card.params.text);
  assert.ok(!a.card.params.text.includes(a.word), 'the spy\'s card does not name the place');
  assert.deepEqual(dataOf({ markup: a.card.params.reply_markup }), a.st.opts.map((_, k) => `fn:${a.g.id}:sg:${k}`));
  assert.ok(labels(a.card).includes(a.word), 'the right place is among the options');
  assert.equal(mock.get(IOTA, a.vote).plain.split('\n')[0], '🗳 Take turns asking each other about the place — not too plainly, the spy is listening. Then vote: who is the spy? You can change your vote; once everyone has voted, or in about 5 min, the most voted is out (a tie: nobody).');
  assert.deepEqual(dataOf(mock.get(IOTA, a.vote)), [...players.map((u) => `fn:${a.g.id}:sv:${u.id}`), `fn:${a.g.id}:sx`]);
  assert.equal(inIota(await imsg(Q.abe, '/spy'))[0], 'A game of this kind is already running here.');
  assert.equal((await gpress(P9.nia, IOTA, `fn:${a.g.id}:sv:${a.spy.id}`, a.vote)).toast, 'You\'re not playing (or you\'re out).');
  assert.equal((await gpress(a.others[0], IOTA, `fn:${a.g.id}:sv:${a.others[0].id}`, a.vote)).toast, 'Not yourself.');
  assert.equal((await press(a.others[0], `fn:${a.g.id}:sg:0`, midOf(dmsOf(a.go.calls, a.others[0])[0]))).toast, 'Only the spy guesses the place.');
  /* a vote can be changed: the first other votes for the second, then for the spy */
  await gpress(a.others[0], IOTA, `fn:${a.g.id}:sv:${a.others[1].id}`, a.vote);
  const ch = await gpress(a.others[0], IOTA, `fn:${a.g.id}:sv:${a.spy.id}`, a.vote);
  assert.equal(ch.toast, `Your vote: ${n(a.spy.first_name)}.`);
  assert.ok(edits(ch.calls)[0].params.text.endsWith(`\n\nVotes (1 of 4): ${n(a.spy.first_name)} ×1`), edits(ch.calls)[0].params.text);
  await gpress(a.others[1], IOTA, `fn:${a.g.id}:sv:${a.spy.id}`, a.vote);
  await gpress(a.spy, IOTA, `fn:${a.g.id}:sv:${a.others[0].id}`, a.vote);
  const before = Object.fromEntries(players.map((u) => [u.id, memberStat9(u) || 0]));
  const caught = await gpress(a.others[2], IOTA, `fn:${a.g.id}:sv:${a.spy.id}`, a.vote);
  assert.equal(inIota(caught.calls)[0], `🎯 Most votes: ${n(a.spy.first_name)} — and ${n(a.spy.first_name)} <b>is the spy</b>! The spy has a last chance to guess the place (about 1 min).`);
  assert.deepEqual(dataOf(mock.get(IOTA, a.vote)), [], 'the vote is closed');
  const last = dmsOf(caught.calls, a.spy)[0];
  assert.equal(last.params.text, '🎯 You were found! Last chance — guess the place (about 1 min):');
  assert.equal(JSON.parse(lastGame('spy').state).phase, 'last');
  const wrongK = a.st.opts.findIndex((w) => w !== a.st.w);
  const wrongWord = labels(a.card)[wrongK];
  const miss = await press(a.spy, `fn:${a.g.id}:sg:${wrongK}`, midOf(last));
  assert.equal(miss.toast, `Your guess: ${wrongWord}.`);
  assert.equal(inIota(miss.calls)[0], `❌ The spy guessed «${wrongWord}» — wrong.\n\n🏁 <b>The players win!</b>\n🕵️ The spy was ${n(a.spy.first_name)}; the place was <b>${a.word}</b>.\n\n🎁 +2 points to each winner.`);
  for (const u of a.others) assert.equal(memberStat9(u), before[u.id] + 2, `${u.first_name} won`);
  assert.equal(memberStat9(a.spy) || 0, before[a.spy.id]);
  assert.equal(lastGame('spy').status, 'ended');
  assert.equal((await press(a.spy, `fn:${a.g.id}:sg:${wrongK}`, midOf(last))).toast, 'This game is over.');

  /* game 2: the spy guesses right during the talk — the spy wins at once, the vote closes */
  const b = await begin();
  const rightK = b.st.opts.indexOf(b.st.w);
  const hit = await press(b.spy, `fn:${b.g.id}:sg:${rightK}`, midOf(b.card));
  assert.equal(inIota(hit.calls)[0], `🕵️ The spy guessed the place: <b>${b.word}</b>.\n\n🏁 <b>The spy wins!</b>\n🕵️ The spy was ${n(b.spy.first_name)}; the place was <b>${b.word}</b>.\n\n🎁 +2 points to each winner.`);
  assert.deepEqual(dataOf(mock.get(IOTA, b.vote)), [], 'the vote is closed');
  assert.match(edits(hit.calls).find((c) => c.params.chat_id === b.spy.id).params.text, /\n\nYour guess: .+\.$/, 'the guess stays in the private chat');

  /* game 3: most votes for someone else — the spy wins */
  const c = await begin();
  let r3 = null;
  for (const u of players) r3 = await gpress(u, IOTA, `fn:${c.g.id}:sv:${u === c.others[0] ? c.others[1].id : c.others[0].id}`, c.vote);
  assert.equal(inIota(r3.calls)[0], `😬 Most votes: ${n(c.others[0].first_name)} — not the spy.\n\n🏁 <b>The spy wins!</b>\n🕵️ The spy was ${n(c.spy.first_name)}; the place was <b>${c.word}</b>.\n\n🎁 +2 points to each winner.`);

  /* game 4: no votes when the time is up — the spy wins; game 5: found, but no guess in time — the players win */
  const d = await begin();
  tick(301);
  const sw = await imsg(P9.nia, 'who is the spy?');
  assert.ok(inIota(sw).includes(`🤷 No decision (a tie or no votes).\n\n🏁 <b>The spy wins!</b>\n🕵️ The spy was ${n(d.spy.first_name)}; the place was <b>${d.word}</b>.\n\n🎁 +2 points to each winner.`), JSON.stringify(inIota(sw)));
  const e = await begin();
  for (const u of e.others) await gpress(u, IOTA, `fn:${e.g.id}:sv:${e.spy.id}`, e.vote);
  await gpress(e.spy, IOTA, `fn:${e.g.id}:sv:${e.others[0].id}`, e.vote);
  tick(61);
  const sw2 = await imsg(P9.nia, 'well?');
  assert.ok(inIota(sw2).includes(`⏰ The spy didn't guess in time.\n\n🏁 <b>The players win!</b>\n🕵️ The spy was ${n(e.spy.first_name)}; the place was <b>${e.word}</b>.\n\n🎁 +2 points to each winner.`), JSON.stringify(inIota(sw2)));

  /* ended by an admin during the talk: the place is shown, nobody gets points; a lobby closes on the clock */
  const f = await begin();
  const fx = await gpress(Q.olga, IOTA, `fn:${f.g.id}:sx`, f.vote);
  assert.equal(inIota(fx.calls)[0], `🏁 ${n('Olga')} ended the game.\n🕵️ The spy was ${n(f.spy.first_name)}; the place was <b>${f.word}</b>.`);
  assert.deepEqual(dataOf(mock.get(IOTA, f.vote)), []);
  const l = await imsg(P9.kit, '/spy');
  tick(601);
  const sw3 = await imsg(P9.nia, 'anyone?');
  assert.equal(edits(sw3).find((x) => x.params.message_id === midOf(toChat(l, IOTA)[0])).params.text, '⏰ The Spy lobby closed — the game didn\'t start.');
  /* the plain word works too (here Persian «جاسوس»); its host cancels the lobby */
  const fa = await imsg(P9.kit, 'جاسوس');
  assert.ok(toChat(fa, IOTA)[0].params.text.startsWith('🕵️ <b>Spy</b> — '), toChat(fa, IOTA)[0].params.text);
  assert.equal((await gpress(P9.kit, IOTA, `fn:${lastGame('spy').id}:sx`, midOf(toChat(fa, IOTA)[0]))).toast, '');
  assert.equal(lastGame('spy').status, 'expired');
});

await scenario('phase 9 — 💱 prices: the member\'s currency (their choice, else their language\'s), toman from the Tehran market, the daily rates for the rest; cached; a currency to keep; converting; in a group only the asker presses', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const hits = { tgju: 0, fawaz: 0, er: 0 };
  let down = false;
  const tehran = (ms) => new Date(ms + 210 * 60000).toISOString().slice(0, 19).replace('T', ' ');
  const tgju = () => ({ current: {
    price_dollar_rl: { p: '2,933,800', dp: 0.21, dt: 'low', ts: tehran(Date.now() - 300000) },
    price_eur: { p: '3,234,000', dp: 0.75, dt: 'high' }, price_jpy: { p: '1,857,230', dp: 0, dt: '' },
    sekee: { p: '2,629,800,000', dp: 0.03, dt: 'high' }, 'crypto-tether-irr': { p: '3,011,880' }, 'crypto-bitcoin': { p: '46176.61', dp: 6.61, dt: 'high' }, ons: { p: '3,797.00' },
  } });
  const fawaz = { date: '2026-12-06', usd: { eur: 0.9, gbp: 0.8, jpy: 150, cad: 1.4, irr: 42000, xau: 0.00025, btc: 0.00001, eth: 0.0003, usdt: 1 } };
  stubFetch(async (url) => {
    const host = /tgju/.test(url) ? 'tgju' : (/currency-api/.test(url) ? 'fawaz' : (/er-api/.test(url) ? 'er' : 'other'));
    hits[host] += 1;
    if (down || host === 'other') return { ok: false, status: 503, statusText: 'down', json: async () => ({}) };
    return { ok: true, status: 200, json: async () => (host === 'tgju' ? tgju() : (host === 'fawaz' ? fawaz : {})) };
  });
  /* in private: Ivy chose English, so dollars, from the daily rates */
  const a = await dm(P9.ivy, '/currency');
  const list = toChat(a, P9.ivy.id)[0];
  const lines = list.params.text.split('\n');
  assert.equal(lines[0], '💱 <b>Prices in 🇺🇸 US dollar</b>');
  for (const l of ['🇪🇺 Euro: <b>1.11</b> $', '🇬🇧 British pound: <b>1.25</b> $', '🇯🇵 100 Japanese yen: <b>0.667</b> $', '🇨🇦 Canadian dollar: <b>0.714</b> $',
    '🟡 Gold, troy ounce: <b>4000</b> $', '🟡 24k gold, 1 gram: <b>129</b> $', '💵 Tether (USDT): <b>1</b> $', '₿ Bitcoin: <b>100,000</b> $', '💠 Ethereum: <b>3333</b> $']) assert.ok(lines.includes(l), `${l}\n${list.params.text}`);
  assert.ok(!lines.some((l) => /US dollar:/.test(l)), 'the base itself is not listed');
  assert.ok(!/rial|IRR|42000/i.test(list.params.text), 'never the official rial');
  assert.equal(lines[lines.length - 1], '📡 Daily reference rates of 2026-12-06 (currency-api). Banks and exchange offices buy and sell at their own prices.');
  assert.deepEqual(dataOf(mock.get(P9.ivy.id, midOf(list))), ['fn:cu:r:usd', 'fn:cu:p:usd']);
  assert.deepEqual(hits, { tgju: 0, fawaz: 1, er: 0 });
  tick(31);
  await dm(P9.ivy, '/rates');
  assert.deepEqual(hits, { tgju: 0, fawaz: 1, er: 0 }, 'an hour in the cache');
  /* the currencies to choose from, then toman: saved as hers */
  const mid = midOf(list);
  await press(P9.ivy, 'fn:cu:p:usd', mid);
  const pick = dataOf(mock.get(P9.ivy.id, mid));
  assert.equal(pick.length, 25);
  assert.deepEqual([pick[0], pick[1], pick[24]], ['fn:cu:s:irt', 'fn:cu:s:usd', 'fn:cu:r:usd']);
  assert.ok(kb(mock.get(P9.ivy.id, mid)).some((b) => b.text === '• 🇺🇸 US dollar'), 'the current one is marked');
  const p = await press(P9.ivy, 'fn:cu:s:irt', mid);
  assert.equal(p.toast, '✅ Prices are now shown in Iranian toman.');
  assert.equal(row('SELECT currency FROM aegis_users WHERE user_id = ?', P9.ivy.id).currency, 'irt');
  const toman = mock.get(P9.ivy.id, mid).text.split('\n');
  assert.equal(toman[0], '💱 <b>Prices in 🇮🇷 Iranian toman</b>');
  for (const l of ['🇺🇸 US dollar: <b>293,380</b> Iranian toman ▼0.21%', '🇪🇺 Euro: <b>323,400</b> Iranian toman ▲0.75%', '🇯🇵 Japanese yen: <b>1857</b> Iranian toman',
    '🟡 Emami coin: <b>262,980,000</b> Iranian toman ▲0.03%', '🟡 Gold, troy ounce: <b>3797</b> $', '💵 Tether (USDT): <b>301,188</b> Iranian toman', '₿ Bitcoin: <b>46,177</b> $ ▲6.61%']) {
    assert.ok(toman.includes(l), `${l}\n${toman.join('\n')}`);
  }
  assert.equal(toman[toman.length - 1], '📡 tgju.org — the Tehran free market, updated 5 min ago. Not live: prices move during the day.');
  assert.equal(hits.tgju, 1);
  /* converting, in her currency now */
  tick(31);
  assert.equal(toChat(await dm(P9.ivy, '/currency 100 usd'), P9.ivy.id)[0].params.text.split('\n')[0], '💱 100 US dollar = <b>29,338,000</b> Iranian toman');
  tick(31);
  assert.equal(toChat(await dm(P9.ivy, '/currency 2.5 euro'), P9.ivy.id)[0].params.text.split('\n')[0], '💱 2.5 Euro = <b>808,500</b> Iranian toman');
  tick(31);
  assert.equal(toChat(await dm(P9.ivy, '/currency 1 تومان'), P9.ivy.id)[0].params.text.split('\n')[0], '💱 1 Iranian toman = <b>0.00000341</b> US dollar', 'its own currency: in dollars');
  tick(31);
  assert.equal(toChat(await dm(P9.ivy, '/currency 100 xyz'), P9.ivy.id)[0].params.text, 'Send /currency for the prices, or /currency 100 usd to convert an amount (a currency code or name, like eur or euro).');
  assert.equal(hits.tgju, 1, 'five minutes in the cache');
  /* in the group: Nia never chose a language, so the group's (English: dollars); the buttons are hers */
  tick(31);
  const g = await imsg(P9.nia, 'exchange rates');
  const gm = toChat(g, IOTA)[0];
  assert.equal(gm.params.text.split('\n')[0], '💱 <b>Prices in 🇺🇸 US dollar</b>');
  const gmid = midOf(gm);
  const jay = await gpress(P9.jay, IOTA, 'fn:cu:p:usd', gmid);
  assert.ok(jay.alert);
  assert.equal(jay.toast, 'These buttons are for the member who asked.');
  const here = await gpress(P9.nia, IOTA, 'fn:cu:s:eur', gmid);
  assert.ok(here.alert);
  assert.equal(here.toast, 'Only this message changed. To keep a currency for yourself, choose it in a private chat with me.');
  assert.equal(mock.get(IOTA, gmid).text.split('\n')[0], '💱 <b>Prices in 🇪🇺 Euro</b>');
  assert.ok(mock.get(IOTA, gmid).text.includes('🇺🇸 US dollar: <b>0.9</b> €'));
  assert.equal((row('SELECT currency FROM aegis_users WHERE user_id = ?', P9.nia.id) || { currency: '' }).currency, '', 'not saved from a group');
  /* ordinary chat that starts with the word is not a command */
  tick(31);
  assert.deepEqual(inIota(await imsg(P9.jay, 'exchange rates are crazy today')), []);
  /* the daily rates expire and every source is down: the last copy, with a warning */
  tick(3700);
  down = true;
  const old = toChat(await imsg(P9.jay, '/currency'), IOTA)[0].params.text;
  assert.match(old, /^💱 <b>Prices in 🇺🇸 US dollar<\/b>/);
  assert.match(old, /⚠️ The price source can't be reached right now; these prices are 1 h \d+ min old\./);
  assert.ok(hits.fawaz >= 2 && hits.er >= 1, JSON.stringify(hits));
  /* switched off in the group: the word and the buttons do nothing */
  iSet('fx_currency', '0,a,30,10,0');
  tick(31);
  assert.deepEqual(inIota(await imsg(P9.jay, 'exchange rates')), []);
  assert.equal((await gpress(P9.nia, IOTA, 'fn:cu:r:usd', gmid)).toast, 'Prices are turned off in this group.');
  iSet('fx_currency', '1,a,30,10,0');
  down = false;
  stubFetch(null);
});

await scenario('phase 9 — 🌤 the weather: a place now and for three days (Open-Meteo), other places of that name as buttons, a city to keep, quiet for chat it doesn\'t know; in a group only the asker presses', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const PLACES = {
    london: [{ id: 2643743, name: 'London', latitude: 51.50853, longitude: -0.12574, admin1: 'England', country: 'United Kingdom' },
      { id: 6058560, name: 'London', latitude: 42.98339, longitude: -81.23304, admin1: 'Ontario', country: 'Canada' },
      { id: 4298960, name: 'London', latitude: 37.12898, longitude: -84.08326, admin1: 'Kentucky', country: 'United States' }],
    paris: [{ id: 2988507, name: 'Paris', latitude: 48.85341, longitude: 2.3488, admin1: 'Île-de-France', country: 'France' }],
    'تهران': [{ id: 112931, name: 'تهران', latitude: 35.69439, longitude: 51.42151, admin1: 'استان تهران', country: 'ایران' },
      { id: 6683528, name: 'تهران', latitude: 35.75, longitude: 51.5148, admin1: 'استان تهران', country: 'ایران' }],
  };
  const byId = Object.fromEntries(Object.values(PLACES).flat().map((p) => [p.id, p]));
  const FORECAST = {
    current: { time: '2026-12-06T21:45', temperature_2m: 7.4, apparent_temperature: 4.1, relative_humidity_2m: 52, weather_code: 3, wind_speed_10m: 11.2, is_day: 0 },
    daily: { time: ['2026-12-06', '2026-12-07', '2026-12-08'], weather_code: [3, 61, 71], temperature_2m_max: [12.1, 9.8, 1.2], temperature_2m_min: [3.2, 4.4, -2.6],
      precipitation_probability_max: [0, 80, 45], sunrise: ['2026-12-06T06:57', '2026-12-07T06:58', '2026-12-08T06:59'], sunset: ['2026-12-06T16:51', '2026-12-07T16:51', '2026-12-08T16:51'] },
  };
  const urls = [];
  let down = false;
  stubFetch(async (url) => {
    urls.push(url);
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (down) return { ok: false, status: 503, statusText: 'down', json: async () => ({}) };
    const [, host, route, qs] = /^https:\/\/([^/]+)(\/[^?]*)\?(.*)$/.exec(url); /* no URL in the isolate */
    const q = Object.fromEntries(qs.split('&').map((kv) => kv.split('=').map(decodeURIComponent)));
    if (host === 'geocoding-api.open-meteo.com' && route === '/v1/search') {
      const list = PLACES[q.name.toLowerCase()];
      return ok(list ? { results: list.slice(0, Number(q.count)) } : { generationtime_ms: 0.4 });
    }
    if (host === 'geocoding-api.open-meteo.com' && route === '/v1/get') return byId[q.id] ? ok(byId[q.id]) : { ok: false, status: 404, json: async () => ({}) };
    if (host === 'api.open-meteo.com' && route === '/v1/forecast') return ok(FORECAST);
    return { ok: false, status: 404, json: async () => ({}) };
  });
  /* no place and no saved city: how to use it */
  assert.equal(toChat(await dm(P9.ivy, '/weather'), P9.ivy.id)[0].params.text,
    'Send /weather and a place, like /weather Tehran. Press «📌 My city» under a forecast and /weather alone will show it.');
  assert.equal(urls.length, 0);
  /* a place: now, the sun, three days; the biggest London first, the others as buttons */
  tick(31);
  const a = toChat(await dm(P9.ivy, '/weather London'), P9.ivy.id)[0];
  assert.equal(a.params.text, [
    '🌤 <b>Weather — ⁨London, England, United Kingdom⁩</b>',
    'Now: ☁️ Overcast, <b>7°C</b> (feels like 4°C)',
    '💧 Humidity 52% · 💨 Wind 11 km/h',
    '🌅 Sunrise 06:57 · 🌇 Sunset 16:51',
    '',
    '📅 Today: ☁️ Overcast, 3° … 12°',
    '📅 Tomorrow: 🌧 Rain, 4° … 10° · ☔ 80%',
    '📅 Day after tomorrow: 🌨 Snow, -3° … 1° · ☔ 45%',
    '',
    '📡 Open-Meteo · local time 21:45'].join('\n'));
  const mid = midOf(a);
  assert.deepEqual(dataOf(mock.get(P9.ivy.id, mid)), ['fn:wx:r:2643743', 'fn:wx:s:2643743', 'fn:wx:i:6058560', 'fn:wx:i:4298960']);
  assert.deepEqual(kb(mock.get(P9.ivy.id, mid)).map((b) => b.text), ['🔄 Refresh', '📌 My city', '📍 London, Ontario, Canada', '📍 London, Kentucky, United States']);
  assert.match(urls[0], /^https:\/\/geocoding-api\.open-meteo\.com\/v1\/search\?name=London&count=4&language=en&format=json$/);
  assert.match(urls[1], /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=51\.5085&longitude=-0\.1257&/);
  /* the London in Canada, then kept as her city */
  await press(P9.ivy, 'fn:wx:i:6058560', mid);
  assert.match(mock.get(P9.ivy.id, mid).text, /^🌤 <b>Weather — ⁨London, Ontario, Canada⁩<\/b>\nNow:/);
  assert.deepEqual(dataOf(mock.get(P9.ivy.id, mid)), ['fn:wx:r:6058560', 'fn:wx:s:6058560'], 'no other places once one is chosen');
  const kept = await press(P9.ivy, 'fn:wx:s:6058560', mid);
  assert.ok(kept.alert);
  assert.equal(kept.toast, '📌 Saved: London, Ontario, Canada. Now /weather alone shows it.');
  assert.deepEqual(JSON.parse(row('SELECT city FROM aegis_users WHERE user_id = ?', P9.ivy.id).city),
    { id: 6058560, n: 'London', a: 'Ontario', c: 'Canada', lat: 42.9834, lon: -81.233 });
  tick(31);
  assert.match(toChat(await dm(P9.ivy, '/weather'), P9.ivy.id)[0].params.text, /^🌤 <b>Weather — ⁨London, Ontario, Canada⁩<\/b>/, 'her city');
  assert.ok(urls.at(-1).includes('latitude=42.9834&longitude=-81.233&'), 'straight to the forecast, no search');
  /* a place nobody knows: the slash command says so; the word stays quiet */
  tick(31);
  assert.equal(toChat(await dm(P9.ivy, '/weather Xyzzyville'), P9.ivy.id)[0].params.text,
    '🔎 No place called «Xyzzyville» was found. Try another spelling or a bigger place nearby.');
  tick(31);
  assert.deepEqual(inIota(await imsg(P9.jay, 'weather is lovely')), [], 'ordinary chat');
  tick(31);
  assert.deepEqual(inIota(await imsg(P9.jay, 'weather is so lovely today friends')), [], 'a sentence is not a place');
  /* in the group: Nia asks, only Nia presses; her city is hers wherever she keeps it */
  tick(31);
  const g = toChat(await imsg(P9.nia, 'weather in Paris'), IOTA)[0];
  assert.match(g.params.text, /^🌤 <b>Weather — ⁨Paris, Île-de-France, France⁩<\/b>/);
  const gmid = midOf(g);
  const jay = await gpress(P9.jay, IOTA, 'fn:wx:r:2988507', gmid);
  assert.ok(jay.alert);
  assert.equal(jay.toast, 'These buttons are for the member who asked.');
  const nia = await gpress(P9.nia, IOTA, 'fn:wx:s:2988507', gmid);
  assert.equal(nia.toast, '📌 Saved: Paris, Île-de-France, France. Now /weather alone shows it.');
  assert.equal(JSON.parse(row('SELECT city FROM aegis_users WHERE user_id = ?', P9.nia.id).city).n, 'Paris');
  /* the service is down */
  tick(31);
  down = true;
  assert.equal(inIota(await imsg(P9.kit, '/weather Paris'))[0], '⚠️ The weather service can\'t be reached right now. Try again in a few minutes.');
  down = false;
  tick(130); /* outFetch leaves a failing host alone for two minutes */
  /* Persian, in private: right to left, Persian digits and commas */
  const mah = { id: 800000480, is_bot: false, first_name: 'ماه', language_code: 'fa' };
  faUsers.add(mah.id);
  await onboard(mah, 'fa');
  const fam = lastSentTo(await dm(mah, 'آب و هوای تهران'), mah.id);
  assert.deepEqual(dataOf(mock.get(mah.id, midOf(fam))), ['fn:wx:r:112931', 'fn:wx:s:112931'], 'a district with the same name is not offered twice');
  const fa = fam.params.text.split('\n');
  assert.equal(fa[0], '‏🌤 <b>آب‌وهوا — ⁨تهران، استان تهران، ایران⁩</b>');
  assert.equal(fa[1], '‏الان: ☁️ ابری، <b>۷°C</b> (دمای محسوس ۴°C)');
  assert.equal(fa[3], '‏🌅 طلوع ۰۶:۵۷ · 🌇 غروب ۱۶:۵۱');
  assert.equal(fa[7], '\u200F📅 پس‌فردا: 🌨 برف، -۳° تا ۱° · ☔ ۴۵٪');
  /* switched off in the group: the word and the buttons do nothing */
  iSet('fx_weather', '0,a,30,10,0');
  tick(31);
  assert.deepEqual(inIota(await imsg(P9.nia, 'weather in Paris')), []);
  assert.equal((await gpress(P9.nia, IOTA, 'fn:wx:r:2988507', gmid)).toast, 'The weather is turned off in this group.');
  iSet('fx_weather', '1,a,30,10,0');
  stubFetch(null);
});

await scenario('🔮 fortune telling and 🔠 fonts — /fal and its buttons, Hafez with its interpretation, tarot (photo, three cards, yes/no), horoscope, name numbers, coffee, fonts; Persian in private', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const menu = toChat(await imsg(P9.kit, '/fal'), IOTA)[0];
  assert.match(menu.params.text, /^🔮 <b>Fortune telling<\/b>/);
  for (const c of ['/hafez', '/tarot', '/horoscope', '/abjad', '/coffee', '/fortune']) assert.ok(menu.params.text.includes(c), c);
  const mm = midOf(menu);
  assert.deepEqual(dataOf(mock.get(IOTA, mm)), ['fn:f:hafez', 'fn:f:khayyam', 'fn:f:babataher', 'fn:f:yalda', 'fn:f:tarot:1', 'fn:f:tarot:3', 'fn:f:horo:p', 'fn:f:abjad', 'fn:f:coffee', 'fn:f:fortune', 'fn:f:weekly:p', 'fn:f:universe', 'fn:f:lovefal', 'fn:f:jobfal', 'fn:f:birthmonth',
    'fn:f:chinese', 'fn:f:lifepath', 'fn:f:weekday', 'fn:f:cards', 'fn:f:runes', 'fn:f:iching', 'fn:f:tas', 'fn:f:lenormand',
    'fn:f:quran', 'fn:f:tasbih', 'fn:f:anbia']);
  /* Hafez: a chosen ghazal, the poem folded in an expandable quote, the interpretation, Ganjoor */
  const h = toChat(await imsg(P9.kit, '/hafez 255'), IOTA)[0];
  assert.ok(h.result.ok, JSON.stringify(h.result));
  assert.match(h.params.text, /^📜 ⁨Kit⁩, your Hafez reading — ghazal 255:\n‏<blockquote expandable>‏/);
  assert.ok(h.params.text.includes('کنعان') && h.params.text.includes('غم مخور'), 'the ghazal');
  assert.match(h.params.text, /<\/blockquote>\n💡 <b>Interpretation<\/b> \(in Persian\):\n‏یکی از امیدبخش‌ترین فال‌ها/);
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(h))), ['fn:f:hafez', 'https://ganjoor.net/hafez/ghazal/sh255']);
  assert.equal(inIota(await imsg(P9.lux, '/hafez 600'))[0], 'Use: /hafez, or /hafez 1–495 for a chosen ghazal');
  assert.equal(inIota(await imsg(P9.lux, 'فال حافظ ۶۰۰')).length, 0, 'a word with a bad number is just chat');
  const again = await gpress(P9.lux, IOTA, 'fn:f:hafez', midOf(h));
  assert.match(toChat(again.calls, IOTA)[0].params.text, /^📜 ⁨Lux⁩, your Hafez reading — ghazal \d+:/, 'the button reads for whoever pressed it');
  const wait = await gpress(P9.lux, IOTA, 'fn:f:hafez', midOf(h));
  assert.ok(wait.alert && /^⏳ Wait 30 s/.test(wait.toast), `the presser's own cooldown, as an alert: ${wait.toast}`);
  assert.equal(toChat(wait.calls, IOTA).length, 0);
  /* tarot: one card as a photo with its meaning; a text when the picture can't be sent; three cards; yes or no */
  const one = await imsg(P9.nia, '/tarot');
  const ph = sent(one, 'sendPhoto')[0];
  assert.ok(ph.result.ok, JSON.stringify(ph.result));
  assert.match(ph.params.photo, /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/thumb\//);
  assert.match(ph.params.caption, /^🃏 ⁨Nia⁩, your card:\n\nCard: <b>[^<]+<\/b> \((upright|reversed)\)\n.+\n\n<i>Rider–Waite–Smith/);
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(ph))), ['fn:f:tarot:1', 'fn:f:tarot:3']);
  mock.state.failNext.set('sendPhoto', { code: 400, description: 'Bad Request: wrong file identifier/HTTP URL specified' });
  const fb = await gpress(P9.ivy, IOTA, 'fn:f:tarot:1', midOf(ph));
  assert.match(toChat(fb.calls, IOTA)[0].params.text, /^🃏 ⁨Ivy⁩, your card:\n\nCard: <b>/, 'the same reading as text');
  const three = await gpress(P9.jay, IOTA, 'fn:f:tarot:3', midOf(ph));
  const t3 = toChat(three.calls, IOTA)[0].params.text;
  assert.match(t3, /^🔮 ⁨Jay⁩, your three cards:\n\n🕰 Past: <b>[^<]+<\/b> \((upright|reversed)\)\n.+\n\n📍 Present: <b>[^<]+<\/b>.*\n.+\n\n🌅 Future: <b>/);
  tick(31);
  const yn = sent(await imsg(P9.nia, '/tarot Will we win the match?'), 'sendPhoto')[0];
  assert.match(yn.params.caption, /^🃏 ⁨Nia⁩ asks: ⁨Will we win the match\?⁩\n\nCard: <b>[^<]+<\/b>[^\n]*\n.+\n\nAnswer: <b>(Yes|No|Maybe)<\/b>/);
  tick(31);
  assert.equal(inIota(await imsg(P9.nia, '/tarot 5'))[0], 'Use: /tarot, /tarot 3, or /tarot Will I pass the exam?');
  /* a reversed card comes upside down: the first time its picture is downloaded, turned and uploaded; then Telegram's file_id */
  const upright = { w: 20, h: 30, data: new Uint8Array(20 * 30 * 4) };
  for (let y = 0; y < 30; y += 1) for (let x = 0; x < 20; x += 1) upright.data.set(y < 10 ? [250, 20, 20, 255] : [20, 20, 250, 255], (y * 20 + x) * 4);
  const cardJpeg = encodeJpeg(upright, 95);
  /* earlier random reversed cards found no network here, so Wikimedia is being skipped for a while: not for this check */
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key LIKE 'net_skip_%'").run();
  const fetched = [];
  stubFetch(async (url, opts) => {
    fetched.push([String(url), opts]);
    return { ok: true, status: 200, body: (async function* chunks() { yield cardJpeg.slice(0, 100); yield cardJpeg.slice(100); })() };
  });
  const realRandom = Math.random;
  Math.random = () => 0.1; /* card 7 (the Chariot), reversed */
  try {
    tick(31);
    const rev = sent(await imsg(P9.nia, '/tarot'), 'sendPhoto')[0];
    assert.ok(rev.result.ok, JSON.stringify(rev.result));
    assert.match(rev.params.caption, /\(reversed\)/);
    assert.equal(rev.params.photo.filename, 'tarot-7-reversed.jpg', 'uploaded, not sent by URL');
    const turned = decodeImage(new Uint8Array(rev.params.photo.bytes));
    const px = (y) => turned.data[(y * turned.w + 10) * 4 + 2];
    assert.ok(px(2) > 150 && px(27) < 100, 'blue at the top now, red at the bottom: upside down');
    assert.equal(fetched.length, 1);
    assert.match(fetched[0][0], /^https:\/\/upload\.wikimedia\.org\/.+RWS_Tarot_07_Chariot/);
    assert.match(fetched[0][1].headers['User-Agent'], /AegisBot/);
    const cached = JSON.parse(row("SELECT value FROM aegis_kv WHERE key = 'tarot_rev'").value);
    assert.equal(cached['7'], rev.result.result.photo.at(-1).file_id, 'the largest size is kept');
    tick(31);
    const again = sent(await imsg(P9.nia, '/tarot'), 'sendPhoto')[0];
    assert.equal(again.params.photo, cached['7'], 'the second time: the file_id, nothing downloaded');
    assert.equal(fetched.length, 1);
    /* the picture can't be had: the upright one with the «reversed» label, as before */
    rawDatabase().prepare("DELETE FROM aegis_kv WHERE key = 'tarot_rev'").run();
    stubFetch(async () => ({ ok: false, status: 503, body: null }));
    tick(31);
    const plain = sent(await imsg(P9.nia, '/tarot'), 'sendPhoto')[0];
    assert.match(plain.params.photo, /^https:\/\/upload\.wikimedia\.org\//);
    assert.match(plain.params.caption, /\(reversed\)/);
  } finally {
    Math.random = realRandom;
    stubFetch(null);
    rawDatabase().prepare("DELETE FROM aegis_kv WHERE key = 'tarot_rev'").run();
  }
  /* horoscope: sign buttons, the same reading for a sign all day, birth dates, a saved birthday */
  const pick = toChat(await imsg(P9.kit, '/horoscope'), IOTA)[0];
  assert.match(pick.params.text, /^✨ Choose your sign/);
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(pick))), [...Array(12).keys()].map((i) => `fn:f:horo:${i}`));
  tick(31);
  const leo = toChat((await gpress(P9.kit, IOTA, 'fn:f:horo:4', midOf(pick))).calls, IOTA)[0];
  assert.match(leo.params.text, /^♌ <b>Leo<\/b> · July 23 – August 22\nElement: 🔥 Fire\n\n❤️ <b>Love<\/b> [★☆]{5} — .+\n💼 <b>Work and money<\/b> [★☆]{5} — .+\n🌿 <b>Health<\/b> [★☆]{5} — .+\n💡 <b>Advice:<\/b> .+\n🎨 Lucky colour: .+ · 🔢 Lucky number: \d+\n\n<i>/);
  assert.equal(toChat(await imsg(P9.lux, '/horoscope Leo'), IOTA)[0].params.text, leo.params.text, 'the same for everyone of the sign today');
  tick(31);
  assert.match(inIota(await imsg(P9.lux, '/horo 21.03'))[0], /^♈ <b>Aries<\/b>/);
  tick(31);
  assert.match(inIota(await imsg(P9.lux, 'horoscope مهر'))[0], /^♎ <b>Libra<\/b>/, 'a Persian month name');
  tick(31);
  assert.equal(inIota(await imsg(P9.lux, '/horoscope banana'))[0], 'Use: /horoscope Leo, or /horoscope 21.03 (your birth date)');
  await imsg(P9.jay, '/birthday 11-25');
  tick(31);
  assert.match(inIota(await imsg(P9.jay, '/horoscope'))[0], /^♐ <b>Sagittarius<\/b>/, 'from the saved birthday');
  const signs = await gpress(P9.ivy, IOTA, 'fn:f:horo:p', midOf(leo));
  const mk = signs.calls.find((c) => c.method === 'editMessageReplyMarkup');
  assert.ok(mk && mk.result.ok, 'the sign buttons replace the button');
  assert.equal(mk.params.reply_markup.inline_keyboard.flat().length, 12);
  /* name numbers */
  assert.equal(inIota(await imsg(P9.ivy, '/abjad Kimia'))[0], '🧮 The number of «⁨Kimia⁩»\nPythagorean letter values, total: 25\nNumber: <b>7</b> — The seeker\n'
    + 'Thoughtful, intuitive and wise: you look for the truth beneath the surface.\n\n<i>Numerology is a tradition, not a science — for fun.</i>');
  tick(31);
  assert.match(inIota(await imsg(P9.kit, '/numerology'))[0], /^🧮 The number of «⁨Kit⁩»\nPythagorean letter values, total: 13\nNumber: <b>4<\/b> — The builder/, 'no name: your own');
  tick(31);
  assert.match(inIota(await imsg(P9.kit, '/abjad علی'))[0], /Abjad letter values, total: 110\nNumber: <b>2<\/b> — The peacemaker/);
  tick(31);
  assert.match(inIota(await imsg(P9.kit, '/abjad 李'))[0], /^I can count Persian\/Arabic, Latin and Cyrillic letters only/);
  /* coffee */
  const cof = inIota(await imsg(P9.nia, '/coffee'))[0];
  assert.match(cof, /^☕ ⁨Nia⁩, in your cup I see:\n\n.+ <b>[^<]+<\/b> — .+\n.+ <b>[^<]+<\/b> — .+\n.+ <b>[^<]+<\/b> — .+\n\n<i>A symbolic reading: the signs are drawn at random\. For fun only\.<\/i>$/);
  /* fonts: one message — the combinations first, a button per page; only the one who asked turns pages */
  const f = toChat(await imsg(P9.lux, '/font Hello'), IOTA);
  assert.equal(f.length, 1, 'one message');
  assert.ok(f[0].result.ok, JSON.stringify(f[0].result));
  const fm = midOf(f[0]);
  assert.match(f[0].params.text, /^🔠 Fonts for «⁨Hello⁩»\n✨ <b>Beautiful combinations<\/b>/);
  for (const x of ['꧁༺ 𝓗𝓮𝓵𝓵𝓸 ༻꧂', '★彡 𝙃𝙚𝙡𝙡𝙤 彡★', '➶ 𝐇̲𝐞̲𝐥̲𝐥̲𝐨̲']) assert.ok(f[0].params.text.includes(`<code>${x}</code>`), x);
  assert.deepEqual(dataOf(mock.get(IOTA, fm)), ['fn:t:combo', 'fn:t:mix', 'fn:t:tg', 'fn:t:uni', 'fn:t:look', 'fn:t:mark', 'fn:t:frame', 'fn:t:extra']);
  const page = async (u, data, mid = fm) => gpress(u, IOTA, data, mid);
  const shown = (r) => {
    assert.equal(r.toast, '');
    const e = edits(r.calls)[0];
    assert.ok(e && e.result.ok, JSON.stringify(e && e.result));
    return e.params.text;
  };
  const tgp = shown(await page(P9.lux, 'fn:t:tg'));
  for (const x of ['<b>Hello</b>', '<i>Hello</i>', '<u>Hello</u>', '<s>Hello</s>', '<tg-spoiler>Hello</tg-spoiler>', '<code>Hello</code>', '<pre>Hello</pre>',
    '<blockquote>Hello</blockquote>', '<u>ℋℯ𝓁𝓁ℴ</u>', '<tg-spoiler>ℍ𝕖𝕝𝕝𝕠</tg-spoiler>']) assert.ok(tgp.includes(x), x);
  assert.ok(dataOf(mock.get(IOTA, fm)).includes('fn:t:tg'));
  const uni = shown(await page(P9.lux, 'fn:t:uni'));
  for (const x of ['𝐇𝐞𝐥𝐥𝐨', 'ℍ𝕖𝕝𝕝𝕠', 'ℌ𝔢𝔩𝔩𝔬', 'ʜᴇʟʟᴏ', 'ollǝH', 'Ⓗⓔⓛⓛⓞ', '🇭 🇪 🇱 🇱 🇴']) assert.ok(uni.includes(`<code>${x}</code>`), x);
  assert.ok(shown(await page(P9.lux, 'fn:t:look')).includes('<code>卄乇ㄥㄥㄖ</code>'));
  assert.ok(shown(await page(P9.lux, 'fn:t:mark')).includes('<code>H⃝e⃝l⃝l⃝o⃝</code>'));
  assert.ok(shown(await page(P9.lux, 'fn:t:frame')).includes('<code>꧁ Hello ꧂</code>'));
  const special = shown(await page(P9.lux, 'fn:t:extra'));
  assert.match(special, /^🔠 Fonts for «\u2068Hello\u2069»\n🎨 <b>Special<\/b>/);
  for (const x of ['<blockquote expandable>Hello</blockquote>', '<pre><code class="language-python">Hello</code></pre>', '<code>Ḧéĺĺő</code>', '<code>⠓⠑⠇⠇⠕</code>',
    '<code>ዘቿረረዐ</code>', '<code>꒰ Ḧéĺĺő ꒱</code>', '<b>〰️ Glitch and more marks</b>']) assert.ok(special.includes(x), x);
  const other = await page(P9.kit, 'fn:t:tg');
  assert.ok(other.alert && /someone else/.test(other.toast), `only the asker turns pages: ${other.toast}`);
  assert.equal(edits(other.calls).length, 0);
  tick(11);
  const long = toChat(await imsg(P9.lux, `/font ${'W'.repeat(40)}`), IOTA)[0];
  const lm = midOf(long);
  assert.ok(dataOf(mock.get(IOTA, lm)).includes('fn:t:combo:1'), 'a long page has ◀ ▶');
  const part2 = shown(await page(P9.lux, 'fn:t:combo:1', lm));
  assert.notEqual(part2, long.params.text);
  assert.ok(part2.length < 4096 && long.params.text.length < 4096);
  tick(11);
  assert.equal(inIota(await imsg(P9.lux, `/font ${'x'.repeat(41)}`))[0], 'Send at most 40 characters, e.g. /font Hello');
  tick(11);
  const fr = toChat(await imsg(P9.lux, '/font', iReply(P9.kit, 1, 'Nice & <b>')), IOTA)[0];
  assert.ok(fr.params.text.startsWith('🔠 Fonts for «⁨Nice &amp; &lt;b&gt;⁩»'), 'the replied text, escaped');
  assert.ok(shown(await page(P9.lux, 'fn:t:tg', midOf(fr))).includes('<b>Nice &amp; &lt;b&gt;</b>'), 'read back from the message and escaped again');
  assert.equal(inIota(await imsg(P9.lux, 'font')).length, 0, 'the word alone with nothing to style is just chat');
  /* off in the panel: the command is ignored and its button does nothing */
  iSet('fx_coffee', '0,a,60,5,0');
  tick(61);
  assert.equal(inIota(await imsg(P9.nia, '/coffee')).length, 0);
  assert.ok(!dataOf(mock.get(IOTA, midOf(toChat(await imsg(P9.ivy, '/fal'), IOTA)[0]))).includes('fn:f:coffee'), 'the menu leaves it out');
  iSet('fx_coffee', '1,a,60,5,0');
  /* Persian, in private: every line right to left */
  const zari = { id: 800000499, is_bot: false, first_name: 'زری', language_code: 'fa' };
  faUsers.add(zari.id);
  await onboard(zari, 'fa');
  const zm = lastSentTo(await dm(zari, 'فال'), zari.id);
  assert.match(zm.params.text, /^‏🔮 <b>فال و طالع<\/b>/);
  assert.match(lastSentTo(await dm(zari, 'فال حافظ'), zari.id).params.text, /^‏📜 ⁨زری⁩، فال حافظ تو — غزل [۰-۹]+:\n‏<blockquote expandable>/);
  assert.match(lastSentTo(await dm(zari, 'طالع مهر'), zari.id).params.text, /^‏♎ <b>میزان<\/b> · متولدین مهر\n‏عنصر: 💨 باد/);
  assert.match(lastSentTo(await dm(zari, 'فال اسم علی'), zari.id).params.text, /جمع به حساب ابجد: ۱۱۰\n‏عدد: <b>۲<\/b> — صلح‌جو/);
  const zf = lastSentTo(await dm(zari, 'فونت سلام دوست'), zari.id);
  assert.match(zf.params.text, /^\u200F🔠 فونت‌های «\u2068سلام دوست\u2069»\n\u200F✨ <b>ترکیب‌های زیبا<\/b>/);
  assert.ok(zf.params.text.includes('<code>꧁ سـَِـلـَِـام دوسـَِـت ꧂</code>'), 'Persian combinations first');
  assert.deepEqual(dataOf(mock.get(zari.id, midOf(zf))), ['fn:t:combo', 'fn:t:tg', 'fn:t:fa', 'fn:t:frame', 'fn:t:extra']);
  const zfa = edits((await press(zari, 'fn:t:fa', midOf(zf))).calls)[0].params.text;
  for (const x of ['سـلـام دوسـت', 'سـ♡ـلـ♡ـام دوسـ♡ـت', 'سَِلَِاَِمَِ دَِوَِسَِتَِ', 'س\u200Cل\u200Cا\u200Cم د\u200Cو\u200Cس\u200Cت']) assert.ok(zfa.includes(`<code>${x}</code>`), x);
  assert.ok(zfa.includes('فونت‌های یونیکد فقط برای حروف لاتین'), 'says why there are no Unicode fonts');
  assert.ok(edits((await press(zari, 'fn:t:tg', midOf(zf))).calls)[0].params.text.includes('<b>سلام دوست</b>'), 'Telegram styles for Persian');
  const zx = edits((await press(zari, 'fn:t:extra', midOf(zf))).calls)[0].params.text;
  for (const x of ['<blockquote expandable>سلام دوست</blockquote>', '<code>سـ◈ـلـ◈ـام دوسـ◈ـت</code>', '<code>꒰ سَ\u200Cلَ\u200Cاَ\u200Cمَ دَ\u200Cوَ\u200Cسَ\u200Cتَ ꒱</code>']) {
    assert.ok(zx.includes(x), x);
  }
  assert.match(lastSentTo(await dm(zari, 'فال تاروت ۳'), zari.id).params.text, /^‏🔮 ⁨زری⁩، سه کارت تو:\n\n‏🕰 گذشته: <b>/);
  const zc = await press(zari, 'fn:f:coffee', midOf(zm));
  assert.match(lastSentTo(zc.calls, zari.id).params.text, /^‏☕ ⁨زری⁩، در فنجانت می‌بینم:/);
});

await scenario('🕰 symbolic hours and 🔢 number meanings — the time now, a time sent, the six lists, any number; Persian in private', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const now = toChat(await imsg(P9.kit, '/clock'), IOTA)[0];
  assert.ok(now.result.ok, JSON.stringify(now.result));
  assert.match(now.params.text, /^🕰 The time now: <b>\d\d:\d\d<\/b>\n/);
  assert.ok(now.params.text.includes('<b>Kinds of symbolic hours and numbers:</b>\n🪞 Mirror hours — 01:01, 11:11, 22:22'));
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(now))), ['fn:f:mirror', 'fn:f:reversed', 'fn:f:triple', 'fn:f:angel', 'fn:f:sequence', 'fn:f:repeat', 'fn:f:number']);
  const at = async (u, text) => inIota(await imsg(u, text))[0];
  assert.match(await at(P9.lux, '/clock 11:11'), /^🕰 <b>11:11<\/b>\n🪞 This is a <b>mirror hour<\/b>\.\n💬 Spiritual awakening, wishes and synchronicity\n/);
  assert.match(await at(P9.nia, '/clock 12:21'), /🔁 This is a <b>reversed hour<\/b>\.\n💬 Back to yourself; look at the past to build a better future\./);
  assert.match(await at(P9.ivy, '/clock 03:33'), /🔱 This is a <b>triple hour<\/b>\.\n💬 Support and guidance are with you; show your creativity\./, 'a triple hour reads as its angel number');
  assert.match(await at(P9.jay, 'symbolic hour 14:32'), /^🕰 <b>14:32<\/b>\nThis time is not one of the symbolic hours\./);
  tick(11);
  assert.equal(await at(P9.kit, '/clock 25:00'), 'Use: /clock, or /clock 12:21');
  const mirror = await gpress(P9.lux, IOTA, 'fn:f:mirror', midOf(now));
  const ml = toChat(mirror.calls, IOTA)[0].params.text;
  assert.match(ml, /^🪞 <b>The 24 mirror hours<\/b>\n\n00:00 — A new start, the end of a cycle\n01:01 — A fresh start, independence\n/);
  assert.ok(ml.includes('22:22 — Balance, building the future and wishes coming true\n23:23 — Communication, honesty and decisions'));
  assert.equal(ml.split('\n').filter((l) => /^\d\d:\d\d — /.test(l)).length, 24);
  const triple = toChat((await gpress(P9.nia, IOTA, 'fn:f:triple', midOf(now))).calls, IOTA)[0].params.text;
  assert.ok(triple.includes('03:33 · 13:33 · 23:33 — Support and guidance are with you'), 'triple hours grouped by their digit');
  const angel = toChat((await gpress(P9.ivy, IOTA, 'fn:f:angel', midOf(now))).calls, IOTA)[0].params.text;
  assert.ok(angel.includes('777 — Good luck and spiritual growth') && angel.includes('1212 — Step out of your comfort zone'));
  assert.ok(toChat((await gpress(P9.jay, IOTA, 'fn:f:sequence', midOf(now))).calls, IOTA)[0].params.text.includes('12321 — Peak and return'));
  assert.ok(toChat((await gpress(P9.kit, IOTA, 'fn:f:repeat', midOf(now))).calls, IOTA)[0].params.text.includes('8888 — Endless abundance; rewards multiply.'));
  assert.ok(toChat((await gpress(P9.lux, IOTA, 'fn:f:reversed', midOf(now))).calls, IOTA)[0].params.text.includes('15:51 — Freedom and feeling'));
  /* numbers */
  tick(11);
  assert.match(await at(P9.kit, '/number 777'), /^🔢 The number <b>777<\/b>\nKind: repeating.+angel number\n💬 Good luck and spiritual growth; you have chosen well\.\nSum of the digits 21 → root <b>3<\/b> — The creator/);
  tick(11);
  assert.match(await at(P9.kit, '/number 2468'), /^🔢 The number <b>2468<\/b>\nIts digits:\n• 2 — cooperation, love and balance\n• 4 — stability, order and effort\n• 6 — family.+\n• 8 — power.+\nSum of the digits 20 → root <b>2<\/b> — The peacemaker/);
  tick(11);
  const list = await at(P9.kit, '/number');
  assert.match(list, /^🔢 <b>Repeating numbers from 00 to 9999<\/b>\n\n<b>Two digits<\/b>\n00 — Endless possibility and starting from zero\./);
  for (const x of ['99 — The end of a cycle and generosity.', '<b>Three digits (angel numbers)</b>', '000 — A fresh start', '<b>Four digits</b>', '9999 — A great ending']) assert.ok(list.includes(x), x);
  tick(11);
  assert.match(await at(P9.kit, '/num 11:11'), /^🔢 The number <b>1111<\/b>\nKind: repeating\n💬 Synchronicity and a gateway for wishes/, 'a time works as a number');
  tick(11);
  assert.equal(await at(P9.kit, '/number 1234567'), 'Use: /number, or /number 1234 (up to six digits)');
  assert.equal(inIota(await imsg(P9.ivy, 'angel numbers please')).length, 0, 'words with bad arguments are just chat');
  /* /fun lists the category with its menu */
  tick(61);
  const funl = await at(P9.ivy, '/fun');
  assert.ok(funl.includes('🕰 Symbolic hours — /clock (7)') && funl.includes('🔢 Number meanings — /number (1)') && funl.includes('🔮 Fortune telling — /fal (25)'), funl);
  /* Persian, in private */
  const bahar = { id: 800000498, is_bot: false, first_name: 'بهار', language_code: 'fa' };
  faUsers.add(bahar.id);
  await onboard(bahar, 'fa');
  const b1 = lastSentTo(await dm(bahar, 'ساعت ۱۱:۱۱'), bahar.id).params.text;
  assert.match(b1, /^\u200F🕰 ساعت <b>۱۱:۱۱<\/b>\n\u200F🪞 این یک <b>ساعت جفت<\/b> است\.\n\u200F💬 بیداری معنوی، آرزو و هم‌زمانی/);
  const b2 = lastSentTo(await dm(bahar, 'ساعت جفت'), bahar.id).params.text;
  assert.ok(b2.includes('\u200F۰۰:۰۰ — شروع دوباره، پایان یک چرخه') && b2.includes('\u200F۲۲:۲۲ — تعادل، ساختن آینده و تحقق آرزوها'));
  const b3 = lastSentTo(await dm(bahar, 'معنی عدد ۸۸۸۸'), bahar.id).params.text;
  assert.match(b3, /^\u200F🔢 عدد <b>۸۸۸۸<\/b>\n\u200Fنوع: تکراری\n\u200F💬 فراوانی بی‌پایان؛ پاداش‌ها چندبرابر می‌شوند\./);
  assert.ok(lastSentTo(await dm(bahar, 'ساعت معکوس'), bahar.id).params.text.includes('\u200F۱۲:۲۱ — بازگشت به خود'));
});

await scenario('🗓 birth readings — birth month (sign, buttons, saved birthday), Chinese zodiac, life path number, weekday of birth; Persian in private', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const at = async (u, text) => inIota(await imsg(u, text))[0];
  const libra = toChat(await imsg(P9.kit, '/birthmonth Libra'), IOTA)[0];
  assert.match(libra.params.text, /^🗓 <b>Born under Libra<\/b> ♎ · September 23 – October 22\n\n✨ <b>Character:<\/b> Charming, fair and diplomatic; seeks harmony, beauty and balance\.\n❤️ <b>Love:<\/b> .+\n💼 <b>Work:<\/b> .+\n👍 <b>Strengths:<\/b> fairness, charm, tact, a sense of beauty\n⚠️ <b>Weak spots:<\/b> .+\n🍀 Colour: pink · Stone: opal · Day: Friday · Number: 6\n\n<i>/);
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(libra))), ['fn:f:birthmonth:p']);
  const pick = toChat(await imsg(P9.lux, '/birthmonth'), IOTA)[0];
  assert.match(pick.params.text, /^🗓 Choose your birth month/);
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(pick))), [...Array(12).keys()].map((i) => `fn:f:birthmonth:${i}`));
  const aries = toChat((await gpress(P9.lux, IOTA, 'fn:f:birthmonth:0', midOf(pick))).calls, IOTA)[0].params.text;
  assert.match(aries, /^🗓 <b>Born under Aries<\/b> ♈ · March 21 – April 19\n/);
  assert.match(await at(P9.jay, '/birthmonth'), /^🗓 <b>Born under Sagittarius<\/b> ♐/, 'from the birthday saved in the group (25 November)');
  /* Chinese zodiac */
  const cz0 = await at(P9.nia, '/chinese');
  assert.match(cz0, /^\S+ The Chinese year \d{4} is the year of the \w+ \w+\.\n\nSend your birth year or date: \/chinese 1991/);
  tick(31);
  const cz = await at(P9.nia, '/chinese 1991');
  assert.match(cz, /^🐐 <b>Metal Goat<\/b> \(yin\) — Chinese year 1991\n🌿 Metal brings determination, strength and discipline\.\n\n✨ <b>Character:<\/b> Kind, artistic and gentle/);
  assert.ok(cz.includes('🍀 Lucky numbers: 2, 7 · Colours: brown, red, purple') && cz.includes('🤝 Best matches: Rabbit, Pig'), cz);
  assert.match(cz, /📅 \d{4}, the year of the \w+: .+\n\nThe Chinese year begins at the lunar new year — in 1991 on February 15\. Born before that day\? Then you belong to the year before/);
  tick(31);
  assert.ok(!(await at(P9.nia, '/chinese 15.10.1991')).includes('lunar new year'), 'a full date needs no warning');
  tick(31);
  assert.match(await at(P9.nia, '/chinese 10.2.1991'), /^🐎 <b>Metal Horse<\/b>/, 'born before the lunar new year (15 February 1991): the horse of 1990');
  tick(31);
  assert.equal(await at(P9.nia, '/chinese 3000'), 'Use: /chinese 1991 or /chinese 15.10.1991');
  /* life path and weekday */
  assert.match(await at(P9.ivy, '/lifepath 1990-11-08'), /^🧭 <b>Life path number<\/b> — 1990\/11\/8\nEvery digit of the date added up: 29 ← 11\n\n<b>11<\/b> — The intuitive \(a master number\)\nA master path/);
  tick(31);
  assert.equal(await at(P9.ivy, '/lifepath 31.02.1990'), 'Use: /lifepath 15.10.1991 (your birth date)');
  assert.match(await at(P9.ivy, '/weekday 07.10.1991'), /^📆 <b>Born on a Monday<\/b> — 1991\/10\/7\n\nBorn on the Moon's day: sensitive, caring and intuitive/);
  /* Persian, in private */
  const sara = { id: 800000497, is_bot: false, first_name: 'سارا', language_code: 'fa' };
  faUsers.add(sara.id);
  await onboard(sara, 'fa');
  const pm = async (text) => lastSentTo(await dm(sara, text), sara.id).params.text;
  assert.match(await pm('متولد مهر'), /^‏🗓 <b>متولدین مهر<\/b> — میزان ♎\n\n‏✨ <b>شخصیت:<\/b> جذاب، منصف و اهل مدارا؛ در پی هماهنگی، زیبایی و تعادل\.\n/);
  assert.ok((await pm('فال ماه تولد')).includes('ماه تولدت را انتخاب کن'), 'no saved birthday in private: the month buttons');
  const czf = await pm('طالع چینی ۱۳۷۰');
  assert.match(czf, /^‏🐐 <b>بز فلز<\/b> \(یین\) — سال چینی ۱۹۹۱\n/);
  assert.ok(czf.includes('در سال ۱۳۷۰ روز ۱۵ بهمن'), 'a Persian year alone: the day the next Chinese year began (4 February 1992)');
  assert.match(await pm('عدد سرنوشت ۱۳۷۰/۷/۱۵'), /^‏🧭 <b>عدد سرنوشت<\/b> — ۱۳۷۰\/۷\/۱۵\n‏جمع همهٔ رقم‌های تاریخ تولد \(میلادی\): ۲۸ ← ۱۰ ← ۱\n\n‏<b>۱<\/b> — رهبر/);
  assert.match(await pm('فال روز تولد ۱۳۷۰/۷/۱۵'), /^‏📆 <b>متولد روز دوشنبه<\/b> — ۱۳۷۰\/۷\/۱۵/);
});

await scenario('♠️ drawn readings — playing cards, runes, the I Ching with changing lines, dice, Lenormand; buttons; Persian in private', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const cards = toChat(await imsg(P9.kit, '/cards'), IOTA)[0];
  assert.match(cards.params.text, /^♠️ ⁨Kit⁩, your three cards:\n\n🕰 Past: <b>\w+ of \w+<\/b> (A|\d+|J|Q|K)(♥️|♦️|♣️|♠️)\n.+\n\n📍 Present: <b>.+\n.+\n\n🌅 Future: <b>.+\n.+\n\n<i>Fortune telling with playing cards/);
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(cards))), ['fn:f:cards:1', 'fn:f:cards:3']);
  const one = toChat((await gpress(P9.lux, IOTA, 'fn:f:cards:1', midOf(cards))).calls, IOTA)[0].params.text;
  assert.match(one, /^♠️ ⁨Lux⁩, your card:\n\n<b>\w+ of \w+<\/b> \S+\n.+\n\n<i>/);
  const runes = await inIota(await imsg(P9.nia, '/runes 3'))[0];
  assert.match(runes, /^🪨 ⁨Nia⁩, your three runes:\n\n🕰 Past: <b>\S \w+<\/b> — [\w ]+ \((upright|reversed)\)\n.+/);
  assert.equal((runes.match(/\((upright|reversed)\)/g) || []).length, 3);
  const ic = inIota(await imsg(P9.ivy, '/iching Will the plan work?'))[0];
  assert.match(ic, /^☯️ ⁨Ivy⁩ asks: ⁨Will the plan work\?⁩\n\n<b>\S \d+\. [^<]+<\/b>\n(<code>━━━[━ ]━━━( ○| ×)?<\/code>\n){6}.+\n\n(🔄 Changing lines [\d, ]+ → <b>\S \d+\. [^<]+<\/b>\n.+|No changing lines: the answer stands as it is\.)\n\n<i>Cast with three coins/);
  assert.equal(inIota(await imsg(P9.ivy, 'i ching tell me')).length, 0, 'the word with a question is just chat — the question needs /iching');
  const tas = inIota(await imsg(P9.jay, 'dice fortune'))[0];
  const m = /^⚄ ⁨Jay⁩, the dice: ([⚀-⚅]) ([⚀-⚅]) ([⚀-⚅]) = (\d+)\n\n<b>[^<]+<\/b> — .+/.exec(tas);
  assert.ok(m, tas);
  assert.equal([m[1], m[2], m[3]].reduce((sum, f) => sum + '⚀⚁⚂⚃⚄⚅'.indexOf(f) + 1, 0), Number(m[4]), 'the sum of the faces shown');
  const len = toChat(await imsg(P9.kit, '/lenormand'), IOTA)[0];
  assert.match(len.params.text, /^🌹 ⁨Kit⁩, your three Lenormand cards:\n\n🕰 Past: \S+ <b>\d+\. [^<]+<\/b>\n.+\n\n📍 Present: .+\n.+\n\n🌅 Future: .+\n.+\n\n✨ Read together: [^→]+ → [^→]+ → [^\n]+\n\n<i>The 36 cards/);
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(len))), ['fn:f:lenormand:1', 'fn:f:lenormand:3']);
  tick(31);
  assert.equal(inIota(await imsg(P9.kit, '/cards 2'))[0], 'Use: /cards or /cards 1');
  /* Persian, in private */
  const nima = { id: 800000496, is_bot: false, first_name: 'نیما', language_code: 'fa' };
  faUsers.add(nima.id);
  await onboard(nima, 'fa');
  const pm = async (text) => lastSentTo(await dm(nima, text), nima.id).params.text;
  assert.match(await pm('فال ورق'), /^‏♠️ ⁨نیما⁩، سه کارت تو:\n\n‏🕰 گذشته: <b>(آس|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده|سرباز|بی‌بی|شاه) (دل|خشت|گشنیز|پیک)<\/b> /);
  assert.match(await pm('فال رون'), /^‏🪨 ⁨نیما⁩، رون تو:\n\n‏<b>\S [^<]+<\/b> — \S+ \((صاف|وارونه)\)/);
  assert.match(await pm('ای چینگ'), /^‏☯️ ⁨نیما⁩، پاسخ ای‌چینگ:\n\n‏<b>\S [۰-۹]+\. [^<]+<\/b>\n‏<code>/);
  assert.match(await pm('فال تاس'), /^‏⚄ ⁨نیما⁩، تاس‌ها: [⚀-⚅] [⚀-⚅] [⚀-⚅] = [۰-۹]+\n\n‏<b>/);
  assert.match(await pm('فال لنورماند ۱'), /^‏🌹 ⁨نیما⁩، کارت لنورماند تو:\n\n‏\S+ <b>[۰-۹]+\. /);
});

await scenario('📖 religious readings — istikhara with the Quran (verse, translation fetched or not, Quran.com), prayer beads, the prophets; Persian in private', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const asked = [];
  stubFetch(async (url) => {
    asked.push(String(url));
    return { ok: true, status: 200, json: async () => ({ code: 200, data: { text: String(url).includes('fa.makarem') ? 'ترجمهٔ آزمایشی <آیه>' : 'Test translation & more' } }) };
  });
  const q = toChat(await imsg(P9.kit, '/istikhara'), IOTA)[0];
  assert.ok(q.result.ok, JSON.stringify(q.result));
  const m = /^📖 ⁨Kit⁩, istikhara with the Quran — page (\d+):\n\n<b>Surah [^<]+<\/b> \(.+\), verse (\d+)\n‏<blockquote>[^<]+<\/blockquote>\n<b>Translation \(Saheeh International\):<\/b>\nTest translation &amp; more\n\n💡 The traditional way/.exec(q.params.text);
  assert.ok(m, q.params.text);
  assert.equal(Number(m[1]) % 2, 1, 'a right-hand page');
  assert.match(asked[0], /^https:\/\/api\.alquran\.cloud\/v1\/ayah\/\d+:\d+\/en\.sahih$/);
  const ref = /ayah\/(\d+):(\d+)\//.exec(asked[0]);
  assert.equal(ref[2], m[2], 'the verse asked for is the verse shown');
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(q))), [`https://quran.com/${ref[1]}/${ref[2]}`]);
  stubFetch(async () => ({ ok: false, status: 503, json: async () => ({}) }));
  const q2 = inIota(await imsg(P9.lux, '/istikhara'))[0];
  assert.ok(q2.includes("The translation can't be loaded right now") && q2.includes('<blockquote>'), 'the verse still, without a translation');
  const tb = inIota(await imsg(P9.nia, '/tasbih'))[0];
  const b = /^📿 ⁨Nia⁩, istikhara with prayer beads:\n\nBeads: (\d+) — counted two by two, ([12]) left over\.\n(✅ <b>It is good\.<\/b>|⛔ <b>Better not to do it\.<\/b>)\n\n<i>/.exec(tb);
  assert.ok(b, tb);
  assert.equal(Number(b[1]) % 2 === 1, b[2] === '1');
  assert.equal(b[2] === '1', b[3].startsWith('✅'));
  const an = toChat(await imsg(P9.ivy, '/prophets'), IOTA)[0];
  assert.match(an.params.text, /^🌟 ⁨Ivy⁩, the prophets' fortune:\n\n<b>Prophet [^<]+<\/b>\n.+\n\n<i>An old folk custom/);
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(an))), ['fn:f:anbia']);
  /* after its 503 the site is skipped for two minutes (the reading comes at once, without a translation) */
  let tried = 0;
  stubFetch(async () => { tried += 1; return { ok: true, status: 200, json: async () => ({}) }; });
  assert.ok(inIota(await imsg(P9.ivy, '/istikhara'))[0].includes("The translation can't be loaded right now"));
  assert.equal(tried, 0, 'not asked again');
  tick(121);
  /* Persian, in private */
  stubFetch(async (url) => ({ ok: true, status: 200, json: async () => ({ code: 200, data: { text: String(url).includes('fa.makarem') ? 'ترجمهٔ آزمایشی <آیه>' : 'x' } }) }));
  const leila = { id: 800000495, is_bot: false, first_name: 'لیلا', language_code: 'fa' };
  faUsers.add(leila.id);
  await onboard(leila, 'fa');
  const pm = async (text) => lastSentTo(await dm(leila, text), leila.id).params.text;
  const fq = await pm('استخاره');
  assert.match(fq, /^‏📖 ⁨لیلا⁩، استخاره با قرآن — صفحهٔ [۰-۹]+:\n\n‏<b>سورهٔ [^<]+<\/b> \(.+\)، آیهٔ [۰-۹]+\n‏<blockquote>/);
  assert.ok(fq.includes('<b>ترجمهٔ آیت‌الله مکارم شیرازی:</b>\n‏ترجمهٔ آزمایشی &lt;آیه&gt;'), 'the translation, escaped');
  assert.match(await pm('استخاره با تسبیح'), /^‏📿 ⁨لیلا⁩، استخاره با تسبیح:\n\n‏دانه‌ها: [۰-۹]+ — دوتادوتا شمرده شد و [۱۲] دانه ماند\./);
  assert.match(await pm('فال انبیا'), /^‏🌟 ⁨لیلا⁩، فال انبیا:\n\n‏<b>حضرت [^<]+<\/b>/);
  stubFetch(null);
});

await scenario('🍷 poetry readings — a quatrain of Khayyam and a dobeyti of Baba Taher with their interpretations, chosen or random, buttons, Ganjoor; Persian in private', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const k = toChat(await imsg(P9.kit, '/khayyam 30'), IOTA)[0];
  assert.ok(k.result.ok, JSON.stringify(k.result));
  assert.match(k.params.text, /^🍷 ⁨Kit⁩, your Khayyam reading — quatrain 30:\n‏<blockquote>‏خاکی که به زیر پای هر نادانی‌ست\n‏کفّ صنمیّ و چهرهٔ جانانی‌ست\n‏هر خشت/);
  assert.match(k.params.text, /<\/blockquote>\n💡 <b>Interpretation<\/b> \(in Persian\):\n‏خاکی که زیر پاست روزی چهره‌ای عزیز بوده/);
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(k))), ['fn:f:khayyam', 'https://ganjoor.net/khayyam/robaee/sh30']);
  assert.equal(inIota(await imsg(P9.lux, '/khayyam 179'))[0], 'Use: /khayyam, or /khayyam 1–178 for a chosen quatrain');
  const b = toChat(await imsg(P9.nia, '/babataher 249'), IOTA)[0];
  assert.match(b.params.text, /^🏔 ⁨Nia⁩, your Baba Taher reading — dobeyti 249:\n‏<blockquote>‏درخت غم به جانم کرده ریشه\n/);
  assert.ok(b.params.text.includes('اجل سنگست و آدم مثل شیشه') && b.params.text.includes('قدر دوستانت را بدان'), 'the dobeyti and its interpretation');
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(b))), ['fn:f:babataher', 'https://ganjoor.net/babataher/2beytiha/sh249']);
  assert.equal(inIota(await imsg(P9.ivy, '/babataher 0'))[0], 'Use: /babataher, or /babataher 1–366 for a chosen dobeyti');
  const again = await gpress(P9.jay, IOTA, 'fn:f:babataher', midOf(b));
  const m = /^🏔 ⁨Jay⁩, your Baba Taher reading — dobeyti (\d+):/.exec(toChat(again.calls, IOTA)[0].params.text);
  assert.ok(m && Number(m[1]) >= 1 && Number(m[1]) <= 366, 'a random dobeyti for whoever pressed');
  const rnd = toChat(await imsg(P9.ivy, '/khayyam for my exam'), IOTA)[0];
  assert.match(rnd.params.text, /^🍷 ⁨Ivy⁩, your Khayyam reading — quatrain \d+:/, 'an intention, then a random quatrain');
  /* Persian, in private: the word commands */
  const roya = { id: 800000494, is_bot: false, first_name: 'رویا', language_code: 'fa' };
  faUsers.add(roya.id);
  await onboard(roya, 'fa');
  const pm = async (text) => lastSentTo(await dm(roya, text), roya.id).params.text;
  assert.match(await pm('فال خیام ۳۰'), /^‏🍷 ⁨رویا⁩، فال خیام تو — رباعی ۳۰:\n‏<blockquote>‏خاکی/);
  assert.match(await pm('فال بابا طاهر'), /^‏🏔 ⁨رویا⁩، فال باباطاهر تو — دوبیتی [۰-۹]+:\n‏<blockquote>‏/);
});

await scenario('🍉 Yalda night — Hafez for the longest night, the jug fortune with a dobeyti of Baba Taher, the days to Yalda; in the /fal menu; Persian in private', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const toY = (lang, tz) => {
    const d = dateOf(Math.floor(Date.now() / 1000), tzOf(tz || 'auto', lang));
    const [, m, dd] = toJalali(d.y, d.m, d.d);
    return fal.toYalda(m, dd);
  };
  const days = toY('en', iVal('tz'));
  const when = days === 0 ? ['🎉 Tonight is Yalda night — happy Yalda!'] : (days > 0 && days <= 40 ? [`🗓 ${days} days until Yalda night.`] : []);
  const y = toChat(await imsg(P9.kit, '/yalda 255'), IOTA)[0];
  assert.ok(y.result.ok, JSON.stringify(y.result));
  const lines = y.params.text.split('\n');
  const w = when.length;
  assert.deepEqual(lines.slice(0, 1 + w), ['🍉 <b>Yalda night fortune</b>', ...when]);
  assert.ok(t('en', 'fallist.yalda_intro').split('\n').map((x) => `<i>${x.replace(/'/g, '&#39;')}</i>`).includes(lines[1 + w].replace(/'/g, '&#39;')), `a line about Yalda: ${lines[1 + w]}`);
  assert.equal(lines[2 + w], '');
  assert.match(lines.slice(3 + w).join('\n'), /^📜 ⁨Kit⁩, your Yalda Hafez — ghazal 255:\n‏<blockquote expandable>‏/);
  assert.ok(y.params.text.includes('کنعان') && y.params.text.includes('💡 <b>Interpretation</b> (in Persian):'), 'the ghazal and its interpretation');
  assert.equal(lines.at(-1), '🍉 May your Yalda be long with joy, warm with company and sweet as a pomegranate.');
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(y))), ['fn:f:yalda', 'fn:f:yalda:k', 'https://ganjoor.net/hafez/ghazal/sh255']);
  /* the jug, for whoever presses */
  const k = toChat((await gpress(P9.lux, IOTA, 'fn:f:yalda:k', midOf(y))).calls, IOTA)[0];
  assert.match(k.params.text, /^🏺 <b>The jug fortune of Yalda night<\/b>\n/);
  assert.ok(k.params.text.includes('<i>An old custom of Yalda night and Chaharshanbe Suri:'));
  assert.match(k.params.text, /🏺 ⁨Lux⁩, your token came out with this dobeyti of Baba Taher \(\d+\):\n‏<blockquote>‏/);
  const kd = dataOf(mock.get(IOTA, midOf(k)));
  assert.deepEqual(kd.slice(0, 2), ['fn:f:yalda:k', 'fn:f:yalda']);
  assert.match(kd[2], /^https:\/\/ganjoor\.net\/babataher\/2beytiha\/sh\d+$/);
  /* a chosen dobeyti; numbers out of range */
  const d = toChat(await imsg(P9.nia, '/kuzeh 249'), IOTA)[0];
  assert.match(d.params.text, /\(249\):\n‏<blockquote>‏درخت غم به جانم کرده ریشه/);
  const usage = 'Use: /yalda, or /yalda 1–495 for a chosen ghazal; /kuzeh for the jug fortune, or /kuzeh 1–366 for a chosen dobeyti';
  assert.equal(inIota(await imsg(P9.ivy, '/yalda 496'))[0], usage);
  assert.equal(inIota(await imsg(P9.ivy, '/kuzeh 367'))[0], usage);
  /* Yalda is also a girl's name: the word alone is chat */
  assert.deepEqual(inIota(await imsg(P9.ivy, 'یلدا')), []);
  /* Persian, in private: the words, the days in Persian digits, every line right to left */
  const shab = { id: 800000481, is_bot: false, first_name: 'شب', language_code: 'fa' };
  faUsers.add(shab.id);
  await onboard(shab, 'fa');
  const fd = toY('fa');
  const fy = lastSentTo(await dm(shab, 'فال شب یلدا'), shab.id).params.text;
  assert.match(fy, /^‏🍉 <b>فال شب یلدا<\/b>\n/);
  if (fd === 0) assert.ok(fy.includes('‏🎉 امشب شب یلداست — یلدایتان مبارک!'));
  else if (fd > 0 && fd <= 40) assert.ok(fy.includes(`‏🗓 ${num('fa', fd)} روز تا شب یلدا مانده.`), fy.slice(0, 200));
  else assert.ok(!fy.includes('🗓'));
  assert.match(fy, /‏📜 ⁨شب⁩، فال یلدایی حافظ تو — غزل [۰-۹]+:\n‏<blockquote expandable>/);
  assert.ok(fy.endsWith('‏🍉 یلدایتان پر از شادی، گرم از جمع عزیزان و شیرین مثل انار.'));
  tick(31);
  const fk = lastSentTo(await dm(shab, 'فال کوزه'), shab.id).params.text;
  assert.match(fk, /^‏🏺 <b>فال کوزهٔ شب یلدا<\/b>\n/);
  assert.match(fk, /‏🏺 ⁨شب⁩، نشانهٔ تو با این دوبیتی باباطاهر بیرون آمد \([۰-۹]+\):\n‏<blockquote>/);
});

await scenario('🗣 /echo («بگو») and who may use each fun group — everyone, special members (chosen by the owner and admins with /special), the owner and admins only', async () => {
  tick(600);
  iSet('fun_rate', '0');
  assert.equal(inIota(await imsg(P9.kit, '/echo hello')).length, 0, '/echo is for the owner and admins by default');
  /* an admin: the command goes, Aegis says the text with its formatting, on its own */
  let id = msgId;
  const e1 = await imsg(Q.abe, '/echo Hello world', { entities: [{ type: 'bot_command', offset: 0, length: 5 }, { type: 'bold', offset: 12, length: 5 }] });
  assert.deepEqual(sent(e1, 'deleteMessage').map((c) => c.params.message_id), [id], 'the command is deleted once');
  const s1 = toChat(e1, IOTA)[0];
  assert.equal(s1.params.text, 'Hello world');
  assert.equal(s1.params.parse_mode, undefined);
  assert.deepEqual(s1.params.entities, [{ type: 'bold', offset: 6, length: 5 }]);
  assert.equal(s1.params.reply_parameters, undefined, 'no reply when the command was not a reply');
  /* a reply: Aegis answers the same message; line breaks kept; the Persian word */
  id = msgId;
  const e2 = await imsg(Q.abe, 'بگو سلام دوستان\nخط دوم', iReply(P9.jay, 55));
  assert.ok(ids(e2).includes(id));
  const s2 = toChat(e2, IOTA)[0];
  assert.equal(s2.params.text, 'سلام دوستان\nخط دوم');
  assert.equal(s2.params.reply_parameters.message_id, 55);
  assert.ok(row("SELECT id FROM aegis_audit WHERE chat_id = ? AND action = 'fun.echo' AND actor_id = ?", IOTA, Q.abe.id), 'the change log says who');
  assert.equal(inIota(await imsg(Q.abe, '/echo')).length, 1, 'no text: how to use it');
  /* for everyone: a member's echo works */
  iSet('fx_echo', '1,a,0,0,0');
  assert.deepEqual(inIota(await imsg(P9.kit, '/echo hi all')), ['hi all']);
  /* the group «Text» for special members only: Kit can't, until an admin marks Kit */
  iSet('fcat_text', 's');
  assert.equal(inIota(await imsg(P9.kit, '/echo hi again')).length, 0);
  assert.equal(inIota(await imsg(P9.kit, '/font abc')).length, 0);
  assert.equal(inIota(await imsg(P9.lux, '/special', iReply(P9.kit))).length, 0, 'a member cannot mark anyone');
  const add = inIota(await imsg(Q.olga, '/special', iReply(P9.kit)))[0];
  assert.equal(add, `🎟 ${n('Kit')} is now a special member and may use the groups set to «special members».`);
  assert.ok(row("SELECT id FROM aegis_list_entries WHERE chat_id = ? AND list = 'fun' AND ekey = ?", IOTA, String(P9.kit.id)));
  assert.deepEqual(inIota(await imsg(P9.kit, '/echo now I can')), ['now I can']);
  assert.match(inIota(await imsg(Q.olga, '/special', iReply(P9.kit)))[0], /was already a special member/);
  assert.match(inIota(await imsg(Q.abe, 'عضو ویژه @lux_p9'))[0], /Lux.* is now a special member/, 'by @username, the Persian words');
  assert.match(inIota(await imsg(Q.olga, '/special'))[0], /^🎟 Reply to a member with \/special/);
  assert.match(inIota(await imsg(Q.olga, '/unspecial', iReply(P9.kit)))[0], /is no longer a special member/);
  assert.equal(inIota(await imsg(P9.kit, '/echo and now?')).length, 0);
  assert.match(inIota(await imsg(Q.olga, '/unspecial', iReply(P9.kit)))[0], /wasn't a special member/);
  /* owner and admins only: special members can't either */
  iSet('fcat_text', 'd');
  assert.equal(inIota(await imsg(P9.lux, '/font abc')).length, 0);
  assert.equal(inIota(await imsg(Q.abe, '/font abc')).length, 1, 'admins always can');
  /* the panel: the group's mode, its button cycles everyone → special → admins; the special list */
  await olga(I('fn:c:text'));
  assert.match(olgaScreen().plain, /👥 Who can use this group: Owner and admins only/);
  assert.ok(dataOf(olgaScreen()).includes(I('L:fun')));
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('🎟 Special members (1)'));
  await olga(I('fn:m:text'));
  assert.equal(iVal('fcat_text'), 'a');
  assert.match(olgaScreen().plain, /Who can use this group: Everyone/);
  await olga(I('fn:m:text'));
  assert.equal(iVal('fcat_text'), 's');
  /* a fortune button pressed by someone the group refuses: an alert */
  iSet('fcat_fal', 'd');
  const h = toChat(await imsg(Q.olga, '/hafez 1'), IOTA)[0];
  const deny = await gpress(P9.kit, IOTA, 'fn:f:hafez', midOf(h));
  assert.ok(deny.alert && deny.toast === 'In this group this command is for the owner and admins only.', deny.toast);
  assert.equal(toChat(deny.calls, IOTA).length, 0);
  assert.ok(inIota(await imsg(P9.kit, '/fun'))[0].includes('🔮 Fortune telling · 🛡 owner and admins only — /fal'), 'the fun list says so');
  iSet('fcat_fal', 'a');
  iSet('fcat_text', 'a');
  iSet('fx_echo', '1,d,10,20,0');
});

await scenario('🎬 films, books and music — famous film lines, public-domain excerpts with translations, film / music / book recommendations by genre, artist, author or language; Persian in private', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const d1 = toChat(await imsg(P9.kit, '/dialogue 1'), IOTA)[0];
  assert.ok(d1.result.ok, JSON.stringify(d1.result));
  assert.equal(d1.params.text, `🎬 ${n('Kit')}, a famous film line:\n<blockquote>I'm gonna make him an offer he can't refuse.</blockquote>\n🗣 <b>Vito Corleone</b> — played by Marlon Brando\n🎞 The Godfather · 1972\n\n<i>A short quotation with its source; translations written for Aegis.</i>`);
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(d1))), ['fn:f:dialogue', 'https://www.imdb.com/find/?q=The%20Godfather%201972']);
  const d64 = inIota(await imsg(P9.lux, '/dialogue 64'))[0];
  assert.ok(d64.includes('<blockquote>یک پایان تلخ بهتر از یک تلخی بی‌پایان است.</blockquote>') && d64.includes('💬 <b>Translation:</b> A bitter ending is better than a bitterness without end.'), d64);
  assert.ok(d64.includes('🗣 <b>Ahmad</b> — played by Shahab Hosseini') && d64.includes('🎞 About Elly (درباره الی) · 2009'), d64);
  assert.equal(inIota(await imsg(P9.lux, '/dialogue 65'))[0], 'Use: /dialogue, or /dialogue 1–64 for a chosen line');
  const e1 = inIota(await imsg(P9.nia, '/bookquote 1'))[0];
  assert.match(e1, /^🔖 ⁨Nia⁩, an excerpt from a book:\n<blockquote>بنی‌آدم اعضای یکدیگرند\nکه در آفرینش ز یک گوهرند\n/);
  assert.ok(e1.includes('💬 <b>Translation:</b> The children of Adam are limbs of one another') && e1.includes('✍️ <b>Saadi</b> — Golestan (The Rose Garden) · 1258'), e1);
  /* recommendations: the menu, a genre list, a pick; only the asker moves through them */
  const m = toChat(await imsg(P9.kit, '/movie'), IOTA)[0];
  assert.match(m.params.text, /^🎞 <b>Film recommendation<\/b> — out of 161 films\./);
  const mm = midOf(m);
  assert.deepEqual(dataOf(mock.get(IOTA, mm)), ['fn:r:m:g', 'fn:r:m:l', 'fn:r:m:p:r']);
  await gpress(P9.kit, IOTA, 'fn:r:m:g', mm);
  assert.match(mock.get(IOTA, mm).text, /^🎭 Choose a genre:/);
  assert.ok(dataOf(mock.get(IOTA, mm)).includes('fn:r:m:p:g1') && kb(mock.get(IOTA, mm)).some((b) => b.text === 'Comedy'));
  await gpress(P9.kit, IOTA, 'fn:r:m:p:g1', mm);
  const pick = mock.get(IOTA, mm).text;
  assert.match(pick, /^🎞 ⁨Kit⁩, a film for you \(Comedy\):\n\n<b>[^<]+<\/b>.* · \d{4}\n🎬 Directed by .+\n🎭 .*Comedy.* · 🌍 \S+/);
  assert.deepEqual(dataOf(mock.get(IOTA, mm)).filter((x) => !x.startsWith('https://')), ['fn:r:m:p:g1', 'fn:r:m']);
  const other = await gpress(P9.lux, IOTA, 'fn:r:m:p:r', mm);
  assert.ok(other.alert && other.toast === 'Someone else opened this list; send the command yourself.', other.toast);
  assert.equal(mock.get(IOTA, mm).text, pick, 'nothing changed');
  /* typed filters: an artist, an author, a language, nothing found */
  const g = inIota(await imsg(P9.ivy, '/music googoosh'))[0];
  assert.match(g, /^🎵 ⁨Ivy⁩, some music for you \(Googoosh\):\n\n<b>[^<]+<\/b> \([^)]+\)\n🎤 Googoosh\n🎭 Pop · 🌍 Persian$/);
  assert.match(inIota(await imsg(P9.jay, '/book tolstoy'))[0], /\(Leo Tolstoy\):\n\n<b>(War and Peace|Anna Karenina|The Death of Ivan Ilyich)<\/b> \((Война и мир|Анна Каренина|Смерть Ивана Ильича)\) · \d{4}\n✍️ By Leo Tolstoy/);
  assert.match(inIota(await imsg(P9.ivy, '/movie french'))[0], /a film for you \(French\):/);
  assert.match(inIota(await imsg(P9.lux, '/movie xyzabc'))[0], /^🎞 <b>Film recommendation<\/b>[^]*🔎 Nothing found for «⁨xyzabc⁩»; choose with the buttons\./);
  const mu = toChat(await imsg(P9.nia, '/music'), IOTA)[0];
  const mum = midOf(mu);
  assert.deepEqual(dataOf(mock.get(IOTA, mum)), ['fn:r:u:g', 'fn:r:u:l', 'fn:r:u:a:0', 'fn:r:u:p:r']);
  await gpress(P9.nia, IOTA, 'fn:r:u:a:0', mum);
  assert.match(mock.get(IOTA, mum).text, /^🎤 Choose an artist or band:/);
  assert.ok(dataOf(mock.get(IOTA, mum)).includes('fn:r:u:a:1'), 'pages of artists');
  assert.equal(kb(mock.get(IOTA, mum))[0].text, 'Googoosh', 'the most listed first');
  /* Persian, in private */
  const roya2 = { id: 800000493, is_bot: false, first_name: 'آوا', language_code: 'fa' };
  faUsers.add(roya2.id);
  await onboard(roya2, 'fa');
  const pm = async (text) => lastSentTo(await dm(roya2, text), roya2.id).params.text;
  assert.match(await pm('پیشنهاد فیلم کمدی'), /^‏🎞 ⁨آوا⁩، فیلمی برای تو \(کمدی\):\n\n‏<b>[^<]+<\/b>/);
  const fd = await pm('دیالوگ ۱');
  assert.ok(fd.includes('💬 <b>ترجمه:</b> یه پیشنهادی بهش می‌دم که نتونه رد کنه.') && fd.includes('🗣 <b>ویتو کورلئونه</b> — با بازی مارلون براندو') && fd.includes('🎞 پدرخوانده (The Godfather) · ۱۹۷۲'), fd);
  const fb = await pm('تیکه کتاب ۱');
  assert.ok(!fb.includes('ترجمه:') && fb.includes('✍️ <b>سعدی</b> — گلستان · ۱۲۵۸'), 'a Persian work: no translation');
  assert.match(await pm('پیشنهاد آهنگ گوگوش'), /🎤 گوگوش\n‏🎭 پاپ · 🌍 فارسی/);
});

await scenario('🌌 more readings and tools — weekly horoscope, message of the universe, love and work readings, daily challenge, coin with two options, turn order, lottery, quick vote, the decision helper, who is more likely, two truths and a lie; Persian in private', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const w = toChat(await imsg(P9.kit, '/weekly libra'), IOTA)[0];
  assert.match(w.params.text, /^♎ <b>Libra<\/b> — this week\n\n🗓 .+\n⭐ Your best day: <b>(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)<\/b>\n💡 .+\n🎨 Lucky colour: .+ · 🔢 number: \d\n\n<i>/);
  assert.equal(inIota(await imsg(P9.lux, '/weekly libra'))[0], w.params.text, 'the same for everyone of the sign all week');
  const pickW = toChat(await imsg(P9.nia, '/weekly'), IOTA)[0];
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(pickW))), [...Array(12).keys()].map((i) => `fn:f:weekly:${i}`));
  const u1 = inIota(await imsg(P9.ivy, '/universe'))[0];
  assert.match(u1, /^🌌 ⁨Ivy⁩, the universe’s message for you today:\n\n<i>.+<\/i>$/);
  tick(61);
  assert.equal(inIota(await imsg(P9.ivy, '/universe'))[0], u1, 'the same all day');
  assert.match(inIota(await imsg(P9.jay, '/lovefal'))[0], /^💘 ⁨Jay⁩, your love reading:\n\n.+\n\n<i>For fun only\.<\/i>$/);
  assert.match(inIota(await imsg(P9.jay, '/jobfal'))[0], /^💼 ⁨Jay⁩, your work reading:/);
  assert.match(inIota(await imsg(P9.kit, '/challenge'))[0], /^🏅 ⁨Kit⁩, today’s challenge:\n\n<b>.+<\/b>/);
  assert.match(inIota(await imsg(P9.lux, '/deepq'))[0], /^💬 A deep question:\n\n<b>.+\?<\/b>$/);
  assert.match(inIota(await imsg(P9.lux, '/dateidea'))[0], /^💑 A date idea:\n\n<b>.+<\/b>$/);
  /* luck and decisions */
  iSet('fx_coin', '1,a,0,0,0');
  assert.match(inIota(await imsg(P9.nia, '/coin tea | coffee'))[0], /^🪙 ⁨Nia⁩ flipped a coin: (heads → <b>⁨tea⁩|tails → <b>⁨coffee⁩)<\/b>$/);
  assert.match(inIota(await imsg(P9.ivy, '/wheel pizza, sushi, kebab'))[0], /pizza|sushi|kebab/, '/wheel spins /choose');
  const o = inIota(await imsg(P9.ivy, '/order Ali, Sara, Reza'))[0];
  assert.match(o, /^🔀 The order:\n1\. ⁨(Ali|Sara|Reza)⁩\n2\. ⁨(Ali|Sara|Reza)⁩\n3\. ⁨(Ali|Sara|Reza)⁩$/);
  assert.equal(new Set(o.match(/Ali|Sara|Reza/g)).size, 3);
  const lot = inIota(await imsg(P9.jay, '/lottery 2 movie tickets'))[0];
  assert.match(lot, /^🎉 Lottery — ⁨movie tickets⁩\nAmong \d+ active members:\n1\. ⁨.+⁩\n2\. ⁨.+⁩$/);
  assert.equal(inIota(await imsg(P9.kit, '/lottery 11'))[0], 'Use: /lottery, or /lottery 3 and what it is for (up to 10 winners)');
  const v = sent(await imsg(P9.lux, '/vote Pizza or burger? | Pizza | Burger'), 'sendPoll')[0];
  assert.equal(v.params.question, 'Pizza or burger?');
  assert.deepEqual(v.params.options.map((x) => x.text), ['Pizza', 'Burger']);
  assert.equal(v.params.is_anonymous, true);
  /* the decision helper: eight questions with buttons, then a suggestion and the case against it */
  const dmsg = toChat(await imsg(P9.nia, '/decide stay | move'), IOTA)[0];
  const dm1 = midOf(dmsg);
  assert.match(dmsg.params.text, /^⚖️ Decision: ⁨stay⁩ or ⁨move⁩\?\n⁨Nia⁩, answer 8 quick questions\.\n\n<b>Question 1 of 8<\/b>\nWhich one fits your values better\?$/);
  assert.deepEqual(dataOf(mock.get(IOTA, dm1)), ['fn:d:a', 'fn:d:b', 'fn:d:e']);
  const nope = await gpress(P9.kit, IOTA, 'fn:d:a', dm1);
  assert.ok(nope.alert && nope.toast === 'Only the one who asked can answer.');
  let ans = '';
  for (const c of 'abbbbbbe') {
    ans += c;
    await gpress(P9.nia, IOTA, `fn:d:${ans}`, dm1);
  }
  const res = mock.get(IOTA, dm1).text;
  assert.match(res, /⚖️ <b>Suggestion: ⁨move⁩<\/b>\n⁨stay⁩: 3 · ⁨move⁩: 11 \(out of 16\)\n🔮 The regret question leaned to ⁨move⁩\.\n\n😈 <b>The case against it:<\/b> before you choose ⁨move⁩, ask yourself what would make ⁨stay⁩ the right choice/);
  assert.deepEqual(dataOf(mock.get(IOTA, dm1)), ['fn:d:abbbbbbe:r7', 'fn:d:abbbbbbe:r30'], 'at the end: only the reminder buttons');
  const notStarted = await gpress(P9.nia, IOTA, 'fn:d:abbbbbbe:r7', dm1);
  assert.ok(notStarted.alert && /Start me in private first/.test(notStarted.toast), 'a reminder needs the private chat');
  /* who is more likely: the two of you, by reply */
  const lk = sent(await imsg(P9.ivy, '/likely', iReply(P9.jay)), 'sendPoll')[0];
  assert.match(lk.params.question, /^Who is more likely to .+\?$/);
  assert.deepEqual(lk.params.options.map((x) => x.text), ['Ivy', 'Jay']);
  assert.equal(lk.params.is_anonymous, false);
  /* two truths and a lie: the command is deleted, the quiz has no star */
  const id = msgId;
  const lie = await imsg(P9.kit, '/lie I can swim | *I have been to Mars | I like tea');
  assert.ok(ids(lie).includes(id), 'the message with the star is deleted');
  const quiz = sent(lie, 'sendPoll')[0];
  assert.equal(quiz.params.type, 'quiz');
  assert.deepEqual(quiz.params.options.map((x) => x.text), ['I can swim', 'I have been to Mars', 'I like tea']);
  assert.equal(quiz.params.correct_option_id, 1);
  assert.match(quiz.params.question, /^🤥 Kit: two truths and a lie/);
  assert.equal(inIota(await imsg(P9.lux, '/lie a | b | c'))[0], 'Use: /lie statement | statement | *the lie (3 or 4 statements, exactly one with *)');
  /* Persian, in private */
  const nava = { id: 800000492, is_bot: false, first_name: 'نوا', language_code: 'fa' };
  faUsers.add(nava.id);
  await onboard(nava, 'fa');
  const pm = async (text) => lastSentTo(await dm(nava, text), nava.id).params.text;
  assert.match(await pm('فال هفتگی میزان'), /^‏♎ <b>میزان<\/b> — این هفته\n\n‏🗓 /);
  assert.match(await pm('پیام کائنات'), /^‏🌌 ⁨نوا⁩، پیام امروز کائنات برای تو:/);
  assert.match(await pm('تعیین نوبت علی، سارا'), /^‏🔀 ترتیب:\n‏۱\. ⁨(علی|سارا)⁩\n‏۲\. /);
  assert.match(await pm('کمک به تصمیم بمانم یا بروم'), /^‏⚖️ تصمیم: ⁨بمانم⁩ یا ⁨بروم⁩؟\n‏⁨نوا⁩، به ۸ سؤال سریع جواب بده\.\n\n‏<b>سؤال ۱ از ۸<\/b>/);
  assert.match(await pm('سؤال عمیق'), /^‏💬 یک سؤال عمیق:/);
});

await scenario('🧠 questionnaires — personality tests and spiritual games with buttons (answers carried in the buttons), results; compatibility of two and «how well do you know me»; Persian in private', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const m = toChat(await imsg(P9.kit, '/ptest'), IOTA)[0];
  assert.match(m.params.text, /^🧠 <b>Personality tests<\/b>/);
  const mid = midOf(m);
  assert.equal(dataOf(mock.get(IOTA, mid)).length, 12);
  assert.ok(dataOf(mock.get(IOTA, mid)).includes('fn:q:type') && !dataOf(mock.get(IOTA, mid)).includes('fn:q:aura'));
  await gpress(P9.kit, IOTA, 'fn:q:type', mid);
  assert.match(mock.get(IOTA, mid).text, /^🧩 <b>16 personality types<\/b> · 1\/12\nAfter a long week you recharge by…$/);
  assert.deepEqual(dataOf(mock.get(IOTA, mid)), ['fn:q:type:0', 'fn:q:type:1']);
  const other = await gpress(P9.lux, IOTA, 'fn:q:type:0', mid);
  assert.ok(other.alert && other.toast === 'Only the one who started this can answer.');
  let ans = '';
  for (const c of '010101010101') {
    ans += c;
    await gpress(P9.kit, IOTA, `fn:q:type:${ans}`, mid);
  }
  const res = mock.get(IOTA, mid).text;
  assert.match(res, /^🧩 <b>16 personality types<\/b> — ⁨Kit⁩, your result:\n\n<b>ENTP<\/b> — The Visionary\n• <b>E<\/b>: gets energy from people and action\n• <b>N<\/b>: /);
  assert.ok(res.endsWith('<i>A self-reflection for fun — not a psychological assessment.</i>'));
  assert.deepEqual(dataOf(mock.get(IOTA, mid)), ['fn:q:type', 'fn:q:m:self']);
  /* a scale test, typed by its code; the spiritual games */
  const es = toChat(await imsg(P9.lux, '/ptest esteem'), IOTA)[0];
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(es))), ['fn:q:esteem:0', 'fn:q:esteem:1', 'fn:q:esteem:2', 'fn:q:esteem:3']);
  await gpress(P9.lux, IOTA, 'fn:q:esteem:33330000', midOf(es));
  assert.match(mock.get(IOTA, midOf(es)).text, /<b>Healthy self-esteem<\/b>/);
  const sp = toChat(await imsg(P9.nia, '/spirit past'), IOTA)[0];
  await gpress(P9.nia, IOTA, 'fn:q:past:01230', midOf(sp));
  assert.match(mock.get(IOTA, midOf(sp)).text, /🌀 In a past life you lived in ancient Persia, at a royal court\. You were a poet and a teacher, known for your endless patience\. The lesson you carried into this life: to love without fear\./);
  assert.match(mock.get(IOTA, midOf(sp)).text, /not a claim about energy, spirits or past lives/);
  assert.equal(inIota(await imsg(P9.nia, '/spirit type'))[0], 'Use: /spirit, then choose with the buttons', 'a personality test is not a spiritual game');
  /* compatibility: Kit answers, Jay joins and answers */
  const mt = toChat(await imsg(P9.kit, '/match'), IOTA)[0];
  const mm = midOf(mt);
  await gpress(P9.kit, IOTA, 'fn:m:01201201', mm);
  assert.match(mock.get(IOTA, mm).text, /^💞 <b>Compatibility<\/b>: ⁨Kit⁩ has answered\./);
  assert.deepEqual(dataOf(mock.get(IOTA, mm)), ['fn:m:01201201:j']);
  const self = await gpress(P9.kit, IOTA, 'fn:m:01201201:j', mm);
  assert.ok(self.alert && self.toast === 'Someone else has to answer this time.');
  await gpress(P9.jay, IOTA, 'fn:m:01201201:j', mm);
  assert.match(mock.get(IOTA, mm).text, /^⁨Jay⁩\n💞 <b>Compatibility<\/b> · 1\/8\nA perfect evening:$/);
  assert.deepEqual(dataOf(mock.get(IOTA, mm))[0], `fn:m:01201201:${P9.jay.id}:0`);
  const steal = await gpress(P9.ivy, IOTA, `fn:m:01201201:${P9.jay.id}:0`, mm);
  assert.ok(steal.alert, 'only the one who joined answers');
  await gpress(P9.jay, IOTA, `fn:m:01201201:${P9.jay.id}:01201222`, mm);
  const mr = mock.get(IOTA, mm).text;
  assert.match(mr, /^💞 ⁨Kit⁩ and ⁨Jay⁩: <b>75% alike<\/b> — Soulmates\n\nYou differ on:\n• Plans or surprises\? plans \/ a mix\n• What matters most in life\? freedom \/ success\n/);
  assert.deepEqual(dataOf(mock.get(IOTA, mm)), ['fn:m:01201201:j'], 'someone else can compare too');
  /* how well do you know me */
  const km = toChat(await imsg(P9.ivy, '/knowme'), IOTA)[0];
  await gpress(P9.ivy, IOTA, 'fn:k:012301', midOf(km));
  assert.match(mock.get(IOTA, midOf(km)).text, /^🎯 How well do you know ⁨Ivy⁩\?/);
  await gpress(P9.nia, IOTA, 'fn:k:012301:j', midOf(km));
  await gpress(P9.nia, IOTA, `fn:k:012301:${P9.nia.id}:012333`, midOf(km));
  assert.match(mock.get(IOTA, midOf(km)).text, /^🎯 ⁨Nia⁩ knows ⁨Ivy⁩: <b>4 of 6<\/b> — Good friend/);
  /* Persian, in private */
  const sina = { id: 800000491, is_bot: false, first_name: 'سینا', language_code: 'fa' };
  faUsers.add(sina.id);
  await onboard(sina, 'fa');
  const pt = lastSentTo(await dm(sina, 'تست شخصیت'), sina.id);
  assert.match(pt.params.text, /^‏🧠 <b>تست‌های شخصیت<\/b>/);
  const pr = await press(sina, 'fn:q:love', midOf(pt));
  assert.match(edits(pr.calls)[0].params.text, /^‏💝 <b>زبان عشق<\/b> · ۱\/۱۰\n‏کدام برایت معنای بیشتری دارد؟$/);
  const done = await press(sina, 'fn:q:love:0000000000', midOf(pt));
  assert.match(edits(done.calls)[0].params.text, /<b>کلمات تأییدآمیز<\/b> و <b>وقت باکیفیت<\/b>/, 'a tie shows both');
});

await scenario('🌙 dreams — the symbols of a dream in any language, the dictionary, lucid dreaming and today\'s exercise, the private dream journal (save, list, meanings, delete)', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const d = inIota(await imsg(P9.kit, '/dream I was flying over the sea and a snake bit me'))[0];
  assert.match(d, /^🌙 ⁨Kit⁩, the symbols in your dream:\n\n🕊 <b>flying<\/b> — Freedom and rising above a problem\..*\n🌊 <b>sea<\/b> — .+\n🐍 <b>snake<\/b> — .+\n\n<i>Symbolic readings/);
  assert.match(inIota(await imsg(P9.lux, '/dream zzz qqq'))[0], /^🌙 No symbol from the dictionary/);
  assert.match(inIota(await imsg(P9.nia, '/dream'))[0], /^🌙 <b>Dream dictionary<\/b> — some symbols:\n/);
  const l = inIota(await imsg(P9.ivy, '/lucid'))[0];
  assert.match(l, /^🌌 <b>Lucid dreaming<\/b>\n\n• Lucid dreaming means knowing that you are dreaming/);
  assert.match(l, /🏅 <b>Your exercise for today:<\/b> .+$/);
  assert.equal(inIota(await imsg(P9.jay, '/dreamlog I dreamt of a door'))[0], 'Use (in private): /dreamlog and your dream to save it; /dreamlog alone to see your journal', 'never in a group');
  assert.equal(row('SELECT count(*) AS n FROM aegis_dreams').n, 0);
  /* the journal, in private */
  const pm = async (text) => lastSentTo(await dm(P9.ivy, text), P9.ivy.id);
  assert.match((await pm('/dreamlog')).params.text, /^📔 Your dream journal is empty/);
  const saved = await pm('/dreamlog Last night I was swimming in a river with my dog');
  assert.equal(saved.params.text, '📔 Saved in your dream journal (1 dreams). Only you can see it.');
  await pm('/dreamlog A second dream: a house with many doors');
  const j = await pm('/dreamlog');
  assert.match(j.params.text, /^📔 <b>Your dream journal<\/b> — the last 2 of 2:\n\n• .+: A second dream: a house with many doors\n• .+: Last night I was swimming/);
  assert.deepEqual(dataOf(mock.get(P9.ivy.id, midOf(j))), ['fn:dl:i', 'fn:dl:c']);
  const mean = await press(P9.ivy, 'fn:dl:i', midOf(j));
  assert.match(lastSentTo(mean.calls, P9.ivy.id).params.text, /🏠 <b>house<\/b>.*\n🚪 <b>door<\/b>/s);
  await press(P9.ivy, 'fn:dl:c', midOf(j));
  assert.deepEqual(dataOf(mock.get(P9.ivy.id, midOf(j))), ['fn:dl:y', 'fn:dl:n'], 'asks first');
  await press(P9.ivy, 'fn:dl:y', midOf(j));
  assert.equal(mock.get(P9.ivy.id, midOf(j)).text, '📔 Your dream journal was deleted.');
  assert.equal(row('SELECT count(*) AS n FROM aegis_dreams WHERE user_id = ?', P9.ivy.id).n, 0);
  /* Persian */
  const tara = { id: 800000490, is_bot: false, first_name: 'تارا', language_code: 'fa' };
  faUsers.add(tara.id);
  await onboard(tara, 'fa');
  const fd = lastSentTo(await dm(tara, 'تعبیر خواب خواب دیدم دندانم افتاد'), tara.id).params.text;
  assert.match(fd, /^‏🌙 ⁨تارا⁩، نمادهای خوابت:\n\n‏🦷 <b>دندان<\/b> — .+\n‏⬇️ <b>افتادن<\/b> — /);
});

await scenario('🧩 puzzles — a cipher, hangman, a film from emojis, a flag, a riddle, a chain story, the memory test, the genie and the escape room', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const reEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /* the cipher: the first to write the word wins */
  const cm = inIota(await imsg(P9.ivy, '/cipher'))[0];
  assert.match(cm, /^🔐 <b>Crack the code!<\/b>\n<code>.+<\/code>\n(The letters are written backwards|Each letter was moved|Each number is)/);
  const cw = JSON.parse(lastGame('cipher').state).word;
  assert.equal(inIota(await imsg(P9.kit, 'no idea')).length, 0);
  assert.match(inIota(await imsg(P9.jay, cw.toUpperCase()))[0], new RegExp(`^🔓 ⁨Jay⁩ cracked it: <b>${reEsc(cw)}</b>`));
  /* hangman: letter buttons, six mistakes at most */
  const hm = toChat(await imsg(P9.kit, '/hangman'), IOTA)[0];
  const hg = lastGame('hangman');
  const hs = JSON.parse(hg.state);
  const hmid = midOf(hm);
  assert.match(hm.params.text, /^🪢 <b>Guess the word<\/b>\n<code>[_ ]+<\/code>\nMistakes: 0 of 6$/);
  assert.equal(dataOf(mock.get(IOTA, hmid)).length, hs.letters.length);
  const wrong = hs.letters.findIndex((ch) => !hs.word.includes(ch));
  const miss = await gpress(P9.lux, IOTA, `fn:${hg.id}:h:${wrong}`, hmid);
  assert.match(edits(miss.calls)[0].params.text, new RegExp(`Mistakes: 1 of 6 · ${reEsc(hs.letters[wrong])}$`));
  assert.equal((await gpress(P9.nia, IOTA, `fn:${hg.id}:h:${wrong}`, hmid)).toast, 'That letter was already tried.');
  let last = null;
  for (const ch of new Set(hs.word.replace(/\s/g, ''))) last = await gpress(P9.nia, IOTA, `fn:${hg.id}:h:${hs.letters.indexOf(ch)}`, hmid);
  assert.equal(last.toast, '🏆 You won!');
  assert.match(edits(last.calls)[0].params.text, new RegExp(`^🪢 ⁨Nia⁩ found the word: <b>${reEsc(hs.word)}</b>!`));
  /* films from emojis, flags and riddles: any accepted name wins */
  const em = inIota(await imsg(P9.ivy, '/emojimovie'))[0];
  const es = JSON.parse(lastGame('emojimovie').state);
  assert.equal(em, `🍿 <b>Which film is it?</b>\n${es.emoji}\nWrite its title — the original or the English one (5 min).`);
  assert.equal(inIota(await imsg(P9.jay, 'Some Other Film')).length, 0);
  assert.match(inIota(await imsg(P9.lux, es.title.toLowerCase()))[0], new RegExp(`^🍿 ⁨Lux⁩ got it: <b>${reEsc(es.title.replace(/&/g, '&amp;'))}</b>`));
  assert.match(inIota(await imsg(P9.nia, '/flags'))[0], /^🚩 <b>Which country is this\?<\/b>\n[\u{1F1E6}-\u{1F1FF}]{2}\n\(2 min\)$/u);
  const fs9 = JSON.parse(lastGame('flags').state);
  assert.match(inIota(await imsg(P9.kit, fs9.name.toUpperCase()))[0], new RegExp(`^🚩 ⁨Kit⁩: right, <b>${puzzles.flagOf(fs9.code)} ${reEsc(fs9.name)}</b>!`));
  assert.match(inIota(await imsg(P9.jay, '/riddle'))[0], /^❓ <b>Riddle<\/b>\n.+\n\(5 min\)$/);
  const rs = JSON.parse(lastGame('riddle').state);
  assert.match(inIota(await imsg(P9.ivy, `${rs.answer}!`))[0], new RegExp(`^❓ ⁨Ivy⁩ solved it: <b>${reEsc(rs.answer)}</b>`));
  /* the chain story: replies to the story add sentences; the starter (or an admin) ends it */
  const sm = toChat(await imsg(P9.lux, '/story A cat found a key'), IOTA)[0];
  const sg = lastGame('story');
  const smid = midOf(sm);
  assert.match(sm.params.text, /^🧵 <b>Chain story<\/b> — reply to this message with one sentence to continue it \(12 sentences, 1 h\)\.\n\n1\. A cat found a key — <i>⁨Lux⁩<\/i>$/);
  assert.equal(inIota(await imsg(P9.kit, 'not a reply')).length, 0);
  const add = await imsg(P9.kit, 'The key opened a tiny door', { reply_to_message: { message_id: smid, from: { id: BOT_ID, is_bot: true, first_name: 'Aegis' }, chat: iotaChat, date: 0, text: 'x' } });
  assert.match(edits(add)[0].params.text, /\n2\. The key opened a tiny door — <i>⁨Kit⁩<\/i>$/);
  assert.equal((await gpress(P9.jay, IOTA, `fn:${sg.id}:e`, smid)).toast, 'This isn\'t your game.');
  const end = await gpress(P9.lux, IOTA, `fn:${sg.id}:e`, smid);
  assert.match(edits(end.calls)[0].params.text, /^🧵 <b>The end!<\/b> Here is your story:\n\n1\. A cat found a key — .+\n2\. The key opened a tiny door — /);
  assert.equal(row('SELECT status FROM aegis_fun_games WHERE id = ?', sg.id).status, 'ended');
  /* the memory test: only the one who asked plays */
  const mm = toChat(await imsg(P9.jay, '/memory'), IOTA)[0];
  const seq = dataOf(mock.get(IOTA, midOf(mm)))[0].split(':')[2];
  assert.match(mm.params.text, new RegExp(`^🧠 ⁨Jay⁩, remember this order:\n\n${[...seq].map((i) => puzzles.MEMO[Number(i)]).join(' ')}\n\n`));
  assert.equal((await gpress(P9.kit, IOTA, `fn:mm:${seq}:s`, midOf(mm))).toast, 'Only the one who started this can answer.');
  const ask = await gpress(P9.jay, IOTA, `fn:mm:${seq}:s`, midOf(mm));
  assert.equal(edits(ask.calls)[0].params.text, '🧠 Tap the emojis in order (1 of 6):');
  assert.equal(dataOf(mock.get(IOTA, midOf(mm))).length, 9, 'the emojis are not shown any more');
  let mr = null;
  for (let i = 1; i <= 6; i += 1) mr = await gpress(P9.jay, IOTA, `fn:mm:${seq}:${seq.slice(0, i)}`, midOf(mm));
  assert.equal(edits(mr.calls)[0].params.text, '🧠 ⁨Jay⁩: all 6 in the right order — excellent memory!');
  const bad = String((Number(seq[1]) + 1) % 9);
  assert.match(edits((await gpress(P9.jay, IOTA, `fn:mm:${seq}:${seq[0]}${bad}`, midOf(mm))).calls)[0].params.text, /^🧠 ⁨Jay⁩: 1 of 6 right\. The order was:\n/);
  /* the genie: honest answers about a giraffe */
  const gm = toChat(await imsg(P9.nia, '/genie'), IOTA)[0];
  assert.match(gm.params.text, /^🧞 ⁨Nia⁩, think of an animal — I will guess it! Answer honestly\.\n\n🧞 Question 1: .+\?$/);
  let a = '';
  let gs = null;
  for (let step = 0; step < 16; step += 1) {
    const r = puzzles.genie(a);
    if (r.won || r.lost) break;
    a += r.ask !== undefined ? (puzzles.ANIMALS.giraffe[r.ask] === '1' ? 'y' : 'n') : r.guess === 'giraffe' ? 'Y' : 'N';
    gs = await gpress(P9.nia, IOTA, `fn:gn:${a}`, midOf(gm));
  }
  assert.match(edits(gs.calls)[0].params.text, /^🧞 I knew it: <b>a giraffe<\/b>! \(\d+ questions\)$/);
  /* the escape room: the right way out */
  const er = toChat(await imsg(P9.kit, '/escape'), IOTA)[0];
  assert.match(er.params.text, /^🗝 <b>Escape room<\/b>\n\n.+/);
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(er))), ['fn:er:1', 'fn:er:2', 'fn:er:3']);
  let ex = null;
  for (const n of [1, 4, 6, 7]) ex = await gpress(P9.kit, IOTA, `fn:er:${n}`, midOf(er));
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(er))), ['fn:er:0'], 'the end: play again');
  assert.ok(edits(ex.calls)[0].params.text.startsWith('🗝 <b>Escape room</b>\n\n'));
  /* in private, in Persian: a flag; the story needs a group */
  const tara = { id: 800000490, is_bot: false, first_name: 'تارا', language_code: 'fa' };
  const pf = lastSentTo(await dm(tara, '/flags'), tara.id).params.text;
  assert.match(pf, /^‏🚩 <b>این پرچم کدام کشور است؟<\/b>|^‏🚩 /);
  const pfs = JSON.parse(row('SELECT state FROM aegis_fun_games WHERE chat_id = ? AND kind = ? ORDER BY id DESC LIMIT 1', tara.id, 'flags').state);
  assert.match(lastSentTo(await dm(tara, pfs.name), tara.id).params.text, new RegExp(`^‏🚩 ⁨تارا⁩: .*<b>${puzzles.flagOf(pfs.code)} ${reEsc(pfs.name)}</b>`));
  assert.doesNotMatch(lastSentTo(await dm(tara, '/story'), tara.id).params.text, /🧵 <b>/);
});

await scenario('📜 famous poems, ✈️ virtual travel, 🌌 the parallel world, and four more games — a crime case, who am I, a treasure hunt, a code hunt', async () => {
  tick(600);
  iSet('fun_rate', '0');
  const reEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const verseNo = (lat) => [...Array(culture.count('verses')).keys()].find((i) => culture.verse(i + 1).poet_lat === lat) + 1;
  /* a Persian poem in an English group: the lines as written, a translation, the poet and their years */
  const p1 = await imsg(P9.ivy, `/poem ${verseNo('Rudaki')}`);
  assert.equal(inIota(p1)[0], '📜 ⁨Ivy⁩, a famous poem:\n<blockquote>بوی جوی مولیان آید همی\nیاد یار مهربان آید همی</blockquote>\n'
    + '💬 <b>Translation:</b> The scent of the Muliyan stream comes to me; / the memory of a kind friend comes to me.\n✍️ <b>Rudaki</b> (858–941) — Divan\n\n'
    + '<i>Short quotations from poets in the public domain; translations written for Aegis.</i>');
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(toChat(p1, IOTA)[0]))), ['fn:f:poem']);
  const p2 = inIota(await imsg(P9.jay, `/poem ${verseNo('Qu Yuan')}`))[0];
  assert.match(p2, /✍️ <b>Qu Yuan<\/b> \(340–278 BC\) — Li Sao \(Encountering Sorrow\)/);
  const p3 = inIota(await imsg(P9.kit, `/poem ${verseNo('William Shakespeare')}`))[0];
  assert.doesNotMatch(p3, /Translation/, 'an English poem in an English chat needs no translation');
  assert.match(p3, /✍️ <b>William Shakespeare<\/b> \(1564–1616\) — Sonnet 18 · 1609/);
  assert.equal(inIota(await imsg(P9.lux, '/poem 99'))[0], 'Use: /poem, or /poem 1–64 for a chosen poem');
  /* virtual travel: a real place, its flag, a fact and a map */
  const tv = toChat(await imsg(P9.nia, '/travel 7'), IOTA)[0];
  assert.match(tv.params.text, /^✈️ ⁨Nia⁩, today’s journey:\n\n🇮🇷 <b>Lut Desert, Iran<\/b>\nSatellites measured/);
  const tvk = dataOf(mock.get(IOTA, midOf(tv)));
  assert.equal(tvk[0], 'fn:f:travel');
  assert.equal(tvk[1], 'https://www.openstreetmap.org/?mlat=30.38&mlon=58.32#map=11/30.38/58.32');
  /* the parallel world: the same all day */
  const pw1 = inIota(await imsg(P9.kit, '/parallel'))[0];
  assert.match(pw1, /^🌌 ⁨Kit⁩, in a parallel world today you are <b>.+<\/b>, living in .+\.\n✨ Your power: you can .+\.\n🐾 Your companion: .+\.\n🎲 And: .+\./);
  tick(61);
  assert.equal(inIota(await imsg(P9.kit, '/parallel'))[0], pw1);
  /* a crime case: clues, one accusation each, the first right one wins */
  const cm = toChat(await imsg(P9.lux, '/case'), IOTA)[0];
  const cg = lastGame('case');
  const cst = JSON.parse(cg.state);
  const cmid = midOf(cm);
  assert.match(cm.params.text, /^🕵️ <b>Case: .+<\/b>\n.+\n\n<b>Suspects<\/b>\n👤 <b>.+<\/b>: .+\n👤 <b>.+<\/b>: .+\n👤 <b>.+<\/b>: .+\n\nOpen clues with 🔍/);
  assert.deepEqual(dataOf(mock.get(IOTA, cmid)), [`fn:${cg.id}:q`, `fn:${cg.id}:g:0`, `fn:${cg.id}:g:1`, `fn:${cg.id}:g:2`]);
  const clue = await gpress(P9.nia, IOTA, `fn:${cg.id}:q`, cmid);
  assert.match(edits(clue.calls)[0].params.text, /\n\n🔍 <b>Clues<\/b>\n1\. .+\n\nOpen clues/);
  assert.equal(kb(mock.get(IOTA, cmid))[0].text, '🔍 A clue (2 of 3)');
  const guilty = puzzles.CASES[cst.c];
  const wrongOne = (guilty + 1) % 3;
  assert.match((await gpress(P9.kit, IOTA, `fn:${cg.id}:g:${wrongOne}`, cmid)).toast, /^❌ It wasn’t .+\. You are out of this case\.$/);
  assert.equal((await gpress(P9.kit, IOTA, `fn:${cg.id}:g:${guilty}`, cmid)).toast, 'You have already accused someone in this case.');
  const solved = await gpress(P9.nia, IOTA, `fn:${cg.id}:g:${guilty}`, cmid);
  assert.equal(solved.toast, '🏆 You won!');
  assert.match(edits(solved.calls)[0].params.text, /^🕵️ ⁨Nia⁩ solved the case: it was <b>.+<\/b>!\n.+/);
  /* who am I: clues on request, any accepted name wins */
  const wm = toChat(await imsg(P9.ivy, '/whoami'), IOTA)[0];
  const wg = lastGame('whoami');
  const wst = JSON.parse(wg.state);
  assert.match(wm.params.text, /^🎭 <b>Who am I\?<\/b>\n💡 1\. .+\n\nWrite the name \(5 min\)\. Stuck\? Press 💡\.$/);
  const more = await gpress(P9.jay, IOTA, `fn:${wg.id}:q`, midOf(wm));
  assert.match(edits(more.calls)[0].params.text, /\n💡 2\. .+\n\n/);
  assert.equal(inIota(await imsg(P9.lux, 'Somebody Else')).length, 0);
  assert.match(inIota(await imsg(P9.jay, wst.name.toLowerCase()))[0], new RegExp(`^🎭 ⁨Jay⁩ got it: <b>${reEsc(wst.name)}</b> \\(clues used: 2\\)`));
  /* an answer that is also a command word («Khayyam» opens a quatrain) is taken as the answer while the game runs */
  await imsg(P9.lux, '/whoami');
  const kg = lastGame('whoami');
  rawDatabase().prepare('UPDATE aegis_fun_games SET state = ? WHERE id = ?').run(JSON.stringify({ p: 'khayyam', shown: 1, name: 'Omar Khayyam', alts: ['omarkhayyam', 'khayyam'] }), kg.id);
  const kh = inIota(await imsg(P9.kit, 'Khayyam'));
  assert.equal(kh.length, 1);
  assert.match(kh[0], /^🎭 ⁨Kit⁩ got it: <b>Omar Khayyam<\/b> \(clues used: 1\)/);
  assert.match(inIota(await imsg(P9.kit, 'Khayyam'))[0], /Khayyam/, 'with no game running it is the command again');
  /* the treasure hunt: three digs each, the squares say how close it is */
  const tm = toChat(await imsg(P9.kit, '/treasure'), IOTA)[0];
  const tg = lastGame('treasure');
  const tt = JSON.parse(tg.state).t;
  const tmid = midOf(tm);
  assert.equal(dataOf(mock.get(IOTA, tmid)).length, 25);
  const others = [...Array(25).keys()].filter((i) => i !== tt);
  const d1 = await gpress(P9.jay, IOTA, `fn:${tg.id}:d:${others[0]}`, tmid);
  assert.equal(d1.toast, `${puzzles.HEAT[puzzles.away(others[0], tt)]} Digs left: 2`);
  assert.equal((await gpress(P9.lux, IOTA, `fn:${tg.id}:d:${others[0]}`, tmid)).toast, 'This square was already dug.');
  await gpress(P9.jay, IOTA, `fn:${tg.id}:d:${others[1]}`, tmid);
  await gpress(P9.jay, IOTA, `fn:${tg.id}:d:${others[2]}`, tmid);
  assert.equal((await gpress(P9.jay, IOTA, `fn:${tg.id}:d:${tt}`, tmid)).toast, 'No digs left for you in this hunt.');
  const found = await gpress(P9.nia, IOTA, `fn:${tg.id}:d:${tt}`, tmid);
  assert.equal(found.toast, '🏆 You won!');
  assert.match(edits(found.calls)[0].params.text, /^💎 ⁨Nia⁩ found the treasure!/);
  assert.match(edits(found.calls)[0].params.text, /💎/);
  /* the code hunt: hints for every guess, the right code wins */
  const bm = inIota(await imsg(P9.nia, '/codebreak'))[0];
  assert.match(bm, /^🔢 <b>Code hunt<\/b>\nI chose a code of 4 different digits/);
  const code = lastGame('codebreak').answer;
  const rev = [...code].reverse().join('');
  const sc = puzzles.score(rev, code);
  assert.equal(inIota(await imsg(P9.lux, rev))[0], `🔢 ${rev} → 🎯 ${sc.a} · 🔄 ${sc.b}`);
  assert.equal(inIota(await imsg(P9.lux, code)).length, 0, 'one guess every 3 seconds per member');
  assert.equal(inIota(await imsg(P9.kit, '12345')).length, 0, 'only four digits');
  tick(4);
  assert.match(inIota(await imsg(P9.ivy, code))[0], new RegExp(`^🔓 ⁨Ivy⁩ cracked the code <b>${code}</b>! Guesses: 2\\.`));
  /* in private, in Persian: a poem and the parallel world */
  const tara = { id: 800000490, is_bot: false, first_name: 'تارا', language_code: 'fa' };
  const fp = lastSentTo(await dm(tara, `/poem ${verseNo('William Shakespeare')}`), tara.id).params.text;
  assert.match(fp, /^‏📜 ⁨تارا⁩، یک تیکه شعر ماندگار:\n‏<blockquote>‏Shall I compare thee/);
  assert.match(fp, /‏💬 <b>ترجمه:<\/b> آیا تو را به روزی از تابستان مانند کنم؟/);
  assert.match(fp, /‏✍️ <b>ویلیام شکسپیر<\/b> \(۱۵۶۴–۱۶۱۶\) — غزلواره‌ی ۱۸ · ۱۶۰۹/);
  assert.match(lastSentTo(await dm(tara, 'دنیای موازی'), tara.id).params.text, /^‏🌌 ⁨تارا⁩، امروز در یک دنیای موازی <b>.+<\/b> هستی/);
});

await scenario('phase 9 — 🖼 media in private: image tools, a sticker in the member\'s own pack, sticker → photo, a QR code made and read back, a GIF from photos, video → GIF, the PDF check', async () => {
  const tools = await dm(P9.ivy, null, { photo: PHOTO });
  const msg = lastSentTo(tools, P9.ivy.id);
  assert.equal(msg.params.text, '🖼 What should I do with this photo?');
  const j = row('SELECT * FROM aegis_media_jobs WHERE user_id = ? ORDER BY id DESC LIMIT 1', P9.ivy.id);
  const ops = dataOf(mock.get(P9.ivy.id, midOf(msg)));
  for (const op of ['st', 'gf', 'g', 'sp', 'iv', 'bl', 'px', 'ci', 'r9', 'mi', 'fl', 'sq', 'hf', 'fi', 'rq']) assert.ok(ops.includes(`md:${j.id}:${op}`), op);
  assert.ok(ops.includes('webapp'), 'OCR opens the Mini App');
  const mid = midOf(msg);
  const gray = await press(P9.ivy, `md:${j.id}:g`, mid);
  assert.equal(gray.toast, '⏳ Working on it…');
  const gp = decodeImage(new Uint8Array(uploadOf(sent(gray.calls, 'sendPhoto')[0]).bytes));
  assert.deepEqual([gp.w, gp.h], [96, 72]);
  assert.ok(Math.abs(gp.data[400] - gp.data[401]) <= 3 && Math.abs(gp.data[401] - gp.data[402]) <= 3, 'gray');
  tick(3);
  const rot = await press(P9.ivy, `md:${j.id}:r9`, mid);
  const rp = decodeImage(new Uint8Array(uploadOf(sent(rot.calls, 'sendPhoto')[0]).bytes));
  assert.deepEqual([rp.w, rp.h], [72, 96]);
  tick(3);
  const ci = await press(P9.ivy, `md:${j.id}:ci`, mid);
  assert.equal(sent(ci.calls, 'sendDocument')[0].result.ok, true);
  tick(3);
  const st = await press(P9.ivy, `md:${j.id}:st`, mid);
  assert.equal(sent(st.calls, 'createNewStickerSet').length, 1);
  const packName = `a${P9.ivy.id}_by_aegis_test_bot`;
  assert.equal(sent(st.calls, 'createNewStickerSet')[0].params.name, packName);
  const sticker = sent(st.calls, 'sendSticker')[0];
  assert.ok(sticker.result.ok, JSON.stringify(sticker.result));
  const png = mock.state.stickerSets.get(packName).stickers[0].bytes;
  const sp = decodeImage(new Uint8Array(png));
  assert.equal(Math.max(sp.w, sp.h), 512);
  assert.match(lastSentTo(st.calls, P9.ivy.id).params.text, /Your sticker is ready/);
  tick(3);
  const st2 = await press(P9.ivy, `md:${j.id}:st`, mid);
  assert.equal(sent(st2.calls, 'addStickerToSet').length, 1);
  assert.equal(row('SELECT n FROM aegis_sticker_packs WHERE user_id = ?', P9.ivy.id).n, 2);
  mock.addFile('p9_stk', new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]));
  const stkMsg = lastSentTo(await dm(P9.ivy, null, { sticker: { file_id: 'p9_stk', file_unique_id: 'u9', width: 512, height: 512, is_animated: false, is_video: false, type: 'regular' } }), P9.ivy.id);
  assert.equal(stkMsg.params.text, '🧩 What should I do with this sticker?');
  const sj = row('SELECT * FROM aegis_media_jobs WHERE user_id = ? ORDER BY id DESC LIMIT 1', P9.ivy.id);
  tick(3);
  const toPhoto = await press(P9.ivy, `md:${sj.id}:ph`, midOf(stkMsg));
  assert.equal(uploadOf(sent(toPhoto.calls, 'sendPhoto')[0]).filename, 'sticker.webp');
  tick(3);
  const qr1 = await dm(P9.ivy, '/qr https://t.me/aegis_test_bot');
  const qrPhoto = sent(qr1, 'sendPhoto')[0];
  const qrBytes = new Uint8Array(uploadOf(qrPhoto).bytes);
  assert.equal(qr.decode(decodeImage(qrBytes)), 'https://t.me/aegis_test_bot', 'the QR code made reads back');
  mock.addFile('p9_qr', encodeJpeg(decodeImage(qrBytes), 80));
  tick(3);
  await dm(P9.ivy, null, { photo: [{ file_id: 'p9_qr', file_unique_id: 'q9', width: 400, height: 400 }] });
  const qj = row('SELECT * FROM aegis_media_jobs WHERE user_id = ? ORDER BY id DESC LIMIT 1', P9.ivy.id);
  tick(3);
  const read = await press(P9.ivy, `md:${qj.id}:rq`, lastBotMessage(P9.ivy.id).message_id);
  assert.equal(lastSentTo(read.calls, P9.ivy.id).params.text, '🔍 The QR code says:\n<code>https://t.me/aegis_test_bot</code>');
  tick(3);
  await press(P9.ivy, `md:${j.id}:gf`, mid);
  tick(3);
  const add2 = await press(P9.ivy, `md:${qj.id}:gf`, mid);
  assert.match(lastSentTo(add2.calls, P9.ivy.id).params.text, /2 photos for the GIF/);
  const fj = row("SELECT * FROM aegis_media_jobs WHERE user_id = ? AND kind = 'frames' ORDER BY id DESC LIMIT 1", P9.ivy.id);
  tick(3);
  const made = await press(P9.ivy, `md:${fj.id}:mk`, midOf(lastSentTo(add2.calls, P9.ivy.id)));
  const gif = uploadOf(sent(made.calls, 'sendAnimation')[0]);
  assert.equal(gif.filename, 'aegis.gif');
  assert.equal(String.fromCharCode(...gif.bytes.subarray(0, 6)), 'GIF89a');
  mock.addFile('p9_vid', new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]));
  const vMsg = lastSentTo(await dm(P9.ivy, null, { video: { file_id: 'p9_vid', file_unique_id: 'v9', width: 320, height: 240, duration: 3, file_size: 8 } }), P9.ivy.id);
  assert.equal(vMsg.params.text, '🎬 Make a GIF of this video?');
  const vj = row('SELECT * FROM aegis_media_jobs WHERE user_id = ? ORDER BY id DESC LIMIT 1', P9.ivy.id);
  tick(3);
  const vg = await press(P9.ivy, `md:${vj.id}:gv`, midOf(vMsg));
  assert.equal(uploadOf(sent(vg.calls, 'sendAnimation')[0]).filename, 'aegis.mp4');
  mock.addFile('p9_pdf', fixture('js.pdf'));
  tick(3);
  const pdf = await dm(P9.ivy, null, { document: { file_id: 'p9_pdf', file_unique_id: 'd9', file_name: 'invoice.pdf', mime_type: 'application/pdf', file_size: 269 } });
  assert.equal(lastSentTo(pdf, P9.ivy.id).params.text,
    '🚨 <b>This PDF can run code or carry files — don\'t open it.</b>\nPages: 1\n• It contains JavaScript.\n• It does something by itself when opened.');
});

await scenario('phase 9 — 🖼 media in groups: replies to media, only when on, admins-only switch, a daily limit; OCR opens in private, the Mini App endpoint gives the photo to its owner only', async () => {
  tick(600);
  const photoMsg = msgId;
  await imsg(P9.jay, null, { photo: PHOTO });
  const reply9 = { reply_to_message: { message_id: photoMsg, from: P9.jay, chat: iotaChat, date: 0, photo: PHOTO } };
  const stk = await imsg(P9.ivy, '/sticker', reply9);
  assert.ok(sent(stk, 'sendSticker').some((c) => c.params.chat_id === IOTA), 'the sticker in the group');
  /* someone who never opened a private chat with Aegis can't have a pack: the sticker goes out directly as a lossless WEBP */
  const wasStarted = mock.state.started.delete(P9.jay.id);
  tick(6);
  const stkDirect = await imsg(P9.jay, '/sticker', reply9);
  if (wasStarted) mock.state.started.add(P9.jay.id);
  assert.equal(sent(stkDirect, 'createNewStickerSet')[0].result.ok, false);
  const webpUp = uploadOf(sent(stkDirect, 'sendSticker').find((c) => c.params.chat_id === IOTA));
  assert.equal(webpUp.filename, 'sticker.webp');
  assert.equal(Buffer.from(webpUp.bytes.slice(8, 16)).toString('latin1'), 'WEBPVP8L');
  assert.equal(webpUp.bytes[20], 0x2f, 'the VP8L signature');
  const wb = webpUp.bytes;
  const webpW = (wb[21] | ((wb[22] & 0x3f) << 8)) + 1;
  const webpH = ((wb[22] >> 6) | (wb[23] << 2) | ((wb[24] & 0x0f) << 10)) + 1;
  assert.equal(Math.max(webpW, webpH), 512, `the longer side is 512 px (${webpW}×${webpH})`);
  assert.match(inIota(stkDirect).pop(), /^🧩 Here's your sticker\. To keep your stickers in your own pack too/);
  assert.equal(inIota(await imsg(P9.kit, '/sticker'))[0], 'Reply to a photo with /sticker');
  iSet('media_who', 'd');
  assert.equal(inIota(await imsg(P9.kit, '/tools', reply9))[0], 'Media tools are for admins in this group.');
  iSet('media_who', 'a');
  iSet('media_daily', '3');
  tick(6);
  const tl = await imsg(P9.lux, '/tools', reply9);
  assert.equal(inIota(tl)[0], '🖼 What should I do with this photo?');
  assert.ok(!dataOf(mock.get(IOTA, midOf(toChat(tl, IOTA)[0]))).includes('webapp'), 'no Mini App button in groups');
  tick(6);
  await imsg(P9.lux, '/qr one');
  tick(6);
  await imsg(P9.lux, '/qr two');
  tick(6);
  assert.equal(inIota(await imsg(P9.lux, '/qr three'))[0], 'That\'s enough media tools for today.');
  iSet('media_on', '0');
  assert.equal(inIota(await imsg(P9.nia, '/qr four')).length, 0, 'off: ignored');
  iSet('media_on', '1');
  iSet('media_daily', '10');
  tick(6);
  const ocr = toChat(await imsg(P9.ivy, '/ocr', reply9), IOTA)[0];
  const job = row('SELECT * FROM aegis_media_jobs WHERE user_id = ? ORDER BY id DESC LIMIT 1', P9.ivy.id);
  assert.deepEqual(urlsOf(ocr), [`https://t.me/${mock.bot.username}?start=md_${job.id}`]);
  const open = lastSentTo(await dm(P9.ivy, `/start md_${job.id}`), P9.ivy.id);
  assert.ok(open.params.reply_markup.inline_keyboard.flat().some((b) => b.web_app && b.web_app.url.endsWith(`media?j=${job.id}`)));
  const got = await mediaEndpoint({ action: 'get', job: job.id }, { initData: { user: P9.ivy, auth_date: 1 } });
  assert.equal(got.mime, 'image/jpeg');
  assert.equal(got.ocrLang, 'eng');
  assert.equal(got.text.app_ocr, '🔤 Read text');
  assert.ok(got.image.startsWith('/9j/'), 'the JPEG as base64');
  await assert.rejects(mediaEndpoint({ action: 'get', job: job.id }, { initData: { user: P9.jay, auth_date: 1 } }), (e) => e.parameters && e.parameters.code === 'GONE');
  const sentText = await mediaEndpoint({ action: 'send', job: job.id, text: 'Hello <World>' }, { initData: { user: P9.ivy, auth_date: 1 } });
  assert.equal(sentText.text, 'Sent.');
  assert.equal(lastBotMessage(P9.ivy.id).text, '🔤 Text from your photo:\n<code>Hello &lt;World&gt;</code>');
});

await scenario('phase 9 — 🔰 security: a QR code hiding a foreign link and a PDF that runs JavaScript are suspicious content; an allowed domain passes', async () => {
  rawDatabase().prepare("INSERT INTO aegis_guards (chat_id, code, enabled, config, updated_by, updated_at) VALUES (?, 'suspicious', 1, '{\"on\":1}', 0, 0)").run(IOTA);
  const evil = qr.render(qr.encode('https://evil.example/login', 'M'), 6, 4);
  mock.addFile('p9_evil', encodeJpeg(evil, 85));
  const id1 = msgId;
  const c1 = await imsg(P9.kit, null, { photo: [{ file_id: 'p9_evil', file_unique_id: 'e9', width: evil.w, height: evil.h }] });
  assert.ok(sent(c1, 'deleteMessage').some((x) => x.params.message_id === id1), 'deleted');
  assert.ok(inIota(c1).some((x) => /Suspicious content/.test(x)), JSON.stringify(inIota(c1)));
  rawDatabase().prepare("INSERT INTO aegis_list_entries (chat_id, list, ekey, value, added_by, added_at, updated_by, updated_at) VALUES (?, 'aln', 'evil.example', 'evil.example', 0, 0, 0, 0)").run(IOTA);
  const id2 = msgId;
  const c2 = await imsg(P9.kit, null, { photo: [{ file_id: 'p9_evil', file_unique_id: 'e9b', width: evil.w, height: evil.h }] });
  assert.ok(!sent(c2, 'deleteMessage').some((x) => x.params.message_id === id2), 'an allowed domain passes');
  const id3 = msgId;
  const c3 = await imsg(P9.kit, null, { document: { file_id: 'p9_pdf', file_unique_id: 'd9b', file_name: 'a.pdf', mime_type: 'application/pdf', file_size: 269 } });
  assert.ok(sent(c3, 'deleteMessage').some((x) => x.params.message_id === id3), 'the PDF is deleted');
  rawDatabase().prepare("DELETE FROM aegis_guards WHERE chat_id = ? AND code = 'suspicious'").run(IOTA);
});

// ---------- phase 10: the Super Admin panel, the bot team, the sealed audit log, backups ----------

const OWN = { mid: 0 };
const saPress = (data) => press(U.owner, data, OWN.mid);
const saText = () => mock.get(OWNER_ID, OWN.mid).plain;
const saData = () => dataOf(mock.get(OWNER_ID, OWN.mid));
const kvVal = (key) => (row('SELECT value FROM aegis_kv WHERE key = ?', key) || {}).value;
const staffLevel = (u) => (row('SELECT level FROM aegis_staff WHERE user_id = ?', u.id) || {}).level;
const quiet = (calls) => calls.filter((c) => c.method !== 'answerCallbackQuery');

await scenario('phase 10 — 🛠 Management from the owner panel: version, health, errors, queues; nobody outside the team gets anything from sa: or sy:', async () => {
  tick(600);
  const c = await dm(U.owner, '/panel');
  OWN.mid = midOf(sent(c)[0]);
  assert.ok(dataOf(mock.get(OWNER_ID, OWN.mid)).includes('sa'));
  await saPress('sa');
  assert.match(saText(), /مدیریت/);
  assert.match(saText(), /دسترسی شما: 👑 مالک/);
  for (const d of ['sa:c:f:a:0', 'sa:h', 'sa:e', 'sa:q', 'sa:v', 'sa:l:a:0', 'sa:s', 'sa:g', 'sa:b', 'sy:st', 'op']) assert.ok(saData().includes(d), d);
  await saPress('sa:v');
  assert.match(saText(), /Aegis 1\.0\.0 · فاز ۱۰ · انتشار 2026-10-31/);
  assert.match(saText(), /جدول‌های پایگاه داده: ۸۹/);
  await saPress('sa:h');
  assert.match(saText(), /سلامت سرویس/);
  assert.match(saText(), /Bot API: پاسخ می‌دهد/);
  mock.state.failNext.set('getWebhookInfo', { code: 403, description: 'Method getWebhookInfo is restricted' });
  await saPress('sa:h');
  assert.match(saText(), /وبهوک: توسط Telegram Serverless مدیریت می‌شود/, 'the platform keeps the webhook to itself: not a problem');
  assert.doesNotMatch(saText(), /وبهوک تنظیم نیست/);
  await saPress('sa:e');
  assert.match(saText(), /🧯 خطاها/);
  await saPress('sa:q');
  assert.match(saText(), /کارهای زمان‌دار: در حال اجرا/);
  for (const d of ['sa', 'sa:s', 'sa:g:t:g_fun', 'sa:b:g', 'sa:c:ly:-1009970', 'sy:offy', 'sa:k:n']) {
    const r = await press(U.ali, d, OWN.mid);
    assert.equal(r.toast, '', d);
    assert.equal(quiet(r.calls).length, 0, `${d} did something for someone outside the team`);
  }
  assert.equal(kvVal('shutdown'), '0');
  assert.equal(kvVal('g_fun'), undefined);
  assert.match(toChat(await dm(U.ali, '/staff'), U.ali.id)[0].params.text, /سلام|خوش/);
});

await scenario('phase 10 — 👮 the bot team: added by id or forward, told in private with /staff in their menu; every press re-checks the level; owner-only parts refused; removed = no access', async () => {
  await saPress('sa:s');
  await saPress('sa:s:a');
  const add = await dm(U.owner, String(P9.ivy.id));
  assert.equal(staffLevel(P9.ivy), 'viewer');
  const note = lastSentTo(add, P9.ivy.id);
  assert.match(note.params.text, /You are now in the Aegis team with the level <b>👁 Viewer<\/b>/);
  assert.ok(mock.state.commands.some((m) => m.scope && m.scope.type === 'chat' && m.scope.chat_id === P9.ivy.id && m.commands.some((x) => x.command === 'staff')));
  const home = sent(await dm(P9.ivy, '/staff'))[0];
  const hm = midOf(home);
  assert.match(home.params.text, /Aegis team panel/);
  assert.match(home.params.text, /Your access: <b>👁 Viewer<\/b>/);
  assert.ok(!dataOf(mock.get(P9.ivy.id, hm)).includes('sa:s') && !dataOf(mock.get(P9.ivy.id, hm)).includes('sa:l:a:0'));
  assert.ok(dataOf(mock.get(P9.ivy.id, hm)).includes('sa:c:f:a:0'));
  assert.ok(dataOf(sent(await dm(P9.ivy, '/start'))[0] && lastBotMessage(P9.ivy.id)).includes('sa'), 'the main menu has the team panel');
  const ivy = (d) => press(P9.ivy, d, hm);
  await ivy('sa:c:f:a:0');
  assert.match(mock.get(P9.ivy.id, hm).plain, /Chats — All/);
  for (const d of ['sa:l:a:0', 'sa:s', 'sa:g', 'sa:b:g', `sa:c:s:${IOTA}`, 'sa:q:p', 'sa:e:i:1']) {
    const r = await ivy(d);
    assert.ok(r.alert && /does not allow this/.test(r.toast), d);
    assert.equal(quiet(r.calls).length, 0, d);
  }
  for (const d of ['op', 'os', 'sy:offy', 'ob']) assert.equal(quiet((await ivy(d)).calls).length, 0, d);
  assert.equal(kvVal('shutdown'), '0');
  await saPress(`sa:s:i:${P9.ivy.id}`);
  await saPress(`sa:s:v:${P9.ivy.id}:support`);
  assert.equal(staffLevel(P9.ivy), 'support');
  await ivy('sa:l:a:0');
  assert.match(mock.get(P9.ivy.id, hm).plain, /Audit log — All/);
  assert.match(mock.get(P9.ivy.id, hm).plain, /staff\.level/);
  assert.ok((await ivy(`sa:c:s:${IOTA}`)).alert, 'suspending needs a manager');
  await saPress(`sa:s:v:${P9.ivy.id}:manager`);
  await ivy(`sa:c:i:${IOTA}`);
  assert.ok(dataOf(mock.get(P9.ivy.id, hm)).includes(`sa:c:s:${IOTA}`));
  await saPress('sa:s:a');
  await dm(U.owner, null, { forward_origin: { type: 'user', sender_user: P9.jay, date: 0 } });
  assert.equal(staffLevel(P9.jay), 'viewer');
  assert.equal(row('SELECT name FROM aegis_staff WHERE user_id = ?', P9.jay.id).name, 'Jay');
  await saPress('sa:s:a');
  assert.match(sent(await dm(U.owner, null, { forward_origin: { type: 'hidden_user', sender_user_name: 'X', date: 0 } }))[0].params.text, /حسابش را در فوروارد پنهان/);
  await dm(U.owner, '/cancel');
  await saPress(`sa:s:r:${P9.jay.id}`);
  const rm = await saPress(`sa:s:ry:${P9.jay.id}`);
  assert.equal(staffLevel(P9.jay), undefined);
  assert.equal(sent(rm.calls, 'deleteMyCommands').length, 1);
  assert.match(lastSentTo(rm.calls, P9.jay.id).params.text, /no longer in the Aegis team/);
  const jh = await press(P9.jay, 'sa:c:f:a:0', hm);
  assert.equal(quiet(jh.calls).length, 0, 'a removed member gets nothing');
  assert.doesNotMatch(sent(await dm(P9.jay, '/staff'))[0].params.text, /team panel/);
  const acts = rows("SELECT action FROM aegis_audit WHERE action LIKE 'staff.%' ORDER BY id").map((r) => r.action);
  assert.deepEqual(acts, ['staff.add', 'staff.level', 'staff.level', 'staff.add', 'staff.remove']);
});

await scenario('phase 10 — ⏸ suspend a chat: Aegis ignores its messages, commands and buttons and its panel is closed; resumed, it works again; search, details, backup file, a message from the team', async () => {
  tick(4000);
  await saPress('sa:c:f:a:0');
  assert.ok(saData().includes(`sa:c:i:${IOTA}`));
  await saPress('sa:c:q');
  const found = await dm(U.owner, 'iot');
  assert.ok(dataOf(lastSentTo(found, OWNER_ID) && lastBotMessage(OWNER_ID)).includes(`sa:c:i:${IOTA}`));
  await saPress(`sa:c:i:${IOTA}`);
  assert.match(saText(), /Iota/);
  assert.match(saText(), /شناسه: -1009970 · supergroup/);
  await saPress(`sa:c:r:${IOTA}`);
  assert.match(saText(), /از تلگرام به‌روز شد/);
  const b = await saPress(`sa:c:b:${IOTA}`);
  const file = docOf(b.calls, OWNER_ID);
  assert.equal(file.file_name, 'aegis-group-1009970.json');
  assert.equal(JSON.parse(utf8Text(file.bytes)).aegis, 'backup');
  await saPress(`sa:c:s:${IOTA}`);
  await saPress(`sa:c:sy:${IOTA}`);
  assert.ok(JSON.parse(kvVal('g_suspended'))[String(IOTA)]);
  assert.match(saText(), /Aegis در این چت معلق شد/);
  assert.equal((await imsg(P9.kit, '/dice')).length, 0, 'nothing happens in a suspended chat');
  assert.equal((await imsg(P9.kit, 'https://spam.example/x')).length, 0);
  const op = await olga(I());
  assert.ok(op.alert && /suspended Aegis in this chat|معلق/.test(op.toast));
  const g = await gpress(P9.kit, IOTA, 'fn:x:1', lastBotMessage(IOTA).message_id);
  assert.ok(g.alert, 'a button in the chat gets a toast and nothing else');
  await saPress('sa:c:f:s:0');
  assert.ok(saData().includes(`sa:c:i:${IOTA}`));
  await saPress(`sa:c:u:${IOTA}`);
  assert.equal(JSON.parse(kvVal('g_suspended'))[String(IOTA)], undefined);
  assert.ok(sent(await imsg(P9.kit, '/dice'), 'sendDice').length + inIota(await imsg(P9.lux, '/dice')).length > 0, 'working again');
  await saPress(`sa:c:m:${IOTA}`);
  const say = await dm(U.owner, 'Maintenance tonight <22:00>');
  const post = toChat(say, IOTA)[0];
  assert.match(post.params.text, /Maintenance tonight &lt;22:00&gt;/);
  assert.match(post.params.text, /Aegis/);
  const acts = rows('SELECT action FROM aegis_audit WHERE chat_id = ? AND action IN (\'chat.suspend\', \'chat.unsuspend\', \'chat.message\', \'chat.backup\', \'chat.refresh\') ORDER BY id', IOTA).map((r) => r.action);
  assert.deepEqual(acts, ['chat.refresh', 'chat.backup', 'chat.suspend', 'chat.unsuspend', 'chat.message']);
});

await scenario('phase 10 — 📜 the audit log is append-only (the database refuses UPDATE and DELETE), sealed in a SHA-256 chain and verified; a changed row breaks its seal; seals go to the log channel', async () => {
  assert.equal(kvVal('data_version'), String(LATEST));
  assert.throws(() => rawDatabase().prepare('DELETE FROM aegis_audit WHERE id = 1').run(), /append-only/);
  assert.throws(() => rawDatabase().prepare("UPDATE aegis_audit SET action = 'x' WHERE id = 1").run(), /append-only/);
  await saPress('sa:k');
  assert.match(saText(), /محافظ پایگاه داده: روشن/);
  await saPress('sa:k:n');
  assert.match(saText(), /مهر تازه زده شد/);
  const total = row('SELECT count(*) AS n FROM aegis_audit').n;
  const sealed = row('SELECT max(to_id) AS t, count(*) AS n FROM aegis_audit_seals');
  assert.ok(sealed.n >= 1 && sealed.t >= total - 2);
  await saPress('sa:k:v:1');
  assert.match(saText(), /همه‌ی ردیف‌ها با مهرشان جورند/);
  await saPress('sa:g');
  await saPress('sa:g:lc');
  const lc = await dm(U.owner, null, { forward_origin: { type: 'channel', chat: { id: -1002, type: 'channel', title: 'Nepenthe' }, message_id: 5, date: 0 } });
  assert.equal(kvVal('g_log_chat'), '-1002');
  assert.equal(toChat(lc, -1002).length, 1, 'a test post in the channel');
  await saPress('sa:k:n');
  const posted = row('SELECT * FROM aegis_audit_seals ORDER BY id DESC LIMIT 1');
  assert.ok(Number(posted.posted_msg) > 0);
  assert.match(mock.get(-1002, Number(posted.posted_msg)).plain, new RegExp(posted.hash));
  const victim = row('SELECT id, action FROM aegis_audit WHERE id <= ? ORDER BY id DESC LIMIT 1', posted.to_id);
  rawDatabase().exec('DROP TRIGGER aegis_audit_no_update');
  rawDatabase().prepare("UPDATE aegis_audit SET action = 'tampered' WHERE id = ?").run(victim.id);
  await saPress('sa:k:v:1');
  assert.match(saText(), new RegExp(`❌ مهر #${posted.id}: ردیفی تغییر کرده است`));
  rawDatabase().prepare('UPDATE aegis_audit SET action = ? WHERE id = ?').run(victim.action, victim.id);
  rawDatabase().exec("CREATE TRIGGER aegis_audit_no_update BEFORE UPDATE ON aegis_audit BEGIN SELECT RAISE(ABORT, 'aegis_audit is append-only'); END");
  await saPress('sa:k:v:1');
  assert.match(saText(), /همه‌ی ردیف‌ها با مهرشان جورند/);
  await saPress('sa:l:p:0');
  assert.match(saText(), /👑 مالک · system\.verify/);
  assert.ok(saData().some((d) => /^sa:l:p:\d+$/.test(d)), 'older entries page');
  await saPress('sa:l:s:0');
  assert.match(saText(), /⚙️ سیستم/);
  const csvDoc = docOf((await saPress('sa:l:x')).calls, OWNER_ID);
  assert.equal(csvDoc.file_name, 'aegis-audit-log.csv');
  assert.match(utf8Text(csvDoc.bytes), /^\uFEFF?id,time_utc,actor_id,chat_id,action,target,details/);
});

await scenario('phase 10 — ⚙️ system settings: fun and media off everywhere, error notices off, timed work paused, new chats closed (unless the team adds the bot); all logged', async () => {
  const errorsMod = await import('../tgcloud/lib/core/errors.js');
  const { createCtx } = await import('../tgcloud/lib/core/tg.js');
  await saPress('sa:g');
  await saPress('sa:g:t:g_fun');
  assert.equal(kvVal('g_fun'), '0');
  tick(4000);
  assert.equal(sent(await imsg(P9.kit, '/dice'), 'sendDice').length, 0, 'fun is off everywhere');
  assert.ok((await gpress(P9.kit, IOTA, 'fn:x:1', lastBotMessage(IOTA).message_id)).alert);
  await saPress('sa:g:t:g_fun');
  await saPress('sa:g:t:g_media');
  assert.equal(kvVal('g_media'), '0');
  await assert.rejects(mediaEndpoint({ action: 'get', job: 1 }, { initData: { user: P9.kit } }), (e) => e.parameters && e.parameters.code === 'OFF');
  await saPress('sa:g:t:g_media');
  rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'err_notify_at'").run();
  await saPress('sa:g:t:g_err_notify');
  const before = mock.state.calls.length;
  await errorsMod.record(createCtx({ kind: 'test' }), new Error('quiet please'), { source: 'test.p10' });
  assert.equal(mock.state.calls.slice(before).filter((x) => x.method === 'sendMessage').length, 0, 'no notice while off');
  await saPress('sa:g:t:g_err_notify');
  await errorsMod.record(createCtx({ kind: 'test' }), new Error('tell me'), { source: 'test.p10' });
  assert.equal(mock.state.calls.slice(before).filter((x) => x.method === 'sendMessage' && x.params.chat_id === OWNER_ID).length, 1);
  for (let i = errors.length - 1; i >= 0; i -= 1) if (/test\.p10/.test(errors[i])) errors.splice(i, 1);
  await saPress('sa:q');
  await saPress('sa:q:p');
  assert.equal(kvVal('g_jobs'), '0');
  const sweptAt = kvVal('sec_sweep_at');
  tick(300);
  await dm(U.ali, 'hello');
  assert.equal(kvVal('sec_sweep_at'), sweptAt, 'no sweep while paused');
  await saPress('sa:q:p');
  await saPress('sa:q:s');
  assert.notEqual(kvVal('sec_sweep_at'), sweptAt, 'the sweeps ran right after the press');
  await saPress('sa:g');
  await saPress('sa:g:t:g_new_chats');
  const LAMBDA = { id: -1009980, type: 'supergroup', title: 'Lambda' };
  mock.addChat({ ...LAMBDA, count: 3 });
  const r = await botChange(LAMBDA, P9.kit, 'left', 'member');
  assert.equal(sent(r, 'leaveChat').length, 1);
  assert.match(toChat(r, LAMBDA.id)[0].params.text, /not taking new chats/);
  assert.equal(row('SELECT active FROM aegis_chats WHERE chat_id = ?', LAMBDA.id).active, 0);
  const r2 = await botChange(LAMBDA, P9.ivy, 'left', 'member');
  assert.equal(sent(r2, 'leaveChat').length, 0, 'someone in the team may add it');
  assert.equal(row('SELECT active FROM aegis_chats WHERE chat_id = ?', LAMBDA.id).active, 1);
  await saPress('sa:g:t:g_new_chats');
  const acts = rows("SELECT target FROM aegis_audit WHERE action = 'system.setting' ORDER BY id").map((x) => x.target);
  assert.deepEqual(acts, ['g_fun', 'g_fun', 'g_media', 'g_media', 'g_err_notify', 'g_err_notify', 'g_jobs', 'g_jobs', 'g_new_chats', 'g_new_chats']);
  assert.ok(row("SELECT count(*) AS n FROM aegis_audit WHERE action = 'chat.refused' AND chat_id = ?", LAMBDA.id).n === 1);
});

await scenario('phase 10 — 💾 global backup and restore: settings, channels and team; chats in parts; a restore checks the file, asks, adds what is missing; chats restored in steps', async () => {
  await saPress('sa:b');
  const g = docOf((await saPress('sa:b:g')).calls, OWNER_ID);
  const globalsFile = JSON.parse(utf8Text(g.bytes));
  assert.equal(globalsFile.part, 'globals');
  assert.deepEqual(globalsFile.staff.map((s) => s.user_id), [P9.ivy.id]);
  assert.ok(globalsFile.join.length >= 3);
  const ch = await saPress('sa:b:c:0');
  const chatsFile = JSON.parse(utf8Text(docOf(ch.calls, OWNER_ID).bytes));
  assert.equal(chatsFile.part, 'chats');
  const iotaBackup = chatsFile.chats.find((x) => x.chat === IOTA);
  assert.ok(iotaBackup && iotaBackup.aegis === 'backup');
  rawDatabase().prepare('DELETE FROM aegis_staff').run();
  rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'g_fun'").run();
  mock.addFile('GB-1', utf8Bytes(JSON.stringify(globalsFile)));
  await saPress('sa:b:r');
  const q = await dm(U.owner, null, { document: { file_id: 'GB-1', file_name: 'g.json', file_size: 2000 } });
  const ask = lastSentTo(q, OWNER_ID);
  assert.ok(dataOf(lastBotMessage(OWNER_ID)).includes('sa:b:y'));
  await press(U.owner, 'sa:b:y', midOf(ask));
  assert.equal(staffLevel(P9.ivy), 'manager');
  assert.equal(kvVal('g_fun'), '1');
  iSet('fun_rate', '5');
  iotaBackup.settings.fun_rate = '30';
  mock.addFile('GB-2', utf8Bytes(JSON.stringify(chatsFile)));
  await saPress('sa:b:r');
  const q2 = await dm(U.owner, null, { document: { file_id: 'GB-2', file_name: 'c.json', file_size: 5000 } });
  await press(U.owner, 'sa:b:y', midOf(lastSentTo(q2, OWNER_ID)));
  let guard = 0;
  while (dataOf(lastBotMessage(OWNER_ID)).some((d) => /^sa:b:n:/.test(d)) && guard < 20) {
    const next = dataOf(lastBotMessage(OWNER_ID)).find((d) => /^sa:b:n:/.test(d));
    await press(U.owner, next, lastBotMessage(OWNER_ID).message_id);
    guard += 1;
  }
  assert.equal(iVal('fun_rate'), '30');
  assert.equal(kvVal('restore_file'), null);
  mock.addFile('GB-BAD', utf8Bytes('{"aegis":"backup"}'));
  await saPress('sa:b:r');
  assert.match(sent(await dm(U.owner, null, { document: { file_id: 'GB-BAD', file_name: 'x.json', file_size: 20 } }))[0].params.text, /پشتیبان سراسری Aegis نیست/);
  await dm(U.owner, '/cancel');
  assert.equal(rows("SELECT action FROM aegis_audit WHERE action = 'system.restore'").length >= 2, true);
});

await scenario('phase 10 — 🚪 leave a chat from the team panel (asks first); the global switch is linked from Management', async () => {
  await saPress(`sa:c:i:${IOTA}`);
  await saPress(`sa:c:l:${IOTA}`);
  assert.ok(saData().includes(`sa:c:ly:${IOTA}`));
  const l = await saPress(`sa:c:ly:${IOTA}`);
  assert.equal(sent(l.calls, 'leaveChat').length, 1);
  assert.equal(row('SELECT active FROM aegis_chats WHERE chat_id = ?', IOTA).active, 0);
  assert.match(saText(), /Aegis از چت خارج شد/);
  await saPress('sa');
  await saPress('sy:st');
  assert.match(saText(), /وضعیت Aegis/);
  assert.ok(saData().includes('sa'));
});

await scenario('forced join: a channel where the membership check works again is marked as having Aegis as an admin again', async () => {
  const wb = mock.state.chats.get(-1003);
  wb.botAdmin = true;
  rawDatabase().prepare("UPDATE aegis_join_channels SET bot_admin = 0 WHERE username = 'wangerBots'").run();
  join(P9.nia, -1001, -1002, -1003, -1004, -1005);
  await onboard(P9.nia, 'en');
  await press(P9.nia, 'jc', lastBotMessage(P9.nia.id).message_id);
  assert.equal(row("SELECT bot_admin FROM aegis_join_channels WHERE username = 'wangerBots'").bot_admin, 1);
  wb.botAdmin = false;
});

await scenario('after a deploy with new command menus, they are sent over the next private messages, four calls each; a refusal waits an hour, then goes on from there', async () => {
  rawDatabase().prepare("UPDATE aegis_kv SET value = '1' WHERE key = 'cmd_rev'").run();
  rawDatabase().prepare("INSERT INTO aegis_kv (key, value) VALUES ('cmd_prog', '1:9:0') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  const c = [];
  const first = await dm(U.ali, '/help');
  assert.equal(sent(first, 'setMyCommands')[0].params.language_code, undefined, 'another revision\'s progress is not reused: from the start');
  c.push(...first);
  /* Telegram refuses one: the rest waits an hour, then goes on from that one */
  mock.state.failNext.set('setMyCommands', { code: 400, description: 'Bad Request: BOT_COMMANDS_TOO_MUCH' });
  const refused = await dm(U.ali, '/help');
  assert.equal(sent(refused, 'setMyCommands').length, 1);
  assert.equal(sent(await dm(U.ali, '/help'), 'setMyCommands').length, 0, 'waits');
  tick(3601);
  for (let k = 0; k < 6 && row("SELECT value FROM aegis_kv WHERE key = 'cmd_rev'").value !== COMMANDS_REV; k += 1) c.push(...(await dm(U.ali, '/help')));
  assert.equal(sent(c, 'setMyCommands').length, 14, 'each language once, the refused one again');
  assert.equal(sent(c, 'setMyDefaultAdministratorRights').length, 2);
  assert.equal(row("SELECT value FROM aegis_kv WHERE key = 'cmd_rev'").value, COMMANDS_REV);
  assert.equal(sent(await dm(U.ali, '/help'), 'setMyCommands').length, 0, 'once');
});

await scenario('✨ inline mode: @bot <text> in any chat gives the text in many styles plus a Hafez reading, a Khayyam quatrain and a famous poem; empty → a hint; fun off globally → nothing', async () => {
  let qid = 0;
  const inlineQ = async (from, query) => {
    await run(H.inline_query, { id: `iq${++qid}`, from, query, offset: '' });
    return mock.state.inline;
  };
  const a = await inlineQ(U.ali, 'hello');
  assert.ok(a.results.length >= 20 && a.results.length <= 50, String(a.results.length));
  const fonts = a.results.filter((r) => r.id.startsWith('f'));
  assert.ok(fonts.length >= 15 && fonts.every((r) => r.input_message_content.message_text !== 'hello' && !r.input_message_content.parse_mode));
  assert.ok(fonts.some((r) => r.input_message_content.message_text === '𝐡𝐞𝐥𝐥𝐨' || /𝒉𝒆𝒍𝒍𝒐|𝗵𝗲𝗹𝗹𝗼|ʜᴇʟʟᴏ/u.test(r.input_message_content.message_text)), 'a Unicode font');
  assert.match(fonts[0].description, /برای فرستادن بزنید/, 'Ali\'s language (Persian)');
  const [h, k, v] = ['h', 'k', 'v'].map((x) => a.results.find((r) => r.id.startsWith(x)));
  assert.match(h.title, /فال حافظ/);
  assert.match(h.input_message_content.message_text, /<blockquote expandable>/);
  assert.equal(h.input_message_content.parse_mode, 'HTML');
  assert.ok(h.reply_markup.inline_keyboard[0][0].url.startsWith('https://ganjoor.net/hafez/ghazal/sh'));
  assert.ok(k && v, 'Khayyam and a famous poem');
  assert.deepEqual([a.is_personal, a.cache_time, a.button.start_parameter], [true, 5, 'inline']);
  /* Persian text gets the Persian styles */
  const fa = await inlineQ(U.ali, 'سلام');
  assert.ok(fa.results.filter((r) => r.id.startsWith('f')).length >= 5);
  /* empty: a hint and the three readings; a stranger in their own language */
  const stranger = { id: 860000001, is_bot: false, first_name: 'Ива', language_code: 'ru' };
  const e = await inlineQ(stranger, '');
  assert.deepEqual(e.results.map((r) => r.id[0]), ['h', 'h', 'k', 'v'], 'the hint, then Hafez, Khayyam, a poem');
  assert.equal(e.results[0].id, 'hint');
  assert.match(e.results[0].input_message_content.message_text, /@aegis_test_bot/);
  assert.match(e.results[1].title, /Хафиз/);
  /* fun switched off for the whole bot: no results, only «Open Aegis» */
  rawDatabase().prepare("INSERT INTO aegis_kv (key, value) VALUES ('g_fun', '0') ON CONFLICT(key) DO UPDATE SET value = '0'").run();
  const off = await inlineQ(U.ali, 'hello');
  assert.deepEqual(off.results, []);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key = 'g_fun'").run();
});

await scenario('💓 the heartbeat: the owner\'s fresh signed call runs the timed work now and /status shows it; stale init data or anyone else is refused', async () => {
  const code = async (fn) => {
    try {
      await fn();
      return 'ok';
    } catch (e) {
      return (e && e.parameters && e.parameters.code) || String(e);
    }
  };
  const now = Math.floor(clock / 1000);
  assert.match(sent(await dm(U.owner, '/status'))[0].params.text, /💓 ضربان: هنوز نه/);
  rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'sec_sweep_at'").run();
  const r = await bcLive({ action: 'beat' }, { initData: { user: U.owner, auth_date: now - 10 } });
  assert.equal(r.ok, true);
  assert.equal(Number(row("SELECT value FROM aegis_kv WHERE key = 'beat_at'").value), now);
  assert.equal(Number(row("SELECT value FROM aegis_kv WHERE key = 'sec_sweep_at'").value), now, 'the sweeps ran');
  assert.match(sent(await dm(U.owner, '/status'))[0].params.text, /💓 ضربان: آخرین بار/);
  assert.equal(await code(() => bcLive({ action: 'beat' }, { initData: { user: U.owner, auth_date: now - 3600 } })), 'STALE');
  assert.equal(await code(() => bcLive({ action: 'beat' }, { initData: { user: U.owner } })), 'STALE', 'no auth_date');
  assert.equal(await code(() => bcLive({ action: 'beat' }, { initData: { user: U.ali, auth_date: now } })), 'OWNER_ONLY');
});

await scenario('🔎 the press log: every button press is kept 3 days with what the person saw (shown / silent) and any Bot API call that failed', async () => {
  const before = row('SELECT count(*) AS n FROM aegis_press_log').n;
  const c = await dm(U.ali, '/start');
  const mid = midOf(sent(c).at(-1));
  await press(U.ali, 'hp', mid);
  const last = row('SELECT * FROM aegis_press_log ORDER BY id DESC LIMIT 1');
  assert.deepEqual([last.data, last.outcome, last.user_id, last.chat_id], ['hp', 'shown', U.ali.id, U.ali.id]);
  assert.match(last.detail, /^in: private/);
  await press(U.ali, 'nop', mid);
  assert.deepEqual(['nop', 'silent'], ['data', 'outcome'].map((k) => row('SELECT * FROM aegis_press_log ORDER BY id DESC LIMIT 1')[k]));
  assert.equal(row('SELECT count(*) AS n FROM aegis_press_log').n, before + 2);
  const kinds = rows('SELECT DISTINCT kind FROM aegis_updates').map((r) => r.kind);
  assert.ok(kinds.includes('callback_query') && kinds.includes('message'), kinds.join(','));
});

await scenario('a private-chat button pressed without a private message (an inline message, no message, or a copy in a group) is never silent: it is handled in the private chat, or answered with a notice', async () => {
  const stray = { id: 860000201, is_bot: false, first_name: 'Stray', language_code: 'en' };
  const c = await dm(stray, '/start');
  assert.match(sent(c)[0].params.text, /Choose your language/);
  /* a button on an inline message: Telegram sends inline_message_id and no message */
  /* (the owner's panel buttons came in this way in production): that same message is edited in place */
  const im = mock.inlineMessage('AAQinline1', { text: 'Choose your language' });
  const r1 = await run(H.callback_query, { id: `cb${seq++}`, from: stray, chat_instance: 'x', inline_message_id: 'AAQinline1', data: 'lg:en' });
  assert.ok(r1.find((x) => x.method === 'answerCallbackQuery').params.text, 'answered with «language saved»');
  assert.equal(row('SELECT lang_set FROM aegis_users WHERE user_id = ?', stray.id).lang_set, 1);
  assert.equal(sent(r1).length, 0, 'no new message');
  const e1 = r1.filter((x) => x.method === 'editMessageText' && x.params.inline_message_id === 'AAQinline1');
  assert.equal(e1.length, 1, 'the inline message itself is edited');
  assert.notEqual(im.text, 'Choose your language');
  join(stray, -1001, -1002, -1004, -1005);
  const r2 = await run(H.callback_query, { id: `cb${seq++}`, from: stray, chat_instance: 'x', inline_message_id: 'AAQinline1', data: 'lg:zh' });
  assert.match(im.text, /你好/, 'the welcome, in Chinese, in the same message');
  assert.equal(sent(r2).length, 0);
  const r3 = await run(H.callback_query, { id: `cb${seq++}`, from: stray, chat_instance: 'x', inline_message_id: 'AAQinline1', data: 'hp' });
  assert.match(im.text, /帮助/, 'help in the same message');
  void r3;
  /* a message Telegram no longer lets Aegis edit: the screen goes to the private chat instead */
  const r3b = await run(H.callback_query, { id: `cb${seq++}`, from: stray, chat_instance: 'x', inline_message_id: 'AAQgone', data: 'hp' });
  assert.ok(sent(r3b).some((x) => x.params.chat_id === stray.id && /帮助/.test(x.params.text)), 'help in the private chat');
  const r4 = await run(H.callback_query, { id: `cb${seq++}`, from: stray, chat_instance: 'x', inline_message_id: 'AAQinline1', data: 'op' });
  assert.equal(sent(r4).length + r4.filter((x) => x.method === 'editMessageText').length, 0, 'the owner panel stays the owner\'s');
  /* the owner's panel on an inline message: every screen in the same message */
  const oim = mock.inlineMessage('AAQowner1', { text: 'panel' });
  const ro = await run(H.callback_query, { id: `cb${seq++}`, from: U.owner, chat_instance: 'y', inline_message_id: 'AAQowner1', data: 'op' });
  assert.equal(sent(ro).length, 0, 'no new message for the owner either');
  assert.ok(oim.markup && JSON.stringify(oim.markup).includes('"sa'), 'the owner panel, in place');
  const ro2 = await run(H.callback_query, { id: `cb${seq++}`, from: U.owner, chat_instance: 'y', inline_message_id: 'AAQowner1', data: 'cl' });
  assert.equal(sent(ro2).length, 0);
  assert.equal(row('SELECT detail FROM aegis_press_log ORDER BY id DESC LIMIT 1').detail.slice(0, 10), 'in: inline');
  /* no message at all, and a copy of the picker in a group: the language is still saved */
  await run(H.callback_query, { id: `cb${seq++}`, from: stray, chat_instance: 'x', data: 'lg:en' });
  assert.equal(row('SELECT lang FROM aegis_users WHERE user_id = ?', stray.id).lang, 'en');
  const g = { message_id: 1, date: 1, chat: { id: -1009988, type: 'supergroup', title: 'G' } };
  await run(H.callback_query, { id: `cb${seq++}`, from: stray, chat_instance: 'x', data: 'lg:fr', message: g });
  assert.equal(row('SELECT lang FROM aegis_users WHERE user_id = ?', stray.id).lang, 'fr');
  /* any other private-chat button in a group: a notice, not silence; the owner's buttons stay silent */
  const r5 = await run(H.callback_query, { id: `cb${seq++}`, from: stray, chat_instance: 'x', data: 'hp', message: g });
  const a5 = r5.find((x) => x.method === 'answerCallbackQuery');
  assert.deepEqual([a5.params.show_alert, /\/start/.test(a5.params.text), /@aegis_test_bot/.test(a5.params.text)], [true, true, true]);
  assert.equal(row('SELECT outcome FROM aegis_press_log ORDER BY id DESC LIMIT 1').outcome, 'shown');
  const r6 = await run(H.callback_query, { id: `cb${seq++}`, from: stray, chat_instance: 'x', data: 'op', message: g });
  assert.equal(r6.find((x) => x.method === 'answerCallbackQuery').params.text, undefined);
});

await scenario('⏱ the scheduler: a broadcast finishes by itself (Aegis wakes itself with a stopped poll, nobody presses anything); a post in the wake channel is a tick that runs the due work; the hourly cap', async () => {
  const kvv = (k) => (row('SELECT value FROM aegis_kv WHERE key = ?', k) || {}).value;
  const own = midOf(sent(await dm(U.owner, '/staff'))[0]);
  assert.ok(kb(mock.get(OWNER_ID, own)).some((b) => b.callback_data === 'sa:w'));
  await press(U.owner, 'sa:w', own);
  assert.match(mock.get(OWNER_ID, own).plain, /زمان‌بند[^]*پیوی خود شما[^]*آخرین بیدارباش: هیچ‌وقت[^]*cron-job\.org/);
  /* a broadcast to every user, started and then left alone */
  const b = await newBroadcast('u', 'c', 'Scheduler test');
  await press(U.owner, `bc:go:${b.id}`, b.card);
  let wakes = 0;
  for (let i = 0; i < 40 && row('SELECT status FROM aegis_broadcasts WHERE id = ?', b.id).status === 'running'; i += 1) {
    const pending = String(kvv('wake_poll') || '');
    if (!pending.includes('@') || pending.startsWith('claim@')) {
      tick(2);
      await dm(U.ali, '/help'); /* nothing pending yet: an ordinary update moves it and asks for a wake */
      continue;
    }
    /* what Telegram does after stopPoll: a `poll` update for the closed poll — a fresh run (a moment later) */
    tick(i % 2 ? 2 : 0);
    const r = await run(H.poll, { id: pending.split('@')[0], question: '⏱', options: [{ text: '·', voter_count: 0 }, { text: '··', voter_count: 0 }], total_voter_count: 0, is_closed: true, is_anonymous: true, type: 'regular', allows_multiple_answers: false });
    assert.ok(r.some((x) => x.method === 'copyMessage') || r.some((x) => x.method === 'sendPoll'), 'a woken run sends a batch, or wakes again when it is too soon');
    wakes += 1;
  }
  assert.equal(row('SELECT status FROM aegis_broadcasts WHERE id = ?', b.id).status, 'done', 'finished by itself');
  assert.ok(wakes >= 1, String(wakes));
  assert.ok(Number(kvv('wake_last')) > 0);
  assert.equal(String(kvv('wake_poll') || ''), '', 'nothing pending once it is done');
  /* the wake polls were stopped and deleted: none is left in the owner's chat */
  assert.ok(![...mock.state.messages.values()].some((m) => m.chat === OWNER_ID && m.kind === 'poll' && m.text === '⏱'));
  /* a stray closed poll that isn't ours runs nothing special */
  const stray = await run(H.poll, { id: 'not-ours', question: 'x', options: [], total_voter_count: 0, is_closed: true, is_anonymous: true, type: 'regular', allows_multiple_answers: false });
  assert.equal(stray.filter((x) => x.method === 'copyMessage').length, 0);
  /* the outside clock: a private wake channel, then a post there is a tick */
  const WK = -1009990;
  mock.addChat({ id: WK, type: 'channel', title: 'Wake', botRights: { can_post_messages: true, can_delete_messages: true, can_edit_messages: true } });
  await press(U.owner, 'sa:w:c', own);
  const set = await dm(U.owner, null, { forward_origin: { type: 'channel', chat: { id: WK, type: 'channel', title: 'Wake' }, message_id: 1, date: 0 }, text: 'x' });
  assert.match(sent(set).at(-1).params.text, /بیدارباش‌ها و تیک‌ها: ⁨?Wake/);
  assert.equal(Number(kvv('wake_chat')), WK);
  rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'sec_sweep_at'").run();
  const pid = 1;
  mock.channelPost(WK, pid, { text: 'tick', plain: 'tick' });
  const tk = await run(H.channel_post, { message_id: pid, chat: { id: WK, type: 'channel', title: 'Wake' }, date: nowS(), text: 'tick' });
  assert.ok(tk.some((x) => x.method === 'deleteMessage' && x.params.chat_id === WK && x.params.message_id === pid), 'the tick post is deleted');
  assert.ok(Number(kvv('tick_last')) > 0);
  assert.equal(Number(kvv('sec_sweep_at')), nowS(), 'the due work ran');
  /* the hourly cap stops a runaway loop */
  rawDatabase().prepare("INSERT INTO aegis_kv (key, value) VALUES ('wake_rate', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(`${Math.floor(nowS() / 3600)}:600`);
  await press(U.owner, 'sa:w:t', own);
  assert.match(mock.get(OWNER_ID, own).plain, /سقف این ساعت پر شده/);
  await press(U.owner, 'sa:w:x', own);
  assert.equal(kvv('wake_chat'), null);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key IN ('wake_rate', 'wake_poll')").run();
});

await scenario('⏱ the clock reaches quiet chats: a timed mute ends on time (its notice says so, without buttons), the weekly report, today\'s birthdays from 8:00, the daily outside-admin reminder; the automatic weekly backup, a file per run', async () => {
  const kvv = (k) => (row('SELECT value FROM aegis_kv WHERE key = ?', k) || {}).value;
  const chatRow = (id) => row('SELECT * FROM aegis_chats WHERE chat_id = ?', id);
  /* nobody writes in these groups: a post elsewhere (or the outside clock's tick) runs the minute's sweep */
  const sweep = async () => {
    rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'sec_sweep_at'").run();
    return dm(U.ali, '/help');
  };
  rawDatabase().prepare("UPDATE aegis_punishments SET status = 'expired' WHERE status = 'active' AND until > 0").run();
  rawDatabase().prepare('UPDATE aegis_chats SET weekly_at = ?, reminded_at = ?, fun_due = 0').run(nowS(), nowS());
  rawDatabase().prepare('UPDATE aegis_chats SET active = 1 WHERE chat_id = ?').run(IOTA); /* Aegis is back in Iota (the team made it leave) */
  /* a timed mute */
  tick(61);
  const m = await imsg(Q.olga, '/mute 10m quiet please', iReply(P9.lux));
  const nt = toChat(m, IOTA).find((c) => /Mute/.test(c.params.text || ''));
  assert.ok(nt, JSON.stringify(inIota(m)));
  const p = row("SELECT * FROM aegis_punishments WHERE chat_id = ? AND user_id = ? AND kind = 'mute' ORDER BY id DESC LIMIT 1", IOTA, P9.lux.id);
  assert.deepEqual([Number(p.notice_chat), Number(p.notice_msg)], [IOTA, midOf(nt)]);
  assert.ok(nt.params.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === `pu:${p.id}`));
  tick(5 * 60);
  await sweep();
  assert.equal(row('SELECT status FROM aegis_punishments WHERE id = ?', p.id).status, 'active', 'not before its time');
  tick(6 * 60);
  const s1 = await sweep();
  assert.equal(row('SELECT status FROM aegis_punishments WHERE id = ?', p.id).status, 'expired');
  const ed = s1.find((x) => x.method === 'editMessageText' && x.params.chat_id === IOTA && x.params.message_id === Number(p.notice_msg));
  assert.ok(ed, `the notice is rewritten: ${JSON.stringify(s1.map((x) => [x.method, x.params.chat_id, x.params.message_id, String(x.params.text || '').slice(0, 60)]))}`);
  assert.match(ed.params.text, /🔇[^]*Mute[^]*quiet please[^]*⏱ Over: the time ran out and Telegram lifted it\./);
  assert.deepEqual(ed.params.reply_markup.inline_keyboard, [], 'no undo or appeal button any more');
  assert.equal(toChat(await sweep(), IOTA).length, 0, 'once');
  /* the weekly report of a quiet group */
  rawDatabase().prepare('UPDATE aegis_chats SET weekly_at = ? WHERE chat_id = ?').run(nowS() - 7 * 86400 - 60, DELTA);
  const s2 = await sweep();
  const reports = sent(s2).filter((x) => /📬 <b>Weekly report — ⁨Delta⁩/.test(x.params.text || ''));
  assert.deepEqual(reports.map((x) => x.params.chat_id), [Q.olga.id]);
  assert.equal(chatRow(DELTA).weekly_at, nowS());
  /* switched off: the clock lets go of it (it starts again with the first message once it's on) */
  iSet('weekly_on', '0');
  rawDatabase().prepare('UPDATE aegis_chats SET weekly_at = ? WHERE chat_id = ?').run(nowS() - 8 * 86400, IOTA);
  assert.equal(sent(await sweep()).filter((x) => /Weekly report — ⁨Iota/.test(x.params.text || '')).length, 0);
  assert.equal(chatRow(IOTA).weekly_at, 0);
  iSet('weekly_on', '1');
  /* a birthday tomorrow: greeted by the clock at 8:00 local time, nobody writing */
  iSet('tz', '0');
  const tomorrow = new Date((nowS() + 86400) * 1000);
  const md = `${String(tomorrow.getUTCMonth() + 1).padStart(2, '0')}-${String(tomorrow.getUTCDate()).padStart(2, '0')}`;
  tick(11);
  assert.match(inIota(await imsg(P9.kit, `/birthday ${md}`))[0], /🎂 Saved: ⁨Kit⁩/);
  assert.ok(Number(chatRow(IOTA).fun_due) > 0, 'the clock will look');
  const day = Math.floor(nowS() / 86400) + 1;
  tick(day * 86400 + 6 * 3600 - nowS());
  assert.ok(!inIota(await sweep()).some((x) => /Happy birthday/.test(x || '')), 'not at 6:00');
  assert.equal(Number(chatRow(IOTA).fun_due), day * 86400 + 8 * 3600);
  tick(2 * 3600 + 30);
  assert.ok(inIota(await sweep()).includes(`🎂🎉 Happy birthday, ${n('Kit')}!`), 'at 8:00');
  assert.equal(Number(chatRow(IOTA).fun_due), (day + 1) * 86400 + 8 * 3600, 'next morning');
  assert.ok(!inIota(await sweep()).some((x) => /Happy birthday/.test(x || '')), 'once');
  assert.ok(!inIota(await imsg(P9.nia, 'morning all')).some((x) => /Happy birthday/.test(x || '')), 'and not again with a message');
  iSet('tz', 'auto');
  /* the daily reminder about outside admins, in a group where nobody writes */
  rawDatabase().prepare('UPDATE aegis_chats SET reminded_at = ?').run(nowS());
  rawDatabase().prepare('UPDATE aegis_chats SET reminded_at = ? WHERE chat_id = ?').run(nowS() - 25 * 3600, ALPHA);
  const s4 = await sweep();
  assert.match((toChat(s4, ALPHA)[0] || { params: {} }).params.text || '', /Admins not appointed through Aegis \(\d\)/);
  assert.equal(chatRow(ALPHA).reminded_at, nowS());
  assert.equal(toChat(await sweep(), ALPHA).length, 0, 'once a day');
  /* a chat with nothing to say there (a channel) is looked at again in about a day */
  const CH = Number(row("SELECT chat_id FROM aegis_chats WHERE type = 'channel' AND active = 1 AND registered = 1 LIMIT 1").chat_id);
  rawDatabase().prepare('UPDATE aegis_chats SET reminder = 1, reminded_at = ? WHERE chat_id = ?').run(nowS() - 25 * 3600, CH);
  assert.equal(toChat(await sweep(), CH).length, 0, 'nothing is posted in a channel');
  const again = Number(chatRow(CH).reminded_at);
  assert.ok(again > nowS() - 3600 && again < nowS(), String(again - nowS()));
  /* the automatic weekly backup: the week starts with the first run; then the global file and one file of chats per run, the bot waking itself in between */
  rawDatabase().prepare("UPDATE aegis_kv SET value = '1' WHERE key = 'abk_on'").run();
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key IN ('abk_at', 'abk_off', 'wake_poll', 'wake_rate')").run();
  await dm(U.ali, '/help');
  assert.equal(Number(kvv('abk_at')), nowS(), 'the week starts');
  tick(7 * 86400 + 1);
  const docs = [];
  const first = await dm(U.ali, '/help');
  docs.push(...first.filter((x) => x.method === 'sendDocument' && x.params.chat_id === OWNER_ID));
  assert.equal(docs.length, 1, 'the global file first');
  assert.match(docs[0].params.caption, /پشتیبان خودکار هفتگی/);
  for (let i = 0; i < 12 && kvv('abk_off') !== ''; i += 1) {
    const pending = String(kvv('wake_poll') || '');
    assert.ok(pending.includes('@') && !pending.startsWith('claim@'), `a wake is on its way: ${pending}`);
    const r = await run(H.poll, { id: pending.split('@')[0], question: '⏱', options: [{ text: '·', voter_count: 0 }, { text: '··', voter_count: 0 }], total_voter_count: 0, is_closed: true, is_anonymous: true, type: 'regular', allows_multiple_answers: false });
    docs.push(...r.filter((x) => x.method === 'sendDocument' && x.params.chat_id === OWNER_ID));
  }
  assert.equal(kvv('abk_off'), '', 'done');
  const active = row('SELECT count(*) AS n FROM aegis_chats WHERE active = 1').n;
  assert.equal(docs.length, 1 + Math.ceil(active / 25), `${docs.length} files for ${active} chats`);
  assert.ok(docs.slice(1).every((d) => /aegis-chats-\d+-/.test(d.params.document.name || d.params.document.filename || JSON.stringify(d.params.document))));
  const quiet = await dm(U.ali, '/help');
  assert.equal(quiet.filter((x) => x.method === 'sendDocument').length, 0, 'once a week');
  /* the owner turns it off in /staff → Backups */
  const own = midOf(sent(await dm(U.owner, '/staff'))[0]);
  await press(U.owner, 'sa:b', own);
  assert.match(mock.get(OWNER_ID, own).plain, /پشتیبان خودکار: روشن[^]*بعدی: \d{4}-/);
  await press(U.owner, 'sa:b:a', own);
  assert.match(mock.get(OWNER_ID, own).plain, /پشتیبان خودکار هفتگی خاموش شد/);
  assert.equal(kvv('abk_on'), '0');
  rawDatabase().prepare('UPDATE aegis_chats SET active = 0 WHERE chat_id = ?').run(IOTA);
});

await scenario('🖼 an album broadcast: its parts arrive one update each; once none came for 2 s (the bot wakes itself to look) one preview and one confirm card; sent to every group as one album with copyMessages, without buttons', async () => {
  const kvv = (k) => (row('SELECT value FROM aegis_kv WHERE key = ?', k) || {}).value;
  const wakeRun = () => {
    const pending = String(kvv('wake_poll') || '');
    assert.ok(pending.includes('@') && !pending.startsWith('claim@'), `a wake is on its way: ${pending}`);
    return run(H.poll, { id: pending.split('@')[0], question: '⏱', options: [{ text: '·', voter_count: 0 }, { text: '··', voter_count: 0 }], total_voter_count: 0, is_closed: true, is_anonymous: true, type: 'regular', allows_multiple_answers: false });
  };
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key IN ('wake_poll', 'wake_rate', 'wake_chat')").run();
  assert.equal(row("SELECT count(*) AS n FROM aegis_broadcasts WHERE status IN ('running', 'paused', 'queued')").n, 0);
  const own = midOf(sent(await dm(U.owner, '/panel'))[0]);
  for (const d of ['ob', 'ob:n', 'ob:a:g', 'ob:m:g:c']) await press(U.owner, d, own);
  assert.match(mock.get(OWNER_ID, own).plain, /آلبوم \(تا ۱۰ عکس یا ویدیو\) یکجا و بدون دکمه/);
  const parts = [];
  for (let i = 0; i < 3; i += 1) {
    parts.push(msgId);
    const r = await dm(U.owner, null, { photo: [{ file_id: `al${i}` }], media_group_id: 'alb-1', ...(i === 0 ? { caption: 'Album test' } : {}) });
    assert.equal(sent(r).length, 0, 'nothing shown while the parts come in');
  }
  const d = row("SELECT * FROM aegis_broadcasts WHERE album = 'alb-1'");
  assert.equal(d.status, 'collecting');
  assert.deepEqual(JSON.parse(d.msg_ids).sort((a, b) => a - b), parts);
  assert.equal(Number(d.message_id), parts[0]);
  /* the wake comes back at once: too soon after the last part, so it wakes again */
  const w1 = await wakeRun();
  assert.equal(sent(w1).length + sent(w1, 'copyMessages').length, 0);
  tick(3);
  const w2 = await wakeRun();
  const pv = sent(w2, 'copyMessages');
  assert.equal(pv.length, 1);
  assert.deepEqual([pv[0].params.chat_id, pv[0].params.message_ids], [OWNER_ID, parts], 'the preview: the album as it will go');
  const card = sent(w2).find((x) => /آلبوم \(۳ مورد\)/.test(x.params.text));
  assert.ok(card, JSON.stringify(sent(w2).map((x) => x.params.text)));
  assert.match(card.params.text, /تلگرام روی آلبوم دکمه نمی‌گذارد/);
  assert.deepEqual(card.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data), [`bc:go:${d.id}`, `bc:no:${d.id}`], 'no buttons to add');
  assert.equal(row('SELECT status FROM aegis_broadcasts WHERE id = ?', d.id).status, 'draft');
  assert.equal(String(kvv('wake_poll') || ''), '', 'nothing left to wait for');
  /* a part that comes after the album closed starts nothing */
  const before = row('SELECT count(*) AS n FROM aegis_broadcasts').n;
  const late = await dm(U.owner, null, { photo: [{ file_id: 'al9' }], media_group_id: 'alb-1' });
  assert.equal(sent(late, 'copyMessages').length, 0);
  assert.equal(row('SELECT count(*) AS n FROM aegis_broadcasts').n, before);
  assert.deepEqual(JSON.parse(row('SELECT msg_ids FROM aegis_broadcasts WHERE id = ?', d.id).msg_ids), parts);
  /* send: one album to every group, a batch counting each part */
  const go = await press(U.owner, `bc:go:${d.id}`, midOf(card));
  assert.ok(sent(go.calls, 'copyMessages').length >= 1);
  for (let i = 0; i < 30 && row('SELECT status FROM aegis_broadcasts WHERE id = ?', d.id).status === 'running'; i += 1) {
    tick(2);
    await press(U.owner, `bc:nx:${d.id}`, midOf(card));
  }
  const done = row('SELECT * FROM aegis_broadcasts WHERE id = ?', d.id);
  assert.equal(done.status, 'done');
  const copies = mock.state.calls.filter((c) => c.method === 'copyMessages' && c.params.from_chat_id === OWNER_ID && c.params.chat_id !== OWNER_ID && JSON.stringify(c.params.message_ids) === JSON.stringify(parts));
  const okTo = copies.filter((c) => c.result.ok).map((c) => c.params.chat_id);
  assert.equal(new Set(okTo).size, okTo.length, 'one album per group');
  assert.equal(Number(done.sent), okTo.length);
  assert.ok(okTo.length >= 2, String(okTo.length));
  assert.ok(okTo.every((id) => id < 0));
  assert.ok(!copies.some((c) => c.params.reply_markup), 'no buttons on albums');
});

await scenario('🔔 the symbolic-hour bell at 11:11 and 22:22 (rung on time only), ⚖️ a decision reminder sent privately 7 days later — both by the clock', async () => {
  rawDatabase().prepare('UPDATE aegis_chats SET active = 1 WHERE chat_id = ?').run(IOTA);
  const sweep = async () => {
    rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'sec_sweep_at'").run();
    return dm(U.ali, '/help');
  };
  const bellAt = () => (row('SELECT due_at FROM aegis_timers WHERE key = ?', `bell:${IOTA}`) || {}).due_at;
  iSet('tz', '0');
  iSet('fx_bell', '1,a,10,20,0');
  const day = Math.floor(nowS() / 86400) + 1;
  tick(day * 86400 + 10 * 3600 - nowS());
  assert.equal(inIota(await imsg(P9.kit, '/bell'))[0], '🔔 The next symbolic-hour bell here: 11:11.');
  assert.equal(bellAt(), day * 86400 + (11 * 60 + 11) * 60);
  tick(71 * 60 + 20);
  const ring = inIota(await sweep());
  assert.ok(ring.some((x) => /^🔔 <b>11:11<\/b> — a symbolic hour\n\S/.test(x || '')), JSON.stringify(ring));
  assert.equal(bellAt(), day * 86400 + (22 * 60 + 22) * 60, 'then 22:22');
  /* the clock didn't tick at 22:22: a bell that would come 18 minutes late is skipped */
  tick((22 * 60 + 40) * 60 - (11 * 3600 + 11 * 60 + 20));
  assert.ok(!inIota(await sweep()).some((x) => /🔔/.test(x || '')), 'skipped');
  assert.equal(bellAt(), (day + 1) * 86400 + (11 * 60 + 11) * 60);
  /* switched off: nothing more, and the timer is gone */
  iSet('fx_bell', '0,a,10,20,0');
  tick((day + 1) * 86400 + (11 * 60 + 11) * 60 + 10 - nowS());
  assert.ok(!inIota(await sweep()).some((x) => /🔔/.test(x || '')));
  assert.equal(bellAt(), undefined);
  iSet('tz', 'auto');
  /* the decision reminder: two buttons under the result; the clock writes privately on the day */
  tick(60);
  const dq = toChat(await imsg(P9.ivy, '/decide tea | coffee'), IOTA)[0];
  const mid = midOf(dq);
  let ans = '';
  for (const c of 'aaaaaaaa') {
    ans += c;
    await gpress(P9.ivy, IOTA, `fn:d:${ans}`, mid);
  }
  assert.deepEqual(dataOf(mock.get(IOTA, mid)), [`fn:d:${ans}:r7`, `fn:d:${ans}:r30`]);
  const other = await gpress(P9.kit, IOTA, `fn:d:${ans}:r7`, mid);
  assert.ok(other.alert && /Only the one who asked/.test(other.toast));
  const set = await gpress(P9.ivy, IOTA, `fn:d:${ans}:r7`, mid);
  assert.ok(set.alert);
  assert.match(set.toast, /in private in 7 days/);
  const tm = row("SELECT * FROM aegis_timers WHERE kind = 'decide' AND user_id = ?", P9.ivy.id);
  assert.equal(tm.due_at, nowS() + 7 * 86400);
  await gpress(P9.ivy, IOTA, `fn:d:${ans}:r7`, mid);
  assert.equal(row("SELECT count(*) AS n FROM aegis_timers WHERE kind = 'decide' AND user_id = ?", P9.ivy.id).n, 1, 'pressed twice: one reminder');
  tick(6 * 86400);
  assert.ok(!sent(await sweep()).some((x) => x.params.chat_id === P9.ivy.id), 'not before its day');
  tick(86400 + 60);
  const pm = sent(await sweep()).find((x) => x.params.chat_id === P9.ivy.id);
  assert.ok(pm, 'sent privately');
  assert.match(pm.params.text, /⚖️ <b>Decision reminder<\/b>\n\n7 days ago you were deciding: ⁨tea⁩ or ⁨coffee⁩\.\nThe questions leaned to: ⁨tea⁩\.\n\nWhat did you choose/);
  assert.equal(row("SELECT count(*) AS n FROM aegis_timers WHERE kind = 'decide'").n, 0, 'once');
  rawDatabase().prepare('UPDATE aegis_chats SET active = 0 WHERE chat_id = ?').run(IOTA);
});

const noteMotherFor = (ctx, i) => { if (!ctx.mother) ctx.mother = []; ctx.mother.push(['chat', { event: 'added', chat_id: -1 - i, type: 'group' }]); };
await scenario('🛰 the mother bot: linked from /staff, every report signed like wanger-news (HMAC-SHA256 of «ts.body»), counts and ids only', async () => {
  const kvv = (k) => (row('SELECT value FROM aegis_kv WHERE key = ?', k) || {}).value;
  const URL_ = 'https://mother.example.org/aegis/report';
  const SECRET = 'm0ther-Secret_0123456789abcdef';
  const net = [];
  let reply = 200;
  stubFetch(async (url, opts) => {
    net.push({ url: String(url), opts });
    return { ok: reply >= 200 && reply < 300, status: reply, json: async () => ({}), text: async () => '' };
  });
  const own = midOf(sent(await dm(U.owner, '/staff'))[0]);
  assert.ok(kb(mock.get(OWNER_ID, own)).some((b) => b.callback_data === 'sa:m'), 'a glass button in the management panel');
  await press(U.owner, 'sa:m', own);
  assert.match(mock.get(OWNER_ID, own).plain, /ربات مادر[^]*وصل نیست[^]*X-Wanger-Signature[^]*فرمان‌های امضاشده/);
  /* nobody else gets in */
  const strangerTry = await press(U.dan, 'sa:m:u', own);
  assert.equal(row("SELECT kind FROM aegis_states WHERE user_id = ?", U.dan.id), undefined, strangerTry.toast);
  await press(U.owner, 'sa:m:u', own);
  assert.match(sent(await dm(U.owner, 'http://mother.example.org/x')).at(-1).params.text, /https:\/\//, 'plain http is refused');
  assert.match(sent(await dm(U.owner, URL_)).at(-1).params.text, /mother\.example\.org[^]*۱۶ تا ۲۵۶/);
  const short_ = await dm(U.owner, 'too-short');
  assert.ok(short_.some((x) => x.method === 'deleteMessage'), 'even a bad secret is deleted');
  assert.match(sent(short_).at(-1).params.text, /۱۶ تا ۲۵۶/);
  assert.equal(net.length, 0, 'nothing sent before the link is complete');
  const linked = await dm(U.owner, SECRET);
  assert.ok(linked.some((x) => x.method === 'deleteMessage' && x.params.chat_id === OWNER_ID), 'the secret message is deleted');
  assert.match(sent(linked).at(-1).params.text, /✅ وصل شد/);
  assert.ok(!mock.state.calls.some((c) => JSON.stringify(c.params || {}).includes(SECRET)), 'the secret is never shown');
  assert.deepEqual(net.map((x) => x.opts.headers['X-Wanger-Event']), ['ping', 'daily'], 'the ping, then the first daily report on the same update');
  for (const { url, opts } of net) {
    assert.equal(url, URL_);
    assert.equal(opts.method, 'POST');
    const h = opts.headers;
    assert.equal(h['Content-Type'], 'application/json');
    assert.equal(h['User-Agent'], `aegis/${VERSION}`);
    assert.equal(h['X-Wanger-Timestamp'], String(nowS()));
    const want = 'sha256=' + createHmac('sha256', SECRET).update(`${h['X-Wanger-Timestamp']}.${opts.body}`).digest('hex');
    assert.equal(h['X-Wanger-Signature'], want, 'the receiver can verify it');
    const doc = JSON.parse(opts.body);
    assert.deepEqual(Object.keys(doc), ['bot', 'version', 'kind', 'sent_at', 'payload']);
    assert.equal(doc.bot, 'aegis');
    assert.equal(doc.version, VERSION);
    assert.equal(doc.kind, h['X-Wanger-Event']);
    assert.equal(doc.sent_at, new Date(nowS() * 1000).toISOString());
  }
  const daily = JSON.parse(net[1].opts.body).payload;
  for (const k of ['users', 'groups', 'channels', 'registered', 'errors_24h', 'new_users_24h', 'active_users_24h', 'late_jobs', 'stars_30d', 'stars_payments_30d',
    'stars_monthly_supporters', 'stars_total']) assert.equal(typeof daily[k], 'number', k);
  assert.equal(daily.stars_support_on, false);
  assert.equal(daily.shutdown, false);
  assert.ok(!/"(title|first_name|text|message|username)"/.test(net[1].opts.body), 'counts only');
  assert.equal(kvv('mother_secret'), SECRET);
  assert.equal(kvv('mother_n'), '2');
  /* the daily report once a day */
  net.length = 0;
  tick(3600);
  await dm(U.owner, '/staff');
  assert.equal(net.length, 0, 'not again within the day');
  tick(86400);
  await dm(U.dan, '/help');
  assert.deepEqual(net.map((x) => x.opts.headers['X-Wanger-Event']), ['daily'], 'any update carries it, once a day');
  /* Aegis added to a chat and removed: the chat's id and type, never its title */
  net.length = 0;
  const MU = -1009990;
  const mu = mock.addChat({ id: MU, type: 'supergroup', title: 'Mu secret title', count: 9, botAdmin: false });
  mu.admins.set(P.carol.id, { status: 'creator', user: P.carol });
  await botChange({ id: MU, type: 'supergroup', title: 'Mu secret title' }, P.carol, 'left', 'member');
  await botChange({ id: MU, type: 'supergroup', title: 'Mu secret title' }, P.carol, 'member', 'left');
  assert.deepEqual(net.map((x) => JSON.parse(x.opts.body).payload), [{ event: 'added', chat_id: MU, type: 'supergroup' }, { event: 'removed', chat_id: MU, type: 'supergroup' }]);
  assert.ok(!net.some((x) => x.opts.body.includes('Mu secret')));
  /* an error: where and which code, never the message; one per 5 minutes */
  net.length = 0;
  const { record } = await import('../tgcloud/lib/core/errors.js');
  const { mother } = await import('../tgcloud/lib/engines/system.js');
  const ctxA = {};
  await record(ctxA, new TypeError('private detail 1'), { source: 'e2e.mother', notify: false });
  await record(ctxA, new TypeError('private detail 2'), { source: 'e2e.mother', notify: false });
  assert.equal(await mother.flush(ctxA, { daily: false }), 1, 'two errors in one update: one report');
  assert.deepEqual(JSON.parse(net[0].opts.body).payload, { source: 'e2e.mother', code: 'TypeError', update_id: 0 });
  assert.ok(!net[0].opts.body.includes('private detail'));
  const ctxB = {};
  await record(ctxB, new Error('x'), { source: 'e2e.mother', notify: false });
  assert.equal(await mother.flush(ctxB, { daily: false }), 0, 'not again within 5 minutes');
  tick(301);
  const ctxC = {};
  await record(ctxC, new Error('x'), { source: 'e2e.mother', notify: false });
  assert.equal(await mother.flush(ctxC, { daily: false }), 1);
  rawDatabase().prepare("DELETE FROM aegis_errors WHERE source = 'e2e.mother'").run();
  for (let i = errors.length - 1; i >= 0; i -= 1) if (/e2e\.mother/.test(errors[i])) errors.splice(i, 1);
  /* the mother bot refuses: remembered and shown, never in the way */
  reply = 401;
  net.length = 0;
  await press(U.owner, 'sa:m:t', own);
  assert.match(mock.get(OWNER_ID, own).plain, /❌ پینگ پذیرفته نشد: HTTP 401[^]*آخرین خطا: HTTP 401/);
  const ctxD = {};
  for (let i = 0; i < 5; i += 1) noteMotherFor(ctxD, i);
  assert.equal(await mother.flush(ctxD, { daily: false }), 0);
  assert.equal(net.length, 2, 'the ping, then one try of the five notes: none after the first failure');
  /* the network is down: the same, never an exception */
  stubFetch(async () => { throw new TypeError('fetch failed'); });
  await press(U.owner, 'sa:m:t', own);
  assert.match(mock.get(OWNER_ID, own).plain, /unreachable \(TypeError\)/);
  reply = 200;
  stubFetch(async (url, opts) => {
    net.push({ url: String(url), opts });
    return { ok: true, status: 200, json: async () => ({}) };
  });
  await press(U.owner, 'sa:m:t', own);
  assert.match(mock.get(OWNER_ID, own).plain, /✅ ربات مادر پینگ امضاشده را پذیرفت[^]*🟢 وصل است/);
  assert.doesNotMatch(mock.get(OWNER_ID, own).plain, /آخرین خطا/, 'an older failure is no longer shown');
  /* unlinked: forgotten, and nothing more goes out */
  await press(U.owner, 'sa:m:x', own);
  await press(U.owner, 'sa:m:x:y', own);
  assert.deepEqual([kvv('mother_url'), kvv('mother_secret')], [null, null]);
  net.length = 0;
  tick(86400 * 2);
  await dm(U.dan, '/help');
  assert.equal(net.length, 0);
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'system.mother_set'") && row("SELECT id FROM aegis_audit WHERE action = 'system.mother_removed'"));
  stubFetch(null);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key LIKE 'mother_%'").run();
});

await scenario('🛰 the mother bot\'s commands: off until the owner allows them; signed in its answers or posted in the clock channel; fresh, once per id; questions vs control; the owner told; results reported back', async () => {
  const kvv = (k) => (row('SELECT value FROM aegis_kv WHERE key = ?', k) || {}).value;
  const URL_ = 'https://mother.example.org/aegis/report';
  const sig = (secret, ts, body) => 'sha256=' + createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
  /* the platform's response headers: .get() by any case */
  class Headers {
    constructor(h = {}) { this.h = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v])); }
    get(k) { return this.h[String(k).toLowerCase()] ?? null; }
  }
  const answer = (secret, doc, { ts = nowS(), bad = false } = {}) => {
    const body = JSON.stringify(doc);
    return { ok: true, status: 200, headers: new Headers({ 'X-Wanger-Timestamp': String(ts), 'X-Wanger-Signature': bad ? sig('another-secret-0123456789', ts, body) : sig(secret, ts, body) }), text: async () => body, json: async () => doc };
  };
  const plain = { ok: true, status: 200, headers: new Headers(), text: async () => '{"ok":true}', json: async () => ({ ok: true }) };
  const net = [];
  const answers = [];
  stubFetch(async (url, opts) => {
    net.push({ url: String(url), opts, doc: JSON.parse(opts.body) });
    return answers.length ? answers.shift() : plain;
  });
  const kinds = () => net.map((x) => x.doc.kind);
  const own = midOf(sent(await dm(U.owner, '/staff'))[0]);
  await press(U.owner, 'sa:m', own);
  assert.ok(kb(mock.get(OWNER_ID, own)).some((b) => b.callback_data === 'sa:m:h' && /📖 نشانی، رمز و فرمان‌ها/.test(b.text)));
  /* where the address and the secret come from */
  await press(U.owner, 'sa:m:h', own);
  assert.match(mock.get(OWNER_ID, own).plain, /نشانی[^]*ربات مادر می‌دهد[^]*نه تلگرام[^]*رمز[^]*🎲 برایم بساز[^]*aegis\.cmd\.[^]*suspend_chat/);
  /* linked with a secret Aegis makes: shown once, then hidden by the button */
  await press(U.owner, 'sa:m:u', own);
  const asked = await dm(U.owner, URL_);
  const askMsg = sent(asked).at(-1);
  assert.ok(kb({ markup: askMsg.params.reply_markup }).some((b) => b.callback_data === 'sa:m:g'), '🎲 make one for me');
  const made = await press(U.owner, 'sa:m:g', midOf(askMsg));
  const SECRET = kvv('mother_secret');
  assert.match(SECRET, /^[A-Za-z0-9]{40}$/);
  const shown = mock.get(OWNER_ID, midOf(askMsg));
  assert.ok(shown.plain.includes(SECRET), 'shown once, to be copied');
  assert.match(shown.plain, /✅ وصل شد/);
  assert.ok(made.calls.some((c) => c.method === 'editMessageText'));
  await press(U.owner, 'sa:m', midOf(askMsg));
  assert.ok(!mock.get(OWNER_ID, midOf(askMsg)).plain.includes(SECRET), 'hidden again');
  assert.match(mock.get(OWNER_ID, midOf(askMsg)).plain, /فرمان‌های ربات مادر: خاموش/);
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'system.mother_set' AND details LIKE '%\"made\":true%'"));
  /* off: an answer that carries commands is not even read */
  net.length = 0;
  answers.push(answer(SECRET, { commands: [{ id: 'off-000001', cmd: 'status' }] }));
  await press(U.owner, 'sa:m:t', own);
  const { mother } = await import('../tgcloud/lib/engines/system.js');
  const ctx0 = {};
  noteMotherFor(ctx0, 1);
  answers.push(answer(SECRET, { commands: [{ id: 'off-000002', cmd: 'status' }] }));
  assert.equal(await mother.flush(ctx0, { daily: false }), 1);
  assert.equal(row('SELECT count(*) AS n FROM aegis_mother_cmds').n, 0);
  tick(120);
  await dm(U.dan, '/help');
  assert.ok(!kinds().includes('poll'), 'no polling while commands are off');
  /* questions only */
  await press(U.owner, 'sa:m:c:r', own);
  assert.equal(kvv('mother_cmds'), 'read');
  assert.match(mock.get(OWNER_ID, own).plain, /فرمان‌های ربات مادر: فقط پرسش/);
  net.length = 0;
  tick(61);
  const doc1 = { commands: [{ id: 'q-000001', cmd: 'status' }, { id: 'q-000002', cmd: 'shutdown' }, { id: 'q-000003', cmd: 'rm_rf' }, { id: 'x', cmd: 'ping' }] };
  answers.push(answer(SECRET, doc1));
  const polled = await dm(U.dan, '/help');
  assert.deepEqual(kinds(), ['poll', 'result'], 'nothing else to say: a poll; its answer\'s results at once');
  assert.deepEqual(net[0].doc.payload, { commands: 'read' });
  const res1 = net[1].doc.payload.results;
  assert.deepEqual(res1.map((r) => [r.id, r.cmd, r.status, r.via]), [['q-000001', 'status', 'done', 'reply'], ['q-000002', 'shutdown', 'refused', 'reply'], ['q-000003', 'rm_rf', 'refused', 'reply']], 'an id too short is skipped');
  assert.equal(typeof res1[0].result.users, 'number');
  assert.equal(res1[1].result, 'not allowed: questions only');
  assert.equal(kvv('shutdown'), '0', 'control refused');
  const noRlm = (x) => x.replace(/\u200F/g, '');
  const told1 = sent(polled).filter((x) => x.params.chat_id === OWNER_ID);
  assert.equal(told1.length, 1, 'the owner hears about the refused control command, not the question');
  assert.match(noRlm(told1[0].params.text), /ربات مادر شما فرمان فرستاد[^]*⛔️ خاموش کردن Aegis — not allowed: questions only/);
  assert.equal(row('SELECT count(*) AS n FROM aegis_mother_cmds WHERE reported = 0').n, 0, 'every result went back');
  /* the same document again (a copy, a repeat): nothing twice */
  net.length = 0;
  tick(61);
  answers.push(answer(SECRET, doc1));
  await dm(U.dan, '/help');
  assert.deepEqual(kinds(), ['poll']);
  assert.equal(row('SELECT count(*) AS n FROM aegis_mother_cmds').n, 3);
  /* a wrong signature, an old timestamp, an unsigned answer: refused; the owner told once an hour */
  net.length = 0;
  tick(61);
  answers.push(answer(SECRET, { commands: [{ id: 'bad-000001', cmd: 'status' }] }, { bad: true }));
  const badSig = await dm(U.dan, '/help');
  assert.equal(kvv('mother_cmd_err'), 'wrong signature (in an answer)');
  assert.match(sent(badSig).find((x) => x.params.chat_id === OWNER_ID).params.text, /یک فرمان برای Aegis رد شد: wrong signature/);
  tick(61);
  answers.push(answer(SECRET, { commands: [{ id: 'old-000001', cmd: 'status' }] }, { ts: nowS() - 400 }));
  const oldTs = await dm(U.dan, '/help');
  assert.equal(kvv('mother_cmd_err'), 'timestamp too old or too new (in an answer)');
  assert.ok(!sent(oldTs).some((x) => x.params.chat_id === OWNER_ID), 'not told again within the hour');
  tick(61);
  answers.push({ ...plain, text: async () => '{"commands":[{"id":"uns-000001","cmd":"status"}]}' });
  await dm(U.dan, '/help');
  assert.equal(kvv('mother_cmd_err'), 'unsigned answer (in an answer)');
  assert.equal(row("SELECT count(*) AS n FROM aegis_mother_cmds WHERE id IN ('bad-000001', 'old-000001', 'uns-000001')").n, 0);
  /* control: asked once more */
  await press(U.owner, 'sa:m:c:a', own);
  assert.match(mock.get(OWNER_ID, own).plain, /ربات مادر بتواند Aegis را کنترل کند؟/);
  assert.equal(kvv('mother_cmds'), 'read');
  await press(U.owner, 'sa:m:c:a:y', own);
  assert.equal(kvv('mother_cmds'), 'all');
  /* at once: a signed post in the clock channel (deleted, run — even «activate» while shut down) */
  const WK = -1009977;
  mock.addChat({ id: WK, type: 'channel', title: 'Clock', botRights: { can_post_messages: true, can_delete_messages: true, can_edit_messages: true } });
  rawDatabase().prepare("INSERT INTO aegis_kv (key, value) VALUES ('wake_chat', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(WK));
  const cmdPost = (doc, ts = nowS()) => {
    const body = JSON.stringify(doc);
    return `aegis.cmd.${ts}.${Buffer.from(body).toString('base64url')}.${sig(SECRET, ts, body).slice(7)}`;
  };
  let pid = 50;
  const postIn = async (text) => {
    pid += 1;
    mock.channelPost(WK, pid, { text, plain: text });
    return run(H.channel_post, { message_id: pid, chat: { id: WK, type: 'channel', title: 'Clock' }, date: nowS(), text });
  };
  net.length = 0;
  const p1 = await postIn(cmdPost({ to: 'aegis', commands: [{ id: 'p-000001', cmd: 'shutdown' }, { id: 'p-000002', cmd: 'notify_owner', args: { text: 'Backup <b>done</b> & checked' } }, { id: 'p-000003', cmd: 'pause_jobs' }] }));
  assert.ok(p1.some((x) => x.method === 'deleteMessage' && x.params.chat_id === WK && x.params.message_id === pid), 'the command post is deleted');
  assert.equal(kvv('shutdown'), '1');
  assert.equal(kvv('g_jobs'), '0');
  const toOwner = sent(p1).filter((x) => x.params.chat_id === OWNER_ID).map((x) => noRlm(x.params.text));
  assert.ok(toOwner.some((x) => /پیام از ربات مادر شما[^]*Backup &lt;b&gt;done&lt;\/b&gt; &amp; checked/.test(x)), 'its message, escaped');
  assert.ok(toOwner.some((x) => /✅ خاموش کردن Aegis — انجام شد[^]*✅ نگه داشتن کارهای زمان‌دار — انجام شد/.test(x)));
  assert.deepEqual(kinds(), ['result'], 'the results go back on the same update');
  assert.deepEqual(net[0].doc.payload.results.map((r) => [r.id, r.status, r.via]), [['p-000001', 'done', 'post'], ['p-000002', 'done', 'post'], ['p-000003', 'done', 'post']]);
  net.length = 0;
  const p2 = await postIn(cmdPost({ commands: [{ id: 'p-000004', cmd: 'activate' }, { id: 'p-000005', cmd: 'resume_jobs' }, { id: 'p-000006', cmd: 'suspend_chat', args: { chat_id: -1009999123 } }, { id: 'p-000007', cmd: 'suspend_chat', args: { chat_id: IOTA } }] }));
  assert.equal(kvv('shutdown'), '0', 'activated while shut down');
  assert.equal(kvv('g_jobs'), '1');
  assert.ok(Object.keys(JSON.parse(kvv('g_suspended') || '{}')).includes(String(IOTA)));
  const did2 = noRlm(sent(p2).find((x) => x.params.chat_id === OWNER_ID && /فرمان فرستاد/.test(x.params.text)).params.text);
  assert.match(did2, new RegExp(`⛔️ معلق کردن یک چت \\(args\\.chat_id\\) — unknown chat[^]*✅ معلق کردن یک چت \\(args\\.chat_id\\) \\(<code>${IOTA}</code>\\) — انجام شد`));
  /* the same post again, a stale one, a forged one: nothing happens */
  await postIn(cmdPost({ commands: [{ id: 'p-000004', cmd: 'shutdown' }] }));
  assert.equal(kvv('shutdown'), '0', 'an id is taken once');
  await postIn(cmdPost({ commands: [{ id: 'p-000008', cmd: 'shutdown' }] }, nowS() - 301));
  assert.equal(kvv('shutdown'), '0');
  assert.equal(kvv('mother_cmd_err'), 'timestamp too old or too new (in the channel)');
  await postIn(`aegis.cmd.${nowS()}.${Buffer.from('{"commands":[{"id":"p-000009","cmd":"shutdown"}]}').toString('base64url')}.${'0'.repeat(64)}`);
  assert.equal(kvv('shutdown'), '0');
  assert.equal(kvv('mother_cmd_err'), 'wrong signature (in the channel)');
  /* an ordinary post in the clock channel is still just a tick */
  const tickOnly = await postIn('tick');
  assert.ok(!sent(tickOnly).some((x) => x.params.chat_id === OWNER_ID));
  /* the screen lists them; every command is in the audit log, by Aegis (actor 0) */
  await press(U.owner, 'sa:m', own);
  const scr = mock.get(OWNER_ID, own).plain;
  assert.match(scr, /پرسش و کنترل[^]*آخرین فرمان‌ها:/);
  assert.ok(scr.includes('✅ suspend_chat · پست کانال') && scr.includes('⚠️ suspend_chat · پست کانال'), scr);
  assert.equal(row("SELECT count(*) AS n FROM aegis_audit WHERE action = 'system.mother_cmd' AND actor_id = 0").n, 10);
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'system.shutdown' AND actor_id = 0"));
  /* unlinking turns the commands off too */
  await press(U.owner, 'sa:m:x', own);
  await press(U.owner, 'sa:m:x:y', own);
  assert.equal(kvv('mother_cmds'), null);
  await postIn(cmdPost({ commands: [{ id: 'p-000010', cmd: 'shutdown' }] }));
  assert.equal(kvv('shutdown'), '0');
  stubFetch(null);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key LIKE 'mother_%' OR key IN ('wake_chat', 'g_suspended')").run();
  rawDatabase().prepare('DELETE FROM aegis_mother_cmds').run();
});

await scenario('🔒⚙️ a forced-join channel Aegis is an admin of but never set up: marked on the forced-join screen, set up at the owner\'s word (panel, protections, details in private)', async () => {
  const jp = midOf(sent(await dm(U.owner, '/panel'))[0]);
  const hide = row("SELECT id FROM aegis_join_channels WHERE chat_id = -1001");
  rawDatabase().prepare('DELETE FROM aegis_chats WHERE chat_id = -1001').run();
  await press(U.owner, 'oj', jp);
  let m = mock.get(OWNER_ID, jp);
  assert.match(m.plain, /کانالِ علامت‌خورده با ⚙️ برای عضویت اجباری کار می‌کنند/);
  assert.match(m.plain, /۱\. ✅ ⁨Hide i Seek⁩ — @HIDE_i_SEEK · ⚙️ راه‌اندازی نشده/);
  assert.match(m.plain, /⚠️ ⁨Wanger Bots⁩ — @wangerBots \(ربات ادمین نیست\)/, 'a channel where Aegis isn\'t an admin keeps its warning');
  assert.ok(dataOf(m).includes(`oj:s:${hide.id}`));
  const wanger = row("SELECT id FROM aegis_join_channels WHERE chat_id = -1003");
  assert.ok(!dataOf(m).includes(`oj:s:${wanger.id}`), 'nothing to set up where Aegis isn\'t an admin');
  const r = await press(U.owner, `oj:s:${hide.id}`, jp);
  const c = row('SELECT * FROM aegis_chats WHERE chat_id = -1001');
  assert.deepEqual([c.type, Number(c.active), Number(c.registered)], ['channel', 1, 1]);
  assert.equal(sent(r.calls, 'getChatAdministrators').length, 1, 'its admins are read');
  assert.ok(!sent(r.calls).some((x) => x.params.chat_id === -1001), 'nothing is posted in the channel');
  const pm = sent(r.calls).find((x) => x.params.chat_id === OWNER_ID);
  assert.ok(pm && JSON.stringify(pm.params.reply_markup).includes('"g:-1001"'), 'the owner gets its details with a button to its panel');
  m = mock.get(OWNER_ID, jp);
  assert.match(m.plain, /⚙️ ⁨Hide i Seek⁩ راه‌اندازی شد/);
  assert.match(m.plain, /۱\. ✅ ⁨Hide i Seek⁩ — @HIDE_i_SEEK\n/, 'no longer marked');
  assert.ok(!dataOf(m).includes(`oj:s:${hide.id}`));
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'chat.registered' AND chat_id = -1001"));
  /* pressed again (an old screen): nothing more happens */
  const again = await press(U.owner, `oj:s:${hide.id}`, jp);
  assert.equal(sent(again.calls, 'getChatAdministrators').length, 0);
  /* Aegis lost its admin rights there after the screen was drawn: refused, nothing set up */
  rawDatabase().prepare('DELETE FROM aegis_chats WHERE chat_id = -1001').run();
  mock.state.chats.get(-1001).botAdmin = false;
  const no = await press(U.owner, `oj:s:${hide.id}`, jp);
  assert.match(mock.get(OWNER_ID, jp).plain, /راه‌اندازی نشد/);
  assert.equal(row('SELECT count(*) AS n FROM aegis_chats WHERE chat_id = -1001').n, 0);
  assert.ok(no);
  mock.state.chats.get(-1001).botAdmin = true;
  rawDatabase().prepare('DELETE FROM aegis_chat_admins WHERE chat_id = -1001').run();
  await press(U.owner, 'oj:c', jp);
});

await scenario('🩹 a chat Aegis is in but never set up (an update it missed): «🔄 Re-check» in «My chats» sets it up and its owner sees it there; housekeeping does the same on its own, each chat checked at most once a day; nothing is posted there', async () => {
  const mia = person(800000091, 'Mia', 'en');
  await onboard(mia, 'en');
  const missedRow = (id, type, title) => rawDatabase().prepare(`INSERT INTO aegis_chats (chat_id, type, title, active, registered, bot_status, lang, admins_at)
    VALUES (?, ?, ?, 1, 0, 'administrator', 'en', 0)`).run(id, type, title);
  const ch = mock.addChat({ id: -1009101, type: 'channel', title: 'Missed Channel', username: 'missed_ch' });
  ch.admins.set(mia.id, { status: 'creator', user: mia });
  missedRow(-1009101, 'channel', 'Missed Channel');
  const cm = midOf(sent(await dm(mia, '/config'))[0]);
  let m = screenOf(mia, cm);
  assert.ok(!dataOf(m).includes('g:-1009101'), 'not listed while it isn\'t set up');
  assert.ok(dataOf(m).includes('cl:r'), 'the owner part has a re-check button too');
  const r = await press(mia, 'cl:r', cm);
  assert.match(r.toast, /Re-checked \d+ chats/);
  const c = row('SELECT * FROM aegis_chats WHERE chat_id = -1009101');
  assert.deepEqual([Number(c.active), Number(c.registered)], [1, 1]);
  assert.ok(!r.calls.some((x) => x.params && x.params.chat_id === -1009101 && /^(send|forward|copy)/.test(x.method)), 'nothing is posted in the channel');
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'chat.registered' AND chat_id = -1009101"));
  m = screenOf(mia, cm);
  assert.ok(kb(m).some((b) => b.callback_data === 'g:-1009101' && /Missed Channel/.test(b.text) && /Owner/.test(b.text)), 'listed as hers');
  /* housekeeping: a group set up on its own; a chat Telegram no longer knows is marked as left */
  const gr = mock.addChat({ id: -1009102, type: 'supergroup', title: 'Missed Group' });
  gr.admins.set(mia.id, { status: 'creator', user: mia });
  missedRow(-1009102, 'supergroup', 'Missed Group');
  missedRow(-1009103, 'supergroup', 'Gone Group');
  /* other scenarios' never-set-up chats are checked oldest first: keep them out of the way here */
  rawDatabase().prepare('UPDATE aegis_chats SET admins_at = ? WHERE registered = 0 AND chat_id NOT IN (-1009102, -1009103)').run(Math.floor(clock / 1000) + 30 * 86400);
  tick(3600);
  const h = await dm(mia, '/help');
  assert.ok(h.result.gc && h.result.gc.admins, 'housekeeping ran');
  assert.equal(h.result.gc.admins.healed, 1);
  assert.equal(Number(row('SELECT registered FROM aegis_chats WHERE chat_id = -1009102').registered), 1);
  assert.deepEqual(Object.values(row('SELECT active, registered FROM aegis_chats WHERE chat_id = -1009103')).map(Number), [0, 0], 'gone: no longer counted');
  assert.ok(!h.some((x) => x.params && [-1009102, -1009103].includes(x.params.chat_id) && /^(send|forward|copy)/.test(x.method)), 'nothing is posted');
  /* Telegram failing for a moment: kept as it is, asked again only a day later */
  const late = mock.addChat({ id: -1009104, type: 'supergroup', title: 'Late Group' });
  late.admins.set(mia.id, { status: 'creator', user: mia });
  missedRow(-1009104, 'supergroup', 'Late Group');
  mock.state.faults.set('getChat', { code: 502, description: 'Bad Gateway', times: 1 });
  tick(3600);
  const h2 = await dm(mia, '/help');
  assert.ok(h2.some((x) => x.method === 'getChat' && x.params.chat_id === -1009104 && !x.result.ok), 'asked, and Telegram failed');
  assert.deepEqual(Object.values(row('SELECT active, registered FROM aegis_chats WHERE chat_id = -1009104')).map(Number), [1, 0]);
  tick(3600);
  const h3 = await dm(mia, '/help');
  assert.ok(h3.result.gc, 'housekeeping ran again');
  assert.ok(!h3.some((x) => x.method === 'getChat' && x.params.chat_id === -1009104), 'not asked again within a day');
  tick(86400);
  const h4 = await dm(mia, '/help');
  assert.ok(h4.some((x) => x.method === 'getChat' && x.params.chat_id === -1009104), 'asked again a day later');
  assert.equal(h4.result.gc.admins.healed, 1);
  const m2 = screenOf(mia, midOf(sent(await dm(mia, '/config'))[0]));
  for (const id of [-1009101, -1009102, -1009104]) assert.ok(dataOf(m2).includes(`g:${id}`), `${id} listed`);
  assert.ok(!dataOf(m2).includes('g:-1009103'));
});

await scenario('⭐ «Support Aegis» in Stars: off until the owner turns it on; once or monthly; Telegram\'s check before paying; kept once, thanked, the owner told; refunds and stopping a renewal', async () => {
  const S = person(800000077, 'Sam <i>', 'en');
  await onboard(S, 'en');
  const kvv = (k) => (row('SELECT value FROM aegis_kv WHERE key = ?', k) || {}).value;
  const noRlm = (x) => x.replace(/‏/g, '');
  const menuOf = async () => {
    const st = await dm(S, '/start');
    const m = sent(st).pop();
    return { mid: midOf(m), data: dataOf({ markup: m.params.reply_markup }) };
  };
  const pre = async (payload, total, currency = 'XTR') => {
    await run(H.pre_checkout_query, { id: `pc${seq}`, from: S, currency, total_amount: total, invoice_payload: payload });
    return mock.state.preCheckouts[mock.state.preCheckouts.length - 1];
  };
  const pay = (charge, total, payload, extra = {}) => dm(S, null, { successful_payment: { currency: 'XTR', total_amount: total, invoice_payload: payload,
    telegram_payment_charge_id: charge, provider_payment_charge_id: '', ...extra } });
  mock.state.starBalance = 1234;
  /* off: nobody is asked for anything */
  assert.ok(!(await menuOf()).data.includes('dn'), 'no support button while it is off');
  const off = await pre('don:100', 100);
  assert.deepEqual([off.ok, off.error_message], [false, 'Support isn\'t open right now. No Stars were taken.']);
  const own = midOf(sent(await dm(U.owner, '/staff'))[0]);
  assert.ok(dataOf(mock.get(OWNER_ID, own)).includes('sa:p'), 'the owner\'s panel has ⭐');
  await press(U.owner, 'sa:p', own);
  let scr = noRlm(mock.get(OWNER_ID, own).plain);
  assert.match(scr, /موجودی ربات \(تلگرام\): ⭐ ۱۲۳۴/);
  assert.match(scr, /دکمه‌ی «⭐ حمایت از Aegis» خاموش است/);
  await press(U.owner, 'sa:p:t', own);
  assert.equal(kvv('don_on'), '1');
  assert.match(noRlm(mock.get(OWNER_ID, own).plain), /\?start=support/, 'a link to share');
  /* on: the main menu's button, /start support, the amounts and the monthly link */
  const menu = await menuOf();
  assert.ok(menu.data.includes('dn'), JSON.stringify(menu.data));
  await press(S, 'dn', menu.mid);
  assert.match(mock.get(S.id, menu.mid).plain, /Support Aegis[^]*every month/);
  assert.deepEqual(dataOf(mock.get(S.id, menu.mid)), ['dn:o:50', 'dn:o:100', 'dn:o:500', 'dn:m', 'mm']);
  const sup = await dm(S, '/start support');
  assert.match(sent(sup).pop().params.text, /Support Aegis/);
  const inv = await press(S, 'dn:o:100', menu.mid);
  const ip = sent(inv.calls, 'sendInvoice')[0].params;
  assert.deepEqual([ip.chat_id, ip.currency, ip.payload, ip.prices, ip.provider_token], [S.id, 'XTR', 'don:100', [{ label: 'Support', amount: 100 }], undefined]);
  const ml = await press(S, 'dn:m', menu.mid);
  const lp = sent(ml.calls, 'createInvoiceLink')[0].params;
  assert.deepEqual([lp.payload, lp.subscription_period, lp.prices[0].amount], ['sub:100', 2592000, 100]);
  const lm = sent(ml.calls).pop();
  assert.equal(lm.params.reply_markup.inline_keyboard[0][0].url, 'https://t.me/$inv1');
  /* Telegram asks first: the same amount, still offered */
  assert.equal((await pre('don:100', 100)).ok, true);
  assert.equal((await pre('sub:100', 100)).ok, true);
  assert.equal((await pre('don:7', 7)).error_message, 'The amounts have changed. Open «Support Aegis» again. No Stars were taken.');
  assert.equal((await pre('don:100', 99)).error_message, 'This payment doesn\'t match. No Stars were taken.');
  assert.equal((await pre('don:100', 100, 'USD')).ok, false);
  assert.equal((await pre('hello', 100)).ok, false);
  /* paid: kept once (Telegram may send it again), thanked, the owner told */
  const p1 = await pay('ch-1', 100, 'don:100');
  assert.match(sent(p1).find((x) => x.params.chat_id === S.id).params.text, /Thank you! ⭐ 100 arrived/);
  const told = sent(p1).find((x) => x.params.chat_id === OWNER_ID);
  assert.match(noRlm(told.params.text), /Sam &lt;i&gt;.* ⭐ ۱۰۰ فرستاد/);
  const r1 = row("SELECT * FROM aegis_payments WHERE charge = 'ch-1'");
  assert.deepEqual([Number(r1.user_id), r1.kind, Number(r1.amount)], [S.id, 'once', 100]);
  assert.equal(told.params.reply_markup.inline_keyboard[0][0].callback_data, `sa:p:i:${r1.id}`);
  const again = await pay('ch-1', 100, 'don:100');
  assert.equal(sent(again).length, 0, 'the same payment twice: nothing new');
  assert.equal(row('SELECT count(*) AS n FROM aegis_payments').n, 1);
  /* monthly: the first payment, then a renewal (the payer isn't thanked again) */
  const until = nowS() + 2592000;
  const p2 = await pay('ch-2', 100, 'sub:100', { subscription_expiration_date: until, is_recurring: true, is_first_recurring: true });
  assert.match(sent(p2).find((x) => x.params.chat_id === S.id).params.text, /every month/);
  assert.match(noRlm(sent(p2).find((x) => x.params.chat_id === OWNER_ID).params.text), /حمایت ماهانه را شروع کرد/);
  /* the 💫 badge: only if the supporter chooses it */
  const thanksM = sent(p2).find((x) => x.params.chat_id === S.id);
  assert.ok(dataOf({ markup: thanksM.params.reply_markup }).includes('dn:b'));
  const meOf = async () => toChat(await tmsg(S, '/me'), THETA)[0].params.text;
  assert.ok(!/Aegis supporter/.test(await meOf()), 'no badge until the supporter asks');
  await press(S, 'dn:b', midOf(thanksM));
  assert.match(mock.get(S.id, midOf(thanksM)).plain, /badge is shown next to your name/);
  assert.match(await meOf(), /🏅 💫 Aegis supporter/);
  await tmsg(S, 'hello Theta');
  assert.match(toChat(await tmsg(S, '/top'), THETA)[0].params.text, /Sam &lt;i&gt;\u2069 💫 — /);
  const p3 = await pay('ch-3', 100, 'sub:100', { subscription_expiration_date: until + 2592000, is_recurring: true });
  assert.ok(!sent(p3).some((x) => x.params.chat_id === S.id), 'a renewal: no thanks message');
  assert.match(noRlm(sent(p3).find((x) => x.params.chat_id === OWNER_ID).params.text), /تمدید کرد/);
  assert.deepEqual(rows('SELECT kind, recurring, badge FROM aegis_payments ORDER BY id').map((r) => [r.kind, Number(r.recurring), Number(r.badge)]),
    [['once', 0, 0], ['month', 0, 1], ['month', 1, 1]], 'a renewal keeps the badge choice');
  /* hidden again from the support screen */
  await press(S, 'dn', menu.mid);
  assert.match(mock.get(S.id, menu.mid).plain, /Your supporter badge is shown/);
  await press(S, 'dn:b', menu.mid);
  assert.ok(!/Aegis supporter/.test(await meOf()));
  assert.ok(dataOf(mock.get(S.id, menu.mid)).includes('dn:b'));
  /* someone who isn't a monthly supporter: refused */
  const T = person(800000078, 'Tia', 'en');
  await onboard(T, 'en');
  const nb = await press(T, 'dn:b', midOf(sent(await dm(T, '/start')).pop()));
  assert.equal(nb.toast, 'The badge is for monthly supporters while their month runs.');
  /* kept even while Aegis is shut down (Telegram has moved the Stars already); a new one is refused first */
  rawDatabase().prepare("UPDATE aegis_kv SET value = '1' WHERE key = 'shutdown'").run();
  assert.equal((await pre('don:50', 50)).ok, false);
  await pay('ch-4', 50, 'don:50');
  rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'shutdown'").run();
  assert.ok(row("SELECT id FROM aegis_payments WHERE charge = 'ch-4'"));
  assert.equal(kvv('stars_total'), '350');
  await press(U.owner, 'sa:p', own);
  scr = noRlm(mock.get(OWNER_ID, own).plain);
  assert.match(scr, /۳۰ روز گذشته: ⭐ ۳۵۰ از ۴ پرداخت · از اول: ⭐ ۳۵۰/);
  assert.match(scr, /حامیان ماهانه‌ی فعلی: ۱/);
  assert.ok(dataOf(mock.get(OWNER_ID, own)).includes(`sa:p:i:${r1.id}`));
  /* a refund, asked first; twice is harmless */
  await press(U.owner, `sa:p:i:${r1.id}`, own);
  await press(U.owner, `sa:p:r:${r1.id}`, own);
  const rf = await press(U.owner, `sa:p:ry:${r1.id}`, own);
  assert.deepEqual(sent(rf.calls, 'refundStarPayment').map((x) => [x.params.user_id, x.params.telegram_payment_charge_id]), [[S.id, 'ch-1']]);
  assert.equal(Number(row('SELECT refunded FROM aegis_payments WHERE id = ?', r1.id).refunded), 1);
  assert.match(noRlm(mock.get(OWNER_ID, own).plain), /↩️ بازپرداخت شد/);
  assert.equal(kvv('stars_total'), '250');
  /* Telegram's own refund message about the same payment: counted once */
  await dm(S, null, { refunded_payment: { currency: 'XTR', total_amount: 100, invoice_payload: 'don:100', telegram_payment_charge_id: 'ch-1' } });
  assert.equal(kvv('stars_total'), '250');
  const rp = await dm(S, null, { refunded_payment: { currency: 'XTR', total_amount: 50, invoice_payload: 'don:50', telegram_payment_charge_id: 'ch-4' } });
  assert.match(noRlm(sent(rp).find((x) => x.params.chat_id === OWNER_ID).params.text), /بازپرداخت شد/);
  assert.equal(kvv('stars_total'), '200');
  /* stop and resume a monthly renewal */
  const r3 = row("SELECT id FROM aegis_payments WHERE charge = 'ch-3'");
  await press(U.owner, `sa:p:i:${r3.id}`, own);
  assert.ok(dataOf(mock.get(OWNER_ID, own)).includes(`sa:p:c:${r3.id}`));
  await press(U.owner, `sa:p:c:${r3.id}`, own);
  assert.deepEqual(mock.state.subscriptionEdits.pop(), { user_id: S.id, telegram_payment_charge_id: 'ch-3', is_canceled: true });
  assert.equal(Number(row('SELECT canceled FROM aegis_payments WHERE id = ?', r3.id).canceled), 1);
  await press(U.owner, `sa:p:u:${r3.id}`, own);
  assert.equal(mock.state.subscriptionEdits.pop().is_canceled, false);
  /* the owner's choices: other amounts, no monthly; the buttons follow */
  await press(U.owner, 'sa:p:a', own);
  assert.equal(kvv('don_amounts'), '100,500,1000');
  assert.equal((await pre('don:50', 50)).error_message, 'The amounts have changed. Open «Support Aegis» again. No Stars were taken.');
  for (let i = 0; i < 4; i += 1) await press(U.owner, 'sa:p:m', own); /* 100 → 250 → 500 → 1000 → none */
  assert.equal(kvv('don_month'), '0');
  await press(S, 'dn', menu.mid);
  assert.deepEqual(dataOf(mock.get(S.id, menu.mid)), ['dn:o:100', 'dn:o:500', 'dn:o:1000', 'dn:b', 'mm'], 'a monthly supporter also gets the badge switch');
  assert.equal((await pre('sub:100', 100)).ok, false);
  /* off again: the button goes, a press is refused */
  await press(U.owner, 'sa:p:t', own);
  assert.equal(kvv('don_on'), '0');
  const closed = await press(S, 'dn:o:100', menu.mid);
  assert.equal(sent(closed.calls, 'sendInvoice').length, 0);
  assert.equal(closed.toast, 'Support isn\'t open right now.');
  assert.ok(!(await menuOf()).data.includes('dn'));
  assert.ok(row("SELECT count(*) AS n FROM aegis_audit WHERE action = 'system.stars_paid'").n >= 4);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key LIKE 'don_%' OR key = 'stars_total'").run();
  rawDatabase().prepare('DELETE FROM aegis_payments').run();
  mock.state.starBalance = 0;
});

await scenario('🎁 a contest prize as a Telegram gift: only the bot\'s owner attaches one, while gifts are on; paid from the bot\'s Stars; each winner once; refusals counted; the owner told', async () => {
  const noRlm = (x) => x.replace(/‏/g, '');
  mock.state.availableGifts = [
    { id: 'g-rose', star_count: 25, sticker: { emoji: '🌹' } }, { id: 'g-bear', star_count: 15, sticker: { emoji: '🧸' } },
    { id: 'g-heart', star_count: 15, sticker: { emoji: '💝' } }, { id: 'g-cake', star_count: 50, sticker: { emoji: '🎂' } },
    { id: 'g-prem', star_count: 10, is_premium: true, sticker: { emoji: '💎' } }, { id: 'g-gone', star_count: 5, total_count: 100, remaining_count: 0, sticker: { emoji: '🚀' } },
  ];
  mock.state.starBalance = 100;
  theta.admins.set(OWNER_ID, { status: 'administrator', user: U.owner, rights: { can_manage_chat: true, can_change_info: true, can_delete_messages: true,
    can_restrict_members: true, can_invite_users: true, can_pin_messages: true, can_promote_members: true }, promotedBy: Q.olga.id });
  await olga(T('ct:n:raffle'));
  const d = await olgaSays('Gift raffle');
  olgaPanel = midOf(lastSentTo(d, Q.olga.id));
  const c1 = row('SELECT * FROM aegis_contests WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA);
  const G = (x) => T(`ct:d:${c1.id}${x ? `:${x}` : ''}`);
  /* gifts off: nobody sees the button; then on, only the owner */
  const om = midOf(sent(await dm(U.owner, '/panel'))[0]);
  await press(U.owner, G(), om);
  assert.ok(!dataOf(mock.get(OWNER_ID, om)).includes(G('g')), 'gifts are off');
  const own = midOf(sent(await dm(U.owner, '/staff'))[0]);
  await press(U.owner, 'sa:p', own);
  assert.match(noRlm(mock.get(OWNER_ID, own).plain), /هدیه برای برندگان مسابقه: خاموش/);
  await press(U.owner, 'sa:p:g', own);
  assert.equal(row("SELECT value FROM aegis_kv WHERE key = 'gift_on'").value, '1');
  await olga(G());
  assert.ok(!dataOf(olgaScreen()).includes(G('g')), 'a group admin can\'t spend the bot\'s Stars');
  await olga(G('g'));
  assert.equal(row('SELECT gift_id FROM aegis_contests WHERE id = ?', c1.id).gift_id, null);
  await press(U.owner, G(), om);
  assert.ok(dataOf(mock.get(OWNER_ID, om)).includes(G('g')));
  /* the choices: cheapest first, one per price, nothing premium-only or sold out; then back to none */
  const seen = [];
  for (let i = 0; i < 5; i += 1) {
    await press(U.owner, G('g'), om);
    const r = row('SELECT gift_id, gift_stars FROM aegis_contests WHERE id = ?', c1.id);
    seen.push([r.gift_id, Number(r.gift_stars)]);
  }
  assert.deepEqual(seen, [['g-bear', 15], ['g-rose', 25], ['g-cake', 50], [null, 0], ['g-bear', 15]]);
  assert.match(noRlm(mock.get(OWNER_ID, om).plain), /هر برنده یک هدیه‌ی تلگرام \(⭐ ۱۵\) می‌گیرد — در کل ⭐ ۱۵ از موجودی ربات \(الان ⭐ ۱۰۰\)/);
  await press(U.owner, G('w'), om);
  /* too dear for the balance: not published */
  await press(U.owner, G('g'), om);
  await press(U.owner, G('g'), om);
  assert.equal(row('SELECT gift_stars FROM aegis_contests WHERE id = ?', c1.id).gift_stars, 50);
  const short = await press(U.owner, G('go'), om);
  assert.ok(short.alert);
  assert.match(noRlm(short.toast), /استارز کافی نیست: هدیه‌ها ⭐ ۱۵۰ لازم دارند و ربات ⭐ ۱۰۰ دارد/);
  assert.equal(row('SELECT status FROM aegis_contests WHERE id = ?', c1.id).status, 'draft');
  await press(U.owner, G('g'), om);
  await press(U.owner, G('g'), om);
  const go = await press(U.owner, G('go'), om);
  const post = toChat(go.calls, THETA)[0];
  assert.match(post.params.text, /🎁 Each winner also gets a Telegram gift \(⭐ 15\) from Aegis\./);
  const pm = midOf(post);
  await gpress(P8.kim, THETA, `ct:${c1.id}:j`, pm);
  await gpress(P8.lou, THETA, `ct:${c1.id}:j`, pm);
  mock.state.giftRefused = new Set([P8.lou.id]);
  await press(U.owner, T(`ct:i:${c1.id}:e`), om);
  const end = await press(U.owner, T(`ct:i:${c1.id}:ey`), om);
  assert.deepEqual(mock.state.giftsSent.map((x) => [x.user_id, x.gift_id, x.text]), [[P8.kim.id, 'g-bear', '🏆 Gift raffle']]);
  assert.equal(mock.state.starBalance, 85);
  assert.match(inTheta(end.calls)[0], /winners: [^]*\n🎁 Gifts sent: 1 of 2\.\n🔐 The secret number: <code>[0-9a-f]{64}<\/code> — /);
  const told = noRlm(sent(end.calls).find((x) => x.params.chat_id === OWNER_ID && /🎁/.test(x.params.text)).params.text);
  assert.match(told, /مسابقه‌ی «⁨Gift raffle⁩» در ⁨Theta⁩: ۱ هدیه فرستاده شد، ⭐ ۱۵ از موجودی ربات/);
  assert.match(told, /تلگرام ۱ مورد را رد کرد: 400 Bad Request: USER_ID_INVALID/);
  assert.deepEqual(rows('SELECT user_id, ok FROM aegis_gifts WHERE contest_id = ? ORDER BY user_id', c1.id).map((r) => [Number(r.user_id), Number(r.ok)]),
    [[P8.kim.id, 1], [P8.lou.id, 0]]);
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'contest.gifts'"));
  await press(U.owner, 'sa:p', own);
  assert.match(noRlm(mock.get(OWNER_ID, own).plain), /۳۰ روز گذشته: ۱ هدیه، ⭐ ۱۵/);
  /* gifts switched off before a contest with a gift ends: none sent, the owner told */
  await press(U.owner, 'sa:p:g', own);
  rawDatabase().prepare("UPDATE aegis_contests SET status = 'running', result = NULL, ended_at = 0 WHERE id = ?").run(c1.id);
  rawDatabase().prepare('DELETE FROM aegis_gifts').run();
  const end2 = await press(U.owner, T(`ct:i:${c1.id}:ey`), om);
  assert.equal(mock.state.giftsSent.length, 1);
  assert.match(inTheta(end2.calls)[0], /🎁 Gifts sent: 0 of /);
  assert.match(noRlm(sent(end2.calls).find((x) => x.params.chat_id === OWNER_ID && /🎁/.test(x.params.text)).params.text), /هدیه‌ی مسابقه خاموش بود/);
  theta.admins.delete(OWNER_ID);
  rawDatabase().prepare('DELETE FROM aegis_chat_admins WHERE chat_id = ? AND user_id = ?').run(THETA, OWNER_ID);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key = 'gift_on'").run();
  rawDatabase().prepare('DELETE FROM aegis_gifts').run();
  Object.assign(mock.state, { availableGifts: null, giftRefused: null, giftsSent: [], starBalance: 0 });
});

await scenario('💝 symbolic gifts to the creator: open by default; a draft with a note (no links), named or anonymous; a letter needs words; a daily limit; the owner\'s card (thank, answer, on the wall, block); the wall and the 💝 badge only for givers who choose it', async () => {
  const noRlm = (x) => x.replace(/‏/g, '');
  const G1 = person(800000091, 'Gia <b>', 'en');
  const G2 = person(800000092, 'Hoda', 'fa');
  await onboard(G1, 'en');
  await onboard(G2, 'fa');
  const latest = (u) => row('SELECT * FROM aegis_presents WHERE user_id = ? ORDER BY id DESC LIMIT 1', u.id);
  const last = (calls, id) => toChat(calls, id).pop();
  /* the main menu's button (the owner gets his own screen); /gift and /start gift */
  const st = last(await dm(G1, '/start'), G1.id);
  assert.ok(dataOf({ markup: st.params.reply_markup }).includes('gf'));
  const ost = last(await dm(U.owner, '/start'), OWNER_ID);
  assert.ok(dataOf({ markup: ost.params.reply_markup }).includes('og'));
  assert.ok(!dataOf({ markup: ost.params.reply_markup }).includes('gf'));
  const m = last(await dm(G1, '/gift'), G1.id);
  let mid = midOf(m);
  assert.match(m.params.text, /💝 <b>Gifts for the creator of Aegis<\/b>/);
  assert.match(m.params.text, /You've given 0 gifts · today you can give 3 more\./);
  for (const c of ['gf:p:rose', 'gf:p:tea', 'gf:p:letter', 'gf:p:diamond', 'gf:w', 'gf:h', 'mm']) assert.ok(dataOf({ markup: m.params.reply_markup }).includes(c), c);
  assert.ok(!dataOf({ markup: m.params.reply_markup }).includes('gf:t'), 'Telegram gifts are off until the owner opens them');
  assert.match(last(await dm(G1, '/start gift'), G1.id).params.text, /Gifts for the creator of Aegis/);
  /* a rose: the note (no links, not too long), named ↔ anonymous */
  await press(G1, 'gf:p:rose', mid);
  const p = latest(G1);
  assert.deepEqual([p.kind, p.item, p.status, Number(p.anon)], ['s', 'rose', 'draft', 0]);
  let scr = screenOf(G1, mid).plain;
  assert.match(scr, /🌹 a rose\nA symbol of love and respect\./);
  assert.match(scr, /To: the creator of Aegis\nYour note: none yet \(optional\)\.\nFrom: 👤 \u2068Gia <b>\u2069/);
  await press(G1, `gf:n:${p.id}`, mid);
  assert.match(screenOf(G1, mid).plain, /Write your note for the creator \(up to 300 characters\)/);
  assert.match(last(await dm(G1, 'see https://x.example'), G1.id).params.text, /Links and @usernames aren't allowed here/);
  assert.match(last(await dm(G1, 'hi @someone_else'), G1.id).params.text, /Links and @usernames aren't allowed here/);
  assert.match(last(await dm(G1, 'x'.repeat(301)), G1.id).params.text, /That's too long: 300 characters at most\./);
  const nd = last(await dm(G1, 'Thank you for <Aegis>!'), G1.id);
  assert.match(nd.params.text, /Your note: «Thank you for &lt;Aegis&gt;!»/);
  mid = midOf(nd);
  await press(G1, `gf:a:${p.id}`, mid);
  assert.match(screenOf(G1, mid).plain, /From: 🕶 a friend — your name stays hidden/);
  await press(G1, `gf:a:${p.id}`, mid);
  assert.match(screenOf(G1, mid).plain, /From: 👤/);
  /* given: the owner's card; the giver is offered the wall */
  const g1 = await press(G1, `gf:s:${p.id}`, mid);
  assert.equal(g1.toast, '💝 Given!');
  const card = last(g1.calls, OWNER_ID);
  assert.match(noRlm(card.params.text), /💝 <b>یک هدیه برای شما!<\/b>\n\n🌹 یک گل رز — از طرف \u2068Gia &lt;b&gt;\u2069\n🌱 آشنا · تا حالا ۱ هدیه داده\n✍️ «Thank you for &lt;Aegis&gt;!»\n🕓 /);
  assert.deepEqual(dataOf({ markup: card.params.reply_markup }), [`og:th:${p.id}`, `og:rp:${p.id}`, `og:pn:${p.id}`, `og:bl:${p.id}`, 'og:i:0']);
  scr = screenOf(G1, mid).plain;
  assert.match(scr, /Your gift is on its way!\n\n🌹 a rose went to the creator of Aegis\./);
  assert.match(scr, /Want your name on the gift wall\?/);
  assert.ok(dataOf(screenOf(G1, mid)).includes('gf:v'));
  assert.equal(row('SELECT gifts FROM aegis_givers WHERE user_id = ?', G1.id).gifts, 1);
  /* a letter needs words; a used draft can't be given again */
  await press(G1, 'gf:p:letter', mid);
  const pl = latest(G1);
  assert.match(screenOf(G1, mid).plain, /💌 A letter needs your words/);
  const nl = await press(G1, `gf:s:${pl.id}`, mid);
  assert.deepEqual([nl.alert, nl.toast], [true, 'A letter needs your words: write a note first.']);
  const again = await press(G1, `gf:s:${p.id}`, mid);
  assert.deepEqual([again.alert, again.toast], [true, 'This gift isn\'t open any more. Pick it again.']);
  /* anonymous, from a Persian speaker: the owner never sees the name; nothing to pin without a note; no offer to be named */
  const m2 = last(await dm(G2, '/gift'), G2.id);
  await press(G2, 'gf:p:tea', midOf(m2));
  const pt = latest(G2);
  await press(G2, `gf:a:${pt.id}`, midOf(m2));
  const g2 = await press(G2, `gf:s:${pt.id}`, midOf(m2));
  const card2 = last(g2.calls, OWNER_ID);
  assert.match(noRlm(card2.params.text), /☕ یک فنجان چای — از طرف 🕶 یک دوست ناشناس/);
  assert.ok(!/Hoda/.test(card2.params.text));
  assert.ok(!dataOf({ markup: card2.params.reply_markup }).includes(`og:pn:${pt.id}`));
  assert.ok(!dataOf(screenOf(G2, midOf(m2))).includes('gf:v'));
  /* three a day */
  for (const code of ['tulip', 'hug']) {
    await press(G1, `gf:p:${code}`, mid);
    await press(G1, `gf:s:${latest(G1).id}`, mid);
  }
  await press(G1, 'gf:p:cake', mid);
  const lim = await press(G1, `gf:s:${latest(G1).id}`, mid);
  assert.deepEqual([lim.alert, lim.toast], [true, 'You\'ve given 3 gifts in the last 24 hours, today\'s limit. Come back tomorrow 💝']);
  assert.match(screenOf(G1, mid).plain, /You've given 3 gifts · today you can give 0 more\./);
  /* the owner: thank, answer (in their own words), pin the note to the wall */
  const cm = midOf(card);
  const th = await press(U.owner, `og:th:${p.id}`, cm);
  assert.equal(noRlm(th.toast), '❤️ تشکر فرستاده شد.');
  assert.match(last(th.calls, G1.id).params.text, /❤️ <b>Your gift \(🌹 a rose\) was seen\. A thank-you from the creator of Aegis!<\/b>/);
  assert.match(noRlm(screenOf(U.owner, cm).plain), /❤️ تشکر کردید\./);
  await press(U.owner, `og:rp:${p.id}`, cm);
  const ans = await dm(U.owner, 'Thank you so much 🌸');
  assert.match(last(ans, G1.id).params.text, /💌 <b>An answer to your gift \(🌹 a rose\) from the creator of Aegis:<\/b>\n\nThank you so much 🌸/);
  assert.match(noRlm(last(ans, OWNER_ID).params.text), /💌 فرستاده شد\.[^]*💌 جواب دادید\./);
  assert.equal(row('SELECT thanked FROM aegis_presents WHERE id = ?', p.id).thanked, 2);
  await press(U.owner, `og:pn:${p.id}`, cm);
  assert.equal(row('SELECT pinned FROM aegis_presents WHERE id = ?', p.id).pinned, 1);
  /* the wall: counts, the pinned note credited to «a friend» until the giver chooses to be named */
  const w1 = last(await dm(G1, '/gifts'), G1.id);
  assert.match(w1.params.text, /💝 4 gifts from 2 people/);
  for (const e of ['🌹 1', '☕ 1', '🌷 1', '🤗 1']) assert.ok(w1.params.text.includes(e), e);
  assert.match(w1.params.text, /🌹 «Thank you for &lt;Aegis&gt;!» — a friend/);
  assert.match(w1.params.text, /🙈 Your name isn't shown on the wall\./);
  assert.ok(!/Gia/.test(w1.params.text));
  const meOf = async (u) => toChat(await tmsg(u, '/me'), THETA)[0].params.text;
  assert.ok(!/Gave the creator a gift/.test(await meOf(G1)), 'no badge until the giver asks');
  const v = await press(G1, 'gf:v', midOf(w1));
  assert.equal(v.toast, '👤 Your name is shown.');
  scr = screenOf(G1, midOf(w1)).plain;
  assert.match(scr, /🙌 Friends who gave lately: 🌱 \u2068Gia <b>\u2069/);
  assert.match(scr, /«Thank you for <Aegis>!» — \u2068Gia <b>\u2069/);
  assert.match(await meOf(G1), /💝 Gave the creator a gift/);
  await tmsg(G1, 'hello Theta');
  assert.match(toChat(await tmsg(G1, '/top'), THETA)[0].params.text, /Gia &lt;b&gt;\u2069 💝 — /);
  await press(G1, 'gf:v', midOf(w1));
  assert.ok(!/Gave the creator a gift/.test(await meOf(G1)));
  await press(G1, 'gf:v', midOf(w1));
  /* blocking: the giver can't give; an anonymous-only giver stays unnamed in the list; unblocked again */
  await press(U.owner, `og:bl:${pt.id}`, midOf(card2));
  assert.match(noRlm(screenOf(U.owner, midOf(card2)).plain), /🚫 مسدود شد: دیگر نمی‌تواند هدیه بدهد\.[^]*🚫/);
  await press(G2, 'gf:p:rose', midOf(m2));
  const bl = await press(G2, `gf:s:${latest(G2).id}`, midOf(m2));
  assert.ok(bl.alert);
  assert.equal(row('SELECT count(*) AS n FROM aegis_presents WHERE user_id = ? AND status = \'sent\'', G2.id).n, 1);
  /* the owner's home: counts, new since last look; the inbox marks them seen */
  const oh = last(await dm(U.owner, '/gift'), OWNER_ID);
  const ohm = midOf(oh);
  let ot = noRlm(oh.params.text);
  assert.match(ot, /💝 <b>هدیه‌های شما<\/b>\n\nهدیه‌های نمادین: امروز ۴ · ۷ روز ۴ · کل ۴ · از ۲ نفر\n/);
  assert.match(ot, /📥 تازه از آخرین باری که سر زدید: ۴/);
  assert.match(ot, /🟢 هدیه‌ی نمادین باز است · هر نفر روزی تا ۳ هدیه/);
  assert.match(ot, /https:\/\/t\.me\/[A-Za-z0-9_]+\?start=gift/);
  await press(U.owner, 'og:b', ohm);
  ot = noRlm(screenOf(U.owner, ohm).plain);
  assert.match(ot, /۱\. 🕶 یک هدیه‌دهنده‌ی ناشناس \(#۱\)/);
  assert.ok(!/Hoda/.test(ot));
  await press(U.owner, `og:u:${G2.id}`, ohm);
  assert.match(noRlm(screenOf(U.owner, ohm).plain), /✅ مسدودی برداشته شد\.[^]*کسی مسدود نیست\./);
  await press(U.owner, 'og:i:0', ohm);
  ot = noRlm(screenOf(U.owner, ohm).plain);
  assert.match(ot, /📥 <b>|📥 هدیه‌هایی که گرفته‌اید/);
  assert.match(ot, /۱\. 🤗 [^\n]* · \u2068Gia <b>\u2069 · /);
  assert.match(ot, /☕ یک فنجان چای · 🕶 یک دوست ناشناس/);
  assert.match(ot, /🌹 یک گل رز · \u2068Gia <b>\u2069 · [^\n]* ✍️ ❤️ 📌/);
  assert.deepEqual(dataOf(screenOf(U.owner, ohm)), [...rows("SELECT id FROM aegis_presents WHERE status = 'sent' ORDER BY id DESC").map((r) => `og:c:${r.id}`), 'og']);
  await press(U.owner, 'og', ohm);
  assert.match(noRlm(screenOf(U.owner, ohm).plain), /📥 تازه از آخرین باری که سر زدید: ۰/);
  /* settings: the limit, notes off (no letter, no note button), the wall off, quiet unless a note */
  await press(U.owner, 'og:l', ohm);
  assert.match(noRlm(screenOf(U.owner, ohm).plain), /هر نفر روزی تا ۵ هدیه/);
  await press(U.owner, 'og:n', ohm);
  const m3 = last(await dm(G2, '/gift'), G2.id);
  assert.ok(!dataOf({ markup: m3.params.reply_markup }).includes('gf:p:letter'));
  await press(G2, 'gf:p:rose', midOf(m3));
  assert.ok(!dataOf(screenOf(G2, midOf(m3))).some((x) => /^gf:n:/.test(x)), 'no note while notes are off');
  await press(U.owner, 'og:n', ohm);
  await press(U.owner, 'og:w', ohm);
  assert.match(last(await dm(G1, '/gifts'), G1.id).params.text, /The gift wall isn't open\./);
  await press(U.owner, 'og:w', ohm);
  await press(U.owner, 'og:f', ohm);
  assert.match(noRlm(screenOf(U.owner, ohm).plain), /🔔 فقط برای هدیه‌های یادداشت‌دار خبر داده می‌شود/);
  const quiet = await press(G2, `gf:s:${latest(G2).id}`, midOf(m3));
  assert.equal(toChat(quiet.calls, OWNER_ID).length, 0, 'no note: the owner isn\'t told');
  await press(U.owner, 'og:f', ohm);
  await press(U.owner, 'og:f', ohm);
  assert.match(noRlm(screenOf(U.owner, ohm).plain), /🔔 برای هر هدیه به شما خبر داده می‌شود/);
  /* the name givers see; the birthday (typed in either calendar) and its gifts on the day */
  await press(U.owner, 'og:nm', ohm);
  assert.match(noRlm(last(await dm(U.owner, 'see t.me/x'), OWNER_ID).params.text), /این اسم قبول نیست/);
  assert.match(noRlm(last(await dm(U.owner, 'Kimia'), OWNER_ID).params.text), /🏷 ذخیره شد\./);
  assert.match(last(await dm(G1, '/gift'), G1.id).params.text, /💝 <b>Gifts for \u2068Kimia\u2069<\/b>/);
  await press(U.owner, 'og:bd', ohm);
  assert.match(noRlm(last(await dm(U.owner, '13 تیر'), OWNER_ID).params.text), /این تاریخ را نتوانستم بخوانم/);
  assert.match(noRlm(last(await dm(U.owner, '۱۳۷۵/۰۶/۱۵'), OWNER_ID).params.text), /🎂 ذخیره شد: روز ۱۵ ماه ۶ شمسی\./);
  assert.equal(JSON.parse(row("SELECT value FROM aegis_kv WHERE key = 'gv_cfg'").value).bday, 'j:06-15');
  const today = new Date(nowS() * 1000);
  const ymd = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}-${String(today.getUTCDate()).padStart(2, '0')}`;
  const oh2 = last(await dm(U.owner, '/gift'), OWNER_ID);
  await press(U.owner, 'og:bd', midOf(oh2));
  await dm(U.owner, ymd);
  const bm = last(await dm(G1, '/gift'), G1.id);
  assert.match(bm.params.text, /🎂 <b>It's \u2068Kimia\u2069's birthday!<\/b>/);
  assert.ok(dataOf({ markup: bm.params.reply_markup }).includes('gf:p:bcake'));
  await press(G1, 'gf:p:bcake', midOf(bm));
  assert.deepEqual([latest(G1).item, latest(G1).emoji, latest(G1).status], ['bcake', '🎂', 'draft']);
  /* «from my own Telegram»: only when the owner has a public username */
  const oh3 = last(await dm(U.owner, '/gift'), OWNER_ID);
  const nu = await press(U.owner, 'og:d', midOf(oh3));
  assert.ok(nu.alert);
  assert.match(noRlm(nu.toast), /نام‌کاربری عمومی ندارد/);
  mock.state.usernames = new Map([[OWNER_ID, 'kimia_owner']]);
  await press(U.owner, 'og:d', midOf(oh3));
  assert.match(noRlm(screenOf(U.owner, midOf(oh3)).plain), /🔗 حالا هدیه‌دهنده‌ها می‌توانند پروفایل شما را باز کنند[^]*@kimia_owner/);
  assert.ok(dataOf({ markup: last(await dm(G1, '/gift'), G1.id).params.reply_markup }).includes('https://t.me/kimia_owner'));
  await press(U.owner, 'og:d', midOf(oh3));
  /* closed: the menu says so; the main menu's button goes; the owner can't give himself a gift */
  await press(U.owner, 'og:o', midOf(oh3));
  assert.match(noRlm(screenOf(U.owner, midOf(oh3)).plain), /⚪️ هدیه‌ی نمادین بسته شد\.[^]*⚪️ هدیه‌ی نمادین بسته است/);
  assert.match(last(await dm(G1, '/gift'), G1.id).params.text, /Gifts aren't open right now\./);
  assert.ok(!dataOf({ markup: last(await dm(G1, '/start'), G1.id).params.reply_markup }).includes('gf'));
  await press(U.owner, 'og:o', midOf(oh3));
  await press(U.owner, 'gf', midOf(oh3));
  await press(U.owner, 'gf:p:rose', midOf(oh3));
  const self = await press(U.owner, `gf:s:${latest(U.owner).id}`, midOf(oh3));
  assert.ok(self.alert);
  assert.match(noRlm(self.toast), /به خودتان نمی‌توانید هدیه بدهید/);
  /* in a group: a line and a button to the private chat; /gift@another_bot is not for Aegis */
  const gr = await tmsg(G1, '/gift');
  const post = toChat(gr, THETA)[0];
  assert.match(post.params.text, /You can send \u2068Kimia\u2069 a gift/);
  assert.match(post.params.reply_markup.inline_keyboard[0][0].url, /^https:\/\/t\.me\/[A-Za-z0-9_]+\?start=gift$/);
  assert.match(toChat(await tmsg(G1, '/gifts'), THETA)[0].params.reply_markup.inline_keyboard[0][0].url, /\?start=gifts$/);
  assert.equal(toChat(await tmsg(G1, '/gift@another_bot'), THETA).length, 0);
  assert.ok(rows("SELECT action FROM aegis_audit WHERE action LIKE 'system.gifts_%'").length >= 8);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key IN ('gv_cfg', 'gv_seen')").run();
  for (const tb of ['aegis_presents', 'aegis_givers', 'aegis_goals']) rawDatabase().prepare(`DELETE FROM ${tb}`).run();
  mock.state.usernames = null;
});

await scenario('🧰 tools: a member\'s own reminders by the clock (in the group, snoozed, listed, cancelled, privately when the group can\'t have them); /purge in bulk (rights, topics ask first, the clock does the rest); away (AFK) and welcome back; /tr through Gemini; the usage screen', async () => {
  rawDatabase().prepare('UPDATE aegis_chats SET active = 1 WHERE chat_id = ?').run(IOTA);
  const sweep = async () => {
    rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'sec_sweep_at'").run();
    return dm(U.ali, '/help');
  };
  const timer = (like) => row("SELECT * FROM aegis_timers WHERE kind = 'remind' AND data LIKE ?", `%${like}%`);
  iSet('tz', '0');
  iSet('fun_rate', '0');
  iSet('fun_on', '1');
  tick(120);
  /* ---- reminders ---- */
  assert.match(inIota(await imsg(P9.ivy, '/remind'))[0], /^Use: \/remind &lt;when&gt; &lt;text&gt;\nwhen: 10m, 2h 30m, 3d or a time like 18:30/);
  assert.match(inIota(await imsg(P9.ivy, '/remind soon tea'))[0], /^Use: \/remind/, 'not a time');
  assert.equal(inIota(await imsg(P9.ivy, 'remind me tea')).length, 0, 'the words without a time are just a message');
  const set1 = inIota(await imsg(P9.ivy, '/remind 10m drink water'))[0];
  assert.match(set1, /^⏰ OK \u2068Ivy\u2069, I'll remind you (today|tomorrow) at \d\d:\d\d \(in 10 min\)\.$/);
  const t1 = timer('drink water');
  assert.equal(t1.due_at, nowS() + 600);
  assert.equal(Number(t1.chat_id), IOTA);
  tick(11);
  assert.match(inIota(await imsg(P9.ivy, '/remind 2h 30m stretch'))[0], /\(in 2 h 30 min\)/, 'two durations add up');
  tick(11);
  assert.match(inIota(await imsg(P9.ivy, 'remind me 1 hour the meeting notes', iReply(P9.kit, 77, 'notes')))[0], /\(in 1 h\)/, 'the words, with a unit as a word');
  tick(11);
  assert.match(inIota(await imsg(P9.ivy, '/remind 3h', iReply(P9.kit, 78, 'call the bank')))[0], /\(in 3 h\)/, 'a reply needs no text');
  assert.equal(JSON.parse(timer('"r":78').data).t, '');
  tick(11);
  assert.match(inIota(await imsg(P9.ivy, '/remind 23:59 sleep'))[0], /(today|tomorrow) at 23:59/);
  assert.match(inIota(await imsg(P9.ivy, '/reminders'))[0], /^⏰ <b>Reminders of \u2068Ivy\u2069<\/b>\n1\. (today|tomorrow) at \d\d:\d\d — \u2068drink water\u2069\n[^]*— \(the message\)[^]*❌ with a number cancels that one\.$/);
  const list = toChat(await imsg(P9.ivy, '/reminders'), IOTA)[0];
  const lm = midOf(list);
  assert.equal(dataOf(mock.get(IOTA, lm)).filter((d) => /^fn:rx:\d+$/.test(d)).length, 5);
  const sleep = timer('sleep');
  const other = await gpress(P9.kit, IOTA, `fn:rx:${sleep.id}`, lm);
  assert.ok(other.alert && /Only the one who set this reminder/.test(other.toast));
  const gone = await gpress(P9.ivy, IOTA, `fn:rx:${sleep.id}`, lm);
  assert.equal(gone.toast, 'Reminder cancelled.');
  assert.equal(timer('sleep'), undefined);
  assert.equal(dataOf(mock.get(IOTA, lm)).length, 4, 'the list is drawn again');
  assert.ok(!/sleep/.test(mock.get(IOTA, lm).text));
  /* the clock: in the group, with a mention and snooze buttons */
  tick(600);
  const due = toChat(await sweep(), IOTA).find((c) => /your reminder/.test(c.params.text));
  assert.ok(due, 'delivered in the group');
  assert.match(due.params.text, new RegExp(`^⏰ <a href="tg://user\\?id=${P9.ivy.id}">\u2068Ivy\u2069</a>, your reminder:\ndrink water\n<i>Set 11 min ago\\.</i>$`));
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(due))), ['fn:rz:10', 'fn:rz:60', 'fn:rz:1440', 'fn:rz:0']);
  assert.ok(row('SELECT * FROM aegis_timers WHERE key = ?', `rd:${IOTA}:${midOf(due)}`), 'kept a day for its buttons');
  assert.equal(timer('drink water'), undefined, 'delivered: no longer waiting');
  assert.equal(row("SELECT group_concat(kind) AS k FROM aegis_timers WHERE data LIKE '%drink water%'").k, 'rdone', 'kept only for its buttons');
  const notHers = await gpress(P9.kit, IOTA, 'fn:rz:10', midOf(due));
  assert.ok(notHers.alert);
  const snooze = await gpress(P9.ivy, IOTA, 'fn:rz:10', midOf(due));
  assert.equal(snooze.toast, '⏰ I\'ll remind you again in 10 min.');
  assert.deepEqual(dataOf(mock.get(IOTA, midOf(due))), [], 'buttons gone');
  assert.equal(timer('drink water').due_at, nowS() + 600);
  const again = await gpress(P9.ivy, IOTA, 'fn:rz:10', midOf(due));
  assert.ok(again.alert && /no longer here/.test(again.toast), 'pressed twice: once');
  tick(601);
  const due2 = toChat(await sweep(), IOTA).find((c) => /drink water/.test(c.params.text));
  assert.ok(due2, 'snoozed and delivered again');
  assert.equal((await gpress(P9.ivy, IOTA, 'fn:rz:0', midOf(due2))).toast, 'Done ✅');
  assert.equal(row('SELECT * FROM aegis_timers WHERE key = ?', `rd:${IOTA}:${midOf(due2)}`), undefined);
  /* the words' reminder: a reply to the message it was set on */
  tick(3600 - 1200);
  const due3 = toChat(await sweep(), IOTA).find((c) => /meeting notes/.test(c.params.text));
  assert.ok(due3);
  assert.equal(due3.params.reply_parameters.message_id, 77);
  /* switched off in the group meanwhile: it comes privately */
  iSet('fx_remind', '0,a,10,20,0');
  tick(2 * 3600);
  const pm = sent(await sweep()).find((c) => c.params.chat_id === P9.ivy.id && /you asked me to remind you about this message/.test(c.params.text));
  assert.ok(pm, 'privately');
  assert.match(pm.params.text, /\n<i>From the group \u2068Iota\u2069 — I couldn't post it there\.<\/i>$/);
  iSet('fx_remind', '1,a,10,20,0');
  /* in private: set there, delivered there; the cap */
  assert.match(sent(await dm(P9.ivy, '/remind 5m call mom'))[0].params.text, /^⏰ OK \u2068Ivy\u2069, I'll remind you/);
  tick(301);
  assert.ok(sent(await sweep()).some((c) => c.params.chat_id === P9.ivy.id && /your reminder:\ncall mom/.test(c.params.text)));
  const ins = rawDatabase().prepare("INSERT INTO aegis_timers (key, kind, chat_id, user_id, due_at, data, created_at) VALUES (?, 'remind', ?, ?, ?, '{}', 0)");
  for (let i = 0; i < 20; i += 1) ins.run(`rm:test:${i}`, IOTA, P9.jay.id, nowS() + 86400 * 30);
  assert.equal(inIota(await imsg(P9.jay, '/remind 10m x'))[0], '⏰ You already have 20 reminders waiting. Cancel one in /reminders first.');
  rawDatabase().prepare("DELETE FROM aegis_timers WHERE key LIKE 'rm:test:%'").run();
  /* ---- away (AFK) ---- */
  tick(60);
  assert.equal(inIota(await imsg(P9.kit, '/afk lunch'))[0], `💤 ${n('Kit')} is away: ${n('lunch')}`);
  const r1 = inIota(await imsg(P9.lux, 'are you there?', iReply(P9.kit, 5, 'x')));
  assert.equal(r1.length, 1);
  assert.match(r1[0], /^💤 \u2068Kit\u2069 is away \(1 min\): \u2068lunch\u2069$/);
  assert.equal(inIota(await imsg(P9.lux, 'hello?', iReply(P9.kit, 5, 'x'))).length, 0, 'once per two minutes');
  tick(121);
  const mention = 'hey @kit_p9 come back';
  assert.equal(inIota(await imsg(P9.nia, mention, { entities: [{ type: 'mention', offset: 4, length: 7 }] })).length, 1, 'an @mention');
  assert.equal(inIota(await imsg(P9.nia, 'just talking')).length, 0, 'others are not answered');
  const back = inIota(await imsg(P9.kit, 'I am back'));
  assert.equal(back.length, 1);
  assert.match(back[0], /^👋 Welcome back, \u2068Kit\u2069! You were away for 2 min\.$/);
  assert.equal(row('SELECT count(*) AS n FROM aegis_afk WHERE chat_id = ?', IOTA).n, 0);
  tick(31);
  assert.equal(inIota(await imsg(P9.lux, 'brb'))[0], `💤 ${n('Lux')} is away.`, 'the words');
  assert.equal(inIota(await imsg(P9.nia, 'ok', { entities: [{ type: 'text_mention', offset: 0, length: 2, user: P9.lux }] }))[0], `💤 ${n('Lux')} is away (1 min).`, 'a name link');
  assert.match(sent(await dm(P9.lux, '/afk'))[0].params.text, /only in groups|groups/i, 'a group thing');
  /* ---- /tr ---- */
  const KEY = 'AIzaSyTESTKEY-tr-0123456789abcdefghijkl';
  rawDatabase().prepare("INSERT INTO aegis_kv (key, value) VALUES ('gemini_key', ?), ('gemini_model', 'models/gemini-2.5-flash') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(KEY);
  const net = [];
  stubFetch(async (url, opts) => {
    net.push([String(url), opts]);
    const lang = /into (\w+)/.exec(JSON.parse(opts.body).system_instruction.parts[0].text)[1];
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: lang === 'German' ? 'Guten Morgen <3' : 'Hello world' }] }, finishReason: 'STOP' }] }) };
  });
  assert.equal(inIota(await imsg(P9.nia, '/tr', iReply(P9.kit, 9, 'سلام دنیا'))).length, 0, 'off by default in groups');
  iSet('fx_tr', '1,a,0,0,0');
  const tr = toChat(await imsg(P9.nia, '/tr en', iReply(P9.kit, 9, 'سلام دنیا')), IOTA)[0];
  assert.equal(tr.params.text, '🌐 <b>Translation</b> → EN\nHello world');
  assert.equal(tr.params.reply_parameters.message_id, 9, 'a reply to the message translated');
  const body = JSON.parse(net.at(-1)[1].body);
  assert.equal(body.contents[0].parts[0].text, 'سلام دنیا', 'only the text goes out');
  assert.equal(body.tools, undefined, 'no web search');
  assert.match(body.system_instruction.parts[0].text, /into English\. Reply with the translation only/);
  assert.equal(inIota(await imsg(P9.nia, 'translate hello there')).length, 0, 'the word with its own text is just a message');
  assert.equal(inIota(await imsg(P9.nia, 'translate', iReply(P9.kit, 9, 'سلام دنیا')))[0], '🌐 <b>Translation</b> → EN\nHello world', 'the word as a reply: the member\'s language');
  assert.match(inIota(await imsg(P9.nia, '/tr'))[0], /^Use: reply to a message with \/tr/);
  const pmTr = sent(await dm(P9.nia, '/tr de Good morning'))[0];
  assert.equal(pmTr.params.text, '🌐 <b>Translation</b> → DE\nGuten Morgen &lt;3', 'in private, on; the answer escaped');
  assert.match(JSON.parse(net.at(-1)[1].body).system_instruction.parts[0].text, /into German/);
  stubFetch(null);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key IN ('gemini_key', 'gemini_model', 'ai_day', 'ai_n')").run();
  assert.match(inIota(await imsg(P9.nia, '/tr', iReply(P9.kit, 9, 'x')))[0], /hasn't connected Gemini yet/);
  iSet('fx_tr', '0,a,30,10,0');
  /* ---- /purge ---- */
  const kitIds = [];
  for (const w of ['one', 'two', 'three']) {
    kitIds.push(msgId); /* gmsg gives the next message the current msgId */
    await imsg(P9.kit, w);
  }
  assert.equal(sent(await imsg(P9.kit, '/purge 5'), 'deleteMessages').length, 0, 'a member: nothing');
  assert.match(inIota(await imsg(Q.abe, '/purge'))[0], /^🧹 Reply to the first message to remove with \/purge, or send \/purge &lt;n&gt;/);
  assert.equal(inIota(await imsg(Q.abe, '/purge 5000'))[0], '🧹 At most 1000 messages at a time.');
  const pg = await imsg(Q.abe, '/purge', iReply(P9.kit, kitIds[0], 'one'));
  const del = sent(pg, 'deleteMessages');
  assert.equal(del.length, 1);
  assert.equal(del[0].params.message_ids[0], kitIds[0]);
  for (const id of kitIds) assert.equal(mock.get(IOTA, id), undefined, `message ${id} deleted`);
  assert.match(inIota(pg).at(-1), /^🧹 Done: up to \d+ messages removed\. Messages older than 48 hours stay/);
  assert.ok(row("SELECT * FROM aegis_audit WHERE chat_id = ? AND action = 'chat.purge' AND actor_id = ?", IOTA, Q.abe.id));
  /* with topics: a button first, pressed by an admin who may delete */
  const forum = { ...iotaChat, is_forum: true };
  const ask = toChat(await gmsg(forum, Q.abe, '/purge 3'), IOTA)[0];
  assert.match(ask.params.text, /^⚠️ This group has topics\.[^]*\nDelete 4 messages\?$/);
  const [yes, no] = dataOf(mock.get(IOTA, midOf(ask)));
  assert.match(yes, /^pg:\d+:\d+:\d+$/);
  assert.equal(no, 'pg:x');
  assert.ok((await gpress(P9.kit, IOTA, yes, midOf(ask))).alert, 'a member can\'t');
  const go = await gpress(Q.abe, IOTA, yes, midOf(ask));
  assert.equal(go.toast, '🧹 Deleting…');
  assert.equal(sent(go.calls, 'deleteMessages').length, 1);
  rawDatabase().prepare('UPDATE aegis_chats SET is_forum = 0 WHERE chat_id = ?').run(IOTA);
  /* a long range: three calls now, the rest by the clock */
  const big = await imsg(Q.abe, '/purge 1000');
  assert.equal(sent(big, 'deleteMessages').length, 3);
  assert.ok(row("SELECT * FROM aegis_timers WHERE kind = 'purge' AND chat_id = ?", IOTA), 'the rest on the clock');
  let done = null;
  for (let i = 0; i < 5 && !done; i += 1) done = toChat(await sweep(), IOTA).find((c) => /🧹 Done/.test(c.params.text));
  assert.ok(done, 'finished by the clock');
  assert.equal(row("SELECT count(*) AS n FROM aegis_timers WHERE kind = 'purge'").n, 0);
  /* ---- usage ---- */
  assert.ok(row("SELECT sum(n) AS n FROM aegis_usage WHERE key = 'f.remind'").n >= 8);
  assert.ok(row("SELECT sum(n) AS n FROM aegis_usage WHERE key = 'c.purge'").n >= 3);
  assert.ok(row("SELECT sum(n) AS n FROM aegis_usage WHERE key = 'f.afk'").n >= 2);
  const own = midOf(sent(await dm(U.owner, '/staff'))[0]);
  assert.ok(dataOf(mock.get(OWNER_ID, own)).includes('sa:u:7'));
  await press(U.owner, 'sa:u:7', own);
  const us = mock.get(OWNER_ID, own);
  assert.match(us.plain, /📈 میزان استفاده — ۷ روز اخیر/);
  assert.match(us.plain, /۱۳ فرمان و قابلیت/);
  assert.match(us.plain, /\. ⏰ یادآوری — ۹\n/);
  assert.match(us.plain, /\. \/purge — ۶\n/);
  assert.match(us.plain, /\. 💤 فعلاً نیستم \(AFK\) — ۲\n/);
  assert.match(us.plain, /دکمه‌ها و پنل‌ها شمرده نمی‌شوند/);
  assert.deepEqual(dataOf(us), ['sa:u:7', 'sa:u:30', 'sa:u:90', 'sa']);
  await press(U.owner, 'sa:u:90', own);
  assert.match(mock.get(OWNER_ID, own).plain, /۹۰ روز اخیر/);
  rawDatabase().prepare("DELETE FROM aegis_timers WHERE kind IN ('remind', 'rdone', 'purge')").run();
  rawDatabase().prepare('DELETE FROM aegis_afk').run();
  rawDatabase().prepare('UPDATE aegis_chats SET active = 0 WHERE chat_id = ?').run(IOTA);
});

await scenario('💝 more for the creator: the gift of the week and the seasons; levels and days in a row; the owner\'s own gifts; kindness passed on by a link; a group\'s thank-you card; a thank-you for an admin; the monthly gratitude jar; the wall as a picture', async () => {
  const noRlm = (x) => x.replace(/‏/g, '');
  const { gifts } = await import('../tgcloud/lib/engines/system.js');
  const V1 = person(800000093, 'Ivo', 'en');
  const V2 = person(800000094, 'Juno', 'en');
  const V3 = person(800000095, 'Kai', 'en');
  for (const u of [V1, V2, V3]) await onboard(u, 'en');
  const last = (calls, id) => toChat(calls, id).pop();
  const latest = (u) => row('SELECT * FROM aegis_presents WHERE user_id = ? ORDER BY id DESC LIMIT 1', u.id);
  const ep = (u, input) => mediaEndpoint(input, { initData: { user: u, auth_date: 1 } });
  const epCode = async (u, input) => {
    try {
      await ep(u, input);
      return 'ok';
    } catch (e) {
      return e && e.parameters ? e.parameters.code : String(e);
    }
  };
  /* the gift of the week on the menu, with its button; a season's gift outside its days is refused */
  const [wk, we] = gifts.weekly(nowS());
  const now0 = gifts.occasions({ bday: '' }, nowS(), 0).map((o) => o.code);
  const away = gifts.OCCASIONS.find((o) => !now0.includes(o.code) && o.code !== 'bday');
  const m = last(await dm(V1, '/gift'), V1.id);
  const mid = midOf(m);
  assert.match(m.params.text, new RegExp(`✨ <b>Gift of the week:</b> ${we} `));
  for (const c of [`gf:p:${wk}`, 'gf:pf', 'gf:lv']) assert.ok(dataOf({ markup: m.params.reply_markup }).includes(c), c);
  for (const o of gifts.OCCASIONS.filter((x) => now0.includes(x.code))) for (const [c] of o.items) assert.ok(dataOf({ markup: m.params.reply_markup }).includes(`gf:p:${c}`), c);
  assert.ok(!dataOf({ markup: m.params.reply_markup }).includes(`gf:p:${away.items[0][0]}`));
  const ns = await press(V1, `gf:p:${away.items[0][0]}`, mid);
  assert.ok(ns.alert);
  assert.equal(ns.toast, 'That gift isn\'t available right now.');
  /* the first gift: a new level; the next day's gift: two days in a row */
  await press(V1, `gf:p:${wk}`, mid);
  assert.deepEqual([latest(V1).item, latest(V1).emoji, latest(V1).status], [wk, we, 'draft']);
  assert.equal((await press(V1, `gf:s:${latest(V1).id}`, mid)).toast, '💝 Given!');
  let scr = screenOf(V1, mid);
  assert.match(scr.plain, /🎉 New level: 🌱 Acquaintance!/);
  assert.match(scr.plain, /🔗 Pass the kindness on: send someone a gift too, by a link\./);
  assert.ok(dataOf(scr).includes('gf:pf'));
  rawDatabase().prepare('UPDATE aegis_givers SET day = day - 1 WHERE user_id = ?').run(V1.id);
  await press(V1, 'gf:p:tea', mid);
  await press(V1, `gf:s:${latest(V1).id}`, mid);
  assert.match(screenOf(V1, mid).plain, /🔥 2 days in a row\. Thank you for coming back!/);
  assert.ok(!/New level/.test(screenOf(V1, mid).plain));
  assert.deepEqual(['streak', 'best', 'gifts'].map((k) => Number(row('SELECT * FROM aegis_givers WHERE user_id = ?', V1.id)[k])), [2, 2, 2]);
  await press(V1, 'gf:lv', mid);
  scr = screenOf(V1, mid).plain;
  assert.match(scr, /🌱 Giver levels/);
  assert.match(scr, /You've given 2 gifts · 🔥 2 days in a row now · best streak: 2/);
  assert.match(scr, /🌱 Acquaintance — from 1 gifts ← you\n🌿 Friend — from 5 gifts/);
  assert.match(scr, /3 more to 🌿 Friend\./);
  assert.match(last(await dm(V1, '/gift'), V1.id).params.text, /🔥 2 days in a row/);
  /* the owner's own gifts: typed as «emoji name — meaning»; givers see them; removed, they go from the menu (given ones stay) */
  const oh = last(await dm(U.owner, '/gift'), OWNER_ID);
  const om = midOf(oh);
  assert.ok(['og:j', 'og:jd', 'og:cu'].every((c) => dataOf({ markup: oh.params.reply_markup }).includes(c)));
  assert.match(noRlm(oh.params.text), /🫙 کوزه‌ی ماهانه: روشن/);
  await press(U.owner, 'og:cu', om);
  assert.match(noRlm(screenOf(U.owner, om).plain), /🎨 هدیه‌های خودتان[^]*هنوز/);
  await press(U.owner, 'og:ca', om);
  assert.match(noRlm(last(await dm(U.owner, 'Lamp — light'), OWNER_ID).params.text), /با یک ایموجی شروع کنید/);
  await press(U.owner, 'og:ca', om);
  assert.match(noRlm(last(await dm(U.owner, '🌹 Another rose'), OWNER_ID).params.text), /این ایموجی همین حالا یکی از هدیه‌هاست/);
  await press(U.owner, 'og:ca', om);
  const added = last(await dm(U.owner, '🪔 Lamp — a light on the way'), OWNER_ID);
  assert.match(noRlm(added.params.text), /✅ 🪔 \u2068Lamp\u2069 اضافه شد\.[^]*🪔 <b>Lamp<\/b> — a light on the way/);
  assert.ok(dataOf({ markup: added.params.reply_markup }).includes('og:cx:c1'));
  assert.deepEqual(JSON.parse(kvVal('gv_cfg')).custom, [{ c: 'c1', e: '🪔', n: 'Lamp', m: 'a light on the way', off: false }]);
  const m2 = last(await dm(V2, '/gift'), V2.id);
  assert.match(m2.params.text, /🎨 Made by the creator of Aegis: 🪔 \u2068Lamp\u2069/);
  assert.ok(dataOf({ markup: m2.params.reply_markup }).includes('gf:p:c1'));
  await press(V2, 'gf:p:c1', midOf(m2));
  assert.match(screenOf(V2, midOf(m2)).plain, /🪔 \u2068Lamp\u2069\na light on the way/);
  const cg = await press(V2, `gf:s:${latest(V2).id}`, midOf(m2));
  assert.match(noRlm(last(cg.calls, OWNER_ID).params.text), /🪔 \u2068Lamp\u2069 — از طرف \u2068Juno\u2069\n🌱 آشنا · تا حالا ۱ هدیه داده/);
  await press(U.owner, 'og:cx:c1', midOf(added));
  assert.match(noRlm(screenOf(U.owner, midOf(added)).plain), /برداشته شد\.[^]*هنوز/);
  const m2b = last(await dm(V2, '/gift'), V2.id);
  assert.ok(!dataOf({ markup: m2b.params.reply_markup }).includes('gf:p:c1'));
  assert.ok((await press(V2, 'gf:p:c1', midOf(m2b))).alert);
  await press(U.owner, 'og:i:0', om);
  assert.match(noRlm(screenOf(U.owner, om).plain), /🪔 \u2068Lamp\u2069 · \u2068Juno\u2069/);
  /* kindness passed on: a link that opens once; the one who passed it is told; a link from a gift received continues the chain */
  await press(V1, 'gf:pf', mid);
  assert.match(screenOf(V1, mid).plain, /🔗 Pass kindness on\n\nPick a gift and Aegis makes a link for it\./);
  await press(V1, 'gf:pl:rose', mid);
  const L1 = row('SELECT * FROM aegis_chain WHERE from_id = ? ORDER BY id DESC LIMIT 1', V1.id);
  assert.match(L1.code, /^[A-Za-z0-9]{10}$/);
  assert.deepEqual([Number(L1.root), Number(L1.depth), L1.item], [Number(L1.id), 1, 'rose']);
  scr = screenOf(V1, mid);
  assert.match(scr.plain, /🔗 Your link for 🌹 a rose is ready\.\n\nhttps:\/\/t\.me\/[A-Za-z0-9_]+\?start=pf/);
  assert.ok(dataOf(scr).some((u) => u.startsWith('https://t.me/share/url?url=') && u.includes(encodeURIComponent(`?start=pf${L1.code}`))));
  assert.match(last(await dm(V1, `/start pf${L1.code}`), V1.id).params.text, /Your link for 🌹 a rose is ready/);
  const op = await dm(V2, `/start pf${L1.code}`);
  assert.match(last(op, V2.id).params.text, /🔗 <b>\u2068Ivo\u2069 passed you 🌹 a rose!<\/b>\nA symbol of love and respect\.\n\nThis kindness began with a gift to the creator of Aegis\. People the chain has reached so far: 1\./);
  assert.match(last(op, V1.id).params.text, /🔗 The gift you passed on \(🌹 a rose\) reached someone! People the chain has reached so far: 1\./);
  assert.match(last(await dm(V3, `/start pf${L1.code}`), V3.id).params.text, /Someone else already opened this link/);
  assert.match(last(await dm(V3, '/start pfAAAAAAAAAA'), V3.id).params.text, /This link isn't valid\./);
  const pm = last(await dm(V2, '/gift'), V2.id);
  await press(V2, 'gf:pf', midOf(pm));
  assert.match(screenOf(V2, midOf(pm)).plain, /So far the chain has reached 1 people; the longest is 1 steps\./);
  await press(V2, 'gf:pl:tea', midOf(pm));
  const L2 = row('SELECT * FROM aegis_chain WHERE from_id = ? ORDER BY id DESC LIMIT 1', V2.id);
  assert.deepEqual([Number(L2.root), Number(L2.parent), Number(L2.depth)], [Number(L1.id), Number(L1.id), 2]);
  const op2 = await dm(V3, `/start pf${L2.code}`);
  assert.match(last(op2, V3.id).params.text, /People the chain has reached so far: 2\./);
  assert.match(last(op2, V2.id).params.text, /People the chain has reached so far: 2\./);
  assert.equal(toChat(op2, V1.id).length, 0, 'only the one who passed it is told');
  assert.deepEqual(await gifts.chainTotals(), { people: 2, longest: 2 });
  for (const c of ['heart', 'hug', 'luck', 'dove']) await press(V1, `gf:pl:${c}`, mid);
  const lim = await press(V1, 'gf:pl:cake', mid);
  assert.ok(lim.alert);
  assert.equal(lim.toast, 'You\'ve made 5 links today. Come back tomorrow 🔗');
  /* a group's thank-you card: an admin opens it, members sign, it goes to the owner; the owner's thanks and answer go back to the group */
  const gi = toChat(await tmsg(V1, '/gift'), THETA)[0];
  assert.ok(dataOf({ markup: gi.params.reply_markup }).includes('gc:n'));
  const notAdmin = await gpress(V1, THETA, 'gc:n', midOf({ result: { result: gi.result.result } }));
  assert.ok(notAdmin.alert);
  assert.equal(notAdmin.toast, 'Only the group\'s admins can do this.');
  const opened = await gpress(Q.olga, THETA, 'gc:n', gi.result.result.message_id);
  assert.equal(opened.toast, '💌 The card is open: everyone can sign.');
  const cardPost = toChat(opened.calls, THETA)[0];
  const cmid = cardPost.result.result.message_id;
  const C = row('SELECT * FROM aegis_cards WHERE chat_id = ? ORDER BY id DESC LIMIT 1', THETA);
  assert.deepEqual([C.status, Number(C.msg_id), Number(C.by_id)], ['open', cmid, Q.olga.id]);
  assert.match(cardPost.params.text, /💌 <b>A thank-you card for the creator of Aegis<\/b>[^]*No one has signed yet\./);
  assert.equal((await gpress(Q.olga, THETA, 'gc:n', gi.result.result.message_id)).toast, 'This group already has an open card: sign that one.');
  assert.equal((await gpress(V2, THETA, `gc:x:${C.id}`, cmid)).toast, 'Only the group\'s admins can do this.');
  assert.equal((await gpress(Q.olga, THETA, `gc:x:${C.id}`, cmid)).toast, 'No one has signed yet.');
  assert.equal((await gpress(V1, THETA, `gc:s:${C.id}`, cmid)).toast, '✍️ Signed. Thank you!');
  await gpress(V2, THETA, `gc:s:${C.id}`, cmid);
  assert.equal((await gpress(V1, THETA, `gc:s:${C.id}`, cmid)).toast, 'You\'ve already signed ✍️');
  assert.ok((await gpress(U.owner, THETA, `gc:s:${C.id}`, cmid)).alert, 'the owner doesn\'t sign his own card');
  assert.match(mock.get(THETA, cmid).plain, /✍️ Signed by 2: \u2068Ivo\u2069, \u2068Juno\u2069/);
  assert.ok(dataOf(mock.get(THETA, cmid)).includes(`gc:s:${C.id}`));
  const sentCard = await gpress(Q.olga, THETA, `gc:x:${C.id}`, cmid);
  assert.equal(sentCard.toast, '📨 The card was sent.');
  assert.match(mock.get(THETA, cmid).plain, /📨 Sent to the creator of Aegis\. Thank you, everyone!/);
  assert.deepEqual(dataOf(mock.get(THETA, cmid)), [], 'no buttons once sent');
  const oc = last(sentCard.calls, OWNER_ID);
  assert.match(noRlm(oc.params.text), /💌 کارت تشکر از طرف \u2068Theta\u2069 — ۲ امضا\n✍️ \u2068Ivo\u2069، \u2068Juno\u2069/);
  const P = row("SELECT * FROM aegis_presents WHERE kind = 'c' ORDER BY id DESC LIMIT 1");
  assert.deepEqual([P.status, Number(P.stars), P.item, P.emoji], ['sent', 2, String(C.id), '💌']);
  assert.deepEqual(dataOf({ markup: oc.params.reply_markup }), [`og:th:${P.id}`, `og:rp:${P.id}`, 'og:i:0']);
  const th = await press(U.owner, `og:th:${P.id}`, midOf(oc));
  const thanked = toChat(th.calls, THETA)[0];
  assert.match(thanked.params.text, /❤️ the creator of Aegis saw this group's thank-you card and says: thank you all!/);
  assert.equal(thanked.params.reply_parameters.message_id, cmid);
  await press(U.owner, `og:rp:${P.id}`, midOf(oc));
  const ans = await dm(U.owner, 'Thank you, <Theta>!');
  assert.match(toChat(ans, THETA)[0].params.text, /💌 the creator of Aegis answered this group's thank-you card:\n\nThank you, &lt;Theta&gt;!/);
  assert.equal((await gpress(Q.olga, THETA, 'gc:n', gi.result.result.message_id)).toast, 'This group sent a card in the last day. Try again tomorrow.');
  /* 💐 a thank-you for an admin: /gift as a reply to an admin's message; only who asked picks; a daily limit; the admin told; on /me */
  const pick = toChat(await tmsg(V1, '/gift', tReply(Q.abe, 'I fixed the rules')), THETA)[0];
  assert.match(pick.params.text, /💐 \u2068Ivo\u2069, which gift for \u2068Abe\u2069\? A thank-you for looking after this group\./);
  assert.ok(dataOf({ markup: pick.params.reply_markup }).includes(`ga:${V1.id}:${Q.abe.id}:rose`));
  const pmid = pick.result.result.message_id;
  assert.equal((await gpress(V2, THETA, `ga:${V1.id}:${Q.abe.id}:rose`, pmid)).toast, 'This choice belongs to whoever asked.');
  const given = await gpress(V1, THETA, `ga:${V1.id}:${Q.abe.id}:rose`, pmid);
  assert.equal(given.toast, '💐 Given. Thank you!');
  assert.match(mock.get(THETA, pmid).plain, /💐 \u2068Ivo\u2069 gave \u2068Abe\u2069 🌹 a rose as thanks for looking after this group!/);
  assert.match(last(given.calls, Q.abe.id).params.text, /💐 In \u2068Theta\u2069, \u2068Ivo\u2069 gave you 🌹 a rose as thanks\./);
  for (const c of ['tea', 'heart']) await gpress(V1, THETA, `ga:${V1.id}:${Q.abe.id}:${c}`, pmid);
  assert.equal((await gpress(V1, THETA, `ga:${V1.id}:${Q.abe.id}:trophy`, pmid)).toast, 'You\'ve given 3 gifts to admins here today. Come back tomorrow 💐');
  assert.equal((await gpress(V2, THETA, `ga:${V2.id}:${Q.abe.id}:diamond`, pmid)).toast, 'That gift isn\'t available.');
  assert.match(toChat(await tmsg(Q.abe, '/me'), THETA)[0].params.text, /💐 Thank-you gifts from members: 3/);
  /* a reply to someone who isn't an admin: the usual line; the group turns the admin gifts off in the points panel */
  assert.ok(dataOf({ markup: toChat(await tmsg(V1, '/gift', tReply(V2)), THETA)[0].params.reply_markup }).includes('gc:n'));
  await olga(T('pt'));
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('Members may give admins gifts: ON'));
  await olga(T('pt:s:agift_on'));
  assert.ok(labelsOf(Q.olga, olgaPanel).includes('Members may give admins gifts: OFF'));
  assert.equal(row('SELECT value FROM aegis_chat_settings WHERE chat_id = ? AND key = ?', THETA, 'agift_on').value, '0');
  assert.ok(!dataOf({ markup: toChat(await tmsg(V2, '/gift', tReply(Q.abe)), THETA)[0].params.reply_markup }).some((x) => /^ga:/.test(x)));
  assert.equal((await gpress(V2, THETA, `ga:${V2.id}:${Q.abe.id}:rose`, pmid)).toast, 'Gifts to admins aren\'t on in this group.');
  await olga(T('pt:s:agift_on'));
  /* the jar: this month so far on the owner's screen; at a new month, last month's jar comes by itself (unless turned off) */
  await press(U.owner, 'og:j', om);
  scr = noRlm(screenOf(U.owner, om).plain);
  assert.match(scr, /🫙 کوزه‌ی قدردانی — /);
  assert.match(scr, /💝 ۳ هدیه‌ی نمادین از ۲ نفر · ✍️ ۰ تا با یادداشت\nبیشترین هدیه‌ها: /);
  assert.match(scr, /💌 کارت‌های تشکر گروه‌ها: ۱/);
  assert.match(scr, /تا اینجای همین ماه/);
  const tz = tzOf('auto', 'fa', nowS());
  const prev = gifts.monthOf(nowS(), tz, 1, 'j');
  assert.match(prev.key, /^j14\d\d-\d\d$/, 'the Persian calendar for a Persian owner');
  rawDatabase().prepare('UPDATE aegis_presents SET at = ? WHERE status = \'sent\'').run(prev.start + 3600);
  rawDatabase().prepare("UPDATE aegis_chain SET at = ?, opened_at = CASE WHEN opened_at > 0 THEN ? ELSE 0 END").run(prev.start + 3600, prev.start + 7200);
  rawDatabase().prepare("UPDATE aegis_kv SET value = ? WHERE key = 'gv_jar'").run(prev.key);
  rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'sec_sweep_at'").run();
  const sw = await dm(V3, 'hello');
  const jar = toChat(sw, OWNER_ID).pop();
  assert.ok(jar, 'the jar came');
  const jt = noRlm(jar.params.text);
  assert.match(jt, new RegExp(`🫙 <b>کوزه‌ی قدردانی — ${t('fa', `fun.month_j_${prev.m}`).replace(/‏/g, '')} ${num('fa', prev.y)}</b>`));
  assert.match(jt, /🔗 خوبی‌هایی که دست‌به‌دست شد: ۲ بار/);
  assert.ok(!/تا اینجای همین ماه/.test(jt));
  assert.deepEqual(dataOf({ markup: jar.params.reply_markup }), ['og:i:0', 'og']);
  assert.equal(kvVal('gv_jar'), gifts.monthOf(nowS(), tz, 0, 'j').key);
  rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'sec_sweep_at'").run();
  assert.equal(toChat(await dm(V3, 'hello again'), OWNER_ID).length, 0, 'once a month');
  await press(U.owner, 'og:jd', om);
  assert.equal(JSON.parse(kvVal('gv_cfg')).digest, false);
  rawDatabase().prepare("UPDATE aegis_kv SET value = ? WHERE key = 'gv_jar'").run(prev.key);
  rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'sec_sweep_at'").run();
  assert.equal(toChat(await dm(V3, 'and again'), OWNER_ID).length, 0, 'the monthly jar is off');
  await press(U.owner, 'og:jd', om);
  /* the owner's calendar changes with his language: the month is only remembered, no jar sent twice */
  rawDatabase().prepare("UPDATE aegis_kv SET value = ? WHERE key = 'gv_jar'").run(gifts.monthOf(nowS(), tz, 1, 'g').key);
  rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'sec_sweep_at'").run();
  const om2 = toChat(await dm(V3, 'once more'), OWNER_ID);
  assert.equal(om2.length, 0, `a Gregorian key before: no jar ${JSON.stringify(om2.map((x) => x.params.text))}`);
  assert.equal(kvVal('gv_jar'), gifts.monthOf(nowS(), tz, 0, 'j').key);
  /* the very first sweep only remembers the month */
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key = 'gv_jar'").run();
  rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'sec_sweep_at'").run();
  assert.equal(toChat(await dm(V3, 'first time'), OWNER_ID).length, 0, 'no jar on the first look');
  assert.equal(kvVal('gv_jar'), gifts.monthOf(nowS(), tz, 0, 'j').key);
  /* the wall as a picture: the page gets plain texts; the picture drawn on the device comes back to the giver's own chat */
  const wl = await dm(V1, '/gifts');
  assert.ok(dataOf({ markup: last(wl, V1.id).params.reply_markup }).includes('webapp'));
  const w = await ep(V1, { action: 'wall' });
  assert.equal(w.lang, 'en');
  assert.equal(w.rtl, false);
  assert.equal(w.title, 'Gifts for the creator of Aegis');
  assert.equal(w.total, '3 gifts from 2 people');
  assert.deepEqual(w.extra, ['💌 Thank-you cards from groups: 1', '🔗 Kindness passed on has reached 2 people']);
  assert.ok(w.kinds.some(([e]) => e === '🪔'));
  assert.equal(w.text.pic_send, '📨 Send it to my chat');
  const before = mock.state.calls.length;
  const jpg = Buffer.from(fixture('base420.jpg')).toString('base64');
  const r = await ep(V1, { action: 'wall_send', image: `data:image/jpeg;base64,${jpg}` });
  assert.deepEqual(r, { ok: true, text: '✅ Sent to your chat.' });
  const ph = mock.state.calls.slice(before).filter((c) => c.method === 'sendPhoto');
  assert.equal(ph.length, 1);
  assert.equal(ph[0].params.chat_id, V1.id);
  assert.match(ph[0].params.caption, /^🖼 The gift wall of the creator of Aegis · @[A-Za-z0-9_]+$/);
  assert.equal(await epCode(V1, { action: 'wall_send', image: Buffer.from('not a picture').toString('base64') }), 'BAD');
  for (let k = 0; k < 4; k += 1) await ep(V1, { action: 'wall_send', image: jpg });
  assert.equal(await epCode(V1, { action: 'wall_send', image: jpg }), 'LIMIT');
  rawDatabase().prepare("INSERT OR REPLACE INTO aegis_kv (key, value) VALUES ('g_media', '0')").run();
  assert.equal((await ep(V2, { action: 'wall' })).total, '3 gifts from 2 people', 'the media switch leaves the wall alone');
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key = 'g_media'").run();
  await press(U.owner, 'og:w', om);
  assert.equal(await epCode(V2, { action: 'wall' }), 'OFF');
  assert.equal((await ep(U.owner, { action: 'wall' })).lang, 'fa', 'the owner still sees his own wall');
  await press(U.owner, 'og:w', om);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key IN ('gv_cfg', 'gv_seen')").run();
  for (const tb of ['aegis_presents', 'aegis_givers', 'aegis_chain', 'aegis_cards', 'aegis_card_signs', 'aegis_admin_gifts']) rawDatabase().prepare(`DELETE FROM ${tb}`).run();
});

await scenario('🎁 a Telegram gift for the creator, paid by the giver in Stars: the owner turns it on and keeps a wish list; words and the upgrade; Telegram\'s check before paying; sent to the owner\'s profile; refused → tried again, then refunded; payment help and terms', async () => {
  const noRlm = (x) => x.replace(/‏/g, '');
  const G = person(800000093, 'Tara', 'en');
  await onboard(G, 'en');
  const latest = () => row('SELECT * FROM aegis_presents WHERE user_id = ? ORDER BY id DESC LIMIT 1', G.id);
  const last = (calls, id) => toChat(calls, id).pop();
  const pre = async (payload, total, currency = 'XTR') => {
    await run(H.pre_checkout_query, { id: `pc${seq}`, from: G, currency, total_amount: total, invoice_payload: payload });
    return mock.state.preCheckouts[mock.state.preCheckouts.length - 1];
  };
  const pay = (charge, total, payload) => dm(G, null, { successful_payment: { currency: 'XTR', total_amount: total, invoice_payload: payload,
    telegram_payment_charge_id: charge, provider_payment_charge_id: '' } });
  mock.state.availableGifts = [
    { id: '5001', star_count: 15, upgrade_star_count: 25, sticker: { emoji: '🧸' } }, { id: '5002', star_count: 50, sticker: { emoji: '🌹' } },
    { id: '5003', star_count: 10, is_premium: true, sticker: { emoji: '💎' } }, { id: '5004', star_count: 5, total_count: 100, remaining_count: 0, sticker: { emoji: '🚀' } },
  ];
  mock.state.starBalance = 0;
  /* off: no button, no draft */
  const m0 = last(await dm(G, '/gift'), G.id);
  assert.ok(!dataOf({ markup: m0.params.reply_markup }).includes('gf:t'));
  /* the owner turns it on and wishes for the rose */
  const oh = last(await dm(U.owner, '/gift'), OWNER_ID);
  const ohm = midOf(oh);
  await press(U.owner, 'og:tg', ohm);
  assert.match(noRlm(screenOf(U.owner, ohm).plain), /🎁 هدیه‌ی تلگرامی روشن شد/);
  await press(U.owner, 'og:ws', ohm);
  assert.deepEqual(dataOf(screenOf(U.owner, ohm)), ['og:wt:5001', 'og:wt:5002', 'og']);
  await press(U.owner, 'og:wt:5002', ohm);
  await press(U.owner, 'og:wt:9999', ohm);
  assert.deepEqual(JSON.parse(row("SELECT value FROM aegis_kv WHERE key = 'gv_cfg'").value).wish, ['5002']);
  assert.match(screenOf(U.owner, ohm).markup.inline_keyboard[0][0].text, /^✅ 🌹/);
  /* the list: wishes first, nothing premium-only or sold out */
  const m = last(await dm(G, '/gift'), G.id);
  const mid = midOf(m);
  assert.match(m.params.text, /🎁 Telegram gift: a real gift on the creator's profile, paid in Stars\./);
  await press(G, 'gf:t', mid);
  assert.deepEqual(dataOf(screenOf(G, mid)), ['gf:tp:5002', 'gf:tp:5001', 'gf']);
  assert.deepEqual(screenOf(G, mid).markup.inline_keyboard[0].map((b) => b.text), ['⭐🌹 50', '🧸 15']);
  assert.match(screenOf(G, mid).plain, /⭐ = on the creator of Aegis's wish list\./);
  const so = await press(G, 'gf:tp:5004', mid);
  assert.deepEqual([so.alert, so.toast], [true, 'This gift isn\'t available any more.']);
  /* the bear: words, the upgrade, the invoice */
  await press(G, 'gf:tp:5001', mid);
  const d = latest();
  assert.deepEqual([d.kind, d.item, d.emoji, Number(d.stars), Number(d.up_stars), d.status], ['t', '5001', '🧸', 15, 25, 'draft']);
  let scr = screenOf(G, mid).plain;
  assert.match(scr, /🧸 Telegram gift — ⭐ 15\n\nTo: the creator of Aegis\nWords on the gift: none \(optional\)\.\nOn the gift: 👤 your name \(\u2068Tara\u2069\)/);
  assert.match(scr, /You can also pay its upgrade \(\+⭐ 25\)/);
  assert.match(scr, /Total: ⭐ 15/);
  await press(G, `gf:n:${d.id}`, mid);
  assert.match(screenOf(G, mid).plain, /up to 90 characters/);
  assert.match(last(await dm(G, 'y'.repeat(91)), G.id).params.text, /That's too long: 90 characters at most\./);
  const wd = last(await dm(G, 'Happy day!'), G.id);
  const wmid = midOf(wd);
  assert.match(wd.params.text, /Words on the gift: «Happy day!»/);
  await press(G, `gf:tu:${d.id}`, wmid);
  assert.match(screenOf(G, wmid).plain, /The upgrade is paid too \(\+⭐ 25\)[^]*Total: ⭐ 40/);
  assert.ok(dataOf(screenOf(G, wmid)).includes(`gf:tb:${d.id}`));
  const inv = await press(G, `gf:tb:${d.id}`, wmid);
  const ip = sent(inv.calls, 'sendInvoice')[0].params;
  assert.deepEqual([ip.chat_id, ip.currency, ip.payload, ip.prices, ip.provider_token], [G.id, 'XTR', `gft:${d.id}`, [{ label: 'Telegram gift', amount: 40 }], undefined]);
  assert.match(ip.description, /^🧸 A Telegram gift for the creator of Aegis\./);
  /* Telegram's check: the amount, the price now, open, sold out */
  assert.deepEqual([(await pre(`gft:${d.id}`, 15)).ok, mock.state.preCheckouts.at(-1).error_message], [false, 'This payment doesn\'t match the gift any more. Open it again. No Stars were taken.']);
  assert.equal((await pre(`gft:${d.id}`, 40, 'USD')).ok, false);
  assert.equal((await pre('gft:999999', 40)).ok, false);
  mock.state.availableGifts[0].star_count = 20;
  assert.equal((await pre(`gft:${d.id}`, 40)).error_message, 'This gift\'s price has changed. Open it again. No Stars were taken.');
  mock.state.availableGifts[0].star_count = 15;
  mock.state.availableGifts[0].remaining_count = 0;
  assert.equal((await pre(`gft:${d.id}`, 40)).error_message, 'This gift is sold out. No Stars were taken.');
  delete mock.state.availableGifts[0].remaining_count;
  await press(U.owner, 'og:tg', ohm);
  assert.deepEqual([(await pre(`gft:${d.id}`, 40)).ok, mock.state.preCheckouts.at(-1).error_message], [false, 'Telegram gifts aren\'t open right now. No Stars were taken.']);
  await press(U.owner, 'og:tg', ohm);
  assert.equal((await pre(`gft:${d.id}`, 40)).ok, true);
  /* paid: sent to the owner's profile at once, with the upgrade, the words and the giver's name; both told */
  mock.state.starBalance = 100;
  const p1 = await pay('tg-1', 40, `gft:${d.id}`);
  assert.deepEqual(mock.state.giftsSent.map((x) => [x.user_id, x.gift_id, noRlm(x.text), x.pay_for_upgrade]), [[OWNER_ID, '5001', '💝 Tara: Happy day!', true]]);
  assert.equal(mock.state.starBalance, 60);
  assert.match(last(p1, G.id).params.text, /🎁 <b>Delivered!<\/b> Your gift \(🧸 a Telegram gift \(⭐ 40\)\) is on the creator of Aegis's Telegram profile now\./);
  const oc = noRlm(last(p1, OWNER_ID).params.text);
  assert.match(oc, /🧸 [^\n]*⭐ ۴۰[^\n]* — از طرف \u2068Tara\u2069\n✍️ [^\n]*«Happy day!»/);
  assert.match(oc, /✅ رسید: روی پروفایل تلگرام شماست\./);
  assert.ok(dataOf({ markup: last(p1, OWNER_ID).params.reply_markup }).some((x) => /^sa:p:i:\d+$/.test(x)), 'a button to the payment');
  assert.deepEqual([latest().status, latest().charge], ['sent', 'tg-1']);
  assert.equal(row('SELECT kind FROM aegis_payments WHERE charge = ?', 'tg-1').kind, 'gift');
  assert.equal(sent(await pay('tg-1', 40, `gft:${d.id}`)).length, 0, 'the same payment twice: nothing new');
  assert.equal(mock.state.giftsSent.length, 1);
  tick(5);
  /* refused: kept and tried again (the giver told once), delivered later */
  mock.state.giftRefused = new Set([OWNER_ID]);
  const m2 = last(await dm(G, '/gift'), G.id);
  await press(G, 'gf:t', midOf(m2));
  await press(G, 'gf:tp:5002', midOf(m2));
  const d2 = latest();
  await press(G, `gf:a:${d2.id}`, midOf(m2));
  assert.match(screenOf(G, midOf(m2)).plain, /On the gift: 🕶 no name\./);
  const p2 = await pay('tg-2', 50, `gft:${d2.id}`);
  assert.match(last(p2, G.id).params.text, /⏳ Your Stars arrived, but Telegram didn't take the gift yet \(400 Bad Request: USER_ID_INVALID\)/);
  assert.match(noRlm(last(p2, OWNER_ID).params.text), /⏳ تلگرام هنوز آن را نپذیرفته/);
  assert.deepEqual([latest().status, Number(latest().tries)], ['retry', 1]);
  tick(200);
  await dm(G, '/help');
  assert.deepEqual([latest().status, Number(latest().tries)], ['retry', 1], 'not before its time');
  mock.state.giftRefused = null;
  tick(120);
  const late = await dm(G, '/help');
  assert.equal(latest().status, 'sent');
  assert.match(sent(late).find((x) => x.params.chat_id === G.id && /Delivered at last/.test(x.params.text)).params.text, /🎁 <b>Delivered at last!<\/b> Your gift \(🌹 a Telegram gift \(⭐ 50\)\)/);
  assert.deepEqual([mock.state.giftsSent.at(-1).user_id, mock.state.giftsSent.at(-1).gift_id, noRlm(mock.state.giftsSent.at(-1).text)], [OWNER_ID, '5002', '💝 از طرف یک دوست، با محبت، از طریق Aegis']);
  /* refused every time: the Stars go back by themselves */
  mock.state.giftRefused = new Set([OWNER_ID]);
  const m3 = last(await dm(G, '/gift'), G.id);
  await press(G, 'gf:t', midOf(m3));
  await press(G, 'gf:tp:5002', midOf(m3));
  const d3 = latest();
  await pay('tg-3', 50, `gft:${d3.id}`);
  rawDatabase().prepare('UPDATE aegis_presents SET tries = 5, next_at = 0 WHERE id = ?').run(d3.id);
  tick(61);
  const rf = await dm(G, '/help');
  assert.deepEqual([mock.state.refunds.at(-1).user_id, mock.state.refunds.at(-1).telegram_payment_charge_id], [G.id, 'tg-3']);
  assert.equal(latest().status, 'refunded');
  assert.match(sent(rf).find((x) => x.params.chat_id === G.id && /↩️/.test(x.params.text)).params.text, /↩️ Telegram kept refusing the gift \(🌹 a Telegram gift \(⭐ 50\)\), so your Stars were given back to you\. Sorry!/);
  assert.equal(row('SELECT refunded FROM aegis_payments WHERE charge = ?', 'tg-3').refunded, 1);
  mock.state.giftRefused = null;
  /* paid for a draft that went away meanwhile: refunded at once */
  const m4 = last(await dm(G, '/gift'), G.id);
  await press(G, 'gf:t', midOf(m4));
  await press(G, 'gf:tp:5001', midOf(m4));
  const d4 = latest();
  await press(G, 'gf:tp:5002', midOf(m4));
  const lost = await pay('tg-4', 15, `gft:${d4.id}`);
  assert.match(last(lost, G.id).params.text, /This gift had changed before your payment arrived, so your Stars were given back/);
  assert.equal(mock.state.refunds.at(-1).telegram_payment_charge_id, 'tg-4');
  /* the owner can't pay for his own gift */
  const om = last(await dm(U.owner, '/gift'), OWNER_ID);
  await press(U.owner, 'gf:t', midOf(om));
  await press(U.owner, 'gf:tp:5001', midOf(om));
  const self = await press(U.owner, `gf:tb:${row('SELECT id FROM aegis_presents WHERE user_id = ? ORDER BY id DESC LIMIT 1', OWNER_ID).id}`, midOf(om));
  assert.ok(self.alert);
  assert.equal(sent(self.calls, 'sendInvoice').length, 0);
  /* payment help: the giver's payments, a message to the owner and the answer; the terms */
  const h = last(await dm(G, '/paysupport'), G.id);
  assert.match(h.params.text, /💳 <b>Help with a payment<\/b>\n\nYour latest payments to Aegis:\n1\. ⭐ 15 · Telegram gift · [^\n]* ↩️ refunded\n2\. ⭐ 50 · Telegram gift · [^\n]* ↩️ refunded\n3\. ⭐ 50 · Telegram gift · [^\n]*\n4\. ⭐ 40 · Telegram gift · /);
  await press(G, 'gf:ps', midOf(h));
  const w = await dm(G, 'My bear never came?');
  const toOwner = last(w, OWNER_ID);
  assert.match(noRlm(toOwner.params.text), /💳 <b>پشتیبانی پرداخت<\/b> از \u2068Tara\u2069 \(<code>800000093<\/code>\):\n\nMy bear never came\?/);
  assert.deepEqual(dataOf({ markup: toOwner.params.reply_markup }), [`og:sr:${G.id}`, 'sa:p']);
  assert.match(last(w, G.id).params.text, /✅ Sent\. The creator will answer you here\./);
  await press(U.owner, `og:sr:${G.id}`, midOf(toOwner));
  const sr = await dm(U.owner, 'It arrived, thank you!');
  assert.match(last(sr, G.id).params.text, /💳 <b>Answer from Aegis's payment help:<\/b>\n\nIt arrived, thank you!/);
  assert.match(last(await dm(G, '/terms'), G.id).params.text, /📜 <b>Terms for gifts and payments<\/b>/);
  assert.match(last(await dm(G, 'terms'), G.id).params.text, /📜 <b>Terms for gifts and payments<\/b>/);
  assert.match(last(await dm(U.owner, '/gift'), OWNER_ID).params.text, /🎁 هدیه‌های تلگرامی رسیده: ۲ \(⭐ ۹۰\)/);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key IN ('gv_cfg', 'gv_seen')").run();
  for (const tb of ['aegis_presents', 'aegis_givers', 'aegis_goals', 'aegis_payments']) rawDatabase().prepare(`DELETE FROM ${tb}`).run();
  Object.assign(mock.state, { availableGifts: null, giftRefused: null, giftsSent: [], starBalance: 0 });
});

await scenario('🔒 time capsules for the creator (sealed until Nowruz or the birthday, opened by the clock), 🎆 the year with gifts (the owner\'s and each giver\'s, as text and as a picture, by itself at Nowruz), 🙏 one thank-you to every giver as a broadcast', async () => {
  const noRlm = (x) => x.replace(/‏/g, '');
  const { gifts } = await import('../tgcloud/lib/engines/system.js');
  const G1 = person(800000700, 'Lena', 'en');
  const G2 = person(800000701, 'Milo', 'en');
  const G3 = person(800000702, 'Nora', 'en');
  for (const u of [G1, G2, G3]) await onboard(u, 'en');
  const kvVal = (k) => (row('SELECT value FROM aegis_kv WHERE key = ?', k) || {}).value;
  const latest = (u) => row('SELECT * FROM aegis_presents WHERE user_id = ? ORDER BY id DESC LIMIT 1', u.id);
  const sweep = async (u = G3) => {
    rawDatabase().prepare("UPDATE aegis_kv SET value = '0' WHERE key = 'sec_sweep_at'").run();
    return dm(u, 'hi');
  };
  const tz = tzOf('auto', 'fa', nowS());
  const dayStart = (k) => (Math.floor((nowS() + tz * 60) / 86400) + k) * 86400 - tz * 60;
  /* the owner's birthday is tomorrow (his own calendar day) */
  const tm = new Date((dayStart(1) + tz * 60) * 1000);
  const bday = `g:${String(tm.getUTCMonth() + 1).padStart(2, '0')}-${String(tm.getUTCDate()).padStart(2, '0')}`;
  rawDatabase().prepare("INSERT INTO aegis_kv (key, value) VALUES ('gv_cfg', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ bday }));
  const nowruz = gifts.capsuleAt({ capsule: true }, 'nowruz', nowS(), tz);
  assert.ok(nowruz > nowS() && nowruz - nowS() <= 366 * 86400);
  const ng = dateOf(nowruz, tz);
  const jd = toJalali(ng.y, ng.m, ng.d);
  assert.deepEqual([jd[1], jd[2]], [1, 1], 'Nowruz is 1 Farvardin');
  /* a draft: no capsule → Nowruz → the birthday → none */
  const m = midOf(sent(await dm(G1, '/gift')).find((x) => x.params.chat_id === G1.id));
  await press(G1, 'gf:p:rose', m);
  const d1 = latest(G1);
  assert.match(screenOf(G1, m).plain, /🔒 Time capsule: no — the creator of Aegis sees it right away\./);
  assert.ok(dataOf(screenOf(G1, m)).includes(`gf:c:${d1.id}`));
  await press(G1, `gf:c:${d1.id}`, m);
  assert.equal(latest(G1).opens, 'nowruz');
  assert.match(screenOf(G1, m).plain, new RegExp(`🔒 Sealed until Nowruz \\(in ${Math.ceil((nowruz - nowS()) / 86400)} days\\): the creator of Aegis sees it only then\\.`));
  assert.ok(labelsOf(G1, m).includes('🔒 Seal and give'));
  await press(G1, `gf:c:${d1.id}`, m);
  assert.equal(latest(G1).opens, 'bday');
  assert.match(screenOf(G1, m).plain, /Sealed until the creator of Aegis's birthday \(in 1 days\)/);
  await press(G1, `gf:c:${d1.id}`, m);
  assert.equal(latest(G1).opens, '', 'round again');
  await press(G1, `gf:c:${d1.id}`, m);
  /* sealed: the owner isn't told and his inbox doesn't show it; only counts on his screen */
  const give = await press(G1, `gf:s:${d1.id}`, m);
  assert.equal(give.toast, '🔒 Sealed!');
  assert.ok(!give.calls.some((c) => c.method === 'sendMessage' && c.params.chat_id === OWNER_ID), 'the owner is not told');
  assert.deepEqual([latest(G1).status, latest(G1).next_at], ['sealed', nowruz]);
  assert.match(screenOf(G1, m).plain, /🔒 Sealed in the time capsule![^]*opens for the creator of Aegis at Nowruz/);
  assert.equal(row("SELECT gifts FROM aegis_givers WHERE user_id = ?", G1.id).gifts, 1, 'it counts for the giver at once');
  /* G2: a letter sealed for the birthday, with a note */
  const m2 = midOf(sent(await dm(G2, '/gift')).find((x) => x.params.chat_id === G2.id));
  await press(G2, 'gf:p:letter', m2);
  const d2 = latest(G2);
  await press(G2, `gf:n:${d2.id}`, m2);
  await dm(G2, 'Open me on your day!');
  await press(G2, `gf:c:${d2.id}`, m2);
  await press(G2, `gf:c:${d2.id}`, m2);
  assert.equal(latest(G2).opens, 'bday');
  assert.equal((await press(G2, `gf:s:${d2.id}`, m2)).toast, '🔒 Sealed!');
  assert.deepEqual([latest(G2).status, latest(G2).next_at], ['sealed', dayStart(1)]);
  /* G3: an ordinary gift goes straight to the owner */
  const m3 = midOf(sent(await dm(G3, '/gift')).find((x) => x.params.chat_id === G3.id));
  await press(G3, 'gf:p:tea', m3);
  const plain = await press(G3, `gf:s:${latest(G3).id}`, m3);
  assert.ok(plain.calls.some((c) => c.method === 'sendMessage' && c.params.chat_id === OWNER_ID), 'an ordinary gift: the owner\'s card');
  const oh = sent(await dm(U.owner, '/gift')).find((x) => x.params.chat_id === OWNER_ID);
  const om = midOf(oh);
  const ot = noRlm(oh.params.text);
  assert.match(ot, /🔒 کپسول زمان: روشن/);
  assert.match(ot, /🔒 مهروموم برای تولد شما: ۱ هدیه از ۱ نفر — ۱ روز دیگر باز می‌شود/);
  assert.match(ot, new RegExp(`🔒 مهروموم برای نوروز: ۱ هدیه از ۱ نفر — ${num('fa', Math.ceil((nowruz - nowS()) / 86400))} روز دیگر باز می‌شود`));
  assert.ok(['og:cp', 'og:yr', 'ob:a:v'].every((c) => dataOf(screenOf(U.owner, om)).includes(c)));
  await press(U.owner, 'og:i:0', om);
  assert.ok(!/Lena|Milo/.test(screenOf(U.owner, om).plain), 'no sealed gift in the inbox');
  assert.match(screenOf(U.owner, om).plain, /Nora/);
  /* the giver's own year, with what waits sealed */
  await press(G1, 'gf', m);
  assert.ok(dataOf(screenOf(G1, m)).includes('gf:yr'));
  await press(G1, 'gf:yr', m);
  let my = screenOf(G1, m).plain;
  assert.match(my, /🎆 Your year with the creator of Aegis — Nowruz \d{4} – Nowruz \d{4}/);
  assert.match(my, /No gifts from you to the creator of Aegis this year yet\.[^]*🔒 1 of your gifts wait sealed in a time capsule/);
  /* the birthday comes: the clock opens G2's capsule; G2 hears; the owner hears once, with a button to it */
  tick(dayStart(1) - nowS() + 30);
  const op = await sweep();
  assert.match(toChat(op, G2.id).map((c) => c.params.text).join('\n'), /🔓 <b>Your time capsule opened today<\/b>: 💌 [^]*has reached the creator of Aegis/);
  const own = toChat(op, OWNER_ID).find((c) => /کپسول زمانتان باز شد/.test(c.params.text));
  assert.ok(own, 'the owner hears');
  assert.match(noRlm(own.params.text), /تولدتان مبارک![^]*۱ هدیه از ۱ نفر/);
  assert.deepEqual(dataOf({ markup: own.params.reply_markup }), [`og:co:${dayStart(0)}`, 'og']);
  assert.equal(latest(G2).status, 'sent');
  assert.equal(latest(G1).status, 'sealed', 'Nowruz is still to come');
  assert.equal(toChat(await sweep(), OWNER_ID).length, 0, 'told once');
  await press(U.owner, `og:co:${dayStart(0)}`, om);
  const co = noRlm(screenOf(U.owner, om).plain);
  assert.match(co, /🔓 کپسول زمان تولد — [^]*\n۱ هدیه از ۱ نفر/);
  assert.match(co, /Milo/);
  assert.ok(dataOf(screenOf(U.owner, om)).includes(`og:c:${latest(G2).id}`));
  await press(U.owner, `og:c:${latest(G2).id}`, om);
  assert.match(screenOf(U.owner, om).plain, /Open me on your day!/);
  /* Nowruz (made to come now): G1's capsule opens with the Nowruz greeting */
  const nAt = nowS();
  rawDatabase().prepare('UPDATE aegis_presents SET next_at = ? WHERE id = ?').run(nAt, latest(G1).id);
  const op2 = await sweep();
  assert.ok(toChat(op2, OWNER_ID).some((c) => /نوروزتان مبارک! کپسول زمانتان باز شد/.test(noRlm(c.params.text))));
  assert.ok(toChat(op2, G1.id).some((c) => /Your time capsule opened today/.test(c.params.text)));
  assert.equal(Number(kvVal('gv_cap')), nAt);
  /* switched off: no capsule button any more */
  await press(U.owner, 'og:cp', om);
  assert.equal(JSON.parse(kvVal('gv_cfg')).capsule, false);
  await press(G3, 'gf:p:rose', m3);
  assert.ok(!dataOf(screenOf(G3, m3)).some((d) => /^gf:c:/.test(d)));
  await press(U.owner, 'og:cp', om);
  /* the year: the owner's screen, his picture; a giver's picture is his own share; the owner's year is his alone */
  await press(U.owner, 'og:yr', om);
  const yr = noRlm(screenOf(U.owner, om).plain);
  const yNow = gifts.yearOf(nowS(), tz);
  assert.match(yr, new RegExp(`🎆 سالِ هدیه‌ها — سال ${num('fa', yNow.jy)}`));
  assert.match(yr, /💝 [۰-۹]+ هدیه‌ی نمادین از [۰-۹]+ نفر/);
  assert.match(yr, /🔒 هدیه‌هایی که از کپسول زمان آمدند: [۰-۹]+/);
  assert.match(yr, /سال تا امروز؛ نوروز بسته می‌شود/);
  assert.ok(kb(screenOf(U.owner, om)).some((b) => b.web_app && /wall\?m=yr&b=0$/.test(b.web_app.url)));
  const ownerPic = await mediaEndpoint({ action: 'recap', who: 'yr', back: 0 }, { initData: { user: U.owner, auth_date: 1 } });
  assert.equal(ownerPic.emoji, '🎆');
  assert.match(ownerPic.title, new RegExp(`یک سال هدیه · سال ${num('fa', yNow.jy)}`));
  let refused = '';
  try {
    await mediaEndpoint({ action: 'recap', who: 'yr' }, { initData: { user: G1, auth_date: 1 } });
  } catch (e) {
    refused = e.parameters && e.parameters.code;
  }
  assert.equal(refused, 'OFF', 'only the owner sees his whole year');
  const mine = await mediaEndpoint({ action: 'recap', who: 'me', back: 0 }, { initData: { user: G1, auth_date: 1 } });
  assert.match(mine.title, /^My year with the creator of Aegis · Nowruz \d{4} – Nowruz \d{4}$/);
  assert.equal(mine.total, 'I gave 1 gifts');
  assert.deepEqual(mine.kinds, [['🌹', '1']]);
  const pic = await mediaEndpoint({ action: 'wall_send', m: 'me', image: `data:image/png;base64,${Buffer.from(fixture('base420.jpg')).toString('base64')}` },
    { initData: { user: G1, auth_date: 1 } }).catch((e) => e);
  assert.ok(pic && (pic.ok || (pic.parameters && pic.parameters.code === 'BAD')), JSON.stringify(pic));
  await press(G1, 'gf:yr', m);
  my = screenOf(G1, m).plain;
  assert.match(my, /💝 You gave the creator of Aegis 1 symbolic gifts\.\nYour favourites: 🌹 1/);
  assert.match(my, /Thank you for a year of kindness 💝/);
  assert.ok(kb(screenOf(G1, m)).some((b) => b.web_app && /wall\?m=me&b=0$/.test(b.web_app.url)));
  /* at Nowruz, last year's recap comes to the owner by itself, once; the first look only remembers the year */
  const yPrev = gifts.yearOf(nowS(), tz, 1);
  assert.equal(yPrev.jy, yNow.jy - 1);
  assert.equal(yPrev.end, yNow.start);
  rawDatabase().prepare("UPDATE aegis_presents SET at = ? WHERE user_id = ? AND status = 'sent'").run(yPrev.start + 86400, G3.id);
  rawDatabase().prepare("INSERT INTO aegis_kv (key, value) VALUES ('gv_year', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(`y${yPrev.jy}`);
  const nwc = await sweep();
  const nw = toChat(nwc, OWNER_ID).find((c) => /نوروزتان مبارک!<\/b> این هم سالتان/.test(noRlm(c.params.text)));
  assert.ok(nw, 'the Nowruz recap');
  assert.match(noRlm(nw.params.text), new RegExp(`سال ${num('fa', yPrev.jy)}[^]*💝 ۱ هدیه‌ی نمادین از ۱ نفر`));
  assert.ok(kb({ markup: nw.params.reply_markup }).some((b) => b.web_app && /wall\?m=yr&b=1$/.test(b.web_app.url)));
  assert.equal(kvVal('gv_year'), yNow.key);
  assert.equal(toChat(await sweep(), OWNER_ID).length, 0, 'once a year');
  /* 🙏 one thank-you to every giver: a broadcast to the givers who can be written to (not the blocked, not the owner) */
  rawDatabase().prepare("UPDATE aegis_broadcasts SET status = 'cancelled' WHERE status IN ('draft', 'queued', 'running', 'paused')").run();
  rawDatabase().prepare('UPDATE aegis_givers SET blocked = 1 WHERE user_id = ?').run(G3.id);
  const reach = rows(`SELECT g.user_id FROM aegis_givers g JOIN aegis_users u ON u.user_id = g.user_id WHERE g.blocked = 0 AND (g.gifts > 0 OR g.stars > 0)
    AND u.started = 1 AND u.blocked = 0 AND g.user_id != ?`, OWNER_ID).map((r) => Number(r.user_id));
  assert.ok(reach.includes(G1.id) && reach.includes(G2.id) && !reach.includes(G3.id));
  await press(U.owner, 'ob:a:v', om);
  assert.match(screenOf(U.owner, om).plain, /هدیه‌دهنده‌های سازنده/);
  await press(U.owner, 'ob:m:v:c', om);
  const draft = await dm(U.owner, 'Thank you all for a wonderful year 💝');
  const card = sent(draft).find((c) => /#/.test(c.params.text || ''));
  assert.match(card.params.text, new RegExp(`هدیه‌دهنده‌های سازنده<\\/b> — ${num('fa', reach.length)} دریافت`));
  const id = Number(/#([۰-۹]+)/.exec(card.params.text)[1].replace(/[۰-۹]/g, (x) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(x)));
  const go = await press(U.owner, `bc:go:${id}`, midOf(card));
  const to = sent(go.calls, 'copyMessage').map((c) => c.params.chat_id);
  assert.deepEqual([...to].sort(), [...reach].sort(), 'every giver who can be written to, and no one else');
  assert.equal(row('SELECT audience FROM aegis_broadcasts WHERE id = ?', id).audience, 'givers');
  rawDatabase().prepare('UPDATE aegis_givers SET blocked = 0 WHERE user_id = ?').run(G3.id);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key IN ('gv_cfg', 'gv_cap', 'gv_year')").run();
  for (const tb of ['aegis_presents', 'aegis_givers']) rawDatabase().prepare(`DELETE FROM ${tb}`).run();
});

await scenario('🎯 a group goal for the creator: Premium or a Telegram gift, paid together in shares; delivered when reached and every giver told; refused → tried again, then the owner decides; canceled → every share refunded', async () => {
  const noRlm = (x) => x.replace(/‏/g, '');
  const A = person(800000094, 'Ava', 'en');
  const B = person(800000095, 'Ben', 'en');
  await onboard(A, 'en');
  await onboard(B, 'en');
  const last = (calls, id) => toChat(calls, id).pop();
  const share = async (u, n) => {
    const m = last(await dm(u, '/gift'), u.id);
    await press(u, 'gf:g', midOf(m));
    const inv = await press(u, `gf:ga:${n}`, midOf(m));
    const ip = sent(inv.calls, 'sendInvoice')[0];
    return { m, ip: ip && ip.params };
  };
  const pre = async (u, payload, total) => {
    await run(H.pre_checkout_query, { id: `pc${seq}`, from: u, currency: 'XTR', total_amount: total, invoice_payload: payload });
    return mock.state.preCheckouts[mock.state.preCheckouts.length - 1];
  };
  const pay = (u, charge, total, payload) => dm(u, null, { successful_payment: { currency: 'XTR', total_amount: total, invoice_payload: payload,
    telegram_payment_charge_id: charge, provider_payment_charge_id: '' } });
  mock.state.availableGifts = [{ id: '6001', star_count: 50, sticker: { emoji: '🌹' } }, { id: '6002', star_count: 20000, sticker: { emoji: '🏰' } }];
  mock.state.starBalance = 5000;
  /* the owner opens a 3-month Premium goal; only one at a time */
  const oh = last(await dm(U.owner, '/gift'), OWNER_ID);
  const ohm = midOf(oh);
  await press(U.owner, 'og:g', ohm);
  assert.deepEqual(dataOf(screenOf(U.owner, ohm)), ['og:gn:3', 'og:gn:6', 'og:gn:12', 'og:gp', 'og']);
  await press(U.owner, 'og:gn:3', ohm);
  const g = row('SELECT * FROM aegis_goals ORDER BY id DESC LIMIT 1');
  assert.deepEqual([g.kind, Number(g.months), Number(g.target), g.status], ['premium', 3, 1000, 'open']);
  let ot = noRlm(screenOf(U.owner, ohm).plain);
  assert.match(ot, /🎯 هدیه‌ی جمعی باز شد/);
  assert.match(ot, /💎 تلگرام پرمیوم ۳ ماهه\n░░░░░░░░░░ ۰٪\n/);
  assert.deepEqual(dataOf(screenOf(U.owner, ohm)), ['og:gx', 'og']);
  await press(U.owner, 'og:gn:6', ohm);
  assert.equal(row('SELECT count(*) AS n FROM aegis_goals').n, 1);
  /* a share: amounts up to what is left; the invoice */
  const s1 = await share(A, 500);
  assert.match(s1.m.params.text, /🎯 Together: 💎 Telegram Premium for 3 months — 0% there\./);
  assert.deepEqual(dataOf(screenOf(A, midOf(s1.m))), ['gf:ga:10', 'gf:ga:50', 'gf:ga:100', 'gf:ga:250', 'gf:ga:500', 'gf:ga:1000', 'gf']);
  assert.equal(screenOf(A, midOf(s1.m)).markup.inline_keyboard[1][2].text, '⭐ The rest: 1000');
  assert.deepEqual([s1.ip.payload, s1.ip.prices], [`gol:${row('SELECT id FROM aegis_presents WHERE user_id = ? ORDER BY id DESC LIMIT 1', A.id).id}`, [{ label: 'Share', amount: 500 }]]);
  assert.match(s1.ip.description, /Your share \(⭐ 500\) towards 💎 Telegram Premium for 3 months for the creator of Aegis\. Refunded if the goal is canceled\./);
  assert.equal((await press(A, 'gf:ga:777', midOf(s1.m))).calls.filter((c) => c.method === 'sendInvoice').length, 0, 'only the offered amounts');
  assert.equal((await pre(A, s1.ip.payload, 500)).ok, true);
  const p1 = await pay(A, 'gl-1', 500, s1.ip.payload);
  assert.match(last(p1, A.id).params.text, /🎯 <b>Thank you!<\/b> Your ⭐ 500 is in: now ⭐ 500 of 1000 \(50%\)\./);
  assert.match(noRlm(last(p1, OWNER_ID).params.text), /🎯 [^\n]*⭐ ۵۰۰[^\n]* — از طرف \u2068Ava\u2069/);
  assert.equal(row('SELECT kind FROM aegis_payments WHERE charge = ?', 'gl-1').kind, 'goal');
  /* the rest: reached, Premium goes to the owner; each giver hears once */
  const s2 = await share(B, 500);
  assert.deepEqual(dataOf(screenOf(B, midOf(s2.m))), ['gf:ga:10', 'gf:ga:50', 'gf:ga:100', 'gf:ga:250', 'gf:ga:500', 'gf']);
  assert.equal(screenOf(B, midOf(s2.m)).markup.inline_keyboard[1][1].text, '⭐ The rest: 500');
  tick(61);
  const p2 = await pay(B, 'gl-2', 500, s2.ip.payload);
  assert.deepEqual(mock.state.premiumGifts.map((x) => [x.user_id, x.month_count, x.star_count, noRlm(x.text)]), [[OWNER_ID, 3, 1000, '🎯 ۲ دوست با هم این را به شما هدیه دادند، از طریق Aegis 💝']]);
  assert.equal(mock.state.starBalance, 4000);
  assert.match(noRlm(sent(p2).find((x) => x.params.chat_id === OWNER_ID && /هدف پر شد/.test(x.params.text)).params.text), /🎉 <b>هدف پر شد و رسید:<\/b> 💎 تلگرام پرمیوم ۳ ماهه، از ۲ نفر \(⭐ ۱۰۰۰\)/);
  assert.equal(row('SELECT status FROM aegis_goals WHERE id = ?', g.id).status, 'done');
  const told = sent(p2).filter((x) => /The goal is reached/.test(x.params.text)).map((x) => x.params.chat_id).sort();
  assert.deepEqual(told, [A.id, B.id].sort());
  assert.match(sent(p2).find((x) => x.params.chat_id === A.id && /reached/.test(x.params.text)).params.text, /💎 Telegram Premium for 3 months went to the creator of Aegis, thanks to you and 2 givers in all 💝/);
  tick(61);
  assert.equal(sent(await dm(A, '/help')).filter((x) => /The goal is reached/.test(x.params.text)).length, 0, 'told once');
  assert.match(last(await dm(A, '/gifts'), A.id).params.text, /🎉 Reached together: 💎 Telegram Premium for 3 months, by 2 givers/);
  /* a share after the goal is reached is refused before paying */
  assert.equal((await pre(A, s1.ip.payload, 500)).error_message, 'This payment doesn\'t match the gift any more. Open it again. No Stars were taken.');
  /* a gift goal (dearer gifts aren't offered), canceled: every share refunded, the owner told */
  await press(U.owner, 'og:g', ohm);
  assert.match(noRlm(screenOf(U.owner, ohm).plain), /آخرین هدف: 💎 تلگرام پرمیوم ۳ ماهه، با ۲ نفر/);
  await press(U.owner, 'og:gp', ohm);
  assert.deepEqual(dataOf(screenOf(U.owner, ohm)), ['og:gg:6001', 'og:g']);
  await press(U.owner, 'og:gg:6001', ohm);
  const g2 = row('SELECT * FROM aegis_goals ORDER BY id DESC LIMIT 1');
  assert.deepEqual([g2.kind, g2.gift_id, Number(g2.target)], ['gift', '6001', 50]);
  const s3 = await share(A, 10);
  assert.deepEqual(dataOf(screenOf(A, midOf(s3.m))), ['gf:ga:10', 'gf:ga:50', 'gf']);
  await pay(A, 'gl-3', 10, s3.ip.payload);
  const s4 = await share(B, 10);
  await pay(B, 'gl-4', 10, s4.ip.payload);
  assert.deepEqual([Number(row('SELECT raised FROM aegis_goals WHERE id = ?', g2.id).raised), Number(row('SELECT givers FROM aegis_goals WHERE id = ?', g2.id).givers)], [20, 2]);
  await press(U.owner, 'og:gx', ohm);
  assert.match(noRlm(screenOf(U.owner, ohm).plain), /🌹 یک هدیه‌ی تلگرامی لغو شود؟ ⭐ ۲۰ از ۲ نفر به خودشان برمی‌گردد\./);
  const cx = await press(U.owner, 'og:gxy', ohm);
  assert.deepEqual(mock.state.refunds.slice(-2).map((r) => r.telegram_payment_charge_id), ['gl-3', 'gl-4']);
  for (const u of [A, B]) assert.match(last(cx.calls, u.id).params.text, /↩️ The goal \(🌹 a Telegram gift\) was canceled: your ⭐ 10 was given back to you\./);
  assert.match(noRlm(sent(cx.calls).find((x) => x.params.chat_id === OWNER_ID && /همه برگردانده شد/.test(x.params.text)).params.text), /↩️ پول هدف لغوشده \(🌹 یک هدیه‌ی تلگرامی\) به همه برگردانده شد\./);
  assert.equal(row('SELECT status FROM aegis_goals WHERE id = ?', g2.id).status, 'ended');
  assert.equal(rows("SELECT status FROM aegis_presents WHERE kind = 'g' AND item = ?", String(g2.id)).filter((r) => r.status === 'refunded').length, 2);
  /* refused: tried again by the sweep, then waits for the owner; he retries */
  await press(U.owner, 'og:g', ohm);
  await press(U.owner, 'og:gn:3', ohm);
  const g3 = row('SELECT * FROM aegis_goals ORDER BY id DESC LIMIT 1');
  mock.state.giftRefused = new Set([OWNER_ID]);
  const s5 = await share(A, 1000);
  const p5 = await pay(A, 'gl-5', 1000, s5.ip.payload);
  assert.match(noRlm(sent(p5).find((x) => x.params.chat_id === OWNER_ID && /⏳/.test(x.params.text)).params.text), /⏳ هدف \(💎 تلگرام پرمیوم ۳ ماهه\) پر شد، ولی تلگرام آن را نپذیرفت \(400 Bad Request: USER_ID_INVALID\)/);
  assert.deepEqual([row('SELECT status FROM aegis_goals WHERE id = ?', g3.id).status, Number(row('SELECT tries FROM aegis_goals WHERE id = ?', g3.id).tries)], ['reached', 1]);
  rawDatabase().prepare('UPDATE aegis_goals SET tries = 5, next_at = 0 WHERE id = ?').run(g3.id);
  tick(61);
  const fl = await dm(A, '/help');
  assert.match(noRlm(sent(fl).find((x) => x.params.chat_id === OWNER_ID).params.text), /⚠️ تلگرام باز هم هدف \(💎 تلگرام پرمیوم ۳ ماهه\) را نمی‌پذیرد/);
  assert.equal(row('SELECT status FROM aegis_goals WHERE id = ?', g3.id).status, 'failed');
  await press(U.owner, 'og:g', ohm);
  assert.deepEqual(dataOf(screenOf(U.owner, ohm)), ['og:gr', 'og:gx', 'og']);
  mock.state.giftRefused = null;
  await press(U.owner, 'og:gr', ohm);
  assert.equal(row('SELECT status FROM aegis_goals WHERE id = ?', g3.id).status, 'done');
  assert.equal(mock.state.premiumGifts.length, 2);
  /* the mother bot's counts: sums only */
  const { gifts } = await import('../tgcloud/lib/engines/system.js');
  const c = await gifts.counts(nowS());
  assert.deepEqual([c.gifts_total, c.tg_gifts_30d, c.goal], [0, 0, null]);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key IN ('gv_cfg', 'gv_seen')").run();
  for (const tb of ['aegis_presents', 'aegis_givers', 'aegis_goals', 'aegis_payments']) rawDatabase().prepare(`DELETE FROM ${tb}`).run();
  Object.assign(mock.state, { availableGifts: null, giftRefused: null, giftsSent: [], premiumGifts: [], starBalance: 0 });
});

await scenario('☕ a coffee cup read from its photo by Gemini: «Read my cup» under a photo in private, /coffee as a reply in a group; not a cup; the photo goes once, without Google Search', async () => {
  const setKv = (k, v) => rawDatabase().prepare('INSERT INTO aegis_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  const KEY = 'AIzaSyTESTKEY-0123456789abcdefghijklmn';
  /* not connected: the symbolic reading has no photo hint */
  tick(61);
  assert.ok(!/Reply \/coffee to a photo/.test(inIota(await imsg(P9.kit, '/coffee'))[0]), 'no Gemini: no hint');
  setKv('gemini_key', KEY);
  setKv('gemini_model', 'models/gemini-2.5-flash');
  const asks = [];
  let reading = 'A bird near the rim: good news is on its way.\n* A tree at the bottom: a steady year.';
  stubFetch(async (url, opts) => {
    asks.push({ url: String(url), body: JSON.parse(opts.body), key: opts.headers['x-goog-api-key'] });
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: reading }] }, finishReason: 'STOP' }] }) };
  });
  tick(61);
  assert.match(inIota(await imsg(P9.kit, '/coffee'))[0], /<i>A symbolic reading[^]*📸 Want your own cup read\? Reply \/coffee to a photo of the inside of your cup\. The photo goes to Google's Gemini/);
  assert.equal(asks.length, 0, 'the symbolic reading asks nobody');
  /* private: «☕ Read my coffee cup» under a photo */
  const tools = await dm(P9.ivy, null, { photo: PHOTO });
  const j = row('SELECT * FROM aegis_media_jobs WHERE user_id = ? ORDER BY id DESC LIMIT 1', P9.ivy.id);
  const tmid = midOf(lastSentTo(tools, P9.ivy.id));
  const cupBtn = kb(mock.get(P9.ivy.id, tmid)).find((b) => b.callback_data === `md:${j.id}:cf`);
  assert.equal(cupBtn && cupBtn.text, '☕ Read my coffee cup');
  const r1 = await press(P9.ivy, `md:${j.id}:cf`, tmid);
  const out = lastSentTo(r1.calls, P9.ivy.id).params.text;
  assert.equal(out, '☕ ⁨Ivy⁩, here\'s what I see in your cup:\n\nA bird near the rim: good news is on its way.\n• A tree at the bottom: a steady year.\n\n'
    + '<i>Read by Gemini from your photo, for fun only. The photo was sent to Google to be read and isn\'t kept by Aegis.</i>');
  assert.equal(asks.length, 1);
  const a = asks[0];
  assert.match(a.url, /models\/gemini-2\.5-flash:generateContent$/);
  assert.equal(a.key, KEY);
  assert.deepEqual(Object.keys(a.body.contents[0].parts[0]), ['inline_data']);
  assert.equal(a.body.contents[0].parts[0].inline_data.mime_type, 'image/jpeg');
  assert.equal(a.body.contents[0].parts[0].inline_data.data, Buffer.from(fixture('base420.jpg')).toString('base64'), 'the photo itself, once');
  assert.equal(a.body.contents[0].parts[1].text, 'Read this coffee cup.');
  assert.ok(!a.body.tools, 'no Google Search with a photo');
  assert.match(a.body.system_instruction.parts[0].text, /NOCUP[^]*Never predict death[^]*Write in English/);
  assert.ok(sent(r1.calls, 'sendChatAction').length, '«typing…»');
  /* the coffee reading's own cooldown applies to the button too */
  const again = await press(P9.ivy, `md:${j.id}:cf`, tmid);
  assert.match(lastSentTo(again.calls, P9.ivy.id).params.text, /^⏳/);
  assert.equal(asks.length, 1);
  /* a group: /coffee as a reply to a photo; Gemini says it isn't a cup */
  reading = 'NOCUP';
  tick(61);
  const g = await imsg(P9.lux, '/coffee', { reply_to_message: { message_id: 77, from: P9.lux, chat: iotaChat, date: 0, photo: PHOTO } });
  assert.equal(inIota(g)[0], '☕ That doesn\'t look like the inside of a coffee cup. Turn the cup over onto its saucer, let it cool, then send a clear photo of the inside.');
  assert.equal(asks.length, 2);
  /* a photo Telegram won't give: told, Gemini not asked */
  tick(61);
  const lost = await imsg(P9.lux, '/coffee', { reply_to_message: { message_id: 78, from: P9.lux, chat: iotaChat, date: 0, photo: [{ file_id: 'gone-photo', file_unique_id: 'gp', width: 50, height: 50 }] } });
  assert.match(inIota(lost)[0], /^☕ I couldn't read that photo/);
  assert.equal(asks.length, 2);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key IN ('gemini_key', 'gemini_model', 'ai_day', 'ai_n')").run();
  stubFetch(null);
});

await scenario('🖼 pictures drawn on the member\'s device and sent to their own chat: a meme from a photo, the /me card, a group\'s statistics; 📚 the feature catalog Mini App', async () => {
  const code = async (fn) => {
    try {
      await fn();
      return 'ok';
    } catch (e) {
      return (e && e.parameters && e.parameters.code) || String(e);
    }
  };
  const jpeg = `data:image/jpeg;base64,${Buffer.from(fixture('base420.jpg')).toString('base64')}`;
  const ep = (u, input) => mediaEndpoint(input, { initData: { user: u, auth_date: 1 } });
  const bot = mock.bot.username;
  let mark = 0;
  const newCalls = () => mock.state.calls.slice(mark);
  /* 😂 a meme: the button on a photo in private; the endpoint gives the photo; the picture comes back to the member's chat */
  const tools = await dm(P9.ivy, null, { photo: PHOTO });
  const j = row('SELECT * FROM aegis_media_jobs WHERE user_id = ? ORDER BY id DESC LIMIT 1', P9.ivy.id);
  const memeBtn = kb(mock.get(P9.ivy.id, midOf(lastSentTo(tools, P9.ivy.id)))).find((b) => b.web_app && /meme\?j=/.test(b.web_app.url));
  assert.ok(memeBtn, 'a meme button');
  assert.equal(memeBtn.web_app.url, `${APP_URL}meme?j=${j.id}`);
  assert.equal(memeBtn.text, '😂 Make a meme');
  const m = await ep(P9.ivy, { action: 'meme', job: j.id });
  assert.equal(m.mime, 'image/jpeg');
  assert.ok(m.image.length > 100);
  assert.deepEqual([m.text.meme_title, m.text.meme_top, m.text.pic_send], ['😂 Meme maker', 'Top text', '📨 Send it to my chat']);
  assert.equal(await code(() => ep(P9.jay, { action: 'meme', job: j.id })), 'GONE', 'someone else\'s photo');
  mark = mock.state.calls.length;
  const sentMeme = await ep(P9.ivy, { action: 'meme_send', job: j.id, image: jpeg });
  assert.equal(sentMeme.text, '✅ Sent — it\'s in your chat with Aegis, to forward or save.');
  const photo = newCalls().find((c) => c.method === 'sendPhoto' && c.params.chat_id === P9.ivy.id);
  assert.ok(photo, 'sent to the member\'s own chat');
  assert.equal(photo.params.caption, `😂 Made with @${bot}`);
  assert.equal(await code(() => ep(P9.ivy, { action: 'meme_send', job: j.id, image: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' })), 'BAD');
  assert.ok(row("SELECT id FROM aegis_audit WHERE action = 'media.pic' AND actor_id = ?", P9.ivy.id));
  /* 🪪 the /me card: a button in the group leads to the member's own card in private, then to the picture */
  const meMsg = toChat(await tmsg(P8.pat, '/me'), THETA)[0];
  const cardUrl = kb({ markup: meMsg.params.reply_markup })[0].url;
  assert.equal(cardUrl, `https://t.me/${bot}?start=mc_${THETA}`);
  /* Pat never opened Aegis in private: the language first, then the card (the payload waits) */
  join(P8.pat, -1001, -1002, -1004, -1005);
  const pickMsg = lastSentTo(await dm(P8.pat, `/start mc_${THETA}`), P8.pat.id);
  assert.match(pickMsg.params.text, /Choose your language/);
  await press(P8.pat, 'lg:en', midOf(pickMsg));
  const open = mock.get(P8.pat.id, midOf(pickMsg));
  assert.match(open.text, /👤 <b>⁨Pat⁩<\/b> in ⁨Theta⁩/);
  assert.match(open.text, /🖼 «As a picture» draws this card on your device/);
  assert.equal(kb(open)[0].web_app.url, `${APP_URL}card?c=${THETA}`);
  const c = await ep(P8.pat, { action: 'card', chat: THETA });
  assert.equal(c.name, 'Pat');
  assert.equal(c.title, 'Theta');
  const ms = row('SELECT * FROM aegis_member_stats WHERE chat_id = ? AND user_id = ?', THETA, P8.pat.id);
  assert.deepEqual([c.points, c.messages, c.thanks], [String(ms.points), String(ms.messages), String(ms.thanks_got)]);
  assert.ok(c.progress >= 0 && c.progress <= 1);
  assert.match(c.toNext, /^\d+ points to the next level$/);
  assert.deepEqual([c.text.level, c.text.streak, c.text.pic_title], ['Level', 'Days in a row', '🪪 My card']);
  assert.ok(Array.isArray(c.badges) && c.badges.every((b) => !/[<>]/.test(b)));
  mark = mock.state.calls.length;
  await ep(P8.pat, { action: 'card_send', chat: THETA, image: jpeg });
  const cardPhoto = newCalls().find((x) => x.method === 'sendPhoto' && x.params.chat_id === P8.pat.id);
  assert.equal(cardPhoto.params.caption, `🪪 Pat in Theta · @${bot}`);
  const stranger = { id: 860000777, is_bot: false, first_name: 'Zed', language_code: 'en' };
  assert.equal(await code(() => ep(stranger, { action: 'card', chat: THETA })), 'NONE', 'no card for someone who never wrote there');
  assert.equal(await code(() => ep(P8.pat, { action: 'card', chat: -42 })), 'NONE');
  assert.match(lastSentTo(await dm(P9.ivy, `/start mc_${THETA}`), P9.ivy.id).params.text, /There's no card for you in that group/);
  /* 📊 a group's statistics as a picture: admins only, checked live, to their own chat */
  const dash = (await import('../tgcloud/endpoints/dash.js')).default;
  const dd = await dash({ chat: DELTA }, { initData: { user: Q.olga } });
  assert.equal(dd.text.pic, '🖼 Send as a picture');
  assert.equal(dd.bot, bot);
  mark = mock.state.calls.length;
  assert.equal((await dash({ chat: DELTA, action: 'send', image: jpeg }, { initData: { user: Q.olga } })).ok, true);
  const dp = newCalls().find((x) => x.method === 'sendPhoto' && x.params.chat_id === Q.olga.id);
  assert.equal(dp.params.caption, `📊 Delta — the last 30 days · @${bot}`);
  assert.equal(await code(() => dash({ chat: DELTA, action: 'send', image: jpeg }, { initData: { user: P5.ivy } })), 'NO_ACCESS', 'a member can\'t');
  /* at most 10 pictures an hour, all kinds together */
  let limited = '';
  for (let i = 0; i < 12 && !limited; i += 1) {
    const r = await code(() => ep(P9.ivy, { action: 'meme_send', job: j.id, image: jpeg }));
    if (r !== 'ok') limited = r;
  }
  assert.equal(limited, 'LIMIT');
  assert.equal(row("SELECT COUNT(*) AS n FROM aegis_audit WHERE action = 'media.pic' AND actor_id = ? AND at >= ?", P9.ivy.id, nowS() - 3600).n, 10);
  tick(3601);
  assert.equal(await code(() => ep(P9.ivy, { action: 'meme_send', job: j.id, image: jpeg })), 'ok', 'an hour later');
  /* 📚 the catalog: a Mini App button on ❓ Help with the landing page's fragment; every fun feature by its group */
  const help = lastSentTo(await dm(P9.ivy, '/help'), P9.ivy.id);
  const cat = kb({ markup: help.params.reply_markup }).find((b) => b.web_app);
  assert.equal(cat.text, '📚 All features');
  assert.match(cat.web_app.url, new RegExp(`^${APP_URL.replace(/[.]/g, '\\.')}catalog#bot=${bot}&lang=en&g=[a-z_]+(%2B[a-z_]+)+&c=[a-z_]+(%2B[a-z_]+)+$`));
  const list = await ep(P9.ivy, { action: 'catalog' });
  assert.equal(list.cats.length, 16);
  assert.equal(list.cats.reduce((a, x) => a + x.feats.length, 0), 111);
  const dice = list.cats.find((x) => x.code === 'dice');
  assert.deepEqual([dice.name, dice.feats[0].e, dice.feats[0].n, dice.feats[0].cmds[0], dice.feats[0].priv], ['🎲 Dice games', '🎲', 'Dice', 'dice', true]);
  assert.equal(list.cats.flatMap((x) => x.feats).find((f) => f.cmds.includes('mafia')).priv, false, 'a group game');
  assert.ok(list.cats.every((x) => x.feats.every((f) => f.n && f.d && !/[<>‏]/.test(f.n + f.d))));
  const fa = await ep(U.owner, { action: 'catalog' });
  assert.equal(fa.lang, 'fa');
  assert.equal(fa.rtl, true);
});

await scenario('🌐 the failure log: Telegram refusals and 5xx, an update Telegram had to send again, an outside site that fails or is slow (then skipped a while) — kept with no time limit, shown in /staff, exported as CSV', async () => {
  rawDatabase().prepare('DELETE FROM aegis_fail_log').run();
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key LIKE 'net_skip_%'").run();
  const fl = () => rows('SELECT * FROM aegis_fail_log ORDER BY id');
  /* a Bot API call the platform answered with 502: kept; the same one within a minute only counts */
  mock.state.failNext.set('sendMessage', { code: 502, description: 'Bad Gateway' });
  await dm(U.ali, '/help');
  mock.state.failNext.set('sendMessage', { code: 502, description: 'Bad Gateway' });
  await dm(U.ali, '/help');
  const api = fl().filter((r) => r.kind === 'api' && r.source === 'sendMessage');
  assert.equal(api.length, 1, JSON.stringify(fl()));
  assert.deepEqual([api[0].code, Number(api[0].n)], ['502', 2]);
  const apiRows = () => fl().filter((r) => r.kind === 'api').length;
  const before = apiRows();
  assert.match(api[0].message, /Bad Gateway/);
  /* answers that are part of normal work are not failures */
  mock.state.failNext.set('answerCallbackQuery', { code: 400, description: 'Bad Request: query is too old and response timeout expired or query ID is invalid' });
  const hm = midOf(sent(await dm(U.ali, '/start'))[0]);
  await press(U.ali, 'hp', hm);
  assert.equal(apiRows(), before, '«query is too old» is not kept');
  /* Telegram sends an update again: the platform's answer to the first delivery was an error or too late */
  const payload = { message_id: msgId++, from: U.ali, chat: { id: U.ali.id, type: 'private' }, date: 0, text: '/help' };
  await run(H.message, payload, { updateId: 999777 });
  tick(20);
  await run(H.message, payload, { updateId: 999777 });
  const wh = fl().find((r) => r.kind === 'webhook');
  assert.equal(wh.code, 'redelivered');
  assert.match(wh.message, /update 999777 came again 20 s after the first delivery/);
  /* an outside site: a 503 is kept and the site is skipped for two minutes (no second wait); a slow answer is kept too */
  const { outFetch } = await import('../tgcloud/lib/core/dedupe.js');
  let calls = 0;
  stubFetch(async () => { calls += 1; return { ok: false, status: 503, statusText: 'Service Unavailable', json: async () => ({}) }; });
  assert.equal((await outFetch('https://api.alquran.cloud/v1/a', {}, { source: 'quran' })).status, 503);
  await assert.rejects(outFetch('https://api.alquran.cloud/v1/b', {}, { source: 'quran' }), /skipped/);
  assert.equal(calls, 1, 'skipped: the fallback runs at once');
  assert.equal((await outFetch('https://api.alquran.cloud/v1/b', {}, { source: 'quran', force: true })).status, 503, 'force tries anyway');
  tick(121);
  stubFetch(async () => { calls += 1; tick(7); return { ok: true, status: 200, json: async () => ({}) }; });
  assert.equal((await outFetch('https://api.alquran.cloud/v1/c', {}, { source: 'quran', slowMs: 5000 })).status, 200);
  stubFetch(async () => Promise.reject(new TypeError('fetch failed')));
  await assert.rejects(outFetch('https://mother.example.org/r', {}, { source: 'mother' }), /fetch failed/);
  stubFetch(null);
  const net = fl().filter((r) => r.kind !== 'api' && r.kind !== 'webhook').map((r) => [r.kind, r.source, r.code]);
  assert.deepEqual(net, [['net', 'quran:api.alquran.cloud', '503'], ['slow', 'quran:api.alquran.cloud', '200'], ['net', 'mother:mother.example.org', 'unreachable']]);
  assert.equal(Number(fl().find((r) => r.kind === 'slow').ms), 7000);
  assert.equal(Number(fl().find((r) => r.kind === 'net').n), 2, 'the forced retry counted on the same row');
  /* /staff → errors → 🌐: counts, the newest entries; the whole log as a file */
  const own = midOf(sent(await dm(U.owner, '/staff'))[0]);
  await press(U.owner, 'sa:e', own);
  assert.ok(kb(mock.get(OWNER_ID, own)).some((b) => b.callback_data === 'sa:f'));
  await press(U.owner, 'sa:f', own);
  const plain = mock.get(OWNER_ID, own).plain;
  assert.match(plain, /خطاهای بیرون از Aegis/);
  assert.match(plain, /sendMessage · 502 ×۲/);
  assert.match(plain, /quran:api\.alquran\.cloud · 200 · ۷ s/);
  assert.match(plain, /update 999777 came again/);
  const file = await press(U.owner, 'sa:f:x', own);
  const doc = sent(file.calls, 'sendDocument')[0];
  assert.equal(doc.params.document.filename, 'aegis-failures.csv');
  assert.match(utf8Text(doc.params.document.bytes), /^id,time_utc,kind,source,code,times,ms,chat_id,update_id,message\r?\n/);
  rawDatabase().prepare("DELETE FROM aegis_kv WHERE key LIKE 'net_skip_%'").run();
});

await scenario('every language renders the main screens; no unexpected console errors', async () => {
  for (const [u, lang, re] of [[U.dan, 'en', /Hello \u2068Dan &lt;b&gt;\u2069!/], [U.li, 'zh', /你好/], [U.ivan, 'ru', /Здравствуйте/]]) {
    if (u === U.ivan) await member({ id: u.id, type: 'private' }, u, 'kicked', 'member');
    const c = await dm(u, '/start');
    await press(u, `lg:${lang}`, midOf(sent(c)[0]));
    join(u, -1001, -1002, -1004, -1005);
    const s = sent(await dm(u, '/start'))[0];
    assert.match(s.params.text, re, lang);
    assert.match(sent(await dm(u, '/help'))[0].params.text, /\/language/);
  }
  /* the languages added later: their own core screens; Arabic right to left; untranslated screens in English */
  const more = [[person(870000101, 'Klaus', 'de-DE'), 'de', /Hallo \u2068Klaus\u2069!\nAegis ist ein Verwaltungs/, /Hilfe/],
    [person(870000102, 'Layla', 'ar'), 'ar', /مرحبًا \u2068Layla\u2069!/, /مساعدة/], [person(870000103, 'Ayşe', 'tr'), 'tr', /Merhaba \u2068Ayşe\u2069!/, /Yardım/],
    [person(870000104, 'Oksana', 'uk'), 'uk', /Вітаю, \u2068Oksana\u2069!/, /Довідка/]];
  for (const [u, lang, re, help] of more) {
    const c = await dm(u, '/start');
    const [p] = sent(c);
    assert.ok(kb(mock.get(u.id, midOf(p))).some((b) => b.callback_data === `lg:${lang}`), `${lang}: ${JSON.stringify(sent(c).map((x) => x.params.text.slice(0, 80)))} ${JSON.stringify(kb(mock.get(u.id, midOf(p))).map((b) => b.callback_data))}`);
    await press(u, `lg:${lang}`, midOf(p));
    assert.equal(row('SELECT lang FROM aegis_users WHERE user_id = ?', u.id).lang, lang);
    join(u, -1001, -1002, -1004, -1005);
    const s = sent(await dm(u, '/start'))[0];
    assert.match(s.params.text, re, lang);
    assert.match(sent(await dm(u, '/help'))[0].params.text, help, lang);
    if (lang === 'ar') {
      for (const line of s.params.text.split('\n')) if (line) assert.equal(line[0], RLM, `Arabic line without RLM: ${JSON.stringify(line)}`);
    }
  }
  const { t: tr } = await import('../tgcloud/lib/i18n/index.js');
  const LOCALES = FIXTURES.replace(/test\/fixtures\/$/, 'locales/');
  /* a text an added language has not translated yet comes out in English (once every text is translated there is none to show) */
  const nsKeys = (lang) => Object.fromEntries(fs.readdirSync(`${LOCALES}${lang}/`).filter((f) => f.endsWith('.json'))
    .map((f) => [f.slice(0, -5), JSON.parse(fs.readFileSync(`${LOCALES}${lang}/${f}`, 'utf8'))]));
  const enAll = nsKeys('en');
  for (const lang of ['de', 'ar', 'uz', 'es', 'uk', 'id', 'pt', 'tr']) {
    const own = nsKeys(lang);
    const missing = Object.entries(enAll).flatMap(([ns, d]) => Object.keys(d).filter((k) => !(own[ns] && k in own[ns])).map((k) => `${ns}.${k}`))[0];
    if (missing) assert.equal(tr(lang, missing).replace(RLM, ''), tr('en', missing), `${lang}: ${missing} should fall back to English`);
  }
  /* command words match whichever apostrophe is typed (Uzbek «oʻ» on a phone is often «o'» or «o‘») */
  const { wordCommand } = await import('../tgcloud/lib/i18n/index.js');
  for (const typed of ['oʻyin avtomati', "o'yin avtomati", 'o‘yin avtomati', 'o’yin avtomati', 'O`yin avtomati']) assert.equal(wordCommand('funcmd', typed), 'slot', typed);
  assert.equal(tr('de', 'common.back'), '⬅️ Zurück');
  assert.equal(num('de', 1234567), '1.234.567');
  assert.equal(num('ar', 1234567), '1,234,567');
  assert.deepEqual(errors, []);
});

await scenario('every button Aegis posted in a group or channel during this run uses a prefix the router handles there (else a press would be dropped silently)', async () => {
  const { GROUP_HEADS } = await import('../tgcloud/lib/router.js');
  const bad = new Map();
  for (const c of mock.state.calls) {
    const p = c.params || {};
    const kb = p.reply_markup && p.reply_markup.inline_keyboard;
    if (!kb || !(Number(p.chat_id) < 0 || /^@/.test(String(p.chat_id)))) continue;
    for (const b of kb.flat()) {
      if (!b.callback_data) continue;
      const head = String(b.callback_data).split(':')[0];
      if (!GROUP_HEADS.has(head)) bad.set(`${head} ← ${b.callback_data}`, `${c.method}: ${String(p.text || p.caption || '').slice(0, 60)}`);
    }
  }
  assert.deepEqual([...bad.entries()], []);
});

await mock.close();
const passed = outcome.filter(Boolean).length;
console.log(`\n${passed}/${outcome.length} scenarios passed`);
if (passed !== outcome.length) process.exit(1);
