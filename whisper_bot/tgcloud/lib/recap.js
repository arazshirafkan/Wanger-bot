// The numbers of the weekly recap (lib/weekly.js, and the Mini App's "wk" card in lib/card.js): the
// past seven days for one person. Every query is on that person's rows and index-backed.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { catLabel } from './anon.js';
import { num, t } from './i18n.js';
import { localDay, nowSec } from './util.js';

const WEEK = 7 * 86400;

/** { msgs, cat, reaction, views, whispers } for the seven days before `now`. */
export async function recapOf(user, now = nowSec()) {
  const since = now - WEEK;
  const one = async (q) => Number(((await db.get(q)) || {}).n || 0);
  const msgs = await one(sql`SELECT count(*) AS n FROM anon_msgs WHERE to_id = ${user.id} AND folder < 2 AND created_at >= ${since}`);
  const cat = msgs ? await db.get(sql`
    SELECT cat, count(*) AS n FROM anon_msgs WHERE to_id = ${user.id} AND folder < 2 AND created_at >= ${since}
    GROUP BY cat ORDER BY n DESC LIMIT 1`) : null;
  const reaction = await db.get(sql`
    SELECT reaction, count(*) AS n FROM anon_msgs WHERE from_id = ${user.id} AND created_at >= ${since} AND reaction IS NOT NULL
    GROUP BY reaction ORDER BY n DESC LIMIT 1`);
  const views = await one(sql`SELECT count(*) AS n FROM link_visits WHERE owner_id = ${user.id} AND day > ${Number(localDay(since))}`);
  const whispers = await one(sql`SELECT count(*) AS n FROM whispers WHERE sender_id = ${user.id} AND created_at >= ${since}`);
  return {
    msgs, cat: cat ? cat.cat : null, reaction: reaction ? reaction.reaction : null, views, whispers,
  };
}

export const isQuiet = (r) => !r.msgs && !r.views && !r.whispers;

/** The recap's lines in `lang` (plain text: the card draws them; the chat escapes nothing but numbers). */
export function recapLines(lang, r) {
  const lines = [t(lang, 'wr.msgs', { n: num(lang, r.msgs) }) + (r.cat ? ` · ${catLabel(lang, r.cat)}` : '')];
  if (r.reaction) lines.push(t(lang, 'wr.reaction', { r: r.reaction }));
  lines.push(t(lang, 'wr.views', { n: num(lang, r.views) }));
  lines.push(t(lang, 'wr.whispers', { n: num(lang, r.whispers) }));
  return lines;
}
