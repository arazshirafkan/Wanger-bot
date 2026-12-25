// "Tell me when it's found": the person's words wait here; the first live entry that has all of them sends one
// message and the request is gone. Each copy keeps its own people's requests.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { MAX_ALERTS } from './config.js';
import { getMany, list, nowSec } from './entries.js';
import { parseQuery } from './normalize.js';
import { searchVerdict } from './safety.js';
import { line } from './ui.js';
import { dir, pickLang, t } from './core/i18n.js';
import * as store from './core/store.js';
import { esc, num, short } from './core/text.js';
import { btn, send } from './core/tg.js';

const PER_RUN = 20;

/** The longest word leads: it is the least common one, so few requests have to be compared. */
export async function add(c, text) {
  const q = parseQuery(text).map((w) => w.stem);
  if (!q.length || searchVerdict(text)) return 'alert_bad';
  const have = await db.get(sql`SELECT count(*) AS c FROM (SELECT 1 FROM alerts WHERE user_id = ${c.userId} LIMIT ${MAX_ALERTS})`);
  if (Number(have.c) >= MAX_ALERTS) return 'alert_full';
  const word = [...q].sort((a, b) => b.length - a.length)[0];
  await db.run(sql`INSERT OR IGNORE INTO alerts (user_id, q, word, at) VALUES (${c.userId}, ${q.join(' ')}, ${word}, ${nowSec()})`);
  return 'alert_on';
}

/** Entries that have just become live: tells the people waiting for them. A 403 only drops the request. */
export async function notify(c, ids) {
  let left = PER_RUN;
  for (const e of await getMany(ids.slice(0, 60))) {
    if (left <= 0) break;
    const words = e.terms ? JSON.parse(e.terms).slice(5) : [];
    if (!words.length) continue;
    const rows = await db.all(sql`SELECT user_id, q FROM alerts WHERE word IN (${list(words)}) ORDER BY at LIMIT 200`);
    for (const a of rows.filter((x) => String(x.q).split(' ').every((w) => words.includes(w))).slice(0, left)) {
      left -= 1;
      const taken = await db.run(sql`DELETE FROM alerts WHERE user_id = ${a.user_id} AND q = ${a.q}`);
      if (!taken.rowsAffected) continue; // another update is telling this person
      const saved = await store.userLang(Number(a.user_id));
      const lang = pickLang(saved.lang, saved.tgLang);
      const as = { lang, t: (k, v) => t(lang, k, v), num: (v) => num(lang, v), esc, short };
      await send(c, 'alert', dir(lang, `${t(lang, 'alert_found', { q: esc(a.q) })}\n\n${line(as, e)}`), [[btn(t(lang, 'btn_open'), `e:${e.id}`)]], Number(a.user_id));
    }
  }
}
