// The core's tables (declared in the bot's tgcloud/schema.js, all named core_*): users, pending inputs,
// bot-wide settings, forced-join channels and broadcasts. Every query is served by a key or an index and
// every list is LIMITed, so no update scans a whole table. Times are unix seconds.
import { db } from 'sdk';
import { sql } from 'sdk/db';

export const nowSec = () => Math.floor(Date.now() / 1000);

/** last_seen is written at most this often per user (it feeds "active in the last 24 hours"). */
const SEEN_EVERY_SEC = 3600;

const n = (v) => Number(v || 0);

// ---------- users ----------

/**
 * The user's row, created on first contact: { user: { id, lang, createdAt }, isNew }. lang is the language
 * they picked (or null); their Telegram language_code is kept too, for messages the bot sends them unasked.
 */
export async function touchUser(from) {
  const id = Number(from.id);
  const name = String(from.first_name || '').slice(0, 64) || null;
  const tgLang = from.language_code ? String(from.language_code).slice(0, 16) : null;
  const now = nowSec();
  const row = await db.get(sql`SELECT lang, blocked, created_at, last_seen FROM core_users WHERE id = ${id}`);
  if (!row) {
    const r = await db.run(sql`
      INSERT OR IGNORE INTO core_users (id, first_name, lang, tg_lang, blocked, created_at, last_seen)
      VALUES (${id}, ${name}, NULL, ${tgLang}, 0, ${now}, ${now})`);
    const isNew = r.rowsAffected > 0;
    if (isNew) await kvAdd('users', 1);
    return { user: { id, lang: null, createdAt: now }, isNew };
  }
  if (n(row.blocked) === 1 || n(row.last_seen) <= now - SEEN_EVERY_SEC) {
    await db.run(sql`UPDATE core_users SET last_seen = ${now}, blocked = 0, first_name = ${name}, tg_lang = ${tgLang} WHERE id = ${id}`);
  }
  return { user: { id, lang: row.lang || null, createdAt: n(row.created_at) }, isNew: false };
}

/** { lang (picked, or null), tgLang (Telegram's language_code, or null) } — nulls for someone who never used the bot. */
export async function userLang(userId) {
  const r = await db.get(sql`SELECT lang, tg_lang FROM core_users WHERE id = ${userId}`);
  return { lang: (r && r.lang) || null, tgLang: (r && r.tg_lang) || null };
}

export async function setLang(userId, lang) {
  await db.run(sql`UPDATE core_users SET lang = ${lang} WHERE id = ${userId}`);
}

/** blocked = true when the user blocked the bot (a 403, or my_chat_member "kicked"); broadcasts skip them. */
export async function markBlocked(userId, blocked) {
  await db.run(sql`UPDATE core_users SET blocked = ${blocked ? 1 : 0} WHERE id = ${userId}`);
}

/** Deletes everything the core keeps about a user (/delete_me). The mother bot's own records aren't here. */
export async function forgetUser(userId) {
  await clearState(userId);
  const r = await db.run(sql`DELETE FROM core_users WHERE id = ${userId}`);
  if (r.rowsAffected > 0) await kvAdd('users', -1);
  await db.run(sql`DELETE FROM mother_hub WHERE key IN (${`u:${userId}`}, ${`b:${userId}`})`);
}

/** Up to `limit` user ids after `afterId`, in id order, skipping users who blocked the bot. */
export async function usersAfter(afterId, limit) {
  const rows = await db.all(sql`SELECT id FROM core_users WHERE id > ${afterId} AND blocked = 0 ORDER BY id LIMIT ${limit}`);
  return rows.map((r) => Number(r.id));
}

/** { users, active (last 24 hours), blocked, reachable } for the owner panel. */
export async function userStats() {
  const now = nowSec();
  const [users, active, blocked] = await Promise.all([
    kvGet('users'),
    db.get(sql`SELECT count(*) AS c FROM core_users WHERE last_seen > ${now - 86400}`),
    db.get(sql`SELECT count(*) AS c FROM core_users WHERE blocked = 1`),
  ]);
  const total = n(users);
  return { users: total, active: n(active && active.c), blocked: n(blocked && blocked.c), reachable: Math.max(0, total - n(blocked && blocked.c)) };
}

/** True if this id is a user who hasn't blocked the bot (used to leave owners out of totals). */
export async function isReachable(userId) {
  return !!(await db.get(sql`SELECT id FROM core_users WHERE id = ${userId} AND blocked = 0`));
}

// ---------- pending inputs ("send me ...") ----------

/** The pending input: { name, data, at } or null. */
export async function getState(userId) {
  const r = await db.get(sql`SELECT state, data, updated_at FROM core_state WHERE user_id = ${userId}`);
  if (!r) return null;
  let data = {};
  try {
    data = r.data ? JSON.parse(r.data) : {};
  } catch {
    data = {};
  }
  return { name: r.state, data: data && typeof data === 'object' ? data : {}, at: n(r.updated_at) };
}

export async function setState(userId, name, data = {}) {
  await db.run(sql`
    INSERT INTO core_state (user_id, state, data, updated_at)
    VALUES (${userId}, ${name}, ${JSON.stringify(data || {})}, ${nowSec()})
    ON CONFLICT(user_id) DO UPDATE SET state = excluded.state, data = excluded.data, updated_at = excluded.updated_at`);
}

export async function clearState(userId) {
  await db.run(sql`DELETE FROM core_state WHERE user_id = ${userId}`);
}

// ---------- bot-wide settings (core_kv) ----------

export async function kvGet(key) {
  const r = await db.get(sql`SELECT value FROM core_kv WHERE key = ${key}`);
  return r ? r.value : null;
}

export async function kvSet(key, value) {
  await db.run(sql`
    INSERT INTO core_kv (key, value) VALUES (${key}, ${value == null ? null : String(value)})
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
}

/** Adds `by` to a counter. */
export async function kvAdd(key, by = 1) {
  await db.run(sql`
    INSERT INTO core_kv (key, value) VALUES (${key}, ${String(by)})
    ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(COALESCE(core_kv.value, '0') AS INTEGER) + ${by} AS TEXT)`);
}

/** Compare-and-set on a time key: true for one caller per `everySec` seconds. */
export async function kvClaim(key, everySec) {
  const now = nowSec();
  const r = await db.run(sql`
    INSERT INTO core_kv (key, value) VALUES (${key}, ${String(now)})
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
    WHERE CAST(COALESCE(core_kv.value, '0') AS INTEGER) <= ${now - everySec}`);
  return r.rowsAffected > 0;
}

// ---------- forced-join channels (the bot's own; the mother bot's come from lib/core/mother.js) ----------

function channelRow(r) {
  return {
    id: Number(r.id),
    username: r.username,
    chatId: r.chat_id === null || r.chat_id === undefined ? null : Number(r.chat_id),
    title: r.title || r.username,
    warnedAt: n(r.warned_at),
  };
}

export async function listChannels(limit = 20) {
  const rows = await db.all(sql`SELECT * FROM core_channels ORDER BY id LIMIT ${limit}`);
  return rows.map(channelRow);
}

export async function getChannel(id) {
  const r = await db.get(sql`SELECT * FROM core_channels WHERE id = ${id}`);
  return r ? channelRow(r) : null;
}

export async function findChannel(username) {
  const r = await db.get(sql`SELECT * FROM core_channels WHERE uname = ${String(username).toLowerCase()}`);
  return r ? channelRow(r) : null;
}

export async function countChannels() {
  const r = await db.get(sql`SELECT count(*) AS c FROM core_channels`);
  return n(r && r.c);
}

/** Inserts a channel; false if it is already in the list. */
export async function addChannel({ username, chatId, title }) {
  const r = await db.run(sql`
    INSERT OR IGNORE INTO core_channels (uname, username, chat_id, title, warned_at, created_at)
    VALUES (${username.toLowerCase()}, ${username}, ${chatId}, ${title || null}, 0, ${nowSec()})`);
  return r.rowsAffected > 0;
}

export async function removeChannel(id) {
  const r = await db.run(sql`DELETE FROM core_channels WHERE id = ${id}`);
  return r.rowsAffected > 0;
}

/** Claims the right to warn the owner about a channel; false if someone did within `everySec`. */
export async function claimChannelWarning(id, everySec) {
  const now = nowSec();
  const r = await db.run(sql`UPDATE core_channels SET warned_at = ${now} WHERE id = ${id} AND warned_at <= ${now - everySec}`);
  return r.rowsAffected > 0;
}

// ---------- broadcasts ----------

function broadcastRow(r) {
  return {
    id: Number(r.id),
    fromChat: Number(r.from_chat),
    messageId: Number(r.message_id),
    status: r.status,
    total: n(r.total),
    lastUser: n(r.last_user),
    sent: n(r.sent),
    failed: n(r.failed),
    lockedUntil: n(r.locked_until),
  };
}

/** The newest broadcast. Only the newest one can still be a draft or running. */
export async function latestBroadcast() {
  const r = await db.get(sql`SELECT * FROM core_broadcasts ORDER BY id DESC LIMIT 1`);
  return r ? broadcastRow(r) : null;
}

export async function getBroadcast(id) {
  const r = await db.get(sql`SELECT * FROM core_broadcasts WHERE id = ${id}`);
  return r ? broadcastRow(r) : null;
}

/** A new draft; the previous one is stopped first if it is still a draft or running. */
export async function createBroadcast(fromChat, messageId, total) {
  const prev = await latestBroadcast();
  if (prev && (prev.status === 'draft' || prev.status === 'running')) await stopBroadcast(prev.id);
  const r = await db.run(sql`
    INSERT INTO core_broadcasts (from_chat, message_id, status, total, last_user, sent, failed, locked_until, created_at)
    VALUES (${fromChat}, ${messageId}, 'draft', ${total}, 0, 0, 0, 0, ${nowSec()})
    RETURNING id`);
  return Number(r.rows[0].id);
}

export async function startBroadcast(id) {
  const r = await db.run(sql`UPDATE core_broadcasts SET status = 'running' WHERE id = ${id} AND status = 'draft'`);
  return r.rowsAffected > 0;
}

export async function stopBroadcast(id) {
  const r = await db.run(sql`
    UPDATE core_broadcasts SET status = 'stopped', locked_until = 0 WHERE id = ${id} AND status IN ('draft', 'running')`);
  return r.rowsAffected > 0;
}

/** Locks a running broadcast for one batch (two quick presses must not send the same users twice). */
export async function lockBroadcast(id) {
  const now = nowSec();
  const r = await db.run(sql`
    UPDATE core_broadcasts SET locked_until = ${now + 120}
    WHERE id = ${id} AND status = 'running' AND locked_until <= ${now}`);
  return r.rowsAffected > 0;
}

export async function saveBroadcastProgress(id, { lastUser, sent, failed, done }) {
  await db.run(sql`
    UPDATE core_broadcasts
    SET last_user = ${lastUser}, sent = ${sent}, failed = ${failed}, locked_until = 0,
        status = CASE WHEN ${done ? 1 : 0} = 1 AND status = 'running' THEN 'done' ELSE status END
    WHERE id = ${id}`);
}
