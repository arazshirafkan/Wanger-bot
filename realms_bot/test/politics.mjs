// Politics end to end: commanders, targets, walls, pacts, betrayal, letters, reports (phase 3).
import assert from 'node:assert/strict';
import { callsOf, createWorld, db, lastScreen, runner, screens, sql, toast } from './world.mjs';

const w = await createWorld();
const { scenario, finish } = runner();
const { t } = await import('../tgcloud/lib/core/i18n.js');
const { resolveWorld, sendMail, tick } = await import('../tgcloud/lib/clock.js');
const { loadWorld, packState } = await import('../tgcloud/lib/worlds.js');
const { dayOf, endOf } = await import('../tgcloud/lib/rules.js');
const fa = (k, v) => t('fa', k, v);
const flat = (k, v) => fa(k, v);
const n = async (q) => Number((await db.get(q)).c);
const owner = w.config.OWNERS[0];
const G = await w.many(12);
await tick();
const nextDay = async () => { w.advance(endOf(dayOf(w.nowSec())) - w.nowSec() + 1); assert.equal(await resolveWorld(1), 'done'); };
const C = await Promise.all(G.map((g) => g.country()));
const edit = async (fn) => { const world = await loadWorld(1); fn(world.state, world); await db.run(sql`UPDATE r_nights SET state = ${packState(world.state)} WHERE world_id = 1 AND day = ${world.day}`); };
const data = (out) => lastScreen(out.calls).data.flat();

// countries 0 and 1 become neighbours, with coins and without the starting shield
let border;
await edit((s, world) => {
  border = s.owner.findIndex((o, i) => o < 0 && world.map.next[i].some((y) => s.owner[y] === C[0].slot));
  s.owner[border] = C[1].slot;
  for (const k of s.countries) Object.assign(k, { shieldTo: 0, newTo: 0, coins: 70 });
});

await scenario('commanders: named by an admin replying to a citizen, at most three', async () => {
  const g = G[0];
  const say = (by, id) => g.say(by, '/commander', { reply_to_message: { message_id: 1, from: w.from(id) } });
  assert.equal(lastScreen((await say(1001, 1002)).calls).text, flat('admin_only'));
  assert.match(lastScreen((await say(1000, 1001)).calls).text, /حالا فرمانده/);
  assert.match(lastScreen((await say(1000, 555)).calls).text, /حداکثر/); // not a citizen
  await say(1000, 1002);
  await say(1000, 1003);
  assert.match(lastScreen((await say(1000, 1004)).calls).text, /حداکثر/);
  await say(1000, 1003);
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_commanders`), 2);
  assert.equal(toast((await g.press(1004, 'or')).calls), flat('not_commander'));
  assert.match(lastScreen((await g.say(1001, '/orders')).calls).text, /۷۰/);
});

await scenario('targets come first on the board; members stay free', async () => {
  const g = G[0];
  const day = dayOf(w.nowSec());
  await g.press(1001, 'tg');
  await g.press(1001, `tg:${day}:${border}`);
  const board = data(await g.say(1004, '/move'));
  assert.equal(board[0], `a:${day}:${border}`);
  await g.press(1001, `tg:${day}:${border}`);
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_orders WHERE kind = 'target'`), 0);
  assert.equal(toast((await g.press(1001, `tg:${day - 1}:${border}`)).calls), flat('expired'));
});

await scenario('walls: paid from the treasury, never more than it holds, even pressed at once', async () => {
  const g = G[0];
  const day = dayOf(w.nowSec());
  const world = await loadWorld(1);
  const mine = world.state.owner.flatMap((o, x) => (o === C[0].slot && x !== world.state.countries[C[0].slot].capital ? [x] : []));
  await edit((s) => { s.owner[world.map.next[mine[0]].find((x) => s.owner[x] < 0)] = C[0].slot; });
  const cells = (await loadWorld(1)).state.owner.flatMap((o, x) => (o === C[0].slot && x !== world.state.countries[C[0].slot].capital ? [x] : []));
  assert.equal(cells.length, 3);
  await Promise.all(cells.map((x) => g.press(1001, `bd:${day}:${x}`)));
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_orders WHERE kind = 'build'`), 2);
  const [first] = (await db.all(sql`SELECT value FROM r_orders WHERE kind = 'build'`)).map((r) => Number(r.value));
  await g.press(1001, `bd:${day}:${first}`); // takes the order back
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_orders WHERE kind = 'build'`), 1);
  assert.equal(toast((await g.press(1001, `bd:${day}:${border}`)).calls), flat('build_no')); // not ours
  await nextDay();
  const after = await loadWorld(1);
  assert.equal(after.state.fort.reduce((a, b) => a + b, 0), 1);
  assert.equal(after.state.countries[C[0].slot].coins, 70 - 30 + 4 + 3 * after.state.owner.filter((o, x) => o === C[0].slot && after.map.terrain[x] === 4).length);
});

await scenario('a pact: offered in one group, answered in the other, in force from the next day', async () => {
  const before = w.tg.state.calls.length;
  assert.ok(data(await G[0].say(1004, '/pact')).includes(`dp:${C[1].code}`));
  assert.equal(toast((await G[0].press(1004, `of:${C[1].code}`)).calls), flat('not_commander'));
  assert.equal(toast((await G[0].press(1001, `of:${C[1].code}`)).calls), flat('offer_ok'));
  assert.equal(toast((await G[1].press(2000, `of:${C[0].code}`)).calls), flat('offer_no', { max: '۳' }));
  await sendMail();
  const mail = callsOf(w.tg.state.calls.slice(before), 'sendMessage').filter((c) => Number(c.params.chat_id) === G[1].id && /پیشنهاد می‌دهد/.test(c.params.text));
  assert.equal(mail.length, 1);
  const accept = mail[0].params.reply_markup.inline_keyboard[0][0].callback_data;
  assert.equal(toast((await G[1].press(2001, accept)).calls), flat('not_commander'));
  assert.equal(toast((await G[2].press(3000, accept)).calls), flat('expired')); // somebody else's offer
  assert.equal(toast((await G[1].press(2000, accept)).calls), flat('pact_signed'));
  assert.equal(toast((await G[1].press(2000, accept)).calls), flat('expired'));
  const day = dayOf(w.nowSec());
  assert.ok((await G[0].say(1000, '/move')).calls.length);
  assert.match(toast((await G[0].press(1000, `a:${day}:${border}`)).calls), /حمله به/); // not in force yet
  await db.run(sql`DELETE FROM r_moves`);
  await nextDay();
  assert.equal(toast((await G[0].press(1000, `a:${day + 1}:${border}`)).calls), flat('mv_bad').replace(/\u200F/g, ''));
  assert.match(lastScreen((await G[0].say(1000, '/realm')).calls).text, /پیمان با .*۳ روز/);
});

await scenario('at most three pacts, also when four are accepted together', async () => {
  const day = dayOf(w.nowSec());
  for (const k of [3, 4, 5, 6]) await db.run(sql`INSERT INTO r_pacts (world_id, a, b, asked_by, to_day) VALUES (1, ${C[2].id}, ${C[k].id}, ${C[k].id}, ${day + 2})`);
  const ids = (await db.all(sql`SELECT id FROM r_pacts WHERE a = ${C[2].id}`)).map((r) => r.id);
  await Promise.all(ids.map((id) => G[2].press(3000, `ac:${id}`)));
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_pacts WHERE a = ${C[2].id} AND status = 'signed'`), 3);
});

await scenario('betrayal: a commander\'s order, secret until the night, then everyone knows', async () => {
  const g = G[0];
  const day = dayOf(w.nowSec());
  assert.equal(toast((await g.press(1004, `bk:${C[1].code}`)).calls), flat('not_commander'));
  assert.match(lastScreen((await g.press(1001, `bt:${C[1].code}`)).calls).text, /خیانت کنید/);
  await g.press(1001, `bk:${C[1].code}`);
  await g.press(1001, `bk:${C[1].code}`);
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_orders WHERE kind = 'betray'`), 1);
  for (const u of [1000, 1001, 1002, 1003, 1004]) assert.match(toast((await g.press(u, `a:${day}:${border}`)).calls), /حمله به/);
  assert.ok(!/خیانت|پیمان‌شکن/.test(JSON.stringify(screens((await G[1].say(2000, '/realm')).calls)))); // the victim sees nothing
  await nextDay();
  const world = await loadWorld(1);
  assert.equal(world.state.owner[border], C[0].slot);
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_pacts WHERE status = 'broken'`), 1);
  assert.match(lastScreen((await g.say(1000, '/realm')).calls).text, /پیمان‌شکن تا ۷ روز/);
  const from = w.tg.state.calls.length;
  await tick();
  const papers = callsOf(w.tg.state.calls.slice(from), 'sendMessage').filter((c) => /روزنامهٔ جنگ/.test(c.params.text));
  assert.equal(papers.length, 12);
  assert.ok(papers.every((c) => /خنجر زد/.test(c.params.text)));
  assert.match(lastScreen((await G[7].say(8000, '/top')).calls).text, /🗡/);
});

await scenario('letters: ready-made only, one a day for the receiver, an offer takes a joke\'s place, mute stops them', async () => {
  assert.equal(toast((await G[0].press(1001, `sy:2:${C[1].code}`)).calls), flat('say_ok'));
  assert.equal(toast((await G[0].press(1001, `sy:4:${C[1].code}`)).calls), flat('expired'));
  await sendMail();
  assert.equal(toast((await G[0].press(1001, `sy:1:${C[1].code}`)).calls), flat('say_limit'));
  await db.run(sql`UPDATE r_countries SET mute = 1 WHERE id = ${C[8].id}`);
  assert.equal(toast((await G[0].press(1001, `sy:1:${C[8].code}`)).calls), flat('say_limit'));
  await db.run(sql`INSERT INTO r_outbox (country_id, day, slot, kind, world_id) VALUES (${C[9].id}, ${dayOf(w.nowSec())}, 2, 'remind', 1)`);
  assert.equal(toast((await G[0].press(1001, `of:${C[9].code}`)).calls), flat('offer_ok'));
  assert.equal((await db.get(sql`SELECT kind FROM r_outbox WHERE country_id = ${C[9].id} AND slot = 2 AND day = ${dayOf(w.nowSec())}`)).kind, 'offer');
  assert.ok((await n(sql`SELECT max(k) AS c FROM (SELECT count(*) AS k FROM r_outbox GROUP BY country_id, day)`)) <= 2);
});

await scenario('reports reach the owner, who can rename or block; a blocked country loses its land after 48 hours', async () => {
  const from = w.tg.state.calls.length;
  await G[0].press(1003, `rp:${C[4].code}`);
  await G[0].press(1003, `rp:${C[4].code}`);
  const msgs = callsOf(w.tg.state.calls.slice(from), 'sendMessage').filter((c) => Number(c.params.chat_id) === owner);
  assert.equal(msgs.length, 1);
  assert.ok(!JSON.stringify(msgs[0].params).includes('1003'), 'who reported is not told');
  const o = w.user(owner);
  await o.press(`orn:${C[4].code}`);
  assert.notEqual((await G[4].country()).name, C[4].name);
  assert.equal(toast((await w.user(1003).press(`obl:${C[4].code}`)).calls), flat('expired'));
  await o.press(`obl:${C[4].code}`);
  assert.equal((await G[4].country()).status, 'blocked');
  await o.press(`obl:${C[4].code}`);
  assert.equal((await G[4].country()).status, 'live');
  await o.press(`obl:${C[4].code}`);
  await nextDay();
  assert.ok((await loadWorld(1)).state.owner.includes(C[4].slot));
  await nextDay();
  await nextDay();
  assert.ok(!(await loadWorld(1)).state.owner.includes(C[4].slot));
  assert.equal((await G[4].country()).status, 'blocked');
});

await scenario('another country\'s page shows its name and land only', async () => {
  const out = await w.user(1000).send('/top');
  const code = data(out).find((d) => d.startsWith('dp:'));
  const s = lastScreen((await w.user(1000).press(code)).calls);
  assert.ok(!/-10\d\d|\b\d{4,}\b/.test(s.text + JSON.stringify(s.data).replace(/dp:|of:|rp:|sy:\d:/g, '').replace(/[a-z0-9]{10}/g, '')));
  const bad = w.tg.state.calls.filter((c) => !c.result.ok && /parse entities|not mocked/.test(c.result.description));
  assert.deepEqual(bad.map((c) => [c.method, c.params.text]), []);
});

await w.close();
finish();
