// Seasons and the owner's tools end to end: the end of a season cut off anywhere, cups, the next world, stopping a
// world, taking it to another copy, blocking, and ten full worlds at once (phase 5).
import assert from 'node:assert/strict';
import { callsOf, createWorld, db, lastScreen, runner, sql, toast } from './world.mjs';

const clockMs = performance.now.bind(performance); // the kit takes web globals away
const w = await createWorld();
const { scenario, finish } = runner();
const { t } = await import('../tgcloud/lib/core/i18n.js');
const { resolveWorld, sendMail, tick } = await import('../tgcloud/lib/clock.js');
const { loadWorld, packState, unpackState } = await import('../tgcloud/lib/worlds.js');
const { exportWorld, freeze, importWorld, thaw } = await import('../tgcloud/lib/transfer.js');
const { results } = await import('../tgcloud/lib/seasons.js');
const { dayOf, endOf, GAME } = await import('../tgcloud/lib/rules.js');
const fa = (k, v) => t('fa', k, v);
const n = async (q) => Number((await db.get(q)).c);
const owner = w.config.OWNERS[0];
const today = () => dayOf(w.nowSec());
const toNight = () => w.advance(endOf(today()) - w.nowSec() + 1);
const edit = async (fn, id = 1) => { const world = await loadWorld(id); fn(world.state, world); await db.run(sql`UPDATE r_nights SET state = ${packState(world.state)} WHERE world_id = ${id} AND day = ${world.day}`); };

const G = await w.many(12);
await tick();
const C = await Promise.all(G.map((g) => g.country()));

await scenario('titles: score, three weight classes, defender, loyal, traitor; equal numbers go to the better rank', () => {
  const c = (over) => ({ hist: [1, 1, 1, 1, 1, 1, 1], people: 28, days: 28, held: 0, peace: 0, betrayed: 0, gone: false, ...over });
  const state = { owner: [], countries: [
    c({ hist: [9, 9, 9, 9, 9, 9, 9], people: 9000 }), c({ hist: [8, 8, 8, 8, 8, 8, 8], people: 900, betrayed: 2, peace: 20 }), c({ held: 3, people: 800 }), c({ held: 3, peace: 4, hist: [2, 2, 2, 2, 2, 2, 2] }), c({ people: 0, hist: [3] }), c({ people: 8000 }), c({ gone: true, held: 99, hist: [99, 99, 99, 99, 99, 99, 99] }),
  ] };
  const got = Object.fromEntries(results(state).titles.map(([k, s]) => [k, s]));
  assert.deepEqual(got, { champion: 0, second: 1, third: 3, light: 3, middle: 1, heavy: 0, defender: 3, loyal: 3, traitor: 1 });
  assert.deepEqual(results({ owner: [], countries: [] }).titles, []);
});

await scenario('stopping a world: no moves, no nights; starting it again loses no day of a pact, a shield or the season', async () => {
  const day = today();
  await db.run(sql`INSERT INTO r_pacts (world_id, a, b, asked_by, status, from_day, to_day) VALUES (1, ${C[0].id}, ${C[1].id}, ${C[0].id}, 'signed', ${day}, ${day + 2})`);
  const o = w.user(owner);
  const list = lastScreen((await o.send('/worlds')).calls);
  assert.ok(list.data.flat().includes('ofz:1'));
  assert.equal(toast((await w.user(1001).press('ofz:1')).calls), fa('expired'));
  await o.press('ofz:1');
  const before = (await loadWorld(1)).state;
  assert.equal(toast((await G[0].press(1000, `w:${day}`)).calls), fa('frozen'));
  assert.equal(lastScreen((await G[0].say(1000, '/move')).calls).text, fa('frozen'));
  w.advance(5 * 86400);
  await tick();
  assert.equal((await loadWorld(1)).day, day);
  await o.press('ofz:1');
  const world = await loadWorld(1);
  assert.equal(world.day, day + 5);
  assert.equal(world.start, day + 5 - before.day);
  assert.deepEqual(world.state, before);
  assert.equal(await n(sql`SELECT to_day AS c FROM r_pacts WHERE a = ${C[0].id}`), day + 7);
  assert.match(toast((await G[0].press(1000, `w:${day + 5}`)).calls), /کار/);
  assert.equal(await thaw(1), false);
});

await scenario('a second start after a cut does not move the pacts twice', async () => {
  const day = today();
  assert.equal(await freeze(1), true);
  toNight();
  toNight();
  // the first try is cut off right before the world itself changes
  const real = db.run;
  db.run = async (q) => { if (/UPDATE r_worlds SET status = 'live'/.test(JSON.stringify(q))) throw new Error('cut'); return real.call(db, q); };
  await assert.rejects(thaw(1), /cut/);
  db.run = real;
  assert.equal(await thaw(1), true);
  assert.equal(await n(sql`SELECT to_day AS c FROM r_pacts WHERE a = ${C[0].id}`), day + 4);
  assert.equal(await n(sql`SELECT count(*) AS c FROM core_kv WHERE key LIKE 'thaw:%'`), 0);
});

await scenario('a world is not stopped in the middle of a night', async () => {
  toNight();
  assert.equal(await freeze(1), false);
  assert.equal(await resolveWorld(1, w.nowSec(), 3), 'cut');
  assert.equal(await freeze(1), false);
  w.advance(60);
  assert.equal(await resolveWorld(1), 'done');
});

await scenario('blocking a country whose land is gone and unblocking it puts it back at the start', async () => {
  const o = w.user(owner);
  assert.ok(lastScreen((await o.send(`/country ${C[11].name.slice(0, 6)}`)).calls).data.flat().some((d) => d.startsWith('obl:')));
  await o.press(`obl:${C[11].code}`);
  for (let i = 0; i < 3; i += 1) { toNight(); await resolveWorld(1); }
  await o.press(`obl:${C[11].code}`);
  const k = await G[11].country();
  assert.deepEqual([k.status, k.world_id, k.slot], ['founding', null, null]);
});

let file;
await scenario('the season ends once, whatever step it is cut off at', async () => {
  file = await exportWorld(1); // for the transfer below
  await edit((s) => {
    s.day = GAME.seasonDays - 1;
    s.countries.forEach((c, i) => { c.people = i === 9 ? 0 : 50; c.hist = Array(6).fill(3 + i); c.days = 27; });
    s.countries[2].held = 5;
    s.countries[3].betrayed = 1;
  });
  await db.run(sql`DELETE FROM r_outbox`);
  await db.run(sql`UPDATE r_countries SET mute = 2 WHERE id = ${C[1].id}`);
  toNight();
  for (const stop of [1, 2, 3, 4, 6, 7, 8]) {
    assert.equal(await resolveWorld(1, w.nowSec(), stop), 'cut', String(stop));
    w.advance(41); // the lease runs out
  }
  const all = await Promise.all([1, 2, 3].map(() => resolveWorld(1)));
  assert.ok(all.includes('done'));
  assert.equal((await db.get(sql`SELECT status FROM r_worlds WHERE id = 1`)).status, 'ended');
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_outbox WHERE kind = 'final'`), 10); // not the muted and the blocked one
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_outbox WHERE kind = 'paper'`), 0);
  assert.equal(await n(sql`SELECT count(*) AS c FROM (SELECT title FROM r_trophies GROUP BY title HAVING count(*) > 1)`), 0);
  const one = (title) => db.get(sql`SELECT country_id FROM r_trophies WHERE title = ${title}`).then((r) => r && Number(r.country_id));
  assert.equal(await one('defender'), C.find((k) => k.slot === 2).id);
  assert.equal(await one('traitor'), C.find((k) => k.slot === 3).id);
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_countries WHERE world_id = 1`), 0);
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_countries WHERE status = 'queue'`), 10);
  assert.equal((await db.get(sql`SELECT status FROM r_countries WHERE id = ${C.find((k) => k.slot === 9).id}`)).status, 'founding');
  const champion = await one('champion');
  const from = w.tg.state.calls.length;
  await sendMail();
  const sent = callsOf(w.tg.state.calls.slice(from), 'sendMessage');
  assert.equal(sent.length, 10);
  assert.ok(sent.every((c) => /فصل تمام شد/.test(c.params.text)));
  const win = sent.find((c) => Number(c.params.chat_id) === Number(C.find((k) => k.id === champion).chat_id));
  assert.match(win.params.text, /رتبهٔ ۱ از[\s\S]*👑 قهرمان/);
  await sendMail();
  assert.equal(callsOf(w.tg.state.calls.slice(from), 'sendMessage').length, 10);
});

await scenario('the next season: a clean map, the same names, the cups stay, the groups hear of it', async () => {
  const from = w.tg.state.calls.length;
  await G[9].press(10000, 'cit'); // the sleeping country wakes up: eleven wait
  await G[11].press(12000, 'cit');
  await tick();
  await tick();
  const world = await loadWorld(2);
  assert.equal(world.state.day, 0);
  assert.equal(world.state.countries.length, 12);
  assert.ok(world.state.countries.every((c) => c.held === 0 && c.hist.length === 0));
  const opened = callsOf(w.tg.state.calls.slice(from), 'sendMessage').filter((c) => /دنیای تازه.*باز شد/.test(c.params.text));
  assert.equal(opened.length, 11);
  assert.ok((await n(sql`SELECT max(k) AS c FROM (SELECT count(*) AS k FROM r_outbox GROUP BY country_id, day)`)) <= 2);
  assert.equal((await G[0].country()).name, C[0].name);
  const champ = await db.get(sql`SELECT k.chat_id FROM r_trophies x JOIN r_countries k ON k.id = x.country_id WHERE x.title = 'champion'`);
  const g = G.find((x) => x.id === Number(champ.chat_id));
  assert.match(lastScreen((await g.say(1000, '/realm')).calls).text, /👑 قهرمان/);
});

await scenario('two countries nobody waits with get into a young world after three days', async () => {
  const late = await w.many(1, { at: 30 });
  const k = await late[0].country();
  await db.run(sql`UPDATE r_countries SET world_id = NULL, slot = NULL, status = 'queue', queued_at = ${w.nowSec() - 3600} WHERE id = ${k.id}`);
  await tick();
  assert.equal((await late[0].country()).world_id, null);
  await db.run(sql`UPDATE r_countries SET queued_at = ${w.nowSec() - 4 * 86400} WHERE id = ${k.id}`);
  await tick();
  assert.equal(Number((await late[0].country()).world_id), 2);
});

await scenario('the file goes to the owner only; a broken one is refused', async () => {
  const docs = [];
  w.tg.on('sendDocument', (p) => { docs.push(p); return w.tg.ok({ message_id: 1 }); });
  await w.user(1001).press('obk:2');
  assert.equal(docs.length, 0);
  await w.user(owner).press('obk:2');
  assert.equal(docs.length, 1);
  assert.equal(Number(docs[0].chat_id), owner);
  assert.equal(JSON.parse(docs[0].document.text).world.id, 2);
  assert.ok(/^[\n -~]*$/.test(file));
  for (const bad of ['', '{}', 'null', '{"v":1}', file.replace('"v":1', '"v":2'), file.slice(0, -5)]) assert.ok((await importWorld(bad)).why, bad.slice(0, 20));
  const broken = JSON.parse(file);
  broken.night.state = broken.night.state.replace(/"owner":"[^"]*"/, '"owner":"0"');
  assert.equal((await importWorld(JSON.stringify(broken))).why, 'map');
  assert.match((await importWorld(file)).why, /ended/); // this world was here already
});

await scenario('another copy takes the world over: people, land, coins, pacts, cups; twice changes nothing; a cut goes on', async () => {
  const d = JSON.parse(file);
  // the other copy: an empty database with a few rows of its own, so that every id is different
  for (const q of ['r_worlds', 'r_nights', 'r_countries', 'r_citizens', 'r_moves', 'r_orders', 'r_pacts', 'r_commanders', 'r_outbox', 'r_trophies', 'r_reports']) await db.run(sql`DELETE FROM ${sql.raw(q)}`);
  const mine = w.group(-5000, { admin: 90000, members: [90001, 90002, 90003, 1004] });
  await mine.found('Here First');
  await G[2].member('member');
  d.trophies.push([7, 'champion', d.countries[0].id, 900, 123456]);
  d.commanders.push([d.countries[0].id, 1001]);
  d.pacts = [{ id: 1, a: d.countries[0].id, b: d.countries[1].id, by: d.countries[1].id, status: 'signed', from: 0, to: 2 }];
  const text = JSON.stringify(d);
  const real = db.run;
  let left = 9;
  db.run = async (q) => { left -= 1; if (left < 0) throw new Error('cut'); return real.call(db, q); };
  await assert.rejects(importWorld(text), /cut/);
  db.run = real;
  w.tg.on('getFileContent', () => w.tg.ok(Array.from(text.replace(/[\u007f-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`), (ch) => ch.charCodeAt(0))));
  const send = (id) => w.run('message', { message_id: 1, from: w.from(id), chat: { id, type: 'private' }, date: w.nowSec(), caption: '/import', document: { file_id: 'f', file_size: text.length } });
  assert.equal(lastScreen((await send(1001)).calls).text, fa('unknown_input'));
  assert.equal(lastScreen((await send(owner)).calls).text, fa('own_import_ok', { n: '۱', k: '۱۱' }).replace('۱ وارد', `${(await db.get(sql`SELECT id FROM r_worlds`)).id.toString().replace(/\d/g, (x) => '۰۱۲۳۴۵۶۷۸۹'[x])} وارد`));
  const got = { id: Number((await db.get(sql`SELECT id FROM r_worlds`)).id) };
  const world = await loadWorld(got.id);
  const was = unpackState(d.night.state);
  assert.deepEqual(world.state.owner, was.owner);
  assert.deepEqual(world.state.countries.map((c) => c.coins), was.countries.map((c) => c.coins));
  assert.equal(world.day, today());
  assert.equal(world.start + was.day, world.day);
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_citizens WHERE user_id < 90000`), 55);
  assert.equal(Number((await db.get(sql`SELECT country_id FROM r_citizens WHERE user_id = 1004`)).country_id), (await mine.country()).id, 'one country per person');
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_pacts WHERE world_id = ${got.id} AND to_day = ${world.day + 2}`), 1);
  assert.match((await importWorld(text)).why, /live/);
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_trophies`), 1);
  const g = await G[0].say(1000, '/realm');
  assert.match(lastScreen(g.calls).text, /👑 قهرمان/);
  await G[0].press(1000, `w:${world.day}`);
  toNight();
  assert.equal(await resolveWorld(got.id), 'done');
  assert.equal((await loadWorld(got.id)).state.countries[(await G[0].country()).slot].people, was.countries[C[0].slot].people + 1);
});

await scenario('ten full worlds, 200 moves in each country: every night once, every group one newspaper', async () => {
  const { emptyState, addCountry } = await import('../tgcloud/lib/night.js');
  const { makeMap, packMap } = await import('../tgcloud/lib/hexmap.js');
  const day = today();
  const { ok } = w.tg;
  w.tg.on('getChatMember', () => w.tg.err(400, 'Bad Request: CHAT_ADMIN_REQUIRED'));
  await db.run(sql`DELETE FROM r_outbox`);
  await db.run(sql`UPDATE r_worlds SET status = 'ended'`);
  const map = makeMap(GAME, 5);
  for (let i = 0; i < 10; i += 1) {
    const id = 100 + i;
    const state = emptyState(map);
    for (let s = 0; s < 40; s += 1) addCountry(GAME, map, state, { id: id * 100 + s, site: s });
    await db.run(sql`INSERT INTO r_worlds (id, seed, map, status, start_day, day, sealed_day, created_at) VALUES (${id}, ${id}, ${packMap(map)}, 'live', ${day}, ${day}, ${day - 1}, 1)`);
    await db.run(sql`INSERT INTO r_nights (world_id, day, state, at) VALUES (${id}, ${day}, ${packState(state)}, 1)`);
    await db.run(sql`WITH RECURSIVE k(s) AS (SELECT 0 UNION ALL SELECT s + 1 FROM k WHERE s < 39) INSERT INTO r_countries (id, chat_id, code, name, emblem, lang, status, world_id, slot, created_at)
      SELECT ${id * 100} + s, -(${id * 100} + s) - 1000000, 'c' || ${id} || '_' || s, 'N', s, 'en', 'live', ${id}, s, 1 FROM k`);
    for (let s = 0; s < 40; s += 1) {
      const cells = map.next[state.countries[s].capital].filter((x) => map.terrain[x] && state.owner[x] < 0);
      await db.run(sql`WITH RECURSIVE k(u) AS (SELECT 0 UNION ALL SELECT u + 1 FROM k WHERE u < 199) INSERT INTO r_moves (day, user_id, world_id, country_id, kind, cell)
        SELECT ${day}, ${(id * 100 + s) * 1000 + 5e8} + u, ${id}, ${id * 100 + s}, ${cells.length ? 'a' : 'w'}, ${cells[0] ?? null} FROM k`);
    }
  }
  w.tg.on('sendMessage', (p) => ok({ message_id: 5, chat: { id: p.chat_id } }));
  toNight();
  const from = w.tg.state.calls.length;
  const cpu = process.cpuUsage();
  const t0 = clockMs();
  assert.equal(await resolveWorld(100), 'done');
  const one = clockMs() - t0;
  let runs = 0;
  for (let left = 1; left; runs += 1) { const r = await tick(w.nowSec(), { wake: false }); left = r.left.nights + r.left.mail; assert.ok(runs < 60); }
  const used = process.cpuUsage(cpu).user / 1000;
  assert.equal(await n(sql`SELECT count(*) AS c FROM r_worlds WHERE id >= 100 AND day = ${day + 1}`), 10);
  const chats = callsOf(w.tg.state.calls.slice(from), 'sendMessage').map((c) => c.params.chat_id);
  assert.equal(chats.length, 400);
  assert.equal(new Set(chats).size, 400);
  const s = (await loadWorld(105)).state;
  assert.ok(s.countries.every((c) => c.people === 200));
  assert.ok(one < 1500, `one night took ${Math.round(one)} ms`);
  console.log(`    (stress: one night ${Math.round(one)} ms; ten nights and 400 newspapers in ${runs} runs, ${Math.round(used / runs)} ms of processor each)`);
});

await w.close();
finish();
