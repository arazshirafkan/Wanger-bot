// Today's moves: what a citizen may choose, and storing the choice. The one statement that stores a move also
// checks that its day still takes moves, so a move can never slip into a night that is being worked out.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { WATER } from './hexmap.js';
import { attackProblem, cellCounts, defenceOf, pactKey, standing } from './night.js';
import { dayOf, GAME, MAX_TARGETS } from './rules.js';
import { unpackState } from './worlds.js';

const n = (v) => Number(v || 0);

/** Country ids to slots of a world's state (a country that left and came back has a new slot). */
export function slotsOf(state) {
  const m = new Map();
  state.countries.forEach((c, slot) => { if (!c.gone) m.set(c.id, slot); });
  return m;
}

/** Pacts in force on the world's open day: [{ id, a, b (country ids), to }], and a Set of slot keys. */
export async function pactsOn(world, day = world.day) {
  const rows = await db.all(sql`SELECT id, a, b, to_day FROM r_pacts WHERE world_id = ${world.id} AND to_day > ${day} AND from_day <= ${day} AND status = 'signed' LIMIT 200`);
  const slot = slotsOf(world.state);
  const list = rows.map((p) => ({ id: n(p.id), a: slot.get(n(p.a)), b: slot.get(n(p.b)), to: n(p.to_day) })).filter((p) => p.a !== undefined && p.b !== undefined);
  return { list, keys: new Set(list.map((p) => pactKey(p.a, p.b))) };
}

/** A country's orders for the open day: { targets: [cells], builds: [cells], betray: Set of "from>to" slots }. */
export async function ordersOf(world, slot) {
  const rows = await db.all(sql`SELECT kind, value, target FROM r_orders WHERE world_id = ${world.id} AND day = ${world.day} AND country_id = ${world.state.countries[slot].id} ORDER BY id LIMIT 60`);
  const slots = slotsOf(world.state);
  return {
    targets: rows.filter((o) => o.kind === 'target').map((o) => n(o.value)).slice(0, MAX_TARGETS),
    builds: rows.filter((o) => o.kind === 'build').map((o) => n(o.value)),
    betray: new Set(rows.filter((o) => o.kind === 'betray').map((o) => `${slot}>${slots.get(n(o.target))}`)),
  };
}

/** What a citizen of `slot` can choose today, the best ideas first: { attack, defend, scout } (cells), and the orders. */
export async function choices(world, slot) {
  const [pacts, orders] = await Promise.all([pactsOn(world), ordersOf(world, slot)]);
  const { map, state } = world;
  const counts = cellCounts(state);
  const attack = [];
  const defend = [];
  const scout = [];
  const cost = (x) => { const d = standing(GAME, map, state, x, counts); return d.soft + d.walls - (map.terrain[x] === 4 ? 400 : 0); };
  state.owner.forEach((o, x) => {
    if (map.terrain[x] === WATER) return;
    if (o === slot) {
      if (x !== state.countries[slot].capital) defend.push([map.next[x].filter((y) => state.owner[y] >= 0 && state.owner[y] !== slot).length, x]);
      return;
    }
    if (!map.next[x].some((y) => state.owner[y] === slot)) return;
    if (!attackProblem(GAME, map, state, slot, x, pacts.keys, orders.betray)) attack.push([orders.targets.includes(x) ? -1e6 + orders.targets.indexOf(x) : cost(x), x]);
    if (o >= 0) scout.push(x);
  });
  return {
    attack: attack.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((e) => e[1]),
    defend: defend.sort((a, b) => b[0] - a[0] || a[1] - b[1]).map((e) => e[1]),
    scout,
    pacts,
    ...orders,
  };
}

export const myMove = (userId, day) => db.get(sql`SELECT kind, cell FROM r_moves WHERE day = ${day} AND user_id = ${userId}`);
export const movedToday = async (countryId, day) => n((await db.get(sql`SELECT count(*) AS c FROM r_moves WHERE day = ${day} AND country_id = ${countryId}
  AND world_id = (SELECT world_id FROM r_countries WHERE id = ${countryId})`)).c);

/**
 * Stores a move. Gives 'ok', 'over' (that day takes no more moves), 'not_citizen', { wait: days }, 'spied'
 * (scouting is final: its answer is already known) or 'bad' (a cell that can't be chosen).
 */
export async function setMove({ userId, world, slot, countryId, day, kind, cell = null, now }) {
  if (day !== world.day || day !== dayOf(now)) return 'over';
  const z = await db.get(sql`SELECT country_id, active_from FROM r_citizens WHERE user_id = ${userId}`);
  if (!z || n(z.country_id) !== countryId) return 'not_citizen';
  if (n(z.active_from) > day) return { wait: n(z.active_from) - day };
  if (kind !== 'w') {
    const can = await choices(world, slot);
    if (!{ a: can.attack, d: can.defend, s: can.scout }[kind].includes(cell)) return 'bad';
  }
  const r = await db.run(sql`
    INSERT INTO r_moves (day, user_id, world_id, country_id, kind, cell)
    SELECT ${day}, ${userId}, w.id, ${countryId}, ${kind}, ${cell} FROM r_worlds w
    WHERE w.id = ${world.id} AND w.status = 'live' AND w.day = ${day} AND w.sealed_day < ${day}
      AND EXISTS (SELECT 1 FROM r_citizens z WHERE z.user_id = ${userId} AND z.country_id = ${countryId} AND z.active_from <= ${day})
    ON CONFLICT(day, user_id) DO UPDATE SET kind = excluded.kind, cell = excluded.cell, world_id = excluded.world_id, country_id = excluded.country_id
    WHERE r_moves.kind <> 's'`);
  if (r.rowsAffected) return 'ok';
  const mine = await myMove(userId, day);
  return mine && mine.kind === 's' ? 'spied' : 'over';
}

/** What scouting a cell tells: { walls, defence } of last night. */
export async function spy(world, x) {
  const walls = world.state.fort[x];
  const prev = await db.get(sql`SELECT state FROM r_nights WHERE world_id = ${world.id} AND day = ${world.day - 1}`);
  const before = prev && world.night ? unpackState(prev.state) : world.state;
  return { walls, defence: Math.round(defenceOf(GAME, world.map, before, world.night && world.night.input, x) / 100) };
}
