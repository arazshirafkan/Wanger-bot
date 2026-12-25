// The traveler in groups, end to end: real handlers, a mock Telegram and a clock the test moves.
import assert from 'node:assert/strict';
import { callsOf, screens, toast } from './core/harness.mjs';
import { finish, scenario } from './run.mjs';
import { createWorld, DAY, HOUR } from './world.mjs';

const w = await createWorld();
const { h, db, sql, T, until, nudge, sentTo, message } = w;
const { t } = await import('../tgcloud/lib/core/i18n.js');
const fa = (k, v) => t('fa', k, v);
const { enter, arrive, rowT } = await import('../tgcloud/lib/travelers.js');
const { step } = await import('../tgcloud/lib/visit.js');
const { newCtx } = await import('../tgcloud/lib/base.js');
const items = await import('../tgcloud/lib/items.js');
const owner = h.user(h.config.OWNERS[0], { firstName: 'Owner' });
const has = (text, part) => assert.ok(String(text).includes(part), `expected «${part}» in «${text}»`);
const count = async (table, where = sql`1`) => Number((await db.get(sql`SELECT count(*) AS c FROM ${sql.raw(table)} WHERE ${where}`)).c);
const vkey = async (lang) => `${lang}${(await T(lang)).trip}`;
const knocking = async (G, lang) => {
  const r = await T(lang);
  return r && r.state === 'knock' && Number(r.gid) === Number((await G.row()).gid);
};
async function openDoor(G, lang) {
  await until(() => knocking(G, lang));
  const v = await vkey(lang);
  const m = await message(`${v}:open`);
  let out;
  for (const i of [11, 12, 13]) out = await G.press(G.p(i), `o:${v}`, m);
  assert.equal((await T(lang)).state, 'visit');
  return { v, out };
}
const stage = async (lang, k) => until(async () => Number((await T(lang)).stage) >= k || (await T(lang)).state === 'road', { step: 300 });
async function give(G, lang, text, userId, kind = 0) {
  await stage(lang, 6);
  const v = await vkey(lang);
  const out = await G.reply(userId, await message(`${v}:keep`), text);
  const it = await db.get(sql`SELECT * FROM tv_items WHERE vkey = ${v} AND author_id = ${userId}`);
  if (!it) return { out };
  const pressed = await G.press(userId, `k:${it.id}:${kind}`, Number(it.message_id));
  return { out, it, pressed };
}

const A = w.group(-1001, {});
const B = w.group(-1002, {});

await scenario('added to a group: it asks the language; only admins; the lamp needs 5 people', async () => {
  let out = await A.add();
  has(screens(out.calls)[0].text, 'سلام');
  assert.equal(screens(out.calls)[0].data.flat().length, 13);
  out = await A.press(A.p(9), 'g:lamp');
  assert.equal(toast(out.calls), fa('only_admin'));
  await A.press(A.admin, 'g:l:fa');
  A.info.count = 4;
  out = await A.press(A.admin, 'g:lamp');
  assert.equal(toast(out.calls), fa('few_members'));
  assert.equal((await A.row()).lamp, 'off');
  A.info.count = 8;
});

await scenario('forced join is asked only of the admin, in private, and the lamp is lit when they come back', async () => {
  h.tg.addChat('need_chan', { title: 'Need' });
  await owner.send('/start');
  await owner.press('~ca');
  await owner.send('@need_chan');
  let out = await A.press(A.admin, 'g:lamp');
  assert.equal(screens(out.calls).filter((s) => s.chat === A.chatId).length, 0, 'nothing about channels in the group');
  has(callsOf(out.calls, 'answerCallbackQuery')[0].params.url, '?start=lamp');
  const admin = h.user(A.admin);
  await admin.send('/start lamp');
  assert.equal((await A.row()).lamp, 'off');
  h.tg.join('need_chan', A.admin);
  out = await admin.press('~j');
  assert.ok(screens(out.calls).some((s) => s.chat === A.admin && s.text.includes('چراغ روشن شد')));
  assert.equal((await A.row()).lamp, 'called', 'the queue is empty: it is next');
  assert.ok(sentTo(A.chatId).some((s) => s.text.includes('چراغتون از دور پیداست')), 'the notice');
  await owner.press('~ct');
});

await scenario('the knock: three different people open the door; pressing twice counts once; late presses do nothing', async () => {
  await until(() => knocking(A, 'fa'));
  const v = await vkey('fa');
  const m = await message(`${v}:open`);
  has(sentTo(A.chatId).at(-1).text, fa('fiction', { name: 'راهی' }));
  await A.press(A.p(11), `o:${v}`, m);
  await A.press(A.p(11), `o:${v}`, m);
  await A.press(A.p(12), `o:${v}`, m);
  assert.equal((await T('fa')).state, 'knock');
  const out = await A.press(A.p(13), `o:${v}`, m);
  assert.equal((await T('fa')).state, 'visit');
  assert.equal(callsOf(out.calls, 'sendMessage').length, 1, 'the greeting');
  const late = await A.press(A.p(14), `o:${v}`, m);
  assert.equal(toast(late.calls), fa('closed_toast'));
  assert.equal(callsOf(late.calls, 'sendMessage').length, 0);
});

let gave = null;
await scenario('the visit: food, seat, answers, a keepsake with consent and vote, the route and the letter', async () => {
  const v = await vkey('fa');
  const opts = JSON.parse((await db.get(sql`SELECT opts FROM tv_visits WHERE vkey = ${v}`)).opts);
  await A.press(A.p(11), `f:${v}:${opts.f[1]}`, await message(`${v}:host`));
  await A.press(A.p(12), `s:${v}:${opts.s[2]}`, await message(`${v}:host`));
  await stage('fa', 3);
  has(sentTo(A.chatId).at(-1).text, fa('label_road').replace('\u200F', ''));
  await stage('fa', 4);
  const quiet = await A.say(A.p(20), 'a chat nobody asked the bot about');
  assert.equal(quiet.calls.length, 0, 'ordinary messages are ignored');
  let out = await A.reply(A.p(14), await message(`${v}:ask`), 'صدای کتری');
  assert.equal(callsOf(out.calls, 'setMessageReaction').length, 1);
  assert.equal(await count('tv_answers'), 1);

  gave = await give(A, 'fa', 'هر که بامش بیش، برفش بیشتر <b>', A.p(15), 1);
  has(screens(gave.out.calls)[0].text, 'گروه‌های دیگر هم آن را می‌بینند');
  const other = await A.press(A.p(16), `k:${gave.it.id}:1`, 5);
  assert.equal(toast(other.calls), fa('not_yours'));
  has(screens(gave.pressed.calls)[0].text, '&lt;b&gt;');
  out = await A.reply(A.p(15), await message(`${v}:keep`), 'یکی دیگر');
  has(screens(out.calls)[0].text, fa('item_one').replace('\u200F', ''));
  for (const bad of ['بیا https://x.com', 'با @someone حرف بزن', '09123456789']) {
    out = await A.reply(A.p(17 + bad.length), await message(`${v}:keep`), bad);
    has(screens(out.calls)[0].text, 'رد نمی‌شود');
  }
  out = await A.reply(A.p(16), await message(`${v}:keep`), 'یک جوک کوتاه');
  const two = await db.get(sql`SELECT id FROM tv_items WHERE author_id = ${A.p(16)}`);
  out = await A.press(A.p(18), `k:${two.id}:3`, 5);
  assert.equal(toast(out.calls), fa('not_yours'));
  await A.press(A.p(16), `k:${two.id}:3`, 5);
  for (const i of [11, 12]) await A.press(A.p(i), `b:${gave.it.id}`, 6);
  await A.press(A.p(13), `b:${two.id}`, 6);
  await stage('fa', 7);
  assert.equal((await items.getItem(Number(gave.it.id))).status, 'pending');
  assert.equal(await items.getItem(Number(two.id)), null, 'the others are deleted');
  await A.press(A.p(11), `r:${v}:s`, await message(`${v}:route`));
  await until(async () => (await T('fa')).state === 'road', { step: 300 });
  const letter = screens(h.tg.state.calls).filter((s) => s.text.includes('✉️')).at(-1);
  has(letter.data.flat()[0], 't.me/traveler_one_bot?startgroup=lamp');
  assert.equal((await T('fa')).route, 's');
  assert.equal(Number((await A.row()).visits), 1);
  const spontaneous = sentTo(A.chatId).filter((s) => s.method === 'sendMessage' && /<i>/.test(s.text)).length;
  assert.ok(spontaneous <= 1 + 8, `8 messages a visit and the notice, got ${spontaneous}`);
});

await scenario('an unapproved keepsake never reaches another group; after approval it does, then a postcard goes home', async () => {
  await B.light();
  await openDoor(B, 'fa');
  await until(async () => (await T('fa')).state === 'road', { step: 300 });
  assert.ok(!sentTo(B.chatId).some((s) => s.text.includes('هر که بامش')), 'pending: not told, not given');
  const out = await owner.press('d:next');
  has(screens(out.calls)[0].text, 'هر که بامش');
  const stranger = await h.user(4242).press(`d:ok:${gave.it.id}`);
  assert.equal(screens(stranger.calls).length, 0);
  assert.equal((await items.getItem(Number(gave.it.id))).status, 'pending');
  await owner.press(`d:ok:${gave.it.id}`);
  const C = w.group(-1003, {});
  await C.light();
  const { v } = await openDoor(C, 'fa');
  await C.press(C.p(11), `f:${v}:${JSON.parse((await db.get(sql`SELECT opts FROM tv_visits WHERE vkey = ${v}`)).opts).f[0]}`, await message(`${v}:host`));
  await stage('fa', 5);
  const gift = sentTo(C.chatId).at(-1);
  has(gift.text, 'هر که بامش بیش، برفش بیشتر &lt;b&gt;');
  has(gift.text, fa('label_item').replace('\u200F', ''));
  assert.equal((await items.getItem(Number(gave.it.id))).status, 'shelf');
  await until(async () => (await count('tv_cards', sql`status = 'sent'`)) === 1);
  assert.ok(sentTo(A.chatId).some((s) => s.text.includes('یه خبر کوچیک از راه')));
  h.advance(60);
  const shelf = await C.say(C.p(9), '/shelf');
  has(screens(shelf.calls)[0].text, 'هر که بامش');
});

await scenario('a report stops it until the owner looks; the writer takes it back and the sent message is edited', async () => {
  const C = -1003;
  const id = Number(gave.it.id);
  await w.h.run('callback_query', { id: 'r', from: { id: 77, first_name: 'x', language_code: 'fa' }, chat_instance: '1', data: `rp:${id}`, message: { message_id: 1, date: h.nowSec(), chat: { id: C, type: 'supergroup' }, text: '.' } });
  assert.equal((await items.getItem(id)).status, 'frozen');
  await owner.press(`d:ok:${id}`);
  assert.equal((await items.getItem(id)).status, 'shelf');
  const writer = h.user(A.p(15));
  await writer.send('/start');
  let out = await writer.press('mine');
  has(screens(out.calls)[0].text, 'هر که بامش');
  out = await h.user(A.p(16)).press(`back2:${id}`);
  assert.ok(await items.getItem(id), 'only the writer');
  await writer.press(`back:${id}`);
  out = await writer.press(`back2:${id}`);
  assert.equal(await items.getItem(id), null);
  assert.ok(screens(out.calls).some((s) => s.chat === C && s.method === 'editMessageText' && s.text.includes('پس گرفته شد')));
  assert.equal(await count('tv_shelf', sql`item_id = ${id}`), 0);
});

await scenario('nobody opens: it leaves after 2 hours, the place is kept once, then the lamp goes out', async () => {
  const D = w.group(-1004, { lang: 'de' });
  await D.light('de');
  await until(() => knocking(D, 'de'));
  h.advance(2 * HOUR + 60);
  await nudge();
  assert.equal((await T('de')).state, 'road');
  assert.equal(Number((await D.row()).held), 1);
  await until(() => knocking(D, 'de'));
  h.advance(2 * HOUR + 60);
  await nudge();
  assert.equal((await D.row()).lamp, 'off');
  h.advance(5 * DAY);
  await nudge();
  assert.equal(Number((await T('de')).due_at), 0, 'nobody to visit: it waits on the road');
  await D.press(D.admin, 'g:lamp');
  await until(() => knocking(D, 'de'));
});

await scenario('kicked in the middle of a visit, and refused with a 403: the traveler is free at once', async () => {
  const E = w.group(-1005, { lang: 'es' });
  await E.light('es');
  await openDoor(E, 'es');
  await E.kick();
  assert.equal((await T('es')).state, 'road');
  assert.equal(Number((await E.row()).active), 0);
  const F = w.group(-1006, { lang: 'es' });
  await F.light('es');
  await openDoor(F, 'es');
  F.info.kicked = true; // Telegram never told us
  await until(async () => (await T('es')).state === 'road', { step: 300 });
  assert.equal(Number((await F.row()).active), 0);
});

await scenario('a silent group during the visit is not bothered: no question of keepsake, only the letter', async () => {
  const G = w.group(-1007, { lang: 'tr' });
  await G.light('tr');
  await openDoor(G, 'tr');
  const before = sentTo(G.chatId).length;
  await until(async () => (await T('tr')).state === 'road', { step: 300 });
  assert.equal(sentTo(G.chatId).length - before, 3, 'story, question, letter');
});

await scenario('days without any update: only the last stage due is sent, then it goes on', async () => {
  const G = w.group(-1008, { lang: 'uk' });
  await G.light('uk');
  const { v } = await openDoor(G, 'uk');
  await G.press(G.p(11), `f:${v}:${JSON.parse((await db.get(sql`SELECT opts FROM tv_visits WHERE vkey = ${v}`)).opts).f[0]}`, 5);
  const before = sentTo(G.chatId).filter((s) => s.method === 'sendMessage').length;
  h.advance(6 * DAY);
  await nudge();
  const after = sentTo(G.chatId).filter((s) => s.method === 'sendMessage');
  assert.equal(after.length - before, 1);
  has(after.at(-1).text, '✉️');
  assert.equal((await T('uk')).state, 'road');
});

await scenario('two updates at the same moment: one move, one message', async () => {
  const G = w.group(-1009, { lang: 'fr' });
  await G.light('fr');
  await until(async () => {
    const r = await T('fr');
    return r.state === 'road' && Number(r.due_at) > 0 && Number(r.due_at) <= h.nowSec() + 600 && Number((await G.row()).eta_at) - 1800 <= h.nowSec() + 600;
  });
  h.advance(900);
  const row = rowT(await T('fr'));
  const n0 = sentTo(G.chatId).length;
  await Promise.all([1, 2, 3, 4].map(() => step(newCtx(), row)));
  assert.equal((await T('fr')).state, 'knock');
  assert.equal(sentTo(G.chatId).length - n0, 1);
  const k = rowT(await T('fr'));
  const won = await Promise.all([enter(k), enter(k), enter(k)]);
  assert.equal(won.filter(Boolean).length, 1);
  assert.equal(await arrive(row, Number((await G.row()).gid), HOUR), null, 'an old move does nothing');
});

await scenario('the run is cut after the row moved, before the message: no second copy, the group keeps its place', async () => {
  const G = w.group(-1010, { lang: 'id' });
  await G.light('id');
  await until(async () => (await G.row()).lamp === 'called');
  const real = h.tg.handlers.sendMessage;
  h.tg.handlers.sendMessage = (p) => (p.text.includes('🚪') ? h.tg.err(502, 'Bad Gateway') : real(p));
  await until(() => knocking(G, 'id'));
  h.tg.handlers.sendMessage = real;
  h.advance(2 * HOUR + 60);
  await nudge();
  const g = await G.row();
  assert.equal((await T('id')).state, 'road');
  assert.equal(Number(g.held), 1);
  assert.equal(Number(g.no_show), 0, 'not the group\'s fault');
});

await scenario('a group that becomes a supergroup keeps its guest, its shelf and its place', async () => {
  const G = w.group(-1011, { lang: 'pt' });
  await G.light('pt');
  await openDoor(G, 'pt');
  const gid = (await G.row()).gid;
  const S = w.group(-100200, { lang: 'pt', base: 101100 });
  await S.add(); // Telegram may tell about the new chat first
  await h.run('message', { message_id: 1, from: { id: 1, is_bot: true, first_name: 'g' }, chat: { id: -1011, type: 'group' }, date: h.nowSec(), migrate_to_chat_id: -100200 });
  assert.equal((await S.row()).gid, gid);
  await stage('pt', 3);
  assert.ok(sentTo(-100200).some((s) => s.text.includes('<i>')));
  const M = w.group(-1012, { lang: 'pt' });
  w.group(-100300, { lang: 'pt' });
  await M.add();
  M.info.moved = -100300; // only the API's answer tells
  h.advance(10);
  await M.say(M.p(3), '/traveler');
  assert.ok(await db.get(sql`SELECT gid FROM tv_groups WHERE chat_id = -100300`));
});

await scenario('the group language changes only while the traveler is not here or called; mothers gate; other bots\' commands', async () => {
  const G = w.group(-1013, { lang: 'ru' });
  await G.light('ru');
  let out = await G.press(G.admin, 'g:l:en');
  assert.equal(toast(out.calls), t('ru', 'lang_busy'));
  out = await G.say(G.p(2), '/traveler@some_other_bot');
  assert.equal(out.calls.length, 0);
  await h.hub.post('ban', { u: [G.p(3)], until: 0 });
  out = await G.say(G.p(3), '/diary');
  assert.equal(out.calls.length, 0);
  await h.hub.post('cfg', { v: 5, mode: 'closed', join: [] });
  h.advance(3 * DAY);
  await nudge();
  assert.equal((await T('ru')).state, 'road', 'closed by the mother bot: nothing moves');
  await h.hub.post('cfg', { v: 6, join: [] });
  await until(() => knocking(G, 'ru'));
  out = await h.run('message', { message_id: 5, from: { id: 1087968824, is_bot: true, first_name: 'Group' }, sender_chat: { id: G.chatId }, chat: G.chat(), date: h.nowSec(), text: '/settings' });
  assert.ok(screens(out.calls)[0].data.flat().includes('g:off'), 'an anonymous admin gets the panel');
});

await scenario('serious distress in a reply: the bot drops the role, once, and saves nothing', async () => {
  const G = w.group(-1014, { lang: 'fa' });
  await G.light('fa');
  const { v } = await openDoor(G, 'fa');
  await stage('fa', 4);
  const n0 = await count('tv_answers');
  const out = await G.reply(G.p(5), await message(`${v}:ask`), 'می‌خوام خودم رو بکشم');
  has(screens(out.calls)[0].text, 'از خود ربات است');
  assert.equal(await count('tv_answers'), n0);
});

await scenario('emergency stop: nothing moves or knocks until the owner resumes', async () => {
  await owner.press('d:stop');
  const rows = JSON.stringify(await db.all(sql`SELECT lang, state, gid, trip, stage FROM tv_travelers ORDER BY lang`));
  h.advance(4 * DAY);
  await nudge();
  assert.equal(JSON.stringify(await db.all(sql`SELECT lang, state, gid, trip, stage FROM tv_travelers ORDER BY lang`)), rows);
  const out = await owner.send('/desk');
  has(screens(out.calls)[0].text, fa('role_paused').replace('\u200F', ''));
  await owner.press('d:go');
});

await scenario('an admin deletes the group: its keepsakes, answers and shelf are gone, also from other groups', async () => {
  const gid = Number((await A.row()).gid);
  await db.run(sql`INSERT INTO tv_items (vkey, lang, gid, author_id, kind, text, status, created_at) VALUES ('fa1', 'fa', ${gid}, 5, 'k0', 'بماند', 'shelf', 1)`);
  const it = await db.get(sql`SELECT id FROM tv_items WHERE text = 'بماند'`);
  const c = await db.get(sql`SELECT gid FROM tv_groups WHERE chat_id = -1003`);
  await db.run(sql`INSERT INTO tv_shelf (vkey, gid, item_id, message_id, at) VALUES ('fa999', ${c.gid}, ${it.id}, 42, 1)`);
  let out = await A.press(A.p(9), 'g:wipe2');
  assert.equal(toast(out.calls), fa('only_admin'));
  out = await A.press(A.admin, 'g:wipe2');
  assert.ok(screens(out.calls).some((s) => s.chat === -1003 && s.text.includes('پس گرفته شد')));
  for (const table of ['tv_items', 'tv_answers', 'tv_visits', 'tv_shelf', 'tv_groups', 'tv_msgs']) assert.equal(await count(table, sql`gid = ${gid}`), 0, table);
});

await scenario('the owner makes copy 2 the main one: this copy stops, and only its successor moves travelers', async () => {
  const { role } = await import('../tgcloud/lib/role.js');
  const r0 = await role(newCtx(), { fresh: true });
  assert.equal(r0.ready, true);
  let out = await owner.press('d:backup');
  assert.equal(callsOf(out.calls, 'sendDocument').length, 1);
  const file = h.tg.state.files.get('backup');
  assert.ok(!file.includes('secret:gemini'));
  // Copy 2 takes over: its post is pinned in the hub, and this copy sees it.
  await h.run('channel_post', { message_id: 9, chat: { id: h.mother.HUB_CHAT, type: 'channel' }, date: h.nowSec(), text: `#wt1 ${JSON.stringify({ b: 'traveler_bot', e: 1, u: 'traveler_two_bot' })}` });
  const frozen = JSON.stringify(await db.all(sql`SELECT * FROM tv_travelers ORDER BY lang`));
  h.advance(3 * DAY);
  await nudge();
  assert.equal(JSON.stringify(await db.all(sql`SELECT * FROM tv_travelers ORDER BY lang`)), frozen);
  const S = w.group(-1020, {});
  out = await S.add();
  has(screens(out.calls)[0].text, '@traveler_two_bot');
  // Back again, with the backup restored on this copy (now on standby).
  const { restore } = await import('../tgcloud/lib/backup.js');
  const trips = await T('fa');
  await restore(JSON.parse(file));
  assert.equal(await count('tv_travelers', sql`state <> 'road'`), 0);
  assert.ok(Number((await T('fa')).trip) >= 1000 && Number(trips.trip) < 1000);
  await assert.rejects(restore({ traveler: 1, t: {} }));
  await owner.press('d:main2');
  let r = await role(newCtx());
  assert.deepEqual([r.main, r.ready, r.e], [true, false, 2], 'main, after a wait');
  h.advance(11 * 60);
  r = await role(newCtx());
  assert.equal(r.ready, true);
  // The register can't be read: nothing new moves.
  h.advance(HOUR);
  const real = h.tg.handlers.getChat;
  h.tg.handlers.getChat = () => h.tg.err(500, 'Internal');
  assert.equal((await role(newCtx())).ready, false);
  h.tg.handlers.getChat = real;
  assert.equal((await role(newCtx())).ready, true);
});

await scenario('backup bytes survive every script', async () => {
  const { utf8, fromUtf8 } = await import('../tgcloud/lib/backup.js');
  const s = 'aй‌ش中🎒é';
  assert.equal(fromUtf8(utf8(s)), s);
});

await scenario('no group learns another group\'s name or id, and all HTML was well-formed', async () => {
  for (const c of h.tg.state.calls) {
    if (typeof (c.params || {}).text !== 'string' || Number(c.params.chat_id) === Number(h.mother.HUB_CHAT)) continue;
    assert.ok(!/SECRET-NAME|-100\d|-10\d\d/.test(c.params.text), c.params.text);
  }
  assert.deepEqual(h.tg.state.calls.filter((c) => !c.result.ok && /parse entities|not mocked|empty|too long/.test(c.result.description || '')).map((c) => [c.method, c.result.description]), []);
});

finish();
