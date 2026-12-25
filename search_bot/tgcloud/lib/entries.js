// The directory's rows: reading, saving, changing an entry's state, and what follows a change (its place in the
// index, the people waiting for it). Only copy 1 changes entries; the other copies apply what sync.js brings.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { CATS } from './categories.js';
import { MEDIUM_MAX, POPULAR_MIN, READY_PER_CAT, READY_TOTAL, RECHECK_SEC, SMALL_MAX } from './config.js';
import { indexEntry, unindex } from './engine.js';
import * as store from './core/store.js';

export const nowSec = store.nowSec;
export const day = () => Math.floor((nowSec() + 12600) / 86400); // days in Tehran (UTC+3:30)
/** The current 7 days; search totals and their salt never outlive it. */
export const period = () => Math.floor(day() / 7);
const n = (v) => Number(v || 0);

export const list = (values) => values.reduce((a, v) => (a ? sql`${a}, ${v}` : sql`${v}`), null);
const COLS = sql.raw('id, chat_id, ukey, username, invite, kind, cat, lang, title, about, keywords, members, size, verified, status, note, flags, r, terms, good, bad, reports, fails, checked_at, created_at, rev');

function toEntry(x) {
  return x && {
    id: n(x.id), chatId: x.chat_id === null ? null : n(x.chat_id), username: x.username, invite: x.invite, kind: n(x.kind), cat: n(x.cat), lang: x.lang, title: x.title,
    about: x.about, keywords: x.keywords, members: x.members === null ? null : n(x.members), size: n(x.size), verified: n(x.verified), status: x.status, note: x.note,
    flags: x.flags, r: n(x.r), terms: x.terms, good: n(x.good), bad: n(x.bad), reports: n(x.reports), fails: n(x.fails), checkedAt: n(x.checked_at), createdAt: n(x.created_at), rev: n(x.rev),
  };
}
export const rowsToEntries = (rows) => rows.map(toEntry);

export const getEntry = async (id) => toEntry(await db.get(sql`SELECT ${COLS} FROM entries WHERE id = ${Number(id) || 0}`));
export async function getLive(id) {
  const e = await getEntry(id);
  return e && e.status === 'live' ? e : null;
}
/** Live entries in the order of ids. */
export async function getMany(ids) {
  if (!ids.length) return [];
  const map = new Map((await db.all(sql`SELECT ${COLS} FROM entries WHERE id IN (${list(ids)}) AND status = 'live'`)).map((x) => [n(x.id), toEntry(x)]));
  return ids.map((id) => map.get(id)).filter(Boolean);
}
/** The entry of a chat: by its numeric id, else by username (for a bot whose id isn't known). */
export async function findChat(chatId, username) {
  if (chatId) {
    const x = await db.get(sql`SELECT ${COLS} FROM entries WHERE chat_id = ${chatId}`);
    if (x) return toEntry(x);
  }
  if (!username) return null;
  return toEntry(await db.get(sql`SELECT ${COLS} FROM entries WHERE ukey = ${username.toLowerCase()} AND (chat_id IS NULL OR ${chatId ? 0 : 1} = 1) ORDER BY id DESC LIMIT 1`));
}

export const sizeOf = (members) => (members === null || members === undefined ? 0 : members < SMALL_MAX ? 1 : members < MEDIUM_MAX ? 2 : 3);
export const linkOf = (e) => (e.username ? `https://t.me/${e.username}` : e.invite);

/**
 * Quality without a query: 0 (best) … 99. Proven ownership and a recent check count most; the number of members
 * counts little, as members can be bought. Steps of 3, so a small change doesn't rewrite the index.
 */
export function rank(e) {
  const age = e.checkedAt ? nowSec() - e.checkedAt : Infinity;
  const fresh = e.kind === 3 && !e.checkedAt ? 0.5 : age <= RECHECK_SEC * 1.5 ? 1 : age < RECHECK_SEC * 6 ? 0.5 : 0;
  let q = 0.3 * (e.verified ? 1 : 0) + 0.3 * fresh + 0.2 * ((e.good + 1) / (e.good + e.bad + 2));
  q += 0.1 * Math.min(1, Math.log10((e.members || 0) + 1) / 5) + 0.1 * (e.about.length >= 20 ? 1 : 0);
  q -= 0.1 * Math.min(3, e.reports);
  const flags = String(e.flags || '');
  if (flags.includes('brand') && !e.verified) q -= 0.3;
  if (flags.includes('stuffed')) q -= 0.2;
  return Math.round((99 * (1 - Math.max(0, Math.min(1, q)))) / 3) * 3;
}

/** rev is taken in the same statement as the change, so the sync never misses one that was being written. */
const NEXT_REV = sql.raw('(SELECT COALESCE(max(rev), 0) + 1 FROM entries)');

/** A new entry (status 'pending'); null when the chat already has a row. */
export async function insertEntry(e, { submitter = null, owner = null } = {}) {
  const now = nowSec();
  const full = { good: 0, bad: 0, reports: 0, verified: 0, checkedAt: now, members: null, flags: '', about: '', keywords: '', ...e };
  const r = await db.run(sql`INSERT INTO entries (chat_id, ukey, username, invite, kind, cat, lang, title, about, keywords, members, size, verified, status, flags, r, checked_at, created_at)
    VALUES (${full.chatId || null}, ${full.username ? full.username.toLowerCase() : null}, ${full.username || null}, ${full.invite || null}, ${full.kind}, ${full.cat}, ${full.lang || 'fa'}, ${full.title},
      ${full.about}, ${full.keywords}, ${full.members}, ${sizeOf(full.members)}, ${full.verified ? 1 : 0}, 'pending', ${full.flags || null}, ${rank(full)}, ${full.checkedAt}, ${now})
    ON CONFLICT(chat_id) DO NOTHING RETURNING id`);
  const id = r.rows && r.rows[0] ? n(r.rows[0].id) : 0;
  if (!id) return null;
  if (submitter || owner) await setPeople(id, { submitter, owner });
  return getEntry(id);
}

const FIELDS = {
  chatId: 'chat_id', username: 'username', ukey: 'ukey', invite: 'invite', cat: 'cat', lang: 'lang', title: 'title', about: 'about', keywords: 'keywords', members: 'members', size: 'size', verified: 'verified',
  status: 'status', note: 'note', flags: 'flags', r: 'r', reports: 'reports', fails: 'fails', checkedAt: 'checked_at',
};

/**
 * Changes an entry and everything that depends on it. The index follows the status: only 'live' is searchable.
 * quiet: nothing the copies need changed (a plain re-check), so no new rev.
 */
export async function update(id, patch, { quiet = false } = {}) {
  const before = await getEntry(id);
  if (!before) return null;
  const next = { ...before, ...patch };
  if ('username' in patch) patch.ukey = patch.username ? patch.username.toLowerCase() : null;
  if ('members' in patch) patch.size = sizeOf(patch.members);
  patch.r = rank(next);
  const sets = Object.entries(patch).filter(([k]) => FIELDS[k]).map(([k, v]) => sql`${sql.raw(FIELDS[k])} = ${v === undefined ? null : v}`);
  if (!quiet || patch.r !== before.r) sets.push(sql`rev = ${NEXT_REV}`);
  await db.run(sql`UPDATE entries SET ${sets.reduce((a, b) => (a ? sql`${a}, ${b}` : b), null)} WHERE id = ${id}`);
  const e = await getEntry(id);
  if (e.status === 'live') await indexEntry(e);
  else if (e.terms) await unindex(id);
  return e;
}

/**
 * Takes an entry off the results at once. False if it wasn't there (another report was faster).
 * own = false: on a copy, where the number of the last change (rev) is the main copy's and must stay.
 */
export async function hide(id, note, own = true) {
  const r = await db.run(sql`UPDATE entries SET status = 'hidden', note = ${note}${own ? sql`, rev = ${NEXT_REV}` : sql``} WHERE id = ${id} AND status = 'live'`);
  if (!r.rowsAffected) return false;
  await unindex(id);
  return true;
}

// ---------- people (copy 1) ----------

export async function getPeople(id) {
  const r = await db.get(sql`SELECT submitter, owner FROM people WHERE entry_id = ${id}`);
  return { submitter: r && r.submitter ? n(r.submitter) : null, owner: r && r.owner ? n(r.owner) : null };
}
export async function setPeople(id, { submitter = null, owner = null }) {
  await db.run(sql`INSERT INTO people (entry_id, submitter, owner) VALUES (${id}, ${submitter}, ${owner})
    ON CONFLICT(entry_id) DO UPDATE SET submitter = COALESCE(excluded.submitter, people.submitter), owner = COALESCE(excluded.owner, people.owner)`);
}
/** What a person runs (proven) or sent, newest first. */
export async function entriesOf(userId, limit = 20) {
  return rowsToEntries(await db.all(sql`SELECT ${COLS} FROM entries WHERE id IN (SELECT entry_id FROM people WHERE owner = ${userId} UNION SELECT entry_id FROM people WHERE submitter = ${userId} LIMIT 100)
    AND status <> 'removed' ORDER BY id DESC LIMIT ${limit}`));
}

// ---------- lists of entries ----------

export async function byCategory(cat, offset, limit) {
  const rows = await db.all(sql`SELECT id FROM entries WHERE status = 'live' AND cat = ${cat} ORDER BY r LIMIT ${limit} OFFSET ${Math.min(offset, 500)}`);
  return rows.map((x) => n(x.id));
}
export async function byStatus(status, after, limit) {
  return rowsToEntries(await db.all(sql`SELECT ${COLS} FROM entries WHERE status = ${status} AND id > ${after} ORDER BY id LIMIT ${limit}`));
}
export async function countStatus(status) {
  return n((await db.get(sql`SELECT count(*) AS c FROM (SELECT 1 FROM entries WHERE status = ${status} LIMIT 1000)`)).c);
}

/** How far the directory is from its launch size: { total, cats: [n per category, at most 500 each], ready }. */
export async function readiness() {
  const parts = CATS.map(([id]) => sql`SELECT ${id} AS cat, count(*) AS c FROM (SELECT 1 FROM entries WHERE status = 'live' AND cat = ${id} LIMIT 500)`);
  const rows = await db.all(parts.reduce((a, b) => (a ? sql`${a} UNION ALL ${b}` : b), null));
  const cats = CATS.map(([id]) => n((rows.find((x) => n(x.cat) === id) || {}).c));
  const total = cats.reduce((a, b) => a + b, 0);
  const ready = total >= READY_TOTAL && cats.every((c) => c >= READY_PER_CAT);
  if (ready) await store.kvSet('ready', '1'); // once reached, the "beta" label is gone for good
  return { total, cats, ready };
}
export const isBeta = async () => (await store.kvGet('ready')) !== '1';

// ---------- totals without users ----------

/** Adds one to shown / opened / chosen of these entries today. */
export async function bump(ids, what) {
  if (!ids.length) return;
  const col = sql.raw(what === 'opened' ? 'opened' : what === 'chosen' ? 'chosen' : 'shown');
  const values = ids.map((id) => sql`(${id}, ${day()}, 1)`).reduce((a, b) => (a ? sql`${a}, ${b}` : b), null);
  await db.run(sql`INSERT INTO entry_days (entry_id, day, ${col}) VALUES ${values} ON CONFLICT(entry_id, day) DO UPDATE SET ${col} = entry_days.${col} + 1`);
}
export async function totals(id, days = 30) {
  const r = await db.get(sql`SELECT sum(shown) AS s, sum(opened) AS o, sum(chosen) AS c FROM entry_days WHERE entry_id = ${id} AND day > ${day() - days}`);
  return { shown: n(r.s), opened: n(r.o), chosen: n(r.c) };
}
/** Phrases at least POPULAR_MIN people searched in these 7 days. */
export async function popular(limit = 50) {
  const p = `${period()}|`; // the phrases of these 7 days only
  return (await db.all(sql`SELECT q FROM search_pop WHERE n >= ${POPULAR_MIN} AND q LIKE ${`${p}%`} ORDER BY n DESC LIMIT ${limit}`)).map((x) => String(x.q).slice(p.length));
}

/** One more of `kind` today for this person: false when the day's allowance is used up. */
export async function takeQuota(userId, kind, max) {
  const r = await db.run(sql`INSERT INTO quotas (user_id, kind, day, n) VALUES (${userId}, ${kind}, ${day()}, 1)
    ON CONFLICT(user_id, kind, day) DO UPDATE SET n = quotas.n + 1 WHERE quotas.n < ${max}`);
  return r.rowsAffected > 0;
}
export async function quotaLeft(userId, kind, max) {
  const r = await db.get(sql`SELECT n FROM quotas WHERE user_id = ${userId} AND kind = ${kind} AND day = ${day()}`);
  return Math.max(0, max - n(r && r.n));
}
