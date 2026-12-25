// Keepsakes: suggested in a reply -> the writer agrees (and says what kind it is) -> the group votes -> the
// owner approves -> the bag -> another group's shelf -> a postcard home. Nothing before "approved" is ever
// shown outside its own group, and a frozen (reported) one is shown nowhere until the owner decides.
import { db, gedit, getGroup, gsend, n, nowSec, sql, t, votes } from './base.js';
import { BAG_SIZE, CARDS_PER_WEEK, DAY, FREEZE_AFTER_CLEARED, HOUR, PROPOSALS } from './config.js';
import { dir } from './core/i18n.js';
import { esc, num } from './core/text.js';
import { isDay } from './queue.js';
import { guestOf, vkeyOf } from './travelers.js';
import { voice } from './voices.js';

export const KINDS = 6; // k0 sentence, k1 proverb, k2 recipe, k3 joke, k4 advice, k5 local word

export function rowI(r) {
  if (!r) return null;
  return {
    id: n(r.id), vkey: r.vkey, lang: r.lang, gid: n(r.gid), authorId: n(r.author_id), kind: r.kind, text: r.text, status: r.status, was: r.was, cleared: n(r.cleared) === 1,
    messageId: r.message_id ? n(r.message_id) : null, createdAt: n(r.created_at), opens0: n(r.opens0), told: n(r.told),
  };
}
export const getItem = async (id) => rowI(await db.get(sql`SELECT * FROM tv_items WHERE id = ${id}`));
export const quote = (lang, text) => dir(lang, `❝ ${esc(text)} ❞`);

// ---------- in the group that gives it ----------

/** A new suggestion: its id, or 'one' (this person already has one here) or 'full'. */
export async function propose(T, authorId, text) {
  const vkey = vkeyOf(T);
  try {
    const r = await db.run(sql`INSERT INTO tv_items (vkey, lang, gid, author_id, text, status, created_at)
      SELECT ${vkey}, ${T.lang}, ${T.gid}, ${authorId}, ${text}, 'draft', ${nowSec()}
      WHERE (SELECT count(*) FROM tv_items WHERE vkey = ${vkey}) < ${PROPOSALS} RETURNING id`);
    return r.rows.length ? n(r.rows[0].id) : 'full';
  } catch (err) {
    if (/unique/i.test(String((err && (err.message || err.description)) || err))) return 'one';
    throw err;
  }
}
export const setItemMsg = (id, messageId) => db.run(sql`UPDATE tv_items SET message_id = ${messageId} WHERE id = ${id}`);

export async function agree(id, userId, kind) {
  const r = await db.run(sql`UPDATE tv_items SET status = 'ballot', kind = ${`k${kind}`} WHERE id = ${id} AND author_id = ${userId} AND status = 'draft'`);
  return r.rowsAffected > 0;
}
export async function dropDraft(id, userId) {
  const r = await db.run(sql`DELETE FROM tv_items WHERE id = ${id} AND author_id = ${userId} AND status IN ('draft', 'ballot')`);
  return r.rowsAffected > 0;
}
export const ballotText = (it) => `${t(it.lang, `btn_${it.kind}`)}\n${quote(it.lang, it.text)}`;

/** The vote is over: the winner goes to the owner's review, the others are deleted. Safe to repeat. */
export async function closeBallot(c, T, g) {
  const rows = (await db.all(sql`SELECT * FROM tv_items WHERE vkey = ${vkeyOf(T)} AND status IN ('draft', 'ballot') ORDER BY id LIMIT 20`)).map(rowI);
  let best = null;
  let most = 0;
  for (const it of rows) {
    if (it.status !== 'ballot') continue;
    const v = await votes(`it:${it.id}`);
    if (v > most) {
      best = it;
      most = v;
    }
  }
  if (best) {
    const r = await db.run(sql`UPDATE tv_items SET status = 'pending' WHERE id = ${best.id} AND status = 'ballot'`);
    if (r.rowsAffected > 0) await gedit(c, g, best.messageId, 'item_won', `${ballotText(best)}\n\n<i>${t(T.lang, 'item_won')}</i>`);
  }
  await db.run(sql`DELETE FROM tv_items WHERE vkey = ${vkeyOf(T)} AND status IN ('draft', 'ballot')`);
}

// ---------- the bag ----------

/** Approved keepsakes get into the bag while the traveler is on the road, up to BAG_SIZE. */
export async function pack(T) {
  for (let i = 0; i < BAG_SIZE; i += 1) {
    const r = await db.run(sql`UPDATE tv_items SET status = 'bag', opens0 = ${T.opens} WHERE status = 'approved'
      AND id = (SELECT id FROM tv_items WHERE lang = ${T.lang} AND status = 'approved' ORDER BY approved_at, id LIMIT 1)
      AND (SELECT count(*) FROM tv_items WHERE lang = ${T.lang} AND status = 'bag') < ${BAG_SIZE}`);
    if (!r.rowsAffected) return;
  }
}
export const bag = async (lang) => (await db.all(sql`SELECT * FROM tv_items WHERE lang = ${lang} AND status = 'bag' ORDER BY id LIMIT ${BAG_SIZE + 5}`)).map(rowI);

/** Homes it was in, the first one included, before the door that is open now. */
export const homesOf = (it, T) => Math.max(1, T.opens - it.opens0);
export const daysOf = (it) => Math.max(1, Math.round((nowSec() - it.createdAt) / DAY));

/** For a story: only when another one is left for the gift; the one told least. Never the group's own. */
export async function taleItem(T) {
  const rows = (await bag(T.lang)).filter((it) => it.gid !== T.gid);
  if (rows.length < 2) return null;
  rows.sort((a, b) => a.told - b.told || a.id - b.id);
  return rows[0];
}

/** The gift: not the group's own, not the one just told, a kind its shelf has least of, then the oldest. */
export async function giftItem(T, toldId) {
  const rows = (await bag(T.lang)).filter((it) => it.gid !== T.gid);
  if (!rows.length) return null;
  const have = {};
  for (const r of await db.all(sql`SELECT i.kind AS kind, count(*) AS c FROM tv_shelf s JOIN tv_items i ON i.id = s.item_id WHERE s.gid = ${T.gid} GROUP BY i.kind LIMIT 10`)) have[r.kind] = n(r.c);
  rows.sort((a, b) => (a.id === toldId ? 1 : 0) - (b.id === toldId ? 1 : 0) || n(have[a.kind]) - n(have[b.kind]) || a.id - b.id);
  return rows[0];
}

/** bag -> this group's shelf. False when it left the bag this moment (taken back, reported). */
export async function shelve(T, it) {
  const r = await db.run(sql`UPDATE tv_items SET status = 'shelf' WHERE id = ${it.id} AND status = 'bag'`);
  if (!r.rowsAffected) return false;
  await db.run(sql`INSERT OR IGNORE INTO tv_shelf (vkey, gid, item_id, homes, at) VALUES (${vkeyOf(T)}, ${T.gid}, ${it.id}, ${homesOf(it, T)}, ${nowSec()})`);
  return true;
}
export const shelveRoad = (T, road) => db.run(sql`INSERT OR IGNORE INTO tv_shelf (vkey, gid, road, at) VALUES (${vkeyOf(T)}, ${T.gid}, ${road}, ${nowSec()})`);
/** Telegram refused the message: the gift goes back into the bag. */
export async function unshelve(T, it) {
  await db.run(sql`DELETE FROM tv_shelf WHERE vkey = ${vkeyOf(T)}`);
  if (it) await db.run(sql`UPDATE tv_items SET status = 'bag' WHERE id = ${it.id} AND status = 'shelf'`);
}
export async function shelved(c, T, g, it, messageId) {
  await db.run(sql`UPDATE tv_shelf SET message_id = ${messageId} WHERE vkey = ${vkeyOf(T)}`);
  if (!it) return;
  if (!(await getItem(it.id))) {
    await gedit(c, g, messageId, 'taken_note', t(T.lang, 'taken_note')); // taken back while it was being sent
    return;
  }
  await db.run(sql`INSERT OR IGNORE INTO tv_cards (item_id, gid, homes, due_at, created_at) VALUES (${it.id}, ${it.gid}, ${homesOf(it, T)}, ${nowSec() + HOUR}, ${nowSec()})`);
}

export async function shelfRows(gid, limit = 20) {
  return db.all(sql`SELECT s.road AS road, s.homes AS homes, i.text AS text, i.status AS status, i.kind AS kind FROM tv_shelf s LEFT JOIN tv_items i ON i.id = s.item_id WHERE s.gid = ${gid} ORDER BY s.id DESC LIMIT ${limit}`);
}

// ---------- postcards ----------

/** Sends one due postcard to the group a keepsake came from: at most CARDS_PER_WEEK, in the daytime, not during a visit. */
export async function sendCard(c) {
  const now = nowSec();
  const r = await db.get(sql`SELECT * FROM tv_cards WHERE status = 'new' AND due_at <= ${now} ORDER BY due_at LIMIT 1`);
  if (!r) return false;
  const id = n(r.item_id);
  const [g, it] = [await getGroup(n(r.gid)), await getItem(id)];
  const drop = () => db.run(sql`UPDATE tv_cards SET status = 'dropped' WHERE item_id = ${id} AND status = 'new'`);
  const later = (sec) => db.run(sql`UPDATE tv_cards SET due_at = ${now + sec} WHERE item_id = ${id} AND status = 'new'`);
  if (!g || !g.active || !g.cards || g.lamp === 'wipe' || !it || it.status !== 'shelf' || now - n(r.created_at) > 14 * DAY) {
    await drop();
    return true;
  }
  const week = n((await db.get(sql`SELECT count(*) AS c FROM tv_cards WHERE gid = ${g.gid} AND sent_at > ${now - 7 * DAY}`)).c);
  if (week >= CARDS_PER_WEEK) await later(DAY);
  else if (!isDay(now, g.offsetMin) || (await guestOf(g.gid))) await later(3 * HOUR);
  else {
    const claimed = await db.run(sql`UPDATE tv_cards SET status = 'sent', sent_at = ${now} WHERE item_id = ${id} AND status = 'new'`);
    if (!claimed.rowsAffected) return true;
    const text = t(it.lang, 'card', { q: quote(it.lang, it.text), n: num(it.lang, n(r.homes)), name: voice(it.lang).name });
    const sent = await gsend(c, g, 'card', text, [[{ text: t(g.lang, 'btn_cards_off'), callback_data: 'g:cardoff' }]]);
    if (sent.kind === 'retry') await db.run(sql`UPDATE tv_cards SET status = 'new', sent_at = 0, due_at = ${now + sent.after} WHERE item_id = ${id}`);
  }
  return true;
}

// ---------- taking back, reports, review ----------

/** Deletes a keepsake everywhere the bot can: the database, and its own gift messages (edited). */
export async function erase(c, it) {
  await db.run(sql`DELETE FROM tv_items WHERE id = ${it.id}`);
  for (const s of await db.all(sql`SELECT * FROM tv_shelf WHERE item_id = ${it.id} LIMIT 5`)) {
    const g = await getGroup(n(s.gid));
    if (g && s.message_id) await gedit(c, g, n(s.message_id), 'taken_note', t(g.lang, 'taken_note'));
  }
  await db.run(sql`DELETE FROM tv_shelf WHERE item_id = ${it.id}`);
  await db.run(sql`DELETE FROM tv_cards WHERE item_id = ${it.id}`);
  await db.run(sql`UPDATE tv_visits SET tale_ai = NULL WHERE tale_item = ${it.id} AND ended_at = 0`);
  const g = await getGroup(it.gid);
  if (g && it.messageId) await gedit(c, g, it.messageId, 'taken_note', t(g.lang, 'taken_note'));
}

/** The first report freezes it (after the owner kept it once: the third). True when it is frozen now. */
export async function report(id, count) {
  const it = await getItem(id);
  if (!it || !['bag', 'shelf'].includes(it.status)) return false;
  if (it.cleared && count < FREEZE_AFTER_CLEARED) return false;
  const r = await db.run(sql`UPDATE tv_items SET was = status, status = 'frozen' WHERE id = ${id} AND status IN ('bag', 'shelf')`);
  return r.rowsAffected > 0;
}

export const nextReview = async () => rowI(await db.get(sql`SELECT * FROM tv_items WHERE status IN ('frozen', 'pending') ORDER BY status, id LIMIT 1`));
export async function reviewCounts() {
  const out = { pending: 0, frozen: 0 };
  for (const r of await db.all(sql`SELECT status, count(*) AS c FROM tv_items WHERE status IN ('pending', 'frozen') GROUP BY status LIMIT 2`)) out[r.status] = n(r.c);
  return out;
}
export async function approve(id) {
  const now = nowSec();
  await db.run(sql`UPDATE tv_items SET status = 'approved', approved_at = ${now} WHERE id = ${id} AND status = 'pending'`);
  await db.run(sql`UPDATE tv_items SET status = COALESCE(was, 'shelf'), was = NULL, cleared = 1 WHERE id = ${id} AND status = 'frozen'`);
  await db.run(sql`DELETE FROM tv_votes WHERE k = ${`rp:${id}`}`);
}
export const isBlocked = async (userId) => !!(await db.get(sql`SELECT id FROM tv_blocks WHERE id = ${`u:${userId}`}`));
export const block = (userId) => db.run(sql`INSERT OR IGNORE INTO tv_blocks (id, at) VALUES (${`u:${userId}`}, ${nowSec()})`);

export const mine = async (userId) => (await db.all(sql`SELECT * FROM tv_items WHERE author_id = ${userId} AND status <> 'draft' ORDER BY id DESC LIMIT 10`)).map(rowI);

export async function diary(lang) {
  const count = async (s) => n((await db.get(sql`SELECT count(*) AS c FROM tv_items WHERE lang = ${lang} AND status = ${s}`)).c);
  const last = await db.get(sql`SELECT i.text AS text FROM tv_shelf s JOIN tv_items i ON i.id = s.item_id WHERE i.lang = ${lang} AND i.status = 'shelf' ORDER BY s.id DESC LIMIT 1`);
  const shut = n((await db.get(sql`SELECT count(*) AS c FROM tv_visits WHERE lang = ${lang} AND outcome = 'noshow'`)).c);
  return { bag: await count('bag'), given: await count('shelf'), shut, last: last ? last.text : null };
}
