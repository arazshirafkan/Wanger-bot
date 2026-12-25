// Worlds in the database: reading a world's day, the queue of countries, and opening a new world.
// Every step is one statement and can be repeated: a world that was cut off while opening goes on from there.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { kvClaim, nowSec } from './core/store.js';
import { makeMap, packMap, unpackMap } from './hexmap.js';
import { addCountry, emptyState } from './night.js';
import { dayOf, EMBLEMS, GAME, OPEN_AT, OPEN_MIN, OPEN_WAIT_SEC, SPARE_SITES } from './rules.js';

const n = (v) => Number(v || 0);

/** A state as compact JSON: one character per cell for the owners and walls. */
export const packState = (s) => JSON.stringify({ ...s, owner: s.owner.map((o) => String.fromCharCode(49 + o)).join(''), fort: s.fort.join('') });
export function unpackState(text) {
  const s = JSON.parse(text);
  return { ...s, owner: Array.from(s.owner, (c) => c.charCodeAt(0) - 49), fort: Array.from(s.fort, Number) };
}

export const worldRow = (id) => db.get(sql`SELECT * FROM r_worlds WHERE id = ${id}`);

/** A world with its open day: { id, day, map, state, start, ended, night } or null. night = last night's { input, events }. */
export async function loadWorld(id) {
  const r = await db.get(sql`SELECT w.*, n.state, n.input, n.events FROM r_worlds w JOIN r_nights n ON n.world_id = w.id AND n.day = w.day WHERE w.id = ${id}`);
  if (!r) return null;
  return {
    id: n(r.id),
    day: n(r.day),
    start: n(r.start_day),
    status: r.status,
    map: unpackMap(GAME, r.map),
    state: unpackState(r.state),
    night: r.events ? { events: JSON.parse(r.events), input: JSON.parse(r.input) } : null,
  };
}

/** The countries of a world by slot: names, emblems, codes. Late joiners without a slot are left out. */
export async function countriesOf(worldId) {
  const rows = await db.all(sql`SELECT id, code, name, color, emblem, slot, lang, status, chat_id, mute, away_since FROM r_countries WHERE world_id = ${worldId} AND slot IS NOT NULL ORDER BY slot LIMIT 60`);
  const out = [];
  for (const r of rows) out[n(r.slot)] = { ...r, id: n(r.id), slot: n(r.slot) };
  return out;
}

export const sizeOf = (members) => Math.round(Math.log2(Math.max(2, n(members))) * 10);

/** How many countries wait for a world. */
export async function queueLength() {
  return n((await db.get(sql`SELECT count(*) AS c FROM r_countries WHERE status = 'queue' AND away_since IS NULL AND world_id IS NULL`)).c);
}

/** Puts a waiting country into a live world that still takes late joiners, the one with groups of the nearest size. True if it found one. */
export async function joinLive(country, now = nowSec()) {
  const size = sizeOf(country.members);
  const r = await db.run(sql`
    UPDATE r_countries SET world_id = (
      SELECT w.id FROM r_worlds w
      WHERE w.status = 'live' AND w.start_day >= ${dayOf(now) - GAME.lateJoinDay + 1}
        AND (SELECT count(*) FROM r_countries c WHERE c.world_id = w.id) < ${GAME.sites}
      ORDER BY abs(w.size - ${size}), w.id LIMIT 1)
    WHERE id = ${country.id} AND status = 'queue' AND away_since IS NULL AND world_id IS NULL
      AND EXISTS (SELECT 1 FROM r_worlds w WHERE w.status = 'live' AND w.start_day >= ${dayOf(now) - GAME.lateJoinDay + 1}
        AND (SELECT count(*) FROM r_countries c WHERE c.world_id = w.id) < ${GAME.sites})
    RETURNING world_id`);
  return r.rowsAffected > 0;
}

/** Opens a world when enough countries wait. Gives the id of the world that opened, or null. */
export async function openWorlds(now = nowSec()) {
  let world = await db.get(sql`SELECT * FROM r_worlds WHERE status = 'forming' ORDER BY id LIMIT 1`);
  if (!world) {
    const q = await db.get(sql`SELECT count(*) AS c, min(queued_at) AS first FROM r_countries WHERE status = 'queue' AND away_since IS NULL AND world_id IS NULL`);
    if (n(q.c) < OPEN_AT && !(n(q.c) >= OPEN_MIN && n(q.first) <= now - OPEN_WAIT_SEC)) {
      if (n(q.c) && n(q.c) < OPEN_MIN && n(q.first) <= now - OPEN_WAIT_SEC) { // too few for a world of their own, left over from a season: a young world takes them
        for (const k of await db.all(sql`SELECT id, members FROM r_countries WHERE status = 'queue' AND away_since IS NULL AND world_id IS NULL AND queued_at <= ${now - OPEN_WAIT_SEC} ORDER BY queued_at LIMIT 5`)) await joinLive({ ...k, id: n(k.id) }, now);
      }
      return null;
    }
  }
  if (!(await kvClaim('open_world', 40))) return null;
  if (!world) {
    const day = dayOf(now);
    const seed = Math.floor(Math.random() * 1e9);
    const map = packMap(makeMap(GAME, seed));
    // one forming world at a time: the NOT EXISTS makes a second opener do nothing
    await db.run(sql`INSERT INTO r_worlds (seed, map, status, start_day, day, sealed_day, created_at)
      SELECT ${seed}, ${map}, 'forming', ${day}, ${day}, ${day - 1}, ${now} WHERE NOT EXISTS (SELECT 1 FROM r_worlds WHERE status = 'forming')`);
    world = await db.get(sql`SELECT * FROM r_worlds WHERE status = 'forming' ORDER BY id LIMIT 1`);
  }
  const id = n(world.id);
  if (!(await db.get(sql`SELECT 1 AS x FROM r_nights WHERE world_id = ${id} LIMIT 1`))) {
    // the longest-waiting country and those nearest to its size
    const first = await db.get(sql`SELECT members FROM r_countries WHERE status = 'queue' AND away_since IS NULL AND (world_id IS NULL OR world_id = ${id}) ORDER BY queued_at, id LIMIT 1`);
    await db.run(sql`UPDATE r_countries SET world_id = ${id} WHERE id IN (
      SELECT id FROM r_countries WHERE status = 'queue' AND away_since IS NULL AND world_id IS NULL
      ORDER BY max(members, ${n(first && first.members)}) * 1.0 / max(1, min(members, ${n(first && first.members)})), queued_at, id LIMIT ${GAME.sites - SPARE_SITES})
      AND NOT EXISTS (SELECT 1 FROM r_countries WHERE world_id = ${id})`);
    const rows = await db.all(sql`SELECT id, members FROM r_countries WHERE world_id = ${id} ORDER BY members DESC, id LIMIT ${GAME.sites}`);
    const map = unpackMap(GAME, world.map);
    const state = emptyState(map);
    const spare = Math.min(SPARE_SITES, GAME.sites - rows.length);
    // sites go from the middle outwards: the biggest groups next to the spare middle, the small ones on the rim
    rows.forEach((r, i) => addCountry(GAME, map, state, { id: n(r.id), site: spare + i }));
    await db.run(sql`INSERT OR IGNORE INTO r_nights (world_id, day, state, at) VALUES (${id}, ${n(world.day)}, ${packState(state)}, ${now})`);
  }
  await settle(id, n(world.day));
  await db.run(sql`UPDATE r_worlds SET status = 'live', size = COALESCE((SELECT CAST(avg(members) AS INTEGER) FROM r_countries WHERE world_id = ${id}), 0) WHERE id = ${id} AND status = 'forming'`);
  const mid = await db.get(sql`SELECT size FROM r_worlds WHERE id = ${id}`);
  await db.run(sql`UPDATE r_worlds SET size = ${sizeOf(mid.size)} WHERE id = ${id}`);
  await db.run(sql`INSERT OR IGNORE INTO r_outbox (country_id, day, slot, kind, world_id)
    SELECT c.id, ${n(world.day)}, 1 + EXISTS (SELECT 1 FROM r_outbox o WHERE o.country_id = c.id AND o.day = ${n(world.day)} AND o.slot = 1), 'open', ${id}
    FROM r_countries c WHERE c.world_id = ${id} AND (c.mute = 0 OR (c.mute = 1 AND NOT EXISTS (SELECT 1 FROM r_outbox o WHERE o.country_id = c.id AND o.day = ${n(world.day)})))`); // a season may have ended the same night
  return id;
}

/** Makes the countries' rows agree with the stored state: slot, live, and an emblem nobody else in the world has. Repeatable. */
export async function settle(worldId, day) {
  const row = await db.get(sql`SELECT state FROM r_nights WHERE world_id = ${worldId} AND day = ${day}`);
  const state = unpackState(row.state);
  const known = await db.all(sql`SELECT id, slot, emblem, status FROM r_countries WHERE world_id = ${worldId} ORDER BY id LIMIT 60`);
  const byId = new Map(known.map((r) => [n(r.id), r]));
  const used = new Set(known.filter((r) => r.slot !== null).map((r) => n(r.emblem)));
  for (const [slot, c] of state.countries.entries()) {
    const r = byId.get(c.id);
    if (c.gone || !r || r.slot !== null) continue;
    let emblem = n(r.emblem);
    while (used.has(emblem)) emblem = (emblem + 1) % EMBLEMS.length;
    used.add(emblem);
    await db.run(sql`UPDATE r_countries SET slot = ${slot}, emblem = ${emblem}, status = CASE WHEN status = 'queue' THEN 'live' ELSE status END WHERE id = ${c.id} AND slot IS NULL`);
  }
}
