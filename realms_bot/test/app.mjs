// The Mini App's endpoints end to end: who may open it, what it is told, moves and orders (phase 4).
import assert from 'node:assert/strict';
import { createWorld, db, lastScreen, runner, sql } from './world.mjs';

const w = await createWorld();
const { scenario, finish } = runner();
const { LANGS } = await import('../tgcloud/lib/core/i18n.js');
const { tick, resolveWorld } = await import('../tgcloud/lib/clock.js');
const { loadWorld, packState } = await import('../tgcloud/lib/worlds.js');
const { dayOf, endOf } = await import('../tgcloud/lib/rules.js');
const worldEp = (await import('../tgcloud/endpoints/world.js')).default;
const actEp = (await import('../tgcloud/endpoints/act.js')).default;
const as = (id, lang = 'fa') => ({ initData: { user: { id, first_name: `U${id}`, language_code: lang } } });
const code = async (p) => { try { await p; return 'ok'; } catch (e) { return (e.parameters && e.parameters.code) || e.message; } };

const G = await w.many(12);
await tick();
const C = await Promise.all(G.map((g) => g.country()));
const edit = async (fn) => { const world = await loadWorld(1); fn(world.state, world); await db.run(sql`UPDATE r_nights SET state = ${packState(world.state)} WHERE world_id = 1 AND day = ${world.day}`); };
await edit((s) => { for (const k of s.countries) Object.assign(k, { shieldTo: 0, newTo: 0, coins: 70 }); });

await scenario('only a citizen gets in, and the country is theirs whatever the browser says', async () => {
  assert.equal(await code(worldEp({}, {})), 'NO_USER');
  assert.equal(await code(worldEp({ country: C[0].id }, as(77))), 'NO_COUNTRY');
  const p = await worldEp({ country: C[3].id, chat_id: G[3].id }, as(1002));
  assert.equal(p.me.slot, C[0].slot);
  assert.equal(p.owner.length, p.terrain.length);
  assert.equal(p.names.length, p.terrain.length);
  assert.equal(p.countries.length, 12);
  assert.equal(p.rtl, true);
});

await scenario('someone who left the group is refused once Telegram is asked again', async () => {
  G[5].g.members.set(6003, 'left');
  await db.run(sql`UPDATE r_citizens SET checked_at = 0 WHERE user_id = 6003`);
  assert.equal(await code(worldEp({}, as(6003))), 'NOT_MEMBER');
  assert.equal(await code(actEp({ kind: 'w', day: dayOf(w.nowSec()) }, as(6003))), 'NOT_MEMBER');
});

await scenario('a hidden thing never leaves the server: others\' moves, walls, coins, ids', async () => {
  const day = dayOf(w.nowSec());
  await edit((s) => { s.fort[s.countries[C[1].slot].capital] = 2; s.countries[C[1].slot].coins = 98765; });
  const other = await worldEp({}, as(2001));
  await actEp({ kind: 'a', day, cell: other.can.a[0] }, as(2001));
  const before = JSON.stringify(await worldEp({}, as(1001)));
  await actEp({ kind: 'a', day, cell: other.can.a[1] }, as(2002));
  assert.equal(JSON.stringify(await worldEp({}, as(1001))).replace(/"left":\d+/, ''), before.replace(/"left":\d+/, ''));
  assert.ok(!before.includes('98765'));
  const p = JSON.parse(before);
  assert.ok(p.walls.every(([x]) => p.owner.charCodeAt(x) - 49 === p.me.slot));
  assert.ok(p.defence.every(([x]) => p.owner.charCodeAt(x) - 49 === p.me.slot));
  for (const g of G) assert.ok(!before.includes(String(g.id)));
  for (const k of C) assert.ok(!before.includes(k.code));
  assert.deepEqual(Object.keys(p.countries[0]).sort(), ['capital', 'cells', 'color', 'emblem', 'name', 'shield', 'traitor']);
});

await scenario('a move by touch is the same move as in the chat', async () => {
  const day = dayOf(w.nowSec());
  const p = await worldEp({}, as(1001));
  const r = await actEp({ kind: 'a', day, cell: p.can.a[0] }, as(1001));
  assert.match(r.said, /حمله به/);
  assert.equal(r.move.cell, p.can.a[0]);
  assert.equal(r.me.moved, 1);
  assert.match(lastScreen((await w.user(1001).send('/move')).calls).text, /حمله به/);
  await actEp({ kind: 'w', day }, as(1001));
  assert.equal(Number((await db.get(sql`SELECT count(*) AS c FROM r_moves WHERE user_id = 1001`)).c), 1);
  const far = p.owner.split('').findIndex((_, x) => !p.can.a.includes(x) && !p.can.d.includes(x));
  for (const cell of [far, -1, 1e9, 'x', null, { a: 1 }]) assert.equal((await actEp({ kind: 'a', day, cell }, as(1001))).move.kind, 'w', String(cell));
  assert.equal((await actEp({ kind: 'a', day: day - 1, cell: p.can.a[0] }, as(1001))).move.kind, 'w');
  assert.equal(await code(actEp({ kind: 'coins', day }, as(1001))), 'BAD_ACTION');
  assert.equal(await code(actEp(null, as(1001))), 'BAD_ACTION');
});

await scenario('targets and walls: only a commander', async () => {
  const day = dayOf(w.nowSec());
  const p = await worldEp({}, as(1001));
  await edit((s, world) => { s.owner[world.map.next[s.countries[C[0].slot].capital].find((x) => world.map.terrain[x] && s.owner[x] < 0) ?? p.can.a[0]] = C[0].slot; });
  assert.equal((await actEp({ kind: 'target', day, cell: p.can.a[0] }, as(1003))).targets.length, 0);
  await db.run(sql`INSERT INTO r_commanders (country_id, user_id) VALUES (${C[0].id}, 1001)`);
  const now = await worldEp({}, as(1001));
  assert.equal(now.me.boss, true);
  assert.deepEqual((await actEp({ kind: 'target', day, cell: now.can.a[0] }, as(1001))).targets, [now.can.a[0]]);
  assert.deepEqual((await actEp({ kind: 'target', day, cell: now.can.a[0] }, as(1001))).targets, []);
  const mine = now.can.d.find((x) => x !== now.countries[now.me.slot].capital);
  assert.deepEqual((await actEp({ kind: 'wall', day, cell: mine }, as(1001))).builds, [mine]);
  assert.deepEqual((await actEp({ kind: 'wall', day, cell: mine }, as(1001))).builds, []);
  assert.deepEqual((await actEp({ kind: 'wall', day, cell: now.can.a[0] }, as(1001))).builds, []); // not ours
});

await scenario('after the day\'s end the page works out the night itself and gets last night to replay', async () => {
  const day = dayOf(w.nowSec());
  const p = await worldEp({}, as(1001));
  for (const u of [1000, 1001, 1002, 1003, 1004]) await actEp({ kind: 'a', day, cell: p.can.a[0] }, as(u));
  w.advance(endOf(day) - w.nowSec() + 1);
  const late = await actEp({ kind: 'a', day, cell: p.can.a[0] }, as(1001));
  assert.equal(late.day, day + 1);
  const q = await worldEp({}, as(1001));
  assert.equal(q.before, p.owner);
  assert.equal(q.owner.charCodeAt(p.can.a[0]) - 49, q.me.slot);
  assert.equal(await resolveWorld(1), 'done');
});

await scenario('every language: texts without HTML, and the page stays small', async () => {
  for (const l of LANGS) {
    const p = await worldEp({}, as(1004, l));
    assert.ok(!/[<>]|undefined/.test(Object.values(p.text).join('')), l);
    assert.ok(Object.entries(p.text).every(([k, v]) => v && v !== k), l);
    assert.ok(JSON.stringify(p).length < 30000, String(JSON.stringify(p).length));
  }
});

await scenario('the button: by address in private, by link in groups, and only when BotFather has the app', async () => {
  const find = (out) => JSON.stringify(out.calls.map((c) => c.params.reply_markup)).match(/https:\/\/(?:app\d+\.tgcloud\.ai\/|t\.me\/[^"]*(?:startapp=map|start=map))/g);
  assert.match(find(await w.user(1001).send('/map'))[0], /^https:\/\/app\d+\.tgcloud\.ai\/$/);
  assert.match(find(await G[0].say(1001, '/map'))[0], /\?start=map$/);
  const { ok } = w.tg;
  w.tg.on('getMe', () => ok({ id: 1, is_bot: true, username: 'core_test_bot', has_main_web_app: true }));
  w.advance(3700);
  const out = await G[0].say(1001, '/map');
  assert.match(find(out)[0], /\?startapp=map$/);
  assert.ok(!JSON.stringify(out.calls).includes('"web_app":'), 'web_app buttons fail in groups');
  assert.ok(find(await w.user(1001).send('/start map')));
});

await w.close();
finish();
