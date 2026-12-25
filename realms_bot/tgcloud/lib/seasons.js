// The end of a season: cups and badges are given, every group gets its result, the countries go back to the queue
// and the map is over. Runs inside a night (lib/clock.js) and may be cut off after any statement: what is given
// comes from the stored last day only, everything is written once by its key, and the countries are let go last.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { cellCounts, scoreOf } from './night.js';
import { GAME } from './rules.js';
import * as V from './views.js';
import { countriesOf } from './worlds.js';

const n = (v) => Number(v || 0);
export const TITLES = ['champion', 'second', 'third', 'light', 'middle', 'heavy', 'defender', 'loyal', 'traitor'];

/** Who gets what: { rank: [[slot, score]], titles: [[title, slot, value]] }. Pure. */
export function results(state) {
  const cells = cellCounts(state);
  const rank = state.countries.map((c, s) => [s, scoreOf(GAME, c)]).filter(([s]) => !state.countries[s].gone)
    .sort((a, b) => b[1] - a[1] || cells[b[0]] - cells[a[0]] || a[0] - b[0]);
  const titles = [];
  const give = (title, row) => { if (row) titles.push([title, row[0], Math.round(row[1] * 100)]); };
  ['champion', 'second', 'third'].forEach((t, i) => give(t, rank[i]));
  if (rank.length >= 6) { // three weight classes of equal size, by how many people moved a day
    const weight = ([s]) => state.countries[s].people / Math.max(1, state.countries[s].days);
    const third = Math.ceil(rank.length / 3);
    const light = [...rank].sort((a, b) => weight(a) - weight(b) || a[0] - b[0]);
    ['light', 'middle', 'heavy'].forEach((t, i) => give(t, light.slice(i * third, (i + 1) * third).sort((a, b) => rank.indexOf(a) - rank.indexOf(b))[0]));
  }
  const most = (title, of) => {
    const best = rank.map(([s]) => [s, of(state.countries[s])]).sort((a, b) => b[1] - a[1])[0]; // equal: the better rank
    if (best && best[1] > 0) titles.push([title, best[0], best[1]]);
  };
  most('defender', (c) => c.held);
  most('loyal', (c) => (c.betrayed ? 0 : c.peace));
  most('traitor', (c) => c.betrayed);
  return { rank, titles };
}

/** Ends a world whose last day is stored as `day`. Repeatable. `cut(step)` true = stop there (tests). */
export async function endSeason(id, day, state, now, cut = () => false) {
  const all = await countriesOf(id);
  const { rank, titles } = results(state);
  if (all.some(Boolean)) { // after a cut that came later than this they are gone, and all of this is done
    for (const [title, slot, value] of titles) {
      if (all[slot]) await db.run(sql`INSERT OR IGNORE INTO r_trophies (world_id, title, country_id, value, at) VALUES (${id}, ${title}, ${all[slot].id}, ${value}, ${now})`);
    }
    if (cut(6)) return false;
    const winner = rank.length ? V.title(all[rank[0][0]]) : '—';
    for (const [i, [slot, score]] of rank.entries()) {
      const k = all[slot];
      if (!k || k.status !== 'live' || k.away_since !== null || n(k.mute) >= 2) continue;
      const data = { rank: i + 1, all: rank.length, score: Math.round(score * 10) / 10, winner, titles: titles.filter((x) => x[1] === slot).map((x) => x[0]), again: state.countries[slot].people > 0 };
      await db.run(sql`INSERT OR IGNORE INTO r_outbox (country_id, day, slot, kind, world_id, data) VALUES (${k.id}, ${day}, 1, 'final', ${id}, ${JSON.stringify(data)})`);
    }
    if (cut(7)) return false;
    // a country where nobody ever played doesn't take a place in the next world until somebody presses a button there
    for (const [slot, c] of state.countries.entries()) {
      if (!c.people && all[slot]) await db.run(sql`UPDATE r_countries SET status = 'founding', world_id = NULL, slot = NULL WHERE id = ${all[slot].id} AND world_id = ${id} AND status = 'live'`);
    }
    await db.run(sql`UPDATE r_countries SET status = CASE WHEN status IN ('blocked', 'gone') THEN status ELSE 'queue' END, queued_at = ${now}, world_id = NULL, slot = NULL WHERE world_id = ${id}`);
    if (cut(8)) return false;
  }
  await db.run(sql`UPDATE r_worlds SET status = 'ended', day = ${day}, sealed_day = ${day}, lease_until = 0 WHERE id = ${id} AND status = 'live'`);
  return true;
}

/** A country's cups as one line of icons, "" without any. */
export async function cups(c, countryId) {
  const rows = await db.all(sql`SELECT title, count(*) AS k FROM r_trophies WHERE country_id = ${countryId} GROUP BY title LIMIT 20`);
  const got = new Map(rows.map((r) => [r.title, n(r.k)]));
  return TITLES.filter((t) => got.has(t)).map((t) => `${c.t(`title_${t}`)}${got.get(t) > 1 ? ` ×${c.num(got.get(t))}` : ''}`).join(' · ');
}
