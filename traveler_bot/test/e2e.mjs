// End-to-end tests: the bot's real handlers (tgcloud/handlers/*.js, which run the Wanger core and lib/bot.js)
// against the SDK emulator and a strict mock Bot API (test/core/). They cover the private chat
// and the core's behaviour as this bot uses it; the visits are in visit.mjs, story.mjs and sim.mjs. Run: npm test
import assert from 'node:assert/strict';
import { allData, callsOf, lastScreen, screens, toast } from './core/harness.mjs';
import { db, sql } from './core/sdk/db.mjs';
import { createWorld } from './world.mjs';

const { h } = await createWorld();
const { t } = await import('../tgcloud/lib/core/i18n.js');
const { faDigits } = await import('../tgcloud/lib/core/text.js');
const { bot } = await import('../tgcloud/lib/bot.js');
const OWNER = h.config.OWNERS[0];
const hubOn = !!h.mother.HUB_CHAT && h.mother.BOT_KEY !== 'change_me'; // bot.json "hub": 0 disconnects the mother bot
const copies = h.instances; // bot.json "instances" usernames; this test runs as copy 1
const shared = hubOn && copies.length > 1; // copies share the owner's settings through the hub
const fa = (key, vars) => t('fa', key, vars);
const en = (key, vars) => t('en', key, vars);

const { VOICES } = await import('../tgcloud/lib/voices.js');
/** The menu is on the screen: its first line, in this language. */
const menuIn = (lang) => t(lang, 'menu', { name: VOICES[lang].name }).split('\n')[0];

const errors = [];
console.error = (...args) => errors.push(args.map((a) => (a && a.stack) || String(a)).join(' '));
console.warn = () => {}; // expected Bot API failures are logged as warnings

const results = [];
async function scenario(name, fn) {
  const before = errors.length;
  try {
    await fn();
    if (errors.length > before && !fn.expectsErrors) throw new Error(`unexpected console.error: ${errors.slice(before).join(' | ')}`);
    results.push({ name });
  } catch (err) {
    results.push({ name, err });
  }
}
const expectingErrors = (fn) => Object.assign(fn, { expectsErrors: true });

const owner = h.user(OWNER, { firstName: 'Owner' });
const userRow = (id) => db.get(sql`SELECT * FROM core_users WHERE id = ${id}`);
const has = (text, part) => assert.ok(String(text).includes(part), `expected «${part}» in «${text}»`);
/** A button press must be answered exactly once. */
async function press(u, data, opts) {
  const out = await u.press(data, opts);
  assert.equal(callsOf(out.calls, 'answerCallbackQuery').length, 1, `${data}: answerCallbackQuery count`);
  return out;
}

// ---------- the bot's own features ----------

await scenario('a new user gets the menu in their Telegram language (Persian here), and is saved', async () => {
  const u = h.user(1001);
  const { calls, result } = await u.send('/start');
  const s = lastScreen(calls);
  has(s.text, menuIn('fa'));
  assert.deepEqual(s.buttons, [[fa('btn_add')], [fa('btn_mine'), fa('btn_help')], [fa('btn_backups'), fa('btn_lang')]]);
  assert.equal(allData(s)[0], `https://t.me/${copies[0]}?startgroup=lamp`);
  assert.ok(result.trace.some((e) => e.m === 'sendMessage' && e.view === 'menu' && e.ok), 'the trace lists the menu');
  const row = await userRow(1001);
  assert.equal(row.blocked, 0);
  assert.equal(row.lang, null);
});

await scenario('🌐 shows the 13 languages; a pick is saved and the menu follows; /lang too', async () => {
  const u = h.user(1001);
  let out = await press(u, '~L');
  let s = lastScreen(out.calls);
  assert.equal(s.text, fa('lang_title'));
  assert.equal(allData(s).filter((d) => d.startsWith('~l:')).length, 13);
  assert.ok(s.buttons.flat().includes('✅ فارسی'));
  out = await press(u, '~l:en');
  assert.equal(toast(out.calls), en('lang_set'));
  s = lastScreen(out.calls);
  assert.equal(s.method, 'editMessageText');
  has(s.text, menuIn('en'));
  assert.deepEqual(s.buttons, [[en('btn_add')], [en('btn_mine'), en('btn_help')], [en('btn_backups'), en('btn_lang')]]);
  assert.equal((await userRow(1001)).lang, 'en');
  out = await u.send('/help');
  assert.equal(lastScreen(out.calls).text, en('help'));
  out = await u.send('/lang');
  assert.equal(lastScreen(out.calls).text, en('lang_title'));
  out = await press(u, '~l:ru');
  has(lastScreen(out.calls).text, menuIn('ru'));
  out = await press(u, '~l:xx');
  assert.equal(toast(out.calls), t('ru', 'expired'));
  await press(u, '~l:fa');
  assert.equal((await userRow(1001)).lang, 'fa');
});

await scenario("new users get their Telegram language when we have it, else the fallback", async () => {
  let out = await h.user(2101, { languageCode: 'zh-hans' }).send('/start');
  has(lastScreen(out.calls).text, menuIn('zh'));
  out = await h.user(2102, { languageCode: 'pt-br' }).send('/start');
  has(lastScreen(out.calls).text, menuIn('pt'));
  out = await h.user(2103, { languageCode: 'ja' }).send('/start');
  has(lastScreen(out.calls).text, menuIn(h.config.FALLBACK_LANG));
  out = await h.user(2104, { languageCode: 'ar' }).send('/nope');
  assert.equal(lastScreen(out.calls).text, t('ar', 'unknown_command'));
  assert.ok(lastScreen(out.calls).text.startsWith('\u200F'), 'Arabic lines start right to left');
});

await scenario("🛟 lists the bot's other copies (and /backup does too)", async () => {
  const u = h.user(1001);
  let out = await press(u, '~bk');
  const s = lastScreen(out.calls);
  has(s.text, fa('bk_title'));
  const others = copies.slice(1);
  if (others.length) {
    has(s.text, fa('bk_text').split('\n')[0]);
    assert.deepEqual(allData(s), [...others.map((x) => `https://t.me/${x}?start=backup`), '~m']);
  } else {
    has(s.text, fa('bk_none'));
  }
  out = await u.send('/backup');
  has(lastScreen(out.calls).text, fa('bk_title'));
});

await scenario('a private text gets the menu and is not kept anywhere; /desk is for the owner', async () => {
  const u = h.user(1001);
  let out = await u.send('<b>hi</b> & co');
  has(lastScreen(out.calls).text, menuIn('fa'));
  out = await u.send('/desk');
  assert.equal(lastScreen(out.calls).text, fa('unknown_command'));
  for (const d of ['d:stop', 'd:main2', 'd:backup', 'd:ai', 'd:restore', 'd:ok:1']) {
    out = await press(u, d);
    assert.equal(toast(out.calls), fa('expired'), d);
  }
  out = await owner.send('/desk');
  assert.ok(allData(lastScreen(out.calls)).includes('d:stop'));
});

// ---------- what the core does on its own ----------

await scenario('unknown commands, stale buttons, and buttons outside private chats', async () => {
  const u = h.user(1001);
  let out = await u.send('/nope');
  assert.equal(lastScreen(out.calls).text, fa('unknown_command'));
  out = await press(u, 'zzz');
  assert.equal(toast(out.calls), fa('expired'));
  out = await press(u, '~zz');
  assert.equal(toast(out.calls), fa('expired'));
  out = await press(u, 'help', { chatType: 'group' });
  assert.equal(screens(out.calls).length, 0);
  out = await press(u, '~n');
  assert.equal(screens(out.calls).length, 0);
});

await scenario('the owner panel is for owners only', async () => {
  const u = h.user(1001);
  let out = await u.send('/admin');
  assert.equal(lastScreen(out.calls).text, fa('unknown_command'));
  out = await press(u, '~a');
  assert.equal(toast(out.calls), fa('not_owner'));
  out = await press(u, '~bs:1');
  assert.equal(toast(out.calls), fa('not_owner'));
  out = await owner.send('/admin');
  const s = lastScreen(out.calls);
  has(s.text, fa('adm_title'));
  has(s.text, 'کاربران: ');
  if (copies.length > 1) {
    has(s.text, fa('adm_copy', { n: '۱', total: faDigits(copies.length), me: `@${copies[0]}` }));
    has(s.text, fa('adm_backups', { list: copies.slice(1).map((x) => `@${x}`).join(' · ') }));
  }
  assert.deepEqual(allData(s), ['~c', '~b', '~a', '~m']);
});

let wangerId = 0;
await scenario('forced join: the owner adds a channel (every check), users must join', async () => {
  h.tg.addChat('wanger_chan', { title: 'Wanger Channel' });
  h.tg.addChat('noadmin_chan', { admin: false });
  h.tg.addChat('a_person', { type: 'private' });
  let out = await press(owner, '~c');
  has(lastScreen(out.calls).text, fa('ch_none'));
  out = await press(owner, '~ca');
  assert.equal(lastScreen(out.calls).text, fa('ch_add_prompt'));
  for (const [input, key] of [['https://t.me/+abc', 'ch_add_private'], ['!!', 'ch_add_invalid'], ['@missing_chan', 'ch_add_not_found'],
    ['@a_person', 'ch_add_not_channel'], ['@noadmin_chan', 'ch_add_not_admin']]) {
    out = await owner.send(input);
    const expected = fa(key, { u: input.replace('@', ''), title: 'noadmin_chan' });
    assert.equal(lastScreen(out.calls).text, expected, input);
  }
  out = await owner.send('t.me/wanger_chan');
  const s = lastScreen(out.calls);
  has(s.text, fa('ch_added', { title: 'Wanger Channel' }));
  has(s.text, 'Wanger Channel (@wanger_chan)');
  wangerId = Number((await db.get(sql`SELECT id FROM core_channels WHERE uname = 'wanger_chan'`)).id);

  const u = h.user(1002);
  out = await u.send('/start');
  const lock = lastScreen(out.calls);
  has(lock.text, fa('join_title'));
  assert.deepEqual(allData(lock), ['https://t.me/wanger_chan', '~j']);
  out = await press(u, '~j');
  assert.equal(toast(out.calls), fa('join_still'));
  out = await press(u, '~L'); // the language picker works before joining
  assert.equal(lastScreen(out.calls).text, fa('lang_title'));
  out = await press(u, '~l:ar');
  has(lastScreen(out.calls).text, t('ar', 'join_title'));
  assert.equal(toast(out.calls), t('ar', 'join_still'));
  await press(u, '~l:fa');
  h.tg.join('wanger_chan', 1002);
  out = await press(u, '~j');
  assert.equal(toast(out.calls), fa('join_ok'));
  has(lastScreen(out.calls).text, menuIn('fa'));
  h.tg.leave('wanger_chan', 1002);
  out = await press(u, 'help');
  has(lastScreen(out.calls).text, fa('join_title'));
  h.tg.join('wanger_chan', 1002);
  out = await owner.send('/start'); // owners never have to join
  has(lastScreen(out.calls).text, menuIn('fa'));
});

await scenario('forced join: a broken channel is skipped and the owner warned at most every 3 hours', async () => {
  h.tg.state.botAdmin.delete('@wanger_chan');
  const warnings = (calls) => screens(calls).filter((s) => s.chat === OWNER && s.text.includes('هشدار عضویت اجباری'));
  let out = await h.user(1003).send('/start');
  has(lastScreen(out.calls).text, menuIn('fa'));
  assert.equal(warnings(out.calls).length, 1);
  has(warnings(out.calls)[0].text, 'Wanger Channel');
  out = await h.user(1004).send('/start');
  assert.equal(warnings(out.calls).length, 0);
  h.advance(3 * 3600 + 1);
  out = await h.user(1004).send('/start');
  assert.equal(warnings(out.calls).length, 1);
  h.tg.state.botAdmin.add('@wanger_chan');
});

await scenario('forced join: the off switch and removing a channel', async () => {
  const u = h.user(1005);
  let out = await press(owner, '~ct');
  assert.equal(toast(out.calls), fa('join_turned_off'));
  out = await u.send('/start');
  has(lastScreen(out.calls).text, menuIn('fa'));
  out = await press(owner, '~ct');
  assert.equal(toast(out.calls), fa('join_turned_on'));
  out = await u.send('/start');
  has(lastScreen(out.calls).text, fa('join_title'));
  out = await press(owner, `~cr:${wangerId}`);
  has(lastScreen(out.calls).text, 'Wanger Channel');
  out = await press(owner, `~cy:${wangerId}`);
  has(lastScreen(out.calls).text, fa('ch_removed'));
  out = await press(owner, `~cy:${wangerId}`);
  assert.equal(toast(out.calls), fa('ch_gone'));
  out = await u.send('/start');
  has(lastScreen(out.calls).text, menuIn('fa'));
});

await scenario("the bot's copies share the owner's forced-join settings through the hub, newest first", async () => {
  if (!shared) return;
  const before = h.hub.peers('set').length;
  await press(owner, '~ct');
  await press(owner, '~ct');
  const sets = h.hub.peers('set').slice(before);
  assert.deepEqual(sets.map((d) => d.d.join), ['0', '1']);
  assert.ok(sets.every((d) => d.b === h.mother.BOT_KEY && d.from === copies[0] && d.d.v > 0));
  const mine = Number(sets[1].d.v);

  const sib = h.tg.addChat('sibling_chan', { title: 'Sibling Channel' });
  let out = await h.hub.peer('set', { v: mine + 1000, join: '1', ch: [['sibling_chan', sib.id, 'Sibling Channel']] });
  assert.deepEqual(out.result.peer, true);
  const names = async () => (await db.all(sql`SELECT username FROM core_channels ORDER BY id`)).map((r) => r.username);
  assert.deepEqual(await names(), ['sibling_chan']);
  out = await h.user(1009).send('/start');
  has(lastScreen(out.calls).text, 'Sibling Channel');

  await h.hub.peer('set', { v: mine + 500, join: '0', ch: [] }); // older: ignored
  assert.deepEqual(await names(), ['sibling_chan']);
  await h.hub.peer('set', { v: mine + 9000, join: '1', ch: [] }, { b: 'another_bot' }); // another bot's copies
  assert.deepEqual(await names(), ['sibling_chan']);

  const count = h.hub.peers('set').length;
  await h.hub.peer('ask');
  assert.equal(h.hub.peers('set').length, count + 1, 'a copy asking for the settings gets them');
  assert.deepEqual(h.hub.peers('set').at(-1).d.ch.map((c) => c[0]), ['sibling_chan']);

  await h.hub.peer('set', { v: mine + 2000, join: '1', ch: [] });
  assert.deepEqual(await names(), []);
  out = await h.user(1009).send('/start');
  has(lastScreen(out.calls).text, menuIn('fa'));
  const deleted = callsOf(h.tg.state.calls, 'deleteMessage').filter((c) => Number(c.params.chat_id) === Number(h.mother.HUB_CHAT));
  assert.ok(deleted.length >= 1, "a copy deletes its previous post, so the hub keeps one per copy");
});

await scenario("the mother bot: central channels, ban, maintenance and slow mode; owners pass", async () => {
  if (!hubOn) return;
  const central = h.tg.addChat('hub_central', { title: 'Central' });
  let out = await h.hub.post('cfg', { v: 1, join: [{ id: central.id, u: 'hub_central', t: 'Central', inv: null }] });
  assert.equal(out.result.hub, true);
  assert.ok(h.hub.sent('ack').length >= 1, 'the bot acknowledged the config');
  const u = h.user(1006);
  out = await u.send('/start');
  let s = lastScreen(out.calls);
  has(s.text, 'Central');
  assert.deepEqual(allData(s), ['https://t.me/hub_central', '~j']);
  out = await press(owner, '~c');
  has(lastScreen(out.calls).text, fa('ch_central'));
  h.tg.join('hub_central', 1006);
  out = await press(u, '~j');
  has(lastScreen(out.calls).text, menuIn('fa'));

  await h.hub.post('ban', { u: [1006], until: 0 });
  out = await u.send('/start');
  has(lastScreen(out.calls).text, 'محدود شده');
  out = await press(u, 'help');
  has(toast(out.calls), 'محدود شده');
  await h.hub.post('unban', { u: [1006] });
  out = await u.send('/start');
  has(lastScreen(out.calls).text, menuIn('fa'));

  await h.hub.post('cfg', { v: 2, mode: 'closed', msg: 'به‌روزرسانی', join: [] });
  out = await u.send('/start');
  assert.equal(lastScreen(out.calls).text, '🔧 به‌روزرسانی');
  out = await owner.send('/start');
  has(lastScreen(out.calls).text, menuIn('fa'));
  await h.hub.post('cfg', { v: 3, mode: 'slow', slow: 30, join: [] });
  out = await u.send('/start');
  has(lastScreen(out.calls).text, menuIn('fa'));
  out = await u.send('/start');
  has(lastScreen(out.calls).text, 'ثانیه دیگر');
  await h.hub.post('cfg', { v: 4, join: [] });

  out = await h.hub.post('cfg', { v: 9, mode: 'closed' }, 'some_other_bot');
  assert.equal(out.result.hub, true);
  out = await u.send('/start');
  has(lastScreen(out.calls).text, menuIn('fa'));
  out = await h.run('channel_post', { message_id: 1, chat: { id: -100555, type: 'channel' }, date: h.nowSec(), text: 'news' });
  assert.equal(out.result.ignored, true);
  h.advance(121);
  await u.send('/start');
  assert.ok(h.hub.sent('use').length >= 1, 'activity was reported to the mother bot');
});

await scenario('blocking: my_chat_member and a 403 mark the user; the mother bot hears; unblocking', async () => {
  const u = h.user(1007);
  await u.send('/start');
  let out = await u.block();
  assert.equal(out.result.blocked, true);
  assert.equal((await userRow(1007)).blocked, 1);
  out = await u.unblock();
  assert.equal((await userRow(1007)).blocked, 0);
  h.tg.state.blocked.add(1007);
  await u.send('hello while blocked'); // the reply to the user fails with 403
  assert.equal((await userRow(1007)).blocked, 1);
  h.advance(121);
  await h.user(1001).send('/start');
  if (hubOn) assert.ok(h.hub.sent('blk').some((d) => d.d.u.includes(1007)), 'the mother bot heard about the block');
  h.tg.state.blocked.delete(1007);
  await u.send('/start'); // writing again unblocks
  assert.equal((await userRow(1007)).blocked, 0);
});

await scenario('broadcast: draft, batches, a 429 resumes where it stopped, blocked users, stop and cancel', async () => {
  for (let id = 2001; id <= 2030; id += 1) await h.user(id).send('/start');
  h.tg.state.blocked.add(2003);
  let out = await press(owner, '~b');
  has(lastScreen(out.calls).text, fa('bc_title'));
  out = await owner.send(undefined, { media_group_id: 'g1', photo: [{ file_id: 'p' }] });
  assert.equal(lastScreen(out.calls).text, fa('bc_album'));
  out = await owner.send('سلام به همه');
  const reachable = Number((await db.get(sql`SELECT count(*) AS c FROM core_users WHERE blocked = 0 AND id != ${OWNER}`)).c);
  assert.equal(lastScreen(out.calls).text, fa('bc_confirm', { total: faDigits(reachable), n: '۲۵' }));
  const bc = await db.get(sql`SELECT id FROM core_broadcasts ORDER BY id DESC LIMIT 1`);
  out = await press(owner, `~bs:${bc.id}`);
  assert.equal(callsOf(out.calls, 'copyMessage').length, 25);
  assert.equal(toast(out.calls), fa('bc_batch_done', { n: '۲۵' }));
  const next = (await db.get(sql`SELECT last_user FROM core_broadcasts WHERE id = ${bc.id}`)).last_user;
  const after = await db.all(sql`SELECT id FROM core_users WHERE id > ${next} AND blocked = 0 ORDER BY id LIMIT 3`);
  h.tg.state.rateLimitOnce.add(Number(after[1].id));
  out = await press(owner, `~bn:${bc.id}`);
  assert.equal(toast(out.calls), fa('bc_rate', { n: '۳' }));
  await db.run(sql`UPDATE core_broadcasts SET locked_until = ${h.nowSec() + 60} WHERE id = ${bc.id}`);
  out = await press(owner, `~bn:${bc.id}`);
  assert.equal(toast(out.calls), fa('bc_busy'));
  await db.run(sql`UPDATE core_broadcasts SET locked_until = 0 WHERE id = ${bc.id}`);
  out = await press(owner, `~bn:${bc.id}`);
  assert.equal(toast(out.calls), fa('bc_all_done'));
  has(lastScreen(out.calls).text, fa('bc_done'));
  const row = await db.get(sql`SELECT * FROM core_broadcasts WHERE id = ${bc.id}`);
  assert.equal(row.status, 'done');
  assert.equal(row.failed, 1);
  assert.equal(row.sent, reachable - 1);
  const copies = callsOf(h.tg.state.calls, 'copyMessage').filter((c) => c.result.ok);
  const perUser = new Map();
  for (const c of copies) perUser.set(c.params.chat_id, (perUser.get(c.params.chat_id) || 0) + 1);
  assert.ok([...perUser.values()].every((n) => n === 1), 'nobody got the broadcast twice');
  assert.ok(!perUser.has(OWNER), 'owners are left out');
  assert.equal((await userRow(2003)).blocked, 1);
  out = await press(owner, `~bn:${bc.id}`);
  assert.equal(toast(out.calls), fa('bc_not_running'));

  await press(owner, '~b');
  await owner.send('second');
  const bc2 = await db.get(sql`SELECT id FROM core_broadcasts ORDER BY id DESC LIMIT 1`);
  await press(owner, `~bs:${bc2.id}`);
  out = await press(owner, `~bx:${bc2.id}`);
  assert.equal(toast(out.calls), fa('bc_stopped_now'));
  await press(owner, '~b');
  await owner.send('third');
  const bc3 = await db.get(sql`SELECT id FROM core_broadcasts ORDER BY id DESC LIMIT 1`);
  out = await press(owner, `~bx:${bc3.id}`);
  has(lastScreen(out.calls).text, fa('bc_cancelled'));
  out = await press(owner, '~bx:999');
  assert.equal(toast(out.calls), fa('bc_gone'));
});

await scenario('an error: users get a friendly message, owners the reason, the mother bot a report', expectingErrors(async () => {
  await db.run(sql`ALTER TABLE core_state RENAME TO core_state_away`);
  try {
    let out = await h.user(1001).send('hello');
    assert.equal(lastScreen(out.calls).text, fa('error'));
    out = await owner.send('hello');
    has(lastScreen(out.calls).text, 'no such table');
    await db.run(sql`ALTER TABLE tv_items RENAME TO tv_items_away`);
    out = await press(h.user(1001), 'mine');
    assert.equal(toast(out.calls), fa('error'));
    await db.run(sql`ALTER TABLE tv_items_away RENAME TO tv_items`);
  } finally {
    await db.run(sql`ALTER TABLE core_state_away RENAME TO core_state`);
  }
  h.advance(121);
  await h.user(1001).send('/start');
  if (hubOn) assert.ok(h.hub.sent('err').some((d) => JSON.stringify(d.d).includes('handlers/')), 'the error was reported');
}));

await scenario('every language: the menu, help, my keepsakes and the diary in private', async () => {
  let id = 5000;
  for (const lang of Object.keys(VOICES)) {
    const u = h.user(id += 1, { languageCode: lang });
    let out = await u.send('/start');
    has(lastScreen(out.calls).text, menuIn(lang));
    for (const [cmd, key] of [['/help', 'help'], ['/shelf', 'help'], ['/settings', 'help'], ['/mine', 'mine_empty']]) {
      out = await u.send(cmd);
      has(lastScreen(out.calls).text, t(lang, key));
    }
    for (const cmd of ['/diary', '/traveler']) {
      out = await u.send(cmd);
      has(lastScreen(out.calls).text, VOICES[lang].name);
    }
  }
});

await scenario('inline queries are answered (empty without an inline feature)', async () => {
  const out = await bot.inline_query({ id: 'iq1', from: { id: 1001, first_name: 'U' }, query: 'x', offset: '' });
  assert.ok(out.trace.some((e) => e.m === 'answerInlineQuery' && e.ok));
});

await scenario('createBot refuses names that belong to the core', async () => {
  const { createBot } = await import('../tgcloud/lib/core/app.js');
  assert.throws(() => createBot({ start() {}, callbacks: { '~x': () => {} } }), /may not start with "~"/);
  assert.throws(() => createBot({ start() {}, states: { 'a:b': () => {} } }), /contain ":"/);
  assert.throws(() => createBot({}), /start\(c, arg\) is required/);
});

await scenario('every message the bot sent was well-formed HTML', async () => {
  const bad = h.tg.state.calls.filter((c) => !c.result.ok && /parse entities/.test(c.result.description || ''));
  assert.deepEqual(bad.map((c) => c.params.text), []);
});

await h.close();
let failed = 0;
for (const r of results) {
  if (r.err) failed += 1;
  console.log(`${r.err ? '✗' : '✓'} ${r.name}${r.err ? `\n    ${String(r.err.stack || r.err).split('\n').slice(0, 6).join('\n    ')}` : ''}`);
}
console.log(`\n${results.length - failed}/${results.length} scenarios passed`);
if (failed) process.exit(1);
