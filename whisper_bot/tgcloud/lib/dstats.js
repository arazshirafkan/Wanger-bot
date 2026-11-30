// Per-day counters for the owner's dashboard (table daily_stats, the Mini App's stats page through the
// ownerStats endpoint). lib/store.js bump() adds to today's row for the keys listed here, so every
// place that already counts something counts it per day too; active users are counted by touchUser
// on a person's first update of the day.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { localDay } from './util.js';

export const DAY_KEYS = ['n_users', 'n_dau', 'n_anon', 'n_whispers', 'n_confessions', 'n_rchats', 'n_qbq', 'n_joins', 'n_stars'];

/** +n to today's (Tehran) count of `key`. Never throws: a counter must not break what it counts. */
export async function dayBump(key, n = 1) {
  if (!DAY_KEYS.includes(key) || !(n > 0)) return;
  try {
    await db.run(sql`
      INSERT INTO daily_stats (day, key, n) VALUES (${localDay()}, ${key}, ${n})
      ON CONFLICT(day, key) DO UPDATE SET n = n + excluded.n`);
  } catch (err) {
    console.warn(`daily counter ${key} failed: ${err && err.message}`);
  }
}

/** { [key]: [n per day] } for the `days` days up to today, oldest first, and the day labels. */
export async function series(days) {
  const now = Math.floor(Date.now() / 1000);
  const list = [];
  for (let i = days - 1; i >= 0; i -= 1) list.push(localDay(now - i * 86400));
  const rows = await db.all(sql`
    SELECT day, key, n FROM daily_stats WHERE day >= ${list[0]} AND day <= ${list[list.length - 1]} ORDER BY day LIMIT 2000`);
  const out = {};
  for (const k of DAY_KEYS) out[k] = list.map(() => 0);
  for (const r of rows) {
    const i = list.indexOf(String(r.day));
    if (i >= 0 && out[r.key]) out[r.key][i] = Number(r.n) || 0;
  }
  return { days: list, series: out };
}
