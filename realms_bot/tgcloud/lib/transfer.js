// Stopping a world, starting it again, and taking it to another copy of the bot (the three copies have separate
// databases): export gives everything about one world as JSON, import writes it. The file holds user ids, so it is
// only ever sent to the owner. Every step can be repeated: sending the same file again goes on where it stopped.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { nowSec } from './core/store.js';
import { unpackMap } from './hexmap.js';
import { dayOf, GAME } from './rules.js';
import { packState, unpackState, worldRow } from './worlds.js';

const n = (v) => Number(v || 0);
const VERSION = 1;

/** Stops a world's clock. Not while a night is being worked out. */
export async function freeze(id) {
  const r = await db.run(sql`UPDATE r_worlds SET status = 'frozen' WHERE id = ${id} AND status = 'live' AND sealed_day < day AND day = ${dayOf(nowSec())}`);
  return r.rowsAffected > 0;
}

/** Pacts still in force or offered on the world's open day, their days counted from it. */
const pactsFrom = async (id, day) => (await db.all(sql`SELECT * FROM r_pacts WHERE world_id = ${id} AND to_day > ${day} AND status IN ('asked', 'signed') ORDER BY id LIMIT 400`))
  .map((p) => ({ id: n(p.id), a: n(p.a), b: n(p.b), by: n(p.asked_by), status: p.status, from: Math.max(0, n(p.from_day) - day), to: n(p.to_day) - day }));

/** Starts it again, on today: the days in between never happened, for shields, pacts and the season too. */
export async function thaw(id) {
  const w = await worldRow(id);
  if (!w || w.status !== 'frozen') return false;
  const day = n(w.day);
  const today = dayOf(nowSec());
  if (today > day) {
    // the plan is stored once, before anything changes, so a second try can't shift a pact twice
    const key = `thaw:${id}:${day}`;
    await db.run(sql`INSERT OR IGNORE INTO core_kv (key, value) VALUES (${key}, ${JSON.stringify(await pactsFrom(id, day))})`);
    const plan = JSON.parse((await db.get(sql`SELECT value FROM core_kv WHERE key = ${key}`)).value);
    for (const p of plan) await db.run(sql`UPDATE r_pacts SET from_day = ${p.status === 'signed' ? today + p.from : 0}, to_day = ${today + p.to} WHERE id = ${p.id}`);
    await db.run(sql`INSERT OR IGNORE INTO r_nights (world_id, day, state, input, events, at) SELECT world_id, ${today}, state, input, events, ${nowSec()} FROM r_nights WHERE world_id = ${id} AND day = ${day}`);
  }
  const r = await db.run(sql`UPDATE r_worlds SET status = 'live', day = ${today}, sealed_day = ${today - 1}, start_day = start_day + ${today - day}, lease_until = 0
    WHERE id = ${id} AND status = 'frozen' AND day = ${day}`);
  if (today > day) await db.run(sql`DELETE FROM core_kv WHERE key = ${`thaw:${id}:${day}`}`);
  return r.rowsAffected > 0;
}

/** Everything about a world as text (ASCII only, so its bytes are its characters). Null if there is no such world. */
export async function exportWorld(id) {
  const w = await worldRow(id);
  if (!w || !['live', 'frozen'].includes(w.status)) return null;
  const row = await db.get(sql`SELECT state, input, events FROM r_nights WHERE world_id = ${id} AND day = ${n(w.day)}`);
  const countries = await db.all(sql`SELECT * FROM r_countries WHERE world_id = ${id} ORDER BY id LIMIT 80`);
  const citizens = [];
  for (let last = 0; ;) {
    const page = await db.all(sql`SELECT z.user_id, z.country_id, z.active_from, z.switched_day, z.remind FROM r_citizens z JOIN r_countries c ON c.id = z.country_id
      WHERE c.world_id = ${id} AND z.user_id > ${last} ORDER BY z.user_id LIMIT 5000`);
    for (const z of page) citizens.push([n(z.user_id), n(z.country_id), n(z.active_from), z.switched_day === null ? null : n(z.switched_day), n(z.remind)]);
    if (page.length < 5000) break;
    last = n(page.at(-1).user_id);
  }
  const data = {
    v: VERSION,
    world: { id: n(w.id), seed: n(w.seed), map: w.map, size: n(w.size), created: n(w.created_at), status: w.status, start: n(w.start_day), day: n(w.day) },
    night: { state: row.state, input: row.input, events: row.events },
    countries: countries.map((k) => ({
      id: n(k.id), chat: n(k.chat_id), code: k.code, name: k.name, color: n(k.color), emblem: n(k.emblem), lang: k.lang, status: k.status, members: n(k.members), slot: k.slot === null ? null : n(k.slot), founder: k.founder === null ? null : n(k.founder), queued: k.queued_at === null ? null : n(k.queued_at), mute: n(k.mute), created: n(k.created_at),
    })),
    citizens,
    commanders: (await db.all(sql`SELECT m.country_id, m.user_id FROM r_commanders m JOIN r_countries c ON c.id = m.country_id WHERE c.world_id = ${id} LIMIT 400`)).map((m) => [n(m.country_id), n(m.user_id)]),
    pacts: await pactsFrom(id, n(w.day)),
    trophies: (await db.all(sql`SELECT t.* FROM r_trophies t JOIN r_countries c ON c.id = t.country_id WHERE c.world_id = ${id} ORDER BY t.id LIMIT 4000`)).map((t) => [n(t.world_id), t.title, n(t.country_id), n(t.value), n(t.at)]),
  };
  return JSON.stringify(data).replace(/[\u007f-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function check(text) {
  let d;
  try { d = JSON.parse(text); } catch { return { why: 'JSON' }; }
  if (!d || d.v !== VERSION || !d.world || !d.night || !['countries', 'citizens', 'commanders', 'pacts', 'trophies'].every((k) => Array.isArray(d[k]))) return { why: 'format' };
  try {
    const state = unpackState(d.night.state);
    const map = unpackMap(GAME, d.world.map);
    if (state.owner.length !== map.cells.length || state.fort.length !== map.cells.length) return { why: 'map' };
    return { d, state };
  } catch { return { why: 'map' }; }
}

const rowsOf = (list) => list.reduce((a, b) => (a ? sql`${a}, ${b}` : b), null);

/** Brings a world in from another copy. Gives { id, countries } or { why }. */
export async function importWorld(text) {
  const { d, state, why } = check(text);
  if (why) return { why };
  const now = nowSec();
  const today = dayOf(now);
  const same = sql`seed = ${d.world.seed} AND created_at = ${d.world.created}`;
  await db.run(sql`INSERT INTO r_worlds (seed, map, size, status, start_day, day, sealed_day, created_at)
    SELECT ${d.world.seed}, ${d.world.map}, ${d.world.size}, 'importing', ${today - state.day}, ${today}, ${today - 1}, ${d.world.created} WHERE NOT EXISTS (SELECT 1 FROM r_worlds WHERE ${same})`);
  const w = await db.get(sql`SELECT * FROM r_worlds WHERE ${same}`);
  if (w.status !== 'importing') return { why: `#${n(w.id)} (${w.status})` };
  const id = n(w.id);
  const day = n(w.day);

  // countries: a group that already plays here (or is blocked here) keeps what it has; its land in this world goes free
  const ids = new Map();
  for (const k of d.countries) {
    await db.run(sql`INSERT INTO r_countries (chat_id, code, name, color, emblem, lang, status, members, world_id, slot, founder, queued_at, mute, created_at)
      VALUES (${k.chat}, ${k.code}, ${k.name}, ${k.color}, ${k.emblem}, ${k.lang}, ${k.status}, ${k.members}, ${id}, ${k.slot}, ${k.founder}, ${k.queued}, ${k.mute}, ${k.created})
      ON CONFLICT(chat_id) DO UPDATE SET name = excluded.name, color = excluded.color, emblem = excluded.emblem, lang = excluded.lang, status = excluded.status, members = excluded.members,
        world_id = excluded.world_id, slot = excluded.slot, founder = excluded.founder, queued_at = excluded.queued_at, mute = excluded.mute, away_since = NULL
      WHERE (r_countries.world_id IS NULL AND r_countries.status <> 'blocked') OR r_countries.world_id = ${id}`);
    const got = await db.get(sql`SELECT id FROM r_countries WHERE chat_id = ${k.chat} AND world_id = ${id}`);
    if (got) ids.set(k.id, n(got.id));
  }
  // citizens: someone who is already a citizen here stays that; waiting days are counted from today again
  const people = d.citizens.filter((z) => ids.has(z[1]));
  for (let i = 0; i < people.length; i += 300) {
    const rows = rowsOf(people.slice(i, i + 300).map(([user, country, from, switched, remind]) => sql`(${user}, ${ids.get(country)}, ${day + Math.max(0, from - d.world.day)}, ${switched === null ? null : day - Math.max(0, d.world.day - switched)}, ${remind}, ${now})`));
    await db.run(sql`INSERT INTO r_citizens (user_id, country_id, active_from, switched_day, remind, joined_at) VALUES ${rows} ON CONFLICT(user_id) DO NOTHING`);
  }
  for (const [country, user] of d.commanders) {
    if (ids.has(country)) await db.run(sql`INSERT OR IGNORE INTO r_commanders (country_id, user_id) VALUES (${ids.get(country)}, ${user})`);
  }
  for (const [world, title, country, value, at] of d.trophies) {
    if (!ids.has(country)) continue;
    const from = world < 0 ? world : -(d.world.seed * 1000 + world); // another database's world: a number no world here has
    await db.run(sql`INSERT OR IGNORE INTO r_trophies (world_id, title, country_id, value, at) SELECT ${from}, ${title}, ${ids.get(country)}, ${value}, ${at}
      WHERE NOT EXISTS (SELECT 1 FROM r_trophies WHERE country_id = ${ids.get(country)} AND title = ${title} AND at = ${at})`);
  }
  for (const p of d.pacts) {
    if (!ids.has(p.a) || !ids.has(p.b)) continue;
    const [x, y] = [ids.get(p.a), ids.get(p.b)];
    const [a, b] = [Math.min(x, y), Math.max(x, y)];
    await db.run(sql`INSERT INTO r_pacts (world_id, a, b, asked_by, status, from_day, to_day) SELECT ${id}, ${a}, ${b}, ${ids.get(p.by)}, ${p.status}, ${p.status === 'signed' ? day + p.from : 0}, ${day + p.to}
      WHERE NOT EXISTS (SELECT 1 FROM r_pacts WHERE world_id = ${id} AND a = ${a} AND b = ${b} AND status = ${p.status})`);
  }
  state.countries.forEach((c, slot) => { c.id = ids.get(c.id) || -1 - slot; });
  await db.run(sql`INSERT OR IGNORE INTO r_nights (world_id, day, state, input, events, at) VALUES (${id}, ${day}, ${packState(state)}, ${d.night.input}, ${d.night.events}, ${now})`);
  await db.run(sql`UPDATE r_worlds SET status = 'live' WHERE id = ${id} AND status = 'importing'`);
  return { id, countries: ids.size };
}
