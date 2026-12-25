// The game end to end: groups become countries, people citizens (phase 1).
import assert from 'node:assert/strict';
import { callsOf, createWorld, db, lastScreen, runner, screens, sql, toast } from './world.mjs';

const w = await createWorld();
const { scenario, finish } = runner();
const { t } = await import('../tgcloud/lib/core/i18n.js');
const { cleanName, inventName } = await import('../tgcloud/lib/names.js');
const { loadWorld } = await import('../tgcloud/lib/worlds.js');
const { cellCounts } = await import('../tgcloud/lib/night.js');
const fa = (k, v) => t('fa', k, v);
const n = async (q) => Number((await db.get(q)).c);
const citizen = (id) => db.get(sql`SELECT * FROM r_citizens WHERE user_id = ${id}`);

await scenario('country names: what is allowed', async () => {
  for (const ok of ['ساحل نقره‌ای', 'Silver Coast', "Côte d'Or", '银色海岸', 'Срібний 7', 'كوكب']) assert.ok(cleanName(ok), ok);
  for (const bad of ['a', '', '123', 'x'.repeat(25), '@channel', 'site.com', 'https://x', 't.me/abc', 'a<b>', 'F u c k', 'sh1tland', 'ab\u202Ecd', '😀😀😀']) assert.equal(cleanName(bad), null, bad);
  for (let i = 0; i < 200; i += 1) assert.ok(cleanName(inventName()));
});

const A = w.group(-101, { admin: 11, members: [12, 13, 14, 15, 16] });
await scenario('the bot is added to a group: hello in the group language, only an admin founds the country', async () => {
  let out = await A.member('member');
  assert.equal(lastScreen(out.calls).text, fa('hello', { min: '۵' }));
  assert.equal(lastScreen(out.calls).chat, -101);
  out = await A.press(12, 'new');
  assert.equal(toast(out.calls), fa('admin_only'));
  out = await A.press(11, 'gl:de');
  assert.match(lastScreen(out.calls).text, /Hallo/);
  out = await A.press(12, 'new'); // the group's language, not the presser's
  assert.equal(toast(out.calls), t('de', 'admin_only'));
  await A.press(11, 'gl:fa');
});

await scenario('only the founder needs the forced channels', async () => {
  const { addChannel, removeChannel, listChannels } = await import('../tgcloud/lib/core/store.js');
  const ch = w.tg.addChat('Wchan');
  await addChannel({ username: 'Wchan', chatId: ch.id, title: 'W' });
  const inChannel = new Set();
  w.channelMember.fn = (p) => w.tg.ok({ status: inChannel.has(Number(p.user_id)) ? 'member' : 'left' });
  let out = await A.press(11, 'new');
  assert.equal(lastScreen(out.calls).text, fa('founder_join'));
  inChannel.add(11);
  out = await A.press(11, 'new');
  assert.match(lastScreen(out.calls).text, /کشور شما/);
  out = await A.say(11, '/name <b>x</b>');
  assert.equal(lastScreen(out.calls).text, fa('name_bad', { max: '۲۴' }));
  out = await A.say(12, '/name Hacker');
  assert.equal(lastScreen(out.calls).text, fa('admin_only'));
  await A.say(11, '/name ساحل نقره‌ای');
  out = await A.press(11, 'okc');
  assert.match(lastScreen(out.calls).text, /ساحل نقره‌ای/);
  out = await A.press(12, 'cit');
  assert.match(toast(out.calls), /خوش آمدید/); // not in the channel, and nobody asks
  await removeChannel((await listChannels())[0].id);
});

await scenario('one citizenship each; enough citizens put the country in the queue', async () => {
  assert.equal(toast((await A.press(12, 'cit')).calls), fa('cit_already'));
  assert.equal(toast((await A.press(99, 'cit')).calls), fa('not_member'));
  await Promise.all([13, 14, 15].map((u) => A.press(u, 'cit')));
  assert.equal((await A.country()).status, 'founding');
  const out = await A.press(11, 'cit');
  assert.equal((await A.country()).status, 'queue');
  assert.match(lastScreen(out.calls).text, /منتظر/);
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_citizens`), 5);
});

await scenario('nothing people write is answered or stored; commands for another bot are left alone', async () => {
  assert.equal((await A.say(12, 'سلام بچه‌ها')).calls.length, 0);
  assert.equal(screens((await A.say(12, '/realm@some_other_bot')).calls).length, 0);
  const all = JSON.stringify(await db.all(sql`SELECT * FROM r_countries`));
  assert.ok(!all.includes('بچه‌ها'));
});

await scenario('dual citizenship is impossible: a second country asks, then moves with a wait, once a season', async () => {
  const B = w.group(-102, { admin: 21, members: [22, 23, 24, 25, 12, 13] });
  await B.member('member');
  await B.press(21, 'new');
  await B.press(21, 'okc');
  let out = await B.press(12, 'cit');
  assert.match(toast(out.calls), /ساحل نقره‌ای/);
  assert.equal((await citizen(12)).country_id, (await A.country()).id);
  out = await B.press(12, 'cit');
  assert.match(toast(out.calls), /خوش آمدید/);
  const z = await citizen(12);
  assert.equal(z.country_id, (await B.country()).id);
  assert.equal(z.active_from - z.switched_day, 3);
  // B never got anywhere: going back is free, but the wait stays, and that was this season's one move
  await A.press(12, 'cit');
  await A.press(12, 'cit');
  assert.equal((await citizen(12)).active_from, z.active_from);
  assert.equal(toast((await B.press(12, 'cit')).calls), fa('cit_no_switch'));
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_citizens WHERE user_id = 12`), 1);
});

let lands;
await scenario('a world opens for 12 countries: everyone has a capital and land, small groups on the rim', async () => {
  lands = await w.many(10);
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_worlds`), 0);
  lands.push(...(await w.many(2, { at: 11 })));
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_worlds WHERE status = 'live'`), 1);
  const world = await loadWorld(1);
  assert.equal(world.state.countries.length, 12);
  assert.deepEqual(cellCounts(world.state), new Array(12).fill(3));
  assert.equal(new Set((await db.all(sql`SELECT emblem FROM r_countries WHERE world_id = 1 AND slot IS NOT NULL`)).map((r) => r.emblem)).size, 12);
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_outbox WHERE kind = 'open'`), 12);
  // the last one got no world yet or joins tonight
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_countries WHERE status = 'queue' AND world_id = 1 AND slot IS NULL`), 1);
});

await scenario('/realm and /map in the group and in private', async () => {
  const G = lands[0];
  const me = 1000;
  let out = await G.say(me, '/realm');
  assert.match(lastScreen(out.calls).text, /خانه‌ها: <b>۳<\/b>/);
  out = await G.press(me, 'mp');
  assert.match(lastScreen(out.calls).text, /🏰/);
  assert.ok(lastScreen(out.calls).text.split('\n').filter((l) => l.startsWith('\u200E')).length >= 5);
  const u = w.user(me);
  out = await u.send('/start');
  assert.match(lastScreen(out.calls).text, /کشور شما: /);
  out = await u.press('mp');
  assert.match(lastScreen(out.calls).text, /🏰/);
  assert.ok(!JSON.stringify(out.calls).includes(String(G.id)), 'the group id never shows');
});

await scenario('settings: messages, deletion', async () => {
  const G = lands[1];
  let out = await G.say(2001, '/settings');
  assert.equal(lastScreen(out.calls).text, fa('admin_only'));
  await G.say(2000, '/settings');
  out = await G.press(2000, 'mu');
  assert.equal((await G.country()).mute, 1);
  await G.press(2001, 'delok');
  assert.equal((await G.country()).status, 'live');
  await G.press(2000, 'del');
  await G.press(2000, 'delok');
  assert.equal((await G.country()).status, 'gone');
  assert.ok(!(await citizen(2001)));
});

await scenario('the group becomes a supergroup: the country moves with it, also with an anonymous admin', async () => {
  const id = (await lands[2].country()).id;
  await lands[2].upgrade(-100555, { anonymous: true });
  assert.equal((await lands[2].country()).id, id);
  assert.match(lastScreen((await lands[2].say(3000, '/realm')).calls).text, /خانه‌ها/);
  // the bot's own "you were added" for the new chat came first and made an empty country there
  const id2 = (await lands[3].country()).id;
  const extra = w.group(-100556, { admin: 4000 });
  await extra.member('member');
  await lands[3].upgrade(-100556);
  assert.equal((await lands[3].country()).id, id2);
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_countries WHERE chat_id = -100556`), 1);
});

await scenario('the bot is removed and comes back', async () => {
  const G = lands[4];
  await G.member('kicked');
  assert.ok((await G.country()).away_since > 0);
  const out = await G.member('member');
  assert.equal((await G.country()).away_since, null);
  assert.match(lastScreen(out.calls).text, /خانه‌ها/);
});

await scenario('ban and maintenance hold in groups too; a blocked country stops', async () => {
  const G = lands[5];
  await w.hub.post('ban', { u: [6001], until: 0 });
  assert.equal(screens((await G.say(6001, '/realm')).calls).length, 0);
  assert.equal(toast((await G.press(6001, 'rl')).calls), fa('gate_ban'));
  await db.run(sql`UPDATE r_countries SET status = 'blocked' WHERE chat_id = ${G.id}`);
  assert.equal(toast((await G.press(6000, 'rl')).calls), fa('blocked'));
  await db.run(sql`UPDATE r_countries SET status = 'live' WHERE chat_id = ${G.id}`);
});

await scenario('a person deletes their data', async () => {
  const u = w.user(7001);
  await u.send('/start');
  await u.press('fg');
  await u.press('fgok');
  assert.ok(!(await citizen(7001)));
});

await scenario('late countries join a live world; a small queue waits three days', async () => {
  const G = w.group(-900, { admin: 900, members: [901, 902, 903, 904] });
  const out = await G.found('Late Land');
  assert.equal((await G.country()).world_id, 1);
  assert.match(lastScreen(out.calls).text, /۲۱:۰۰/);
  await db.run(sql`UPDATE r_worlds SET start_day = start_day - 14`);
  await w.many(3, { at: 40 });
  w.advance(3 * 86400 + 60);
  await w.many(1, { at: 43 });
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_worlds WHERE status = 'live'`), 2);
});

await scenario('every message was well-formed and no call was unknown to Telegram', async () => {
  const bad = w.tg.state.calls.filter((c) => !c.result.ok && /parse entities|not mocked/.test(c.result.description));
  assert.deepEqual(bad.map((c) => [c.method, c.params.text]), []);
  assert.ok(callsOf(w.tg.state.calls, 'answerCallbackQuery').every((c) => !/[<>]/.test(c.params.text || '')));
});

await w.close();
finish();
