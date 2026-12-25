/*
 * Bot-wide state and the Super Admin panel's data (ui/admin.js).
 *
 * The global switch (owner only: /shutdown, /activate) and the numbers behind /status: aegis_kv
 * (shutdown '1'/'0', shutdown_at, shutdown_by, activated_at), so it survives deploys. While shut down,
 * Aegis answers nobody but the owner, posts nothing in groups, and background work (broadcast chunks)
 * stops; membership changes are still recorded quietly (lib/router.js).
 *
 * Phase 10, in sections:
 * - staff: the bot's team (aegis_staff) and its access levels viewer < support < manager; the owner
 *   is above all of them and is never stored. levelOf() is read fresh on every button press.
 * - globals: system settings in aegis_kv — g_new_chats, g_fun, g_media, g_err_notify, g_jobs ('0' =
 *   off, anything else = on), g_log_chat (the global log channel for the audit seals), g_suspended
 *   (JSON {chat id: [at, by]}: chats the team suspended — Aegis ignores them, lib/router.js).
 * - seals: the audit log's SHA-256 hash chain (aegis_audit_seals); a row changed or deleted after it
 *   was sealed breaks its seal. Database triggers (data migration 3) refuse UPDATE/DELETE on both
 *   tables; the seals' hashes are also posted to the global log channel, outside the database.
 * - health and queues: what the health and queue screens show.
 * - chats: the global chat list, details, refresh, leave.
 * - globalBackup: the bot-wide configuration file and its validated restore.
 * - mother: signed reports to the owner's mother bot (the wanger-news protocol) and its signed commands.
 * - usage: how often each command and fun feature is used per day (aegis_usage, 90 days), for the usage screen.
 */
import { db } from 'sdk';
import { outFetch } from '../core/dedupe.js';
import { sql } from 'sdk/db';
import {
  GLOBAL_BACKUP_MAX, LATE_SEC, MAX_JOIN_CHANNELS, MOTHER_CMD_KEEP, MOTHER_CMD_WINDOW_SEC, MOTHER_CMDS_PER_DOC, MOTHER_ERROR_EVERY_SEC, MOTHER_PER_UPDATE, MOTHER_POLL_SEC, OWNER_ID, PHASE, RESTORE_STEP, SEAL_MAX_ROWS, SEALS_PER_RUN, STAFF_MAX, SUSPEND_MAX,
  UPDATE_RETRY_SEC, VERIFY_SEALS, VERSION,
} from '../config.js';
import * as audit from '../core/audit.js';
import { hmacSha256, sha256, unbase64 } from '../core/files.js';
import * as kv from '../core/kv.js';
import { call, describeError, isApiError, me, tryCall } from '../core/tg.js';
import { asciiDigits, dateOf, toJalali } from '../core/clock.js';
import { nowSec, parseJson, toInt, utf8Bytes, utf8Text } from '../core/util.js';
import * as backup from './backup.js';
import * as bc from './broadcast.js';
import * as chats from './chats.js';
import * as join from './join.js';
import * as users from './users.js';

export const isShutdown = (s) => s.shutdown === '1';

export async function shutdown(ctx, actorId) {
  const s = await kv.all(ctx);
  if (isShutdown(s)) return false;
  await kv.set(ctx, 'shutdown', '1');
  await kv.set(ctx, 'shutdown_at', nowSec());
  await kv.set(ctx, 'shutdown_by', actorId);
  await audit.log(actorId, 'system.shutdown');
  return true;
}

export async function activate(ctx, actorId) {
  const s = await kv.all(ctx);
  if (!isShutdown(s)) return false;
  await kv.set(ctx, 'shutdown', '0');
  await kv.set(ctx, 'activated_at', nowSec());
  await audit.log(actorId, 'system.activate', { details: { downSec: nowSec() - Number(s.shutdown_at || nowSec()) } });
  return true;
}

const count = async (q) => Number((await db.get(q)).n);

/*
 * getWebhookInfo, or { managed: true } where the platform keeps it to itself (Telegram Serverless answers
 * 403 «Method getWebhookInfo is restricted»: it manages the webhook — `npx tgcloud webhook` shows it), or null.
 */
async function webhookInfo(ctx) {
  try {
    const hook = await call(ctx, 'getWebhookInfo', {}, 'webhook-info');
    return {
      set: !!hook.url, pending: Number(hook.pending_update_count || 0), lastError: hook.last_error_message || null,
      lastErrorAt: Number(hook.last_error_date || 0), types: (hook.allowed_updates || []).length,
    };
  } catch (err) {
    if (isApiError(err) && err.code === 403 && /restricted/i.test(err.description)) return { managed: true };
    return null;
  }
}

export async function status(ctx) {
  const s = await kv.all(ctx);
  const now = nowSec();
  const c = await chats.counts();
  const lastErr = await db.get(sql`SELECT at, source, message FROM aegis_errors ORDER BY id DESC LIMIT 1`);
  const errs = await count(sql`SELECT count(*) AS n FROM aegis_errors WHERE at >= ${now - 86400}`);
  const hook = await webhookInfo(ctx);
  const active = await bc.active();
  return {
    shutdown: isShutdown(s),
    since: Number(isShutdown(s) ? s.shutdown_at : s.activated_at) || 0,
    by: Number(s.shutdown_by || OWNER_ID),
    version: VERSION,
    phase: PHASE,
    dataVersion: Number(s.data_version || 0),
    users: await users.countReachable(),
    groups: c.groups,
    channels: c.channels,
    registered: await chats.countRegistered(),
    broadcast: active ? { id: Number(active.id), status: active.status } : null,
    errors24h: errs,
    lastError: lastErr ? { at: Number(lastErr.at), source: lastErr.source, message: lastErr.message } : null,
    webhook: hook,
  };
}

/* ---------- staff ---------- */

export const staff = (() => {
  const LEVELS = ['viewer', 'support', 'manager'];
  const RANK = { viewer: 1, support: 2, manager: 3, owner: 9 };
  const can = (level, need) => !!level && (RANK[level] || 0) >= (RANK[need] || 99);
  const get = (userId) => db.get(sql`SELECT * FROM aegis_staff WHERE user_id = ${userId}`);
  const list = () => db.all(sql`SELECT * FROM aegis_staff ORDER BY added_at, user_id LIMIT ${STAFF_MAX}`);
  const total = () => count(sql`SELECT count(*) AS n FROM aegis_staff`);

  /* 'owner', a staff level, or null — read fresh every time (a removed member loses access at once). */
  async function levelOf(userId) {
    if (userId === OWNER_ID) return 'owner';
    const r = await get(userId);
    return r && LEVELS.includes(r.level) ? r.level : null;
  }

  /* Adds or changes a member. Gives 'added', 'changed', 'same', 'full' or 'invalid'. */
  async function set(actorId, userId, level, name) {
    if (!LEVELS.includes(level) || !Number.isSafeInteger(userId) || userId <= 0 || userId === OWNER_ID) return 'invalid';
    const now = nowSec();
    const before = await get(userId);
    if (before && before.level === level) return 'same';
    if (!before && (await total()) >= STAFF_MAX) return 'full';
    await db.run(sql`INSERT INTO aegis_staff (user_id, level, name, added_by, added_at, updated_at)
      VALUES (${userId}, ${level}, ${name ? String(name).slice(0, 64) : null}, ${actorId}, ${now}, ${now})
      ON CONFLICT(user_id) DO UPDATE SET level = excluded.level, updated_at = excluded.updated_at`);
    await audit.log(actorId, before ? 'staff.level' : 'staff.add', { target: userId, details: { level, from: before ? before.level : null } });
    return before ? 'changed' : 'added';
  }

  async function remove(actorId, userId) {
    const before = await get(userId);
    if (!before) return false;
    await db.run(sql`DELETE FROM aegis_staff WHERE user_id = ${userId}`);
    await audit.log(actorId, 'staff.remove', { target: userId, details: { level: before.level } });
    return true;
  }

  return { LEVELS, RANK, can, get, list, total, levelOf, set, remove };
})();

/* ---------- system settings ---------- */

export const globals = (() => {
  const FLAGS = ['g_new_chats', 'g_fun', 'g_media', 'g_err_notify', 'g_jobs'];
  const on = (s, key) => (s || {})[key] !== '0';

  async function setFlag(ctx, actorId, key, value) {
    if (!FLAGS.includes(key)) return false;
    await kv.set(ctx, key, value ? '1' : '0');
    await audit.log(actorId, 'system.setting', { target: key, details: { on: !!value } });
    return true;
  }

  const logChat = (s) => toInt((s || {}).g_log_chat) || 0;

  async function setLogChat(ctx, actorId, channelId) {
    await kv.set(ctx, 'g_log_chat', channelId ? String(channelId) : '');
    await audit.log(actorId, 'system.log_chat', { target: channelId ? String(channelId) : null });
  }

  /* Suspended chats: {chat id: [at, by]}. */
  function suspended(s) {
    const m = parseJson((s || {}).g_suspended, {});
    return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
  }
  const suspendedSet = (s) => new Set(Object.keys(suspended(s)).map(Number));

  /* Gives 'done', 'same' or 'full'. */
  async function suspend(ctx, actorId, chatId, value) {
    const m = suspended(await kv.all(ctx));
    const key = String(chatId);
    if (!!m[key] === !!value) return 'same';
    if (value && Object.keys(m).length >= SUSPEND_MAX) return 'full';
    if (value) m[key] = [nowSec(), actorId];
    else delete m[key];
    await kv.set(ctx, 'g_suspended', JSON.stringify(m));
    await audit.log(actorId, value ? 'chat.suspend' : 'chat.unsuspend', { chatId });
    return 'done';
  }

  return { FLAGS, on, setFlag, logChat, setLogChat, suspended, suspendedSet, suspend };
})();

/* ---------- the audit log's seals ---------- */

export const seals = (() => {
  const ZERO = '0'.repeat(64);
  const str = (v) => (v === null || v === undefined ? null : String(v));
  const line = (r) => JSON.stringify([Number(r.id), Number(r.at), Number(r.actor_id), Number(r.chat_id), String(r.action), str(r.target), str(r.details)]);
  const hashOf = (prev, rows) => sha256(utf8Bytes(`${prev}\n${rows.map(line).join('\n')}`));
  const last = () => db.get(sql`SELECT * FROM aegis_audit_seals ORDER BY id DESC LIMIT 1`);
  const rowsIn = (from, to) => db.all(sql`SELECT * FROM aegis_audit WHERE id >= ${from} AND id <= ${to} ORDER BY id LIMIT ${SEAL_MAX_ROWS + 1}`);

  /* Seals the rows written since the last seal (up to SEALS_PER_RUN seals). Gives the new seals. */
  async function sealNow(ctx, { runs = SEALS_PER_RUN } = {}) {
    const made = [];
    for (let i = 0; i < runs; i += 1) {
      const prev = await last();
      const from = prev ? Number(prev.to_id) + 1 : 1;
      const rows = await db.all(sql`SELECT * FROM aegis_audit WHERE id >= ${from} ORDER BY id LIMIT ${SEAL_MAX_ROWS}`);
      if (!rows.length) break;
      const to = Number(rows[rows.length - 1].id);
      const prevHash = prev ? prev.hash : ZERO;
      const hash = hashOf(prevHash, rows);
      const at = nowSec();
      /* one seal per range, even if two updates seal at the same moment */
      const r = await db.run(sql`INSERT INTO aegis_audit_seals (from_id, to_id, rows, prev, hash, at, posted_msg)
        SELECT ${from}, ${to}, ${rows.length}, ${prevHash}, ${hash}, ${at}, 0
        WHERE NOT EXISTS (SELECT 1 FROM aegis_audit_seals WHERE to_id >= ${from})`);
      if (!r.rowsAffected) break;
      const seal = await last();
      made.push(seal);
      if (rows.length < SEAL_MAX_ROWS) break;
    }
    if (made.length && ctx) await post(ctx, made);
    return made;
  }

  /* Copies new seals' hashes to the global log channel, if one is set (outside the database). */
  async function post(ctx, list) {
    const chatId = globals.logChat(await kv.all(ctx));
    if (!chatId) return;
    for (const sl of list) {
      const text = `🔏 Aegis audit seal #${sl.id}\nrows ${sl.from_id}–${sl.to_id} (${sl.rows})\nprev ${sl.prev.slice(0, 16)}…\n<code>${sl.hash}</code>`;
      const m = await tryCall(ctx, 'sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_notification: true }, 'audit-seal');
      if (m && m.message_id) await db.run(sql`UPDATE aegis_audit_seals SET posted_msg = ${m.message_id} WHERE id = ${sl.id}`);
    }
  }

  async function guardOn() {
    try {
      return (await count(sql`SELECT count(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'aegis_audit%'`)) >= 4;
    } catch (err) {
      return false;
    }
  }

  async function summary() {
    const l = await last();
    const maxRow = await db.get(sql`SELECT max(id) AS id FROM aegis_audit`);
    const top = Number((maxRow && maxRow.id) || 0);
    return {
      seals: await count(sql`SELECT count(*) AS n FROM aegis_audit_seals`),
      last: l ? { id: Number(l.id), to: Number(l.to_id), at: Number(l.at), hash: l.hash, posted: Number(l.posted_msg) > 0 } : null,
      rows: top,
      unsealed: Math.max(0, top - (l ? Number(l.to_id) : 0)),
      guard: await guardOn(),
    };
  }

  /*
   * Re-checks up to VERIFY_SEALS seals from seal id `from`: the chain (each prev = the hash before),
   * the ranges (no gap), the row count and the hash. Gives { checked, rows, bad: [{ id, why }], next }.
   */
  async function verify(from = 1) {
    const list = await db.all(sql`SELECT * FROM aegis_audit_seals WHERE id >= ${from} ORDER BY id LIMIT ${VERIFY_SEALS + 1}`);
    const more = list.length > VERIFY_SEALS;
    const todo = list.slice(0, VERIFY_SEALS);
    const before = todo.length ? await db.get(sql`SELECT * FROM aegis_audit_seals WHERE id < ${todo[0].id} ORDER BY id DESC LIMIT 1`) : null;
    let prevHash = before ? before.hash : ZERO;
    let prevTo = before ? Number(before.to_id) : 0;
    const bad = [];
    let rows = 0;
    for (const sl of todo) {
      if (sl.prev !== prevHash) bad.push({ id: Number(sl.id), why: 'chain' });
      else if (Number(sl.from_id) !== prevTo + 1) bad.push({ id: Number(sl.id), why: 'gap' });
      else {
        const got = await rowsIn(Number(sl.from_id), Number(sl.to_id));
        rows += got.length;
        if (got.length !== Number(sl.rows)) bad.push({ id: Number(sl.id), why: 'count' });
        else if (hashOf(sl.prev, got) !== sl.hash) bad.push({ id: Number(sl.id), why: 'hash' });
      }
      prevHash = sl.hash;
      prevTo = Number(sl.to_id);
    }
    return { checked: todo.length, rows, bad, next: more ? Number(list[VERIFY_SEALS].id) : 0 };
  }

  /* The database triggers that make both tables append-only (data migration 3). */
  async function installGuard() {
    await db.run(sql`CREATE TRIGGER IF NOT EXISTS aegis_audit_no_update BEFORE UPDATE ON aegis_audit
      BEGIN SELECT RAISE(ABORT, 'aegis_audit is append-only'); END`);
    await db.run(sql`CREATE TRIGGER IF NOT EXISTS aegis_audit_no_delete BEFORE DELETE ON aegis_audit
      BEGIN SELECT RAISE(ABORT, 'aegis_audit is append-only'); END`);
    await db.run(sql`CREATE TRIGGER IF NOT EXISTS aegis_audit_seals_no_update BEFORE UPDATE OF from_id, to_id, rows, prev, hash, at ON aegis_audit_seals
      BEGIN SELECT RAISE(ABORT, 'aegis_audit_seals is append-only'); END`);
    await db.run(sql`CREATE TRIGGER IF NOT EXISTS aegis_audit_seals_no_delete BEFORE DELETE ON aegis_audit_seals
      BEGIN SELECT RAISE(ABORT, 'aegis_audit_seals is append-only'); END`);
  }

  return { ZERO, line, hashOf, last, sealNow, summary, verify, installGuard, guardOn };
})();

/* ---------- health and queues ---------- */

export async function queues(now = nowSec()) {
  const late = now - LATE_SEC;
  return {
    broadcasts: { running: await count(sql`SELECT count(*) AS n FROM aegis_broadcasts WHERE status IN ('running', 'paused')`),
      queued: await count(sql`SELECT count(*) AS n FROM aegis_broadcasts WHERE status = 'queued'`) },
    posts: { pending: await count(sql`SELECT count(*) AS n FROM aegis_post_queue WHERE status = 'pending'`),
      scheduled: await count(sql`SELECT count(*) AS n FROM aegis_post_queue WHERE status = 'scheduled'`),
      late: await count(sql`SELECT count(*) AS n FROM aegis_post_queue WHERE status = 'scheduled' AND publish_at < ${late}`) },
    schedules: { total: await count(sql`SELECT count(*) AS n FROM aegis_schedules`),
      late: await count(sql`SELECT count(*) AS n FROM aegis_schedules WHERE next_at < ${late}`) },
    backups: { running: await count(sql`SELECT count(*) AS n FROM aegis_backup_jobs WHERE status = 'running'`),
      failed: await count(sql`SELECT count(*) AS n FROM aegis_backup_jobs WHERE status = 'failed'`) },
    captchas: { pending: await count(sql`SELECT count(*) AS n FROM aegis_captchas WHERE status = 'pending'`),
      late: await count(sql`SELECT count(*) AS n FROM aegis_captchas WHERE status = 'pending' AND expires_at < ${late}`) },
    lockdowns: { active: await count(sql`SELECT count(*) AS n FROM aegis_lockdowns WHERE active = 1`),
      late: await count(sql`SELECT count(*) AS n FROM aegis_lockdowns WHERE active = 1 AND until > 0 AND until < ${late}`) },
    contests: { running: await count(sql`SELECT count(*) AS n FROM aegis_contests WHERE status = 'running'`),
      late: await count(sql`SELECT count(*) AS n FROM aegis_contests WHERE status = 'running' AND ends_at < ${late}`) },
    polls: { open: await count(sql`SELECT count(*) AS n FROM aegis_polls WHERE status = 'open' AND closes_at > 0`),
      late: await count(sql`SELECT count(*) AS n FROM aegis_polls WHERE status = 'open' AND closes_at > 0 AND closes_at < ${late}`) },
    games: { running: await count(sql`SELECT count(*) AS n FROM aegis_fun_games WHERE status = 'running'`),
      late: await count(sql`SELECT count(*) AS n FROM aegis_fun_games WHERE status = 'running' AND ends_at < ${late}`) },
    media: await count(sql`SELECT count(*) AS n FROM aegis_media_jobs`),
    inputs: await count(sql`SELECT count(*) AS n FROM aegis_states`),
  };
}

/* Items past their time across every queue (the health verdict). */
export const lateTotal = (qs) => qs.posts.late + qs.schedules.late + qs.captchas.late + qs.lockdowns.late + qs.contests.late + qs.polls.late + qs.games.late;

export async function health(ctx) {
  const now = nowSec();
  const s = await kv.all(ctx);
  const bot = await tryCall(ctx, 'getMe', {}, 'health-me');
  const hook = await webhookInfo(ctx);
  const chans = await join.list();
  const qs = await queues(now);
  const out = {
    api: !!bot,
    webhook: hook,
    errors1h: await count(sql`SELECT count(*) AS n FROM aegis_errors WHERE at >= ${now - 3600}`),
    errors24h: await count(sql`SELECT count(*) AS n FROM aegis_errors WHERE at >= ${now - 86400}`),
    stuck: await count(sql`SELECT count(*) AS n FROM aegis_updates WHERE status = 0 AND at < ${now - UPDATE_RETRY_SEC}`),
    gcAt: Number(s.gc_at || 0),
    sweepAt: Number(s.sec_sweep_at || 0),
    join: { n: chans.length, bad: chans.filter((c) => Number(c.bot_admin) !== 1).length, on: join.enabled(s) },
    shutdown: isShutdown(s),
    jobs: globals.on(s, 'g_jobs'),
    seals: await seals.summary(),
    queues: qs,
  };
  const problems = [];
  if (!out.api) problems.push('api');
  if (out.webhook && !out.webhook.managed) {
    if (!out.webhook.set) problems.push('webhook');
    else if (out.webhook.pending > 100) problems.push('backlog');
    if (out.webhook.lastErrorAt > now - 3600) problems.push('delivery');
  }
  if (out.errors1h >= 10) problems.push('errors');
  if (out.stuck > 0) problems.push('stuck');
  if (out.join.on && out.join.bad) problems.push('join');
  if (!out.jobs) problems.push('jobs');
  if (lateTotal(qs) > 0) problems.push('late');
  if (!out.seals.guard) problems.push('guard');
  if (out.shutdown) problems.push('shutdown');
  out.problems = problems;
  return out;
}

/* Unsticks timed work: releases broadcast batch locks and backup-copy waits (each is retried on its own later anyway). */
export async function releaseLocks(actorId) {
  const a = await db.run(sql`UPDATE aegis_broadcasts SET lock_until_ms = 0, next_at_ms = 0 WHERE status = 'running'`);
  const b = await db.run(sql`UPDATE aegis_backup_jobs SET retry_at = 0 WHERE status = 'running'`);
  await audit.log(actorId, 'system.release_locks', { details: { broadcasts: a.rowsAffected, backups: b.rowsAffected } });
  return a.rowsAffected + b.rowsAffected;
}

/* The sweeps run right after this update (lib/jobs.js), instead of waiting for their interval. */
export async function sweepSoon(ctx, actorId) {
  await kv.set(ctx, 'sec_sweep_at', '0');
  await kv.set(ctx, 'gc_at', '0');
  await audit.log(actorId, 'system.sweep_now');
}

/* ---------- chats ---------- */

export const allChats = (() => {
  const FILTERS = ['a', 'g', 'c', 'n', 'l', 's'];
  const where = (f) => {
    if (f === 'g') return sql`active = 1 AND type IN ('group', 'supergroup')`;
    if (f === 'c') return sql`active = 1 AND type = 'channel'`;
    if (f === 'n') return sql`active = 1 AND (bot_status <> 'administrator' OR (missing IS NOT NULL AND missing <> '[]'))`;
    if (f === 'l') return sql`active = 0`;
    return sql`active = 1`;
  };

  /* A page of chats: { rows, total }. 's' = the suspended chats (from aegis_kv). */
  async function page(ctx, filter, offset, limit) {
    if (filter === 's') {
      const ids = Object.keys(globals.suspended(await kv.all(ctx))).map(Number).sort((a, b) => a - b);
      const rows = [];
      for (const id of ids.slice(offset, offset + limit)) rows.push((await chats.get(id)) || { chat_id: id, type: '?', title: null, active: 0, member_count: 0 });
      return { rows, total: ids.length };
    }
    const w = where(filter);
    const rows = await db.all(sql`SELECT * FROM aegis_chats WHERE ${w} ORDER BY member_count DESC, chat_id LIMIT ${limit} OFFSET ${offset}`);
    return { rows, total: await count(sql`SELECT count(*) AS n FROM aegis_chats WHERE ${w}`) };
  }

  /* By id (-100…), @username or a piece of the title. */
  async function find(q, limit) {
    const s = String(q || '').trim().slice(0, 64);
    if (!s) return [];
    if (/^-?\d{5,16}$/.test(s)) {
      const r = await chats.get(toInt(s));
      return r ? [r] : [];
    }
    const name = s.replace(/^@/, '').toLowerCase();
    const like = `%${s.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    return db.all(sql`SELECT * FROM aegis_chats WHERE lower(username) = ${name} OR title LIKE ${like} ESCAPE '\\'
      ORDER BY active DESC, member_count DESC LIMIT ${limit}`);
  }

  async function info(chatId) {
    const chat = await chats.get(chatId);
    if (!chat) return null;
    return {
      chat,
      settings: await count(sql`SELECT count(*) AS n FROM aegis_chat_settings WHERE chat_id = ${chatId}`),
      punishments: await count(sql`SELECT count(*) AS n FROM aegis_punishments WHERE chat_id = ${chatId} AND status = 'active'`),
      admins: await count(sql`SELECT count(*) AS n FROM aegis_chat_admins WHERE chat_id = ${chatId}`),
      lockdown: await count(sql`SELECT count(*) AS n FROM aegis_lockdowns WHERE chat_id = ${chatId} AND active = 1`),
      events: await count(sql`SELECT count(*) AS n FROM aegis_audit WHERE chat_id = ${chatId}`),
    };
  }

  /* Asks Telegram again: title, username, member count, the bot's own status and rights. Gives 'ok', 'gone' or an error text. */
  async function refresh(ctx, chat) {
    const id = Number(chat.chat_id);
    try {
      const c = await call(ctx, 'getChat', { chat_id: id }, 'sa-chat');
      await db.run(sql`UPDATE aegis_chats SET title = ${c.title || null}, username = ${c.username || null}, updated_at = ${nowSec()} WHERE chat_id = ${id}`);
      const n = await tryCall(ctx, 'getChatMemberCount', { chat_id: id }, 'sa-count');
      if (n !== null) await chats.setCount(id, n);
      const m = await call(ctx, 'getChatMember', { chat_id: id, user_id: (await me(ctx)).id }, 'sa-bot');
      await db.run(sql`UPDATE aegis_chats SET bot_status = ${m.status} WHERE chat_id = ${id}`);
      await chats.setBotRights(id, c.type, m);
      return 'ok';
    } catch (err) {
      if (isApiError(err) && (err.code === 403 || /chat not found|bot was kicked|not a member/i.test(err.description))) {
        await chats.setInactive(id, 'left');
        return 'gone';
      }
      return describeError(err);
    }
  }

  async function leave(ctx, actorId, chat) {
    const id = Number(chat.chat_id);
    const r = await tryCall(ctx, 'leaveChat', { chat_id: id }, 'sa-leave');
    await chats.setInactive(id, 'left');
    await chats.unregister(id);
    await audit.log(actorId, 'chat.leave', { chatId: id, target: chat.type, details: { title: chat.title || '', ok: !!r } });
    return !!r;
  }

  return { FILTERS, page, find, info, refresh, leave };
})();

/* ---------- the global configuration backup ---------- */

export const globalBackup = (() => {
  const V = 1;
  const KEYS = [...globals.FLAGS, 'join_enabled'];

  async function makeGlobals(ctx) {
    const s = await kv.all(ctx);
    const settings = {};
    for (const k of KEYS) if (s[k] !== undefined && s[k] !== null) settings[k] = String(s[k]);
    return {
      aegis: 'global-backup', v: V, part: 'globals', at: nowSec(), version: VERSION, settings,
      join: (await join.list()).map((c) => ({ chat_id: Number(c.chat_id) || 0, username: c.username || null, title: c.title || '', invite_link: c.invite_link || null })),
      staff: (await staff.list()).map((r) => ({ user_id: Number(r.user_id), level: r.level, name: r.name || null })),
    };
  }

  /* Part of the chats' configuration: every active chat, GLOBAL_BACKUP_CHATS at a time by chat id. */
  async function makeChats(offset, limit) {
    const rows = await db.all(sql`SELECT * FROM aegis_chats WHERE active = 1 ORDER BY chat_id LIMIT ${limit} OFFSET ${offset}`);
    const total = await count(sql`SELECT count(*) AS n FROM aegis_chats WHERE active = 1`);
    const list = [];
    for (const c of rows) list.push(await backup.make(c));
    return { aegis: 'global-backup', v: V, part: 'chats', at: nowSec(), version: VERSION, offset, total, chats: list };
  }

  /* { error } or { part, data, counts }. Values are checked again when applied. */
  function check(text) {
    if (String(text || '').length > GLOBAL_BACKUP_MAX) return { error: 'too_big' };
    const d = parseJson(text, null);
    if (!d || typeof d !== 'object' || d.aegis !== 'global-backup') return { error: 'not_backup' };
    if (Number(d.v) !== V) return { error: 'version' };
    if (d.part === 'globals') {
      const settings = Object.entries(d.settings && typeof d.settings === 'object' ? d.settings : {})
        .filter(([k, v]) => KEYS.includes(k) && (v === '0' || v === '1'));
      const joinList = (Array.isArray(d.join) ? d.join : []).filter((c) => c && (typeof c.username === 'string' || Number.isSafeInteger(c.chat_id))).slice(0, MAX_JOIN_CHANNELS);
      const team = (Array.isArray(d.staff) ? d.staff : []).filter((r) => r && Number.isSafeInteger(r.user_id) && staff.LEVELS.includes(r.level)).slice(0, STAFF_MAX);
      if (!settings.length && !joinList.length && !team.length) return { error: 'empty' };
      return { part: 'globals', data: { settings, join: joinList, staff: team }, counts: { settings: settings.length, join: joinList.length, staff: team.length } };
    }
    if (d.part === 'chats') {
      const list = (Array.isArray(d.chats) ? d.chats : []).filter((c) => c && c.aegis === 'backup' && Number.isSafeInteger(c.chat));
      if (!list.length) return { error: 'empty' };
      return { part: 'chats', data: { chats: list }, counts: { chats: list.length } };
    }
    return { error: 'not_backup' };
  }

  /* Settings and the team are taken as they are; forced-join channels missing from the list are added (nothing is removed). */
  async function applyGlobals(ctx, actorId, data) {
    let n = 0;
    for (const [k, v] of data.settings) {
      await kv.set(ctx, k, v);
      n += 1;
    }
    let joined = 0;
    for (const c of data.join) {
      if (await join.count() >= MAX_JOIN_CHANNELS) break;
      if (await join.findDuplicate(Number(c.chat_id) || -1, c.username || null)) continue;
      if (!c.username && !c.invite_link) continue;
      if (await join.add({ chatId: Number(c.chat_id) || null, username: c.username || null, title: String(c.title || c.username || c.chat_id).slice(0, 128), inviteLink: c.invite_link || null, botAdmin: false })) joined += 1;
    }
    if (joined) await join.bumpRev(ctx);
    let team = 0;
    for (const r of data.staff) if (['added', 'changed'].includes(await staff.set(actorId, r.user_id, r.level, r.name))) team += 1;
    await audit.log(actorId, 'system.restore', { details: { part: 'globals', settings: n, join: joined, staff: team } });
    return { settings: n, join: joined, staff: team };
  }

  /* Up to RESTORE_STEP chats from `offset`: only chats Aegis is in now, each through backup.check/apply. */
  async function applyChats(ctx, actorId, data, offset) {
    const part = data.chats.slice(offset, offset + RESTORE_STEP);
    let applied = 0;
    let values = 0;
    let skipped = 0;
    for (const b of part) {
      const chat = await chats.get(b.chat);
      if (!chat || !Number(chat.active)) {
        skipped += 1;
        continue;
      }
      const c = backup.check(JSON.stringify(b), chat);
      if (c.error) {
        skipped += 1;
        continue;
      }
      values += await backup.apply(ctx, chat, c.data, actorId);
      applied += 1;
    }
    const next = offset + RESTORE_STEP < data.chats.length ? offset + RESTORE_STEP : 0;
    await audit.log(actorId, 'system.restore', { details: { part: 'chats', offset, applied, skipped, values } });
    return { applied, skipped, values, next, total: data.chats.length };
  }

  return { makeGlobals, makeChats, check, applyGlobals, applyChats };
})();

/* ---------- 🛰 the mother bot: signed reports over HTTPS (the wanger-news protocol, its ADR-058) and its commands ----------
 * Reports (Aegis → mother): one POST of one JSON document per report — {bot: 'aegis', version, kind, sent_at,
 * payload} — with X-Wanger-Timestamp (Unix seconds), X-Wanger-Event (the kind) and X-Wanger-Signature:
 * sha256=<hex>, the HMAC-SHA256 of "<timestamp>.<body>" under the shared secret; the receiver checks it and
 * refuses old timestamps. Kinds: ping (the owner's test), daily (counts, once a day), error (where and which
 * code, at most one per MOTHER_ERROR_EVERY_SEC), chat (Aegis added to / removed from a chat: id and type),
 * broadcast (a finished broadcast's counts), result (what the mother bot's commands did), poll (commands are
 * on and nothing else went out for MOTHER_POLL_SEC: «anything for me?»). Payloads are counts and ids — never
 * secrets, names or text. Reports go out after the update's own work (jobs.afterUpdate → flush), and a
 * failure is only remembered (mother_err), so the link can never break what Aegis does.
 *
 * Commands (mother → Aegis), only while the owner allows them (kv mother_cmds: '' off, 'read' = questions,
 * 'all' = questions and control; CMDS says which is which), signed with the same secret the same way:
 * - in the answer to any report: a 2xx whose body is {"commands": [...]} with X-Wanger-Timestamp and
 *   X-Wanger-Signature over "<timestamp>.<body>" (the protocol backwards);
 * - as a post in the wake channel (core/tg.js; the mother bot an admin there):
 *   aegis.cmd.<timestamp>.<the body in base64url>.<the signature's 64 hex digits>.
 * A command is {id, cmd, args}; the document's timestamp must be within MOTHER_CMD_WINDOW_SEC of now and an
 * id is taken once (aegis_mother_cmds), so a copied document does nothing twice. Every command is audited
 * (actor 0, details.via) and its result goes back in the next «result» report; ui/admin.js motherTaken tells
 * the owner about control commands (its language), a wrong signature at most once an hour. aegis_kv:
 * mother_url, mother_secret, mother_ok_at, mother_n (reports accepted), mother_err and mother_err_at (the last
 * failure, cleared by the next success), mother_day_at (the daily claim), mother_errev_at (the error claim),
 * mother_poll_at (the poll claim), mother_cmds, mother_cmd_err and mother_cmd_err_at (the last refused document).
 */
export const mother = (() => {
  const CMDS = {
    ping: 'read', status: 'read', errors: 'read', notify_owner: 'read',
    shutdown: 'all', activate: 'all', pause_jobs: 'all', resume_jobs: 'all', suspend_chat: 'all', unsuspend_chat: 'all',
  };
  const LEVELS = ['', 'read', 'all'];
  const allows = (level, cmd) => (level === 'all' ? !!CMDS[cmd] : level === 'read' && CMDS[cmd] === 'read');
  const okUrl = (u) => typeof u === 'string' && u.length <= 300 && /^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?::\d{1,5})?(?:[/?#][^\s<>"]*)?$/.test(u);
  const okSecret = (s) => typeof s === 'string' && s.length >= 16 && s.length <= 256 && /^[\x21-\x7e]+$/.test(s);
  const sign = (secret, ts, body) => `sha256=${hmacSha256(utf8Bytes(secret), utf8Bytes(`${ts}.${body}`))}`;
  /* compares two signatures in a time that doesn't depend on where they differ */
  const same = (a, b) => {
    const x = String(a || '');
    const y = String(b || '');
    if (x.length !== y.length) return false;
    let d = 0;
    for (let i = 0; i < x.length; i += 1) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
    return d === 0;
  };

  /* A random secret for the owner to copy into the mother bot: 40 letters and digits from crypto.getRandomValues (null without it). */
  function newSecret() {
    if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') return null;
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const bytes = new Uint8Array(40);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => abc[b % abc.length]).join('');
  }

  async function config(ctx) {
    const s = await kv.all(ctx);
    return {
      on: !!(s.mother_url && s.mother_secret), url: s.mother_url || '', secret: s.mother_secret || '',
      okAt: toInt(s.mother_ok_at) || 0, sent: toInt(s.mother_n) || 0, err: s.mother_err || '', errAt: toInt(s.mother_err_at) || 0,
      cmds: LEVELS.includes(s.mother_cmds) ? s.mother_cmds : '', cmdErr: s.mother_cmd_err || '', cmdErrAt: toInt(s.mother_cmd_err_at) || 0,
    };
  }

  /* One signed POST: {problem: null, res} when the mother bot answered 2xx, else {problem: why not ('HTTP 401', 'unreachable (TypeError)')}. */
  async function exchange(url, secret, kind, payload, { force = false } = {}) {
    const at = nowSec();
    const body = JSON.stringify({ bot: 'aegis', version: VERSION, kind, sent_at: new Date(at * 1000).toISOString(), payload });
    const ts = String(at);
    try {
      const res = await outFetch(url, {
        method: 'POST', body,
        headers: { 'Content-Type': 'application/json', 'User-Agent': `aegis/${VERSION}`, 'X-Wanger-Timestamp': ts, 'X-Wanger-Signature': sign(secret, ts, body), 'X-Wanger-Event': kind },
      }, { source: 'mother', slowMs: 3000, breakSec: 300, force });
      return { problem: res.ok ? null : `HTTP ${res.status}`, res };
    } catch (err) {
      if (err && err.skipped) return { problem: 'skipped (slow or failing a moment ago)' };
      return { problem: `unreachable (${String((err && err.name) || 'Error').slice(0, 40)})` };
    }
  }
  const post = async (url, secret, kind, payload, opts) => (await exchange(url, secret, kind, payload, opts)).problem;

  async function remember(ctx, problem) {
    if (problem) {
      await kv.set(ctx, 'mother_err', problem.slice(0, 120));
      await kv.set(ctx, 'mother_err_at', nowSec());
    } else {
      await kv.set(ctx, 'mother_ok_at', nowSec());
      await kv.incr(ctx, 'mother_n');
      if ((await kv.all(ctx)).mother_err) await kv.set(ctx, 'mother_err', null); /* the failure shown is always the latest outcome */
    }
  }

  /* The owner's panel: store the link and send a signed ping right away (its answer is shown). */
  async function connect(ctx, url, secret) {
    await kv.set(ctx, 'mother_url', url);
    await kv.set(ctx, 'mother_secret', secret);
    for (const k of ['mother_ok_at', 'mother_n', 'mother_err', 'mother_err_at', 'mother_cmd_err', 'mother_cmd_err_at']) await kv.set(ctx, k, null);
    return ping(ctx);
  }

  async function ping(ctx) {
    const c = await config(ctx);
    if (!c.on) return 'off';
    const problem = await post(c.url, c.secret, 'ping', { hello: 'aegis', commands: c.cmds || 'off' }, { force: true });
    await remember(ctx, problem);
    return problem;
  }

  async function disconnect(ctx) {
    for (const k of ['mother_url', 'mother_secret', 'mother_ok_at', 'mother_n', 'mother_err', 'mother_err_at', 'mother_cmds', 'mother_cmd_err', 'mother_cmd_err_at']) await kv.set(ctx, k, null);
  }

  async function setCommands(ctx, actorId, level) {
    if (!LEVELS.includes(level)) return false;
    await kv.set(ctx, 'mother_cmds', level || null);
    await audit.log(actorId, 'system.mother_cmds', { details: { level: level || 'off' } });
    return true;
  }

  async function dailyPayload(ctx) {
    const s = await status(ctx);
    const now = nowSec();
    return {
      users: s.users, groups: s.groups, channels: s.channels, registered: s.registered, shutdown: s.shutdown, errors_24h: s.errors24h,
      new_users_24h: await count(sql`SELECT count(*) AS n FROM aegis_users WHERE started = 1 AND started_at >= ${now - 86400}`),
      active_users_24h: await count(sql`SELECT count(*) AS n FROM aegis_users WHERE started = 1 AND last_seen >= ${now - 86400}`),
      late_jobs: lateTotal(await queues(now)),
      ...(await starCounts(ctx, now)),
    };
  }

  /* ⭐ Stars paid to Aegis (support): sums and counts only, never who paid. */
  async function starCounts(ctx, now) {
    const cfg = await stars.config(ctx);
    const tot = await stars.totals(now);
    return { stars_support_on: cfg.on, stars_30d: tot.s30, stars_payments_30d: tot.n30, stars_monthly_supporters: tot.monthly, stars_total: cfg.total,
      ...(await gifts.counts(now)) };
  }

  /* ----- commands ----- */
  const ID_RE = /^[A-Za-z0-9_.:-]{6,64}$/;
  const POST_RE = /^aegis\.cmd\.(\d{9,11})\.([A-Za-z0-9_-]+={0,2})\.([0-9a-f]{64})$/;
  const isPost = (text) => /^aegis\.cmd\./.test(String(text || '').trim());

  /* A signed document: {ok: true, list: [{id, cmd, args}]} or {ok: false, why}. The signature is checked before anything is read. */
  function open(secret, ts, body, signature) {
    if (!/^\d{9,11}$/.test(String(ts || ''))) return { ok: false, why: 'no timestamp' };
    if (!same(signature, sign(secret, ts, body))) return { ok: false, why: 'wrong signature' };
    if (Math.abs(nowSec() - Number(ts)) > MOTHER_CMD_WINDOW_SEC) return { ok: false, why: 'timestamp too old or too new' };
    const doc = parseJson(body, null);
    if (!doc || typeof doc !== 'object' || (doc.to && doc.to !== 'aegis')) return { ok: false, why: 'not a command document for aegis' };
    const raw = Array.isArray(doc.commands) ? doc.commands : (doc.cmd ? [doc] : []);
    const list = [];
    for (const c of raw.slice(0, MOTHER_CMDS_PER_DOC)) {
      if (!c || typeof c !== 'object' || !ID_RE.test(String(c.id || ''))) continue;
      const args = c.args && typeof c.args === 'object' && !Array.isArray(c.args) ? c.args : {};
      list.push({ id: String(c.id), cmd: String(c.cmd || '').slice(0, 32), args });
    }
    return { ok: true, list };
  }

  /* Commands in the answer to a report: null when it carries none (a plain «ok» answer). */
  async function fromReply(secret, res) {
    let body = '';
    try {
      body = await res.text();
    } catch (err) {
      return null;
    }
    if (!body || body.length > 16384 || !/"(commands|cmd)"/.test(body)) return null;
    const get = (h) => (res.headers && typeof res.headers.get === 'function' ? res.headers.get(h) : null);
    const ts = get('x-wanger-timestamp');
    const sig = get('x-wanger-signature');
    if (!ts || !sig) return { ok: false, why: 'unsigned answer' };
    return open(secret, ts, body, sig);
  }

  /* Commands posted in the wake channel. */
  function fromPost(secret, text) {
    const m = POST_RE.exec(String(text || '').trim());
    if (!m) return { ok: false, why: 'not in the aegis.cmd format' };
    const b64 = m[2].replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
    const bytes = unbase64(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    if (!bytes) return { ok: false, why: 'not in the aegis.cmd format' };
    return open(secret, m[1], utf8Text(bytes), `sha256=${m[3]}`);
  }

  async function refuse(ctx, why) {
    await kv.set(ctx, 'mother_cmd_err', String(why).slice(0, 120));
    await kv.set(ctx, 'mother_cmd_err_at', nowSec());
  }

  async function failureCounts(since) {
    const rows = await db.all(sql`SELECT kind, source, sum(n) AS n FROM aegis_fail_log WHERE at >= ${since} GROUP BY kind, source ORDER BY n DESC LIMIT 200`);
    const byKind = {};
    for (const r of rows) byKind[r.kind] = (byKind[r.kind] || 0) + Number(r.n);
    return { byKind, top: rows.slice(0, 5).map((r) => ({ kind: r.kind, source: r.source, n: Number(r.n) })) };
  }

  /* One command: {status: 'done' | 'refused' | 'failed', result, changed}. */
  async function execute(ctx, cmd, args) {
    const now = nowSec();
    if (cmd === 'ping') return { status: 'done', result: { pong: true, version: VERSION } };
    if (cmd === 'status') return { status: 'done', result: { version: VERSION, ...(await dailyPayload(ctx)) } };
    if (cmd === 'errors') {
      const f = await failureCounts(now - 86400);
      return { status: 'done', result: { errors_24h: await count(sql`SELECT count(*) AS n FROM aegis_errors WHERE at >= ${now - 86400}`), failures_24h: f.byKind, top_failures_24h: f.top } };
    }
    if (cmd === 'notify_owner') {
      const text = String(args.text || '').trim().slice(0, 1000);
      return text ? { status: 'done', result: { delivered: true }, text } : { status: 'failed', result: 'no text' };
    }
    if (cmd === 'shutdown') return { status: 'done', result: { changed: await shutdown(ctx, 0) }, changed: true };
    if (cmd === 'activate') return { status: 'done', result: { changed: await activate(ctx, 0) }, changed: true };
    if (cmd === 'pause_jobs' || cmd === 'resume_jobs') {
      const want = cmd === 'resume_jobs';
      const was = globals.on(await kv.all(ctx), 'g_jobs');
      if (was !== want) await globals.setFlag(ctx, 0, 'g_jobs', want);
      return { status: 'done', result: { changed: was !== want }, changed: true };
    }
    if (cmd === 'suspend_chat' || cmd === 'unsuspend_chat') {
      const chatId = toInt(args.chat_id);
      if (!chatId || chatId > 0 || !(await chats.get(chatId))) return { status: 'failed', result: 'unknown chat' };
      const r = await globals.suspend(ctx, 0, chatId, cmd === 'suspend_chat');
      return r === 'full' ? { status: 'failed', result: 'too many suspended chats' } : { status: 'done', result: { changed: r === 'done' }, changed: true, chatId };
    }
    return { status: 'refused', result: 'unknown command' };
  }

  /*
   * A checked document's commands, each at most once (its id): run what the owner allows, refuse the rest.
   * Gives what was taken — [{id, cmd, status, result, changed, text, chatId}] — for the owner's notice.
   */
  async function take(ctx, list, via) {
    const c = await config(ctx);
    const taken = [];
    for (const { id, cmd, args } of list) {
      const r = await db.run(sql`INSERT INTO aegis_mother_cmds (id, at, via, cmd) VALUES (${id}, ${nowSec()}, ${via}, ${cmd}) ON CONFLICT(id) DO NOTHING`);
      if (!r.rowsAffected) continue; /* done before: a copy or a repeat delivery */
      let out;
      if (!CMDS[cmd]) out = { status: 'refused', result: 'unknown command' };
      else if (!allows(c.cmds, cmd)) out = { status: 'refused', result: c.cmds ? 'not allowed: questions only' : 'commands are off' };
      else {
        try {
          out = await execute(ctx, cmd, args);
        } catch (err) {
          out = { status: 'failed', result: String((err && err.name) || 'Error').slice(0, 40) };
        }
      }
      await db.run(sql`UPDATE aegis_mother_cmds SET status = ${out.status}, result = ${JSON.stringify(out.result).slice(0, 1500)} WHERE id = ${id}`);
      await audit.log(0, 'system.mother_cmd', { target: cmd, details: { id, via, status: out.status } });
      taken.push({ id, cmd, ...out });
    }
    return taken;
  }

  const recent = (n = 5) => db.all(sql`SELECT * FROM aegis_mother_cmds ORDER BY at DESC, rowid DESC LIMIT ${n}`);
  const unreported = () => db.all(sql`SELECT * FROM aegis_mother_cmds WHERE reported = 0 ORDER BY at, rowid LIMIT 10`);

  /* Housekeeping: the newest MOTHER_CMD_KEEP commands stay (and every one still inside the time window). */
  async function sweep(now) {
    const edge = await db.get(sql`SELECT at FROM aegis_mother_cmds ORDER BY at DESC LIMIT 1 OFFSET ${MOTHER_CMD_KEEP}`);
    if (!edge) return 0;
    const r = await db.run(sql`DELETE FROM aegis_mother_cmds WHERE at <= ${Math.min(Number(edge.at), now - MOTHER_CMD_WINDOW_SEC * 2)}`);
    return r.rowsAffected || 0;
  }

  /*
   * After every update (jobs.afterUpdate): what the update noted on ctx.mother (core/util.js noteMother), once a
   * day the daily counts, the results of commands not reported yet, and — commands on and nothing else to send —
   * a poll at most every MOTHER_POLL_SEC. Each answer may carry commands (taken, then onTaken(ctx, taken) — the
   * owner's notice); their results ride on the next report. At most MOTHER_PER_UPDATE + 1 reports, none after
   * the first that fails.
   */
  async function flush(ctx, { daily = true, onTaken = null } = {}) {
    const noted = (ctx && ctx.mother) || [];
    if (ctx) ctx.mother = [];
    const c = await config(ctx);
    if (!c.on) return 0;
    const now = nowSec();
    const out = [];
    if (daily && (await kv.claim('mother_day_at', now, 86400))) out.push(['daily', await dailyPayload(ctx)]);
    let errorTaken = false;
    for (const [kind, payload] of noted) {
      if (kind === 'error') {
        if (errorTaken || !(await kv.claim('mother_errev_at', now, MOTHER_ERROR_EVERY_SEC))) continue;
        errorTaken = true;
      }
      out.push([kind, payload]);
    }
    out.splice(MOTHER_PER_UPDATE);
    const results = async () => {
      const rows = await unreported();
      if (!rows.length) return null;
      return ['result', { results: rows.map((r) => ({ id: r.id, cmd: r.cmd, via: r.via, status: r.status, result: parseJson(r.result, r.result), at: Number(r.at) })) }, rows.map((r) => r.id)];
    };
    const first = await results();
    if (first) out.push(first);
    if (!out.length && c.cmds && (await kv.claim('mother_poll_at', now, MOTHER_POLL_SEC))) out.push(['poll', { commands: c.cmds }]);
    let sent = 0;
    for (let i = 0; i < out.length && i <= MOTHER_PER_UPDATE; i += 1) {
      const [kind, payload, ids] = out[i];
      const { problem, res } = await exchange(c.url, c.secret, kind, payload);
      await remember(ctx, problem);
      if (problem) {
        if (kind === 'daily') await kv.set(ctx, 'mother_day_at', now - 86400 + 3600); /* the daily report: again in an hour */
        break;
      }
      sent += 1;
      if (ids) for (const id of ids) await db.run(sql`UPDATE aegis_mother_cmds SET reported = 1 WHERE id = ${id}`);
      if (!c.cmds) continue;
      const doc = await fromReply(c.secret, res);
      if (!doc) continue;
      if (!doc.ok) {
        await refuse(ctx, `${doc.why} (in an answer)`);
        if (onTaken) await onTaken(ctx, [], doc.why);
        continue;
      }
      const taken = await take(ctx, doc.list, 'reply');
      if (taken.length && onTaken) await onTaken(ctx, taken, null);
      /* their results go back at once when this was the last report planned */
      if (taken.length && i === out.length - 1) {
        const more = await results();
        if (more) out.push(more);
      }
    }
    return sent;
  }

  return { CMDS, LEVELS, okUrl, okSecret, sign, newSecret, config, post, connect, ping, disconnect, setCommands, isPost, fromPost, refuse, take, recent, sweep, flush };
})();

/* ---------- ⭐ Stars paid to the bot: «support Aegis», once or every month ----------
 * Off until the owner switches it on (/staff → ⭐). aegis_kv: don_on ('1' = the support button shows), don_amounts
 * (one of AMOUNT_SETS), don_month (one of MONTHLY; 0 = no monthly support), stars_total (Stars received, minus refunds).
 * An invoice's payload is don:<stars> or sub:<stars>; the pre-checkout check (ui/admin.js) compares it with what is
 * offered now. Payments land in aegis_payments by telegram_payment_charge_id (a repeat delivery is one row).
 * The Stars go to the bot's balance in Telegram: withdrawing or spending them is done in Telegram, not here.
 */
export const stars = (() => {
  const AMOUNT_SETS = ['10,50,100', '50,100,500', '100,500,1000', '250,1000,2500'];
  const MONTHLY = [0, 50, 100, 250, 500, 1000];
  const PAYLOAD = /^(don|sub):(\d{1,5})$/;

  async function config(ctx) {
    const s = await kv.all(ctx);
    const set = AMOUNT_SETS.includes(s.don_amounts) ? s.don_amounts : AMOUNT_SETS[1];
    const month = s.don_month !== undefined && s.don_month !== null && MONTHLY.includes(Number(s.don_month)) ? Number(s.don_month) : 100;
    return { on: s.don_on === '1', set, amounts: set.split(',').map(Number), month, total: toInt(s.stars_total) || 0, gifts: s.gift_on === '1' };
  }

  /* What the owner offers now: null when this payment may go ahead, else why not. */
  function check(cfg, payload, currency, total) {
    const m = PAYLOAD.exec(String(payload || ''));
    if (!cfg.on) return 'off';
    if (!m || currency !== 'XTR' || Number(m[2]) !== Number(total)) return 'bad';
    if (m[1] === 'don' ? !cfg.amounts.includes(Number(m[2])) : cfg.month !== Number(m[2])) return 'changed';
    return null;
  }

  async function setFlag(ctx, actorId, on) {
    await kv.set(ctx, 'don_on', on ? '1' : '0');
    await audit.log(actorId, 'system.stars_support', { details: { on } });
  }
  async function nextAmounts(ctx, actorId) {
    const cur = (await config(ctx)).set;
    const next = AMOUNT_SETS[(AMOUNT_SETS.indexOf(cur) + 1) % AMOUNT_SETS.length];
    await kv.set(ctx, 'don_amounts', next);
    await audit.log(actorId, 'system.stars_amounts', { details: { amounts: next } });
  }
  async function nextMonthly(ctx, actorId) {
    const cur = (await config(ctx)).month;
    const next = MONTHLY[(MONTHLY.indexOf(cur) + 1) % MONTHLY.length];
    await kv.set(ctx, 'don_month', String(next));
    await audit.log(actorId, 'system.stars_monthly', { details: { month: next } });
  }

  /* A successful_payment: the new row's id, or 0 when it was recorded before. */
  async function record(ctx, userId, p) {
    const sub = /^sub:/.test(String(p.invoice_payload || ''));
    const now = nowSec();
    /* a renewal keeps the supporter's choice about the 💫 badge */
    const prev = sub ? await db.get(sql`SELECT badge FROM aegis_payments WHERE user_id = ${userId} AND at >= ${now - 64 * 86400} AND kind = 'month'
      ORDER BY at DESC LIMIT 1`) : null;
    const head = String(p.invoice_payload || '').split(':')[0];
    const kind = sub ? 'month' : (head === 'gft' ? 'gift' : (head === 'gol' ? 'goal' : 'once'));
    const r = await db.run(sql`INSERT INTO aegis_payments (at, user_id, kind, amount, charge, sub_until, recurring, badge)
      VALUES (${now}, ${userId}, ${kind}, ${Number(p.total_amount) || 0}, ${String(p.telegram_payment_charge_id)},
        ${Number(p.subscription_expiration_date) || 0}, ${p.is_recurring && !p.is_first_recurring ? 1 : 0}, ${prev && Number(prev.badge) ? 1 : 0})
      ON CONFLICT(charge) DO NOTHING RETURNING id`);
    const id = r.rows && r.rows[0] ? Number(r.rows[0].id) : 0;
    if (id) await kv.incr(ctx, 'stars_total', Number(p.total_amount) || 0);
    return id;
  }

  const get = (id) => db.get(sql`SELECT * FROM aegis_payments WHERE id = ${id}`);
  const byCharge = (charge) => db.get(sql`SELECT * FROM aegis_payments WHERE charge = ${String(charge)}`);
  const recent = (limit, offset = 0) => db.all(sql`SELECT * FROM aegis_payments ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}`);

  /* Marked refunded (once); gives true when it changed. */
  async function markRefunded(ctx, row) {
    const r = await db.run(sql`UPDATE aegis_payments SET refunded = 1 WHERE id = ${row.id} AND refunded = 0`);
    if (!r.rowsAffected) return false;
    await kv.incr(ctx, 'stars_total', -Number(row.amount));
    await gifts.onRefunded(row.charge); /* a gift's or a goal share's payment: the present is refunded too */
    return true;
  }

  async function totals(now) {
    const m = await db.get(sql`SELECT count(*) AS n, coalesce(sum(amount), 0) AS s FROM aegis_payments WHERE at >= ${now - 30 * 86400} AND refunded = 0`);
    const subs = await db.get(sql`SELECT count(*) AS n FROM (SELECT DISTINCT user_id FROM aegis_payments
      WHERE at >= ${now - 32 * 86400} AND kind = 'month' AND sub_until > ${now} AND refunded = 0 AND canceled = 0)`);
    return { n30: Number(m.n), s30: Number(m.s), monthly: Number(subs.n) };
  }

  /* A member's live monthly support: {badge} or null (refunded or past its month: none). */
  async function supporter(userId, now) {
    const r = await db.get(sql`SELECT max(badge) AS badge, count(*) AS n FROM aegis_payments
      WHERE user_id = ${userId} AND at >= ${now - 32 * 86400} AND kind = 'month' AND sub_until > ${now} AND refunded = 0`);
    return r && Number(r.n) ? { badge: !!Number(r.badge) } : null;
  }
  /* Shows or hides the 💫 badge on the member's live monthly payments; gives the new state. */
  async function setBadge(userId, on, now) {
    await db.run(sql`UPDATE aegis_payments SET badge = ${on ? 1 : 0} WHERE user_id = ${userId} AND at >= ${now - 32 * 86400} AND kind = 'month'`);
    return on;
  }
  /* Everyone who shows the 💫 badge now (monthly supporters are few: one query for a whole card or leaderboard). */
  async function badged(now) {
    const rows = await db.all(sql`SELECT DISTINCT user_id FROM aegis_payments
      WHERE at >= ${now - 32 * 86400} AND kind = 'month' AND sub_until > ${now} AND refunded = 0 AND badge = 1 LIMIT 1000`);
    return new Set(rows.map((r) => Number(r.user_id)));
  }

  /* ----- 🎁 Telegram gifts for contest winners (sendGift: paid from the bot's own Stars; the receiver can't turn them into Stars) ----- */
  const GIFT_CHOICES = 8;

  async function setGifts(ctx, actorId, on) {
    await kv.set(ctx, 'gift_on', on ? '1' : '0');
    await audit.log(actorId, 'system.stars_gifts', { details: { on } });
  }

  /* The gifts Aegis can send now (getAvailableGifts), cheapest first, one per price: [{id, stars, emoji}]. */
  async function giftChoices(ctx) {
    const r = await tryCall(ctx, 'getAvailableGifts', {}, 'gifts-list');
    const all = (r && Array.isArray(r.gifts) ? r.gifts : []).filter((g) => g && g.id && !g.is_premium && Number(g.star_count) > 0
      && (g.remaining_count === undefined || Number(g.remaining_count) > 0)
      && (g.personal_remaining_count === undefined || Number(g.personal_remaining_count) > 0));
    all.sort((a, b) => Number(a.star_count) - Number(b.star_count));
    const out = [];
    for (const g of all) {
      if (out.length >= GIFT_CHOICES) break;
      if (out.some((x) => x.stars === Number(g.star_count))) continue;
      out.push({ id: String(g.id), stars: Number(g.star_count), emoji: (g.sticker && g.sticker.emoji) || '🎁' });
    }
    return out;
  }

  /* A contest's gift to one winner, at most once per contest and winner: null when sent, else why not. */
  async function sendPrize(ctx, contest, userId, text) {
    const ins = await db.run(sql`INSERT INTO aegis_gifts (at, chat_id, contest_id, user_id, gift_id, stars)
      VALUES (${nowSec()}, ${Number(contest.chat_id)}, ${Number(contest.id)}, ${userId}, ${String(contest.gift_id)}, ${Number(contest.gift_stars) || 0})
      ON CONFLICT(contest_id, user_id) DO NOTHING RETURNING id`);
    const id = ins.rows && ins.rows[0] ? Number(ins.rows[0].id) : 0;
    if (!id) return 'already';
    try {
      await call(ctx, 'sendGift', { user_id: userId, gift_id: String(contest.gift_id), text: [...String(text || '')].slice(0, 128).join('') }, 'contest-gift');
    } catch (err) {
      const why = describeError(err);
      await db.run(sql`UPDATE aegis_gifts SET error = ${why.slice(0, 300)} WHERE id = ${id}`);
      return why;
    }
    await db.run(sql`UPDATE aegis_gifts SET ok = 1 WHERE id = ${id}`);
    return null;
  }

  async function giftTotals(now) {
    const r = await db.get(sql`SELECT count(*) AS n, coalesce(sum(stars), 0) AS s FROM aegis_gifts WHERE at >= ${now - 30 * 86400} AND ok = 1`);
    return { n30: Number(r.n), s30: Number(r.s) };
  }

  /* The bot's balance as Telegram reports it (getMyStarBalance), or null. */
  async function balance(ctx) {
    const b = await tryCall(ctx, 'getMyStarBalance', {}, 'stars-balance');
    return b && Number.isFinite(Number(b.amount)) ? Number(b.amount) : null;
  }

  /* Refunds a payment (refundStarPayment): null when done, else Telegram's answer. */
  async function refund(ctx, actorId, row) {
    try {
      await call(ctx, 'refundStarPayment', { user_id: Number(row.user_id), telegram_payment_charge_id: row.charge }, 'stars-refund');
    } catch (err) {
      if (!/CHARGE_ALREADY_REFUNDED/i.test(describeError(err))) return describeError(err);
    }
    await markRefunded(ctx, row);
    await audit.log(actorId, 'system.stars_refund', { target: String(row.user_id), details: { id: Number(row.id), amount: Number(row.amount) } });
    return null;
  }

  /* Stops (canceled) or resumes a monthly support's renewal (editUserStarSubscription). */
  async function renewal(ctx, actorId, row, canceled) {
    try {
      await call(ctx, 'editUserStarSubscription', { user_id: Number(row.user_id), telegram_payment_charge_id: row.charge, is_canceled: !!canceled }, 'stars-renewal');
    } catch (err) {
      return describeError(err);
    }
    await db.run(sql`UPDATE aegis_payments SET canceled = ${canceled ? 1 : 0} WHERE id = ${row.id}`);
    await audit.log(actorId, canceled ? 'system.stars_stop' : 'system.stars_resume', { target: String(row.user_id), details: { id: Number(row.id) } });
    return null;
  }

  return { AMOUNT_SETS, MONTHLY, config, check, setFlag, nextAmounts, nextMonthly, record, get, byCharge, recent, markRefunded, totals, supporter, setBadge, badged,
    setGifts, giftChoices, sendPrize, giftTotals, balance, refund, renewal };
})();

/* ---------- 💝 Gifts to the bot's creator (OWNER_ID) ----------
 * Symbolic gifts are free: a rose, a cup of tea, a prayer… with an optional note, named or anonymous. Nothing is paid
 * and nothing is sent in Telegram: the owner gets a card and may thank, answer, put the note on the gift wall or block
 * the giver (an anonymous giver stays anonymous: the card's buttons carry the gift's id, never the person's).
 * Telegram gifts (paid in Stars; the bot sends them to the owner with sendGift, the giver's name in the gift's text) and
 * group goals (many givers' Stars buy the owner Telegram Premium or a gift) use invoices like «support» does:
 * payloads gft:<present id> and gol:<present id> (ui/owner.js checks them before Telegram takes the Stars).
 * Settings: aegis_kv gv_cfg (one JSON value, see DEFAULTS); gv_seen = the newest gift the owner has looked at.
 * Tables: aegis_presents, aegis_givers, aegis_goals.
 */
export const gifts = (() => {
  /* the everyday gifts, four per keyboard row; ❤ and 🕊 need the emoji form (U+FE0F) */
  const ITEMS = [
    ['rose', '🌹'], ['tulip', '🌷'], ['bouquet', '💐'], ['sunflower', '🌻'],
    ['tea', '☕'], ['chocolate', '🍫'], ['cake', '🍰'], ['sweets', '🧁'],
    ['heart', '❤\uFE0F'], ['hug', '🤗'], ['applause', '👏'], ['thanks', '🙏'],
    ['prayer', '🤲'], ['luck', '🍀'], ['dove', '🕊\uFE0F'], ['sapling', '🌱'],
    ['letter', '💌'], ['trophy', '🏆'], ['crown', '👑'], ['diamond', '💎'],
  ];
  /* gifts of a season, shown only around its days (the giver's own calendar day); bday = the owner's birthday, if set.
   * The Persian ones go by the Persian calendar: Mehregan 16 Mehr, Sadeh 10 Bahman, Sepandarmazgan 29 Bahman, Iran's Teacher's Day 12 Ordibehesht. */
  const jal = (g, m, a, b) => {
    const [, jm, jd] = toJalali(g.y, g.m, g.d);
    return jm === m && jd >= a && jd <= b;
  };
  const OCCASIONS = [
    { code: 'yalda', items: [['melon', '🍉'], ['hafez', '📖'], ['candle', '🕯\uFE0F']], on: (g) => g.m === 12 && g.d >= 18 && g.d <= 23 },
    { code: 'newyear', items: [['tree', '🎄'], ['snowman', '⛄'], ['fireworks', '🎆']], on: (g) => (g.m === 12 && g.d >= 24) || (g.m === 1 && g.d <= 2) },
    { code: 'nowruz', items: [['sabzeh', '🌿'], ['goldfish', '🐟'], ['egg', '🥚']], on: (g) => (g.m === 3 && g.d >= 17) || (g.m === 4 && g.d <= 3) },
    { code: 'mehregan', items: [['apple', '🍎'], ['grapes', '🍇'], ['mirror', '🪞']], on: (g) => jal(g, 7, 14, 17) },
    { code: 'sadeh', items: [['fire', '🔥'], ['nuts', '🥜']], on: (g) => jal(g, 11, 9, 11) },
    { code: 'sepand', items: [['blossom', '🌸'], ['earth', '🌍']], on: (g) => jal(g, 11, 27, 30) },
    { code: 'teacher', items: [['books', '📚'], ['owl', '🦉']], on: (g) => jal(g, 2, 11, 13) },
    { code: 'bday', items: [['bcake', '🎂'], ['popper', '🎉']], on: null },
  ];
  /* one gift a week, each with its own meaning (weeks from Monday) */
  const WEEKLY = [['kite', '🪁'], ['lantern', '🏮'], ['compass', '🧭'], ['key', '🔑'], ['star', '🌟'], ['rainbow', '🌈'], ['bell', '🔔'],
    ['feather', '🪶'], ['shell', '🐚'], ['sunrise', '🌅'], ['bridge', '🌉'], ['chime', '🎐']];
  const weekly = (now) => WEEKLY[Math.floor((Math.floor(now / 86400) + 3) / 7) % WEEKLY.length];
  /* what members can give a group's admins (a reply with /gift) */
  const ADMIN_ITEMS = ['rose', 'tulip', 'tea', 'chocolate', 'heart', 'applause', 'thanks', 'trophy'];
  const EMOJI = new Map([...ITEMS, ...OCCASIONS.flatMap((o) => o.items), ...WEEKLY]);
  /* levels by symbolic gifts given: 🌱 1 · 🌿 5 · 🌳 15 · 🌟 40 · 👑 100 */
  const LEVELS = [[1, '🌱'], [5, '🌿'], [15, '🌳'], [40, '🌟'], [100, '👑']];
  function levelOf(n) {
    let i = 0;
    while (i < LEVELS.length && Number(n) >= LEVELS[i][0]) i += 1;
    return { i, emoji: i ? LEVELS[i - 1][1] : '', next: LEVELS[i] ? { i: i + 1, at: LEVELS[i][0], emoji: LEVELS[i][1] } : null };
  }
  /* the owner's own gifts (gv_cfg.custom: {c: 'c<n>', e, n: name, m: meaning, off}); kept after removal so old gifts still show */
  const CUSTOM_ON = 8;
  const CUSTOM_KEEP = 24;
  const CUSTOM_NAME = 24;
  const CUSTOM_MEANING = 100;
  let CUSTOM = new Map();
  const LIMITS = [1, 3, 5, 10];
  const NOTIFY = ['a', 'n', '0']; /* every gift · only gifts with a note · none (the inbox keeps them) */
  const DEFAULTS = { on: true, limit: 3, notes: true, wall: true, notify: 'a', name: '', bday: '', tg: false, wish: [], direct: false, user: '', digest: true,
    custom: [], capsule: true, recap: true };
  const NOTE_MAX = 300;
  const WORDS_MAX = 90; /* a Telegram gift's text is 128 characters at most, the giver's name included */
  const NAME_MAX = 32;
  const WISH_MAX = 6;
  const PREMIUM = { 3: 1000, 6: 1500, 12: 2500 }; /* giftPremiumSubscription: Telegram's fixed prices */
  const RETRY = [300, 900, 3600, 3 * 3600, 6 * 3600]; /* then a Telegram gift is refunded; a goal waits for the owner */
  const LINK = /(https?:\/\/|www\.|t\.me\/|telegram\.(me|dog)\/|tg:\/\/|@[A-Za-z][A-Za-z0-9_]{3,})/i;
  const ID_RE = /^\d{1,24}$/;

  const emojiOf = (code) => EMOJI.get(code) || (CUSTOM.get(code) || {}).e || '💝';
  const known = (code) => EMOJI.has(code) || CUSTOM.has(code);
  const customOf = (code) => CUSTOM.get(code) || null;
  const okCustom = (x) => x && /^c\d{1,4}$/.test(String(x.c)) && typeof x.e === 'string' && x.e.length >= 1 && x.e.length <= 16
    && typeof x.n === 'string' && x.n.length >= 1 && [...x.n].length <= CUSTOM_NAME && typeof (x.m || '') === 'string' && [...(x.m || '')].length <= CUSTOM_MEANING;

  async function config(ctx) {
    const s = await kv.all(ctx);
    const raw = parseJson(s.gv_cfg, {}) || {};
    const c = { ...DEFAULTS, ...raw };
    const custom = (Array.isArray(c.custom) ? c.custom : []).filter(okCustom).slice(-CUSTOM_KEEP)
      .map((x) => ({ c: String(x.c), e: x.e, n: x.n, m: x.m || '', off: x.off === true }));
    CUSTOM = new Map(custom.map((x) => [x.c, x]));
    return {
      on: c.on !== false, limit: LIMITS.includes(Number(c.limit)) ? Number(c.limit) : DEFAULTS.limit, notes: c.notes !== false, wall: c.wall !== false,
      notify: NOTIFY.includes(c.notify) ? c.notify : 'a', name: String(c.name || '').slice(0, 64), bday: /^[jg]:\d{2}-\d{2}$/.test(String(c.bday)) ? c.bday : '',
      tg: c.tg === true, wish: Array.isArray(c.wish) ? c.wish.filter((x) => ID_RE.test(String(x))).map(String).slice(0, WISH_MAX) : [],
      direct: c.direct === true, user: /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(String(c.user)) ? c.user : '',
      digest: c.digest !== false, custom, capsule: c.capsule !== false, recap: c.recap !== false,
      seen: toInt(s.gv_seen) || 0,
    };
  }

  async function setConfig(ctx, actorId, patch, action) {
    const { seen, ...cur } = await config(ctx);
    await kv.set(ctx, 'gv_cfg', JSON.stringify({ ...cur, ...patch }));
    await audit.log(actorId, `system.gifts_${action}`, { details: patch });
  }
  const nextLimit = (cur) => LIMITS[(LIMITS.indexOf(cur) + 1) % LIMITS.length];
  const nextNotify = (cur) => NOTIFY[(NOTIFY.indexOf(cur) + 1) % NOTIFY.length];
  const markSeen = (ctx, id) => kv.set(ctx, 'gv_seen', String(id));

  /* The owner's birthday from what they typed: «1375/6/15» (Persian calendar), «1990-09-06», or month/day in the
   * owner's own calendar (Persian for fa). Gives 'j:MM-DD' / 'g:MM-DD', or null. */
  function parseBirthday(text, lang) {
    const s = asciiDigits(String(text || '').trim());
    const pad = (n) => String(n).padStart(2, '0');
    let m = /^(\d{4})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{1,2})$/.exec(s);
    let cal;
    let mo;
    let d;
    if (m) {
      cal = Number(m[1]) < 1700 ? 'j' : 'g';
      mo = Number(m[2]);
      d = Number(m[3]);
    } else {
      m = /^(\d{1,2})\s*[/.-]\s*(\d{1,2})$/.exec(s);
      if (!m) return null;
      cal = lang === 'fa' ? 'j' : 'g';
      mo = Number(m[1]);
      d = Number(m[2]);
    }
    const max = cal === 'j' ? (mo <= 6 ? 31 : 30) : [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
    if (!(mo >= 1 && mo <= 12) || !(d >= 1 && d <= max)) return null;
    return `${cal}:${pad(mo)}-${pad(d)}`;
  }

  /* Can this gift be given now? The everyday ones (a letter only while notes are on), this week's, the seasons' and the owner's own. */
  function giftable(cfg, code, now, tz) {
    if (!cfg.on) return false;
    if (code === 'letter') return cfg.notes;
    if (ITEMS.some(([c]) => c === code) || weekly(now)[0] === code) return true;
    if (occasions(cfg, now, tz).some((o) => o.items.some(([c]) => c === code))) return true;
    const x = CUSTOM.get(code);
    return !!x && !x.off;
  }
  /* A gift the owner adds, as typed: «🪔 Lamp — a symbol of light» (an emoji, a name, then a meaning after — : or a new line). */
  function parseCustom(text) {
    const s = String(text || '').replace(/[\u0000-\u0009\u000B-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '').trim();
    const m = /^(\p{Extended_Pictographic}(?:\uFE0F|\u20E3|[\u{1F3FB}-\u{1F3FF}]|\u200D\p{Extended_Pictographic}\uFE0F?)*)\s*([^\n]+?)(?:\s*(?:—|–|:|\n|-\s)\s*([^]*))?$/u.exec(s);
    if (!m) return { error: 'format' };
    const name = m[2].trim();
    const meaning = String(m[3] || '').replace(/\s+/g, ' ').trim();
    if (!name || LINK.test(name) || LINK.test(meaning)) return { error: 'link' };
    if ([...name].length > CUSTOM_NAME || [...meaning].length > CUSTOM_MEANING) return { error: 'long' };
    return { e: m[1], n: name, m: meaning };
  }

  /* Is `now` within a day of the birthday, in time zone tz (minutes)? */
  function isBirthday(bday, now, tz) {
    const m = /^([jg]):(\d{2})-(\d{2})$/.exec(String(bday || ''));
    if (!m) return false;
    for (const shift of [-1, 0, 1]) {
      const g = dateOf(now + shift * 86400, tz);
      const [, jm, jd] = m[1] === 'j' ? toJalali(g.y, g.m, g.d) : [0, g.m, g.d];
      if (jm === Number(m[2]) && jd === Number(m[3])) return true;
    }
    return false;
  }

  /* The occasions on now for someone in time zone tz: [{code, items}] */
  function occasions(cfg, now, tz) {
    const g = dateOf(now, tz);
    return OCCASIONS.filter((o) => (o.on ? o.on(g) : isBirthday(cfg.bday, now, tz)));
  }

  /* A note as the giver typed it: { note } or { error: 'empty' | 'link' | 'long' } (links and @names never reach the wall). */
  function cleanNote(text, max = NOTE_MAX) {
    const s = String(text || '').replace(/[\u0000-\u0008\u000B-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (!s) return { error: 'empty' };
    if (LINK.test(s)) return { error: 'link' };
    if ([...s].length > max) return { error: 'long' };
    return { note: s };
  }
  function cleanName(text) {
    const s = String(text || '').replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '').trim();
    if (!s || LINK.test(s) || [...s].length > NAME_MAX) return null;
    return s;
  }

  /* ----- presents ----- */
  const get = (id) => db.get(sql`SELECT * FROM aegis_presents WHERE id = ${Number(id) || 0}`);
  async function mine(userId, id) {
    const r = await get(id);
    return r && Number(r.user_id) === Number(userId) ? r : null;
  }
  /* A new draft for the giver (their older draft of the same kind goes, so an old invoice for it is refused): its id. */
  async function draft(userId, { kind, item, emoji, stars = 0, upStars = 0 }, now) {
    await db.run(sql`DELETE FROM aegis_presents WHERE user_id = ${userId} AND status = 'draft' AND kind = ${kind}`);
    const r = await db.run(sql`INSERT INTO aegis_presents (at, user_id, kind, item, emoji, stars, up_stars, status)
      VALUES (${now}, ${userId}, ${kind}, ${String(item)}, ${String(emoji || '')}, ${stars}, ${upStars}, 'draft') RETURNING id`);
    return r.rows && r.rows[0] ? Number(r.rows[0].id) : 0;
  }
  const setNote = (id, note) => db.run(sql`UPDATE aegis_presents SET note = ${String(note || '')} WHERE id = ${id} AND status = 'draft'`);
  const setAnon = (id, on) => db.run(sql`UPDATE aegis_presents SET anon = ${on ? 1 : 0} WHERE id = ${id} AND status = 'draft'`);
  const setUp = (id, on) => db.run(sql`UPDATE aegis_presents SET up = ${on ? 1 : 0} WHERE id = ${id} AND status = 'draft' AND up_stars > 0`);
  const setThanked = (id, v) => db.run(sql`UPDATE aegis_presents SET thanked = ${v} WHERE id = ${id}`);
  const setPinned = (id, on) => db.run(sql`UPDATE aegis_presents SET pinned = ${on ? 1 : 0} WHERE id = ${id}`);
  const total = (row) => Number(row.stars) + (Number(row.up) ? Number(row.up_stars) : 0);

  const giver = (userId) => db.get(sql`SELECT * FROM aegis_givers WHERE user_id = ${userId}`);
  async function bump(userId, { n = 0, stars: s = 0 }, now) {
    await db.run(sql`INSERT INTO aegis_givers (user_id, gifts, stars, first_at, last_at) VALUES (${userId}, ${n}, ${s}, ${now}, ${now})
      ON CONFLICT(user_id) DO UPDATE SET gifts = gifts + ${n}, stars = stars + ${s}, last_at = ${now}`);
  }
  async function setShown(userId, on, now) {
    await db.run(sql`INSERT INTO aegis_givers (user_id, first_at, last_at, shown) VALUES (${userId}, ${now}, 0, ${on ? 1 : 0})
      ON CONFLICT(user_id) DO UPDATE SET shown = ${on ? 1 : 0}`);
  }
  async function setBlocked(actorId, userId, on, now) {
    await db.run(sql`INSERT INTO aegis_givers (user_id, first_at, last_at, blocked) VALUES (${userId}, ${now}, 0, ${on ? 1 : 0})
      ON CONFLICT(user_id) DO UPDATE SET blocked = ${on ? 1 : 0}`);
    await audit.log(actorId, on ? 'system.gifts_block' : 'system.gifts_unblock', { target: String(userId) });
  }
  const blockedList = (limit) => db.all(sql`SELECT * FROM aegis_givers WHERE blocked = 1 ORDER BY user_id LIMIT ${limit}`);
  async function blockedCount() {
    const r = await db.get(sql`SELECT count(*) AS n FROM (SELECT 1 FROM aegis_givers WHERE blocked = 1 LIMIT 10000)`);
    return Number(r.n);
  }
  /* has this giver ever given a gift with their name on it? (an anonymous-only giver stays hidden in the blocked list) */
  async function everNamed(userId) {
    return !!(await db.get(sql`SELECT id FROM aegis_presents WHERE user_id = ${userId} AND status != 'draft' AND anon = 0 LIMIT 1`));
  }

  async function givenToday(userId, now) {
    const r = await db.get(sql`SELECT count(*) AS n FROM aegis_presents WHERE user_id = ${userId} AND at >= ${now - 86400} AND kind = 's' AND status IN ('sent', 'sealed')`);
    return Number(r.n);
  }

  /* Gives a symbolic draft: null when given, else why not: closed · blocked · limit · note (a letter needs words) · gone.
   * Counts the giver's days in a row by their own calendar day (tz: minutes). */
  async function give(ctx, row, now, tz = 0, openAt = 0) {
    const cfg = await config(ctx);
    if (!cfg.on) return 'closed';
    if (row.opens && !openAt) return 'capsule';
    const g = await giver(Number(row.user_id));
    if (g && Number(g.blocked)) return 'blocked';
    if ((await givenToday(Number(row.user_id), now)) >= cfg.limit) return 'limit';
    if (row.item === 'letter' && !String(row.note || '').trim()) return 'note';
    const r = await db.run(sql`UPDATE aegis_presents SET status = ${openAt ? 'sealed' : 'sent'}, at = ${now}, next_at = ${openAt ? Number(openAt) : 0},
      note = ${cfg.notes ? String(row.note || '') : ''} WHERE id = ${row.id} AND status = 'draft' AND kind = 's'`);
    if (!r.rowsAffected) return 'gone';
    await bump(Number(row.user_id), { n: 1 }, now);
    const day = Math.floor((now + tz * 60) / 86400);
    await db.run(sql`UPDATE aegis_givers SET streak = CASE WHEN day = ${day} THEN streak WHEN day = ${day - 1} THEN streak + 1 ELSE 1 END,
      best = max(best, CASE WHEN day = ${day} THEN streak WHEN day = ${day - 1} THEN streak + 1 ELSE 1 END), day = ${day} WHERE user_id = ${Number(row.user_id)}`);
    return null;
  }
  /* a streak still counts today if the last gift was today or yesterday */
  const streakNow = (g, now, tz = 0) => {
    const day = Math.floor((now + tz * 60) / 86400);
    return g && Number(g.day) >= day - 1 ? Number(g.streak) : 0;
  };

  /* The owner's inbox: everything given, newest first (drafts never; a sealed capsule only once it opens). */
  const inbox = (limit, offset = 0) => db.all(sql`SELECT * FROM aegis_presents WHERE status NOT IN ('draft', 'sealed') ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}`);
  async function unseen(seen) {
    const r = await db.get(sql`SELECT count(*) AS n FROM (SELECT 1 FROM aegis_presents WHERE id > ${seen} AND status NOT IN ('draft', 'sealed') LIMIT 1000)`);
    return Number(r.n);
  }
  const latestId = async () => Number(((await db.get(sql`SELECT max(id) AS id FROM aegis_presents`)) || {}).id) || 0;
  /* a person's own latest Stars payments to the bot (/paysupport) */
  const payments = (userId, limit) => db.all(sql`SELECT * FROM aegis_payments WHERE user_id = ${userId} ORDER BY at DESC LIMIT ${limit}`);
  const mineRecent = (userId, limit) => db.all(sql`SELECT * FROM aegis_presents WHERE user_id = ${userId} AND status != 'draft' ORDER BY at DESC LIMIT ${limit}`);

  /* Counts for the owner, the wall and the mother bot: symbolic gifts today / 7 days / ever, givers, Telegram gifts. */
  async function totals(now) {
    return {
      day: await count(sql`SELECT count(*) AS n FROM aegis_presents WHERE at >= ${now - 86400} AND kind = 's' AND status = 'sent'`),
      week: await count(sql`SELECT count(*) AS n FROM aegis_presents WHERE at >= ${now - 7 * 86400} AND kind = 's' AND status = 'sent'`),
      month: await count(sql`SELECT count(*) AS n FROM aegis_presents WHERE at >= ${now - 30 * 86400} AND kind = 's' AND status = 'sent'`),
      all: await count(sql`SELECT count(*) AS n FROM aegis_presents WHERE kind = 's' AND status = 'sent'`),
      people: await count(sql`SELECT count(*) AS n FROM (SELECT 1 FROM aegis_givers WHERE gifts > 0 OR stars > 0 LIMIT 1000000)`),
      people30: await count(sql`SELECT count(*) AS n FROM (SELECT 1 FROM aegis_givers WHERE last_at >= ${now - 30 * 86400} LIMIT 1000000)`),
      tg: await count(sql`SELECT count(*) AS n FROM aegis_presents WHERE kind = 't' AND status = 'sent'`),
      tgStars: await count(sql`SELECT coalesce(sum(stars + up * up_stars), 0) AS n FROM aegis_presents WHERE kind = 't' AND status = 'sent'`),
      tg30: await count(sql`SELECT count(*) AS n FROM aegis_presents WHERE at >= ${now - 30 * 86400} AND kind = 't' AND status = 'sent'`),
      cards: await count(sql`SELECT count(*) AS n FROM aegis_presents WHERE kind = 'c' AND status = 'sent'`),
    };
  }
  /* the symbolic gifts by kind, most given first */
  const byItem = (limit) => db.all(sql`SELECT item, count(*) AS n FROM aegis_presents WHERE kind = 's' AND status = 'sent' GROUP BY item ORDER BY n DESC LIMIT ${limit}`);
  /* givers who chose to be named, by their latest named gift (an anonymous gift never puts anyone here) */
  const friends = (limit) => db.all(sql`SELECT p.user_id AS user_id, max(p.at) AS at FROM
    (SELECT user_id, at FROM aegis_presents WHERE status = 'sent' AND anon = 0 ORDER BY id DESC LIMIT 300) p
    JOIN aegis_givers g ON g.user_id = p.user_id AND g.shown = 1 AND g.blocked = 0 GROUP BY p.user_id ORDER BY at DESC LIMIT ${limit}`);
  const pinned = (limit) => db.all(sql`SELECT * FROM aegis_presents WHERE pinned = 1 ORDER BY at DESC LIMIT ${limit}`);
  /* everyone who shows the 💝 badge: named on the wall, a gift in the last 30 days, not blocked */
  async function badged(now) {
    const rows = await db.all(sql`SELECT user_id FROM aegis_givers WHERE shown = 1 AND blocked = 0 AND last_at >= ${now - 30 * 86400} ORDER BY last_at DESC LIMIT 1000`);
    return new Set(rows.map((r) => Number(r.user_id)));
  }

  /* ----- Telegram gifts (sendGift to the owner) ----- */
  /* The gifts the bot can send now: [{id, stars, up, emoji}], cheapest first; the owner's wishes first of all. */
  async function catalog(ctx, wish = [], limit = 12, order = 'asc') {
    const r = await tryCall(ctx, 'getAvailableGifts', {}, 'gifts-list');
    const all = (r && Array.isArray(r.gifts) ? r.gifts : []).filter((g) => g && g.id && !g.is_premium && Number(g.star_count) > 0
      && (g.remaining_count === undefined || Number(g.remaining_count) > 0)
      && (g.personal_remaining_count === undefined || Number(g.personal_remaining_count) > 0))
      .map((g) => ({ id: String(g.id), stars: Number(g.star_count), up: Number(g.upgrade_star_count) || 0, emoji: (g.sticker && g.sticker.emoji) || '🎁' }));
    all.sort((a, b) => (order === 'desc' ? b.stars - a.stars : a.stars - b.stars));
    const first = wish.map((id) => all.find((g) => g.id === id)).filter(Boolean);
    return [...first, ...all.filter((g) => !wish.includes(g.id))].slice(0, limit);
  }
  async function findGift(ctx, id) {
    return (await catalog(ctx, [], 500)).find((g) => g.id === String(id)) || null;
  }
  /* Sends the owner a Telegram gift: null when Telegram took it, else Telegram's answer. */
  async function sendTg(ctx, row, text) {
    try {
      await call(ctx, 'sendGift', { user_id: OWNER_ID, gift_id: String(row.item), text: [...String(text || '')].slice(0, 128).join(''),
        ...(Number(row.up) ? { pay_for_upgrade: true } : {}) }, 'owner-gift');
    } catch (err) {
      return describeError(err);
    }
    return null;
  }

  /* A paid present (successful_payment): the row, now 'paid', or null when it isn't this giver's draft (or was paid before). */
  async function markPaid(id, userId, charge, now) {
    const r = await db.run(sql`UPDATE aegis_presents SET status = 'paid', charge = ${String(charge)}, at = ${now}
      WHERE id = ${id} AND user_id = ${userId} AND status = 'draft' RETURNING *`);
    return r.rows && r.rows[0] ? r.rows[0] : null;
  }
  async function delivered(row, now) {
    await db.run(sql`UPDATE aegis_presents SET status = 'sent', error = NULL WHERE id = ${row.id}`);
    await bump(Number(row.user_id), { stars: total(row) }, now);
  }
  /* Telegram refused: tried again later; gives false when the tries are used up (time to refund). */
  async function failed(row, why, now) {
    const tries = Number(row.tries) + 1;
    const more = tries <= RETRY.length;
    await db.run(sql`UPDATE aegis_presents SET status = 'retry', tries = ${tries}, next_at = ${more ? now + RETRY[tries - 1] : 0}, error = ${String(why).slice(0, 300)}
      WHERE id = ${row.id}`);
    return more;
  }
  const dueRetries = (now, limit) => db.all(sql`SELECT * FROM aegis_presents WHERE status = 'retry' AND next_at <= ${now} ORDER BY next_at LIMIT ${limit}`);

  /* The Stars of a present go back to the giver: null when done, else Telegram's answer. */
  async function refund(ctx, actorId, row) {
    const pay = row.charge ? await stars.byCharge(row.charge) : null;
    if (!pay) return 'no payment';
    const why = Number(pay.refunded) ? null : await stars.refund(ctx, actorId, pay);
    if (why) return why;
    await onRefunded(row.charge);
    return null;
  }
  /* A refund of a payment (here, or in Telegram): its presents are refunded and a goal's share leaves the count. */
  async function onRefunded(charge) {
    if (!charge) return;
    const r = await db.run(sql`UPDATE aegis_presents SET status = 'refunded', next_at = 0 WHERE charge = ${String(charge)} AND status IN ('paid', 'retry', 'sent') RETURNING *`);
    for (const p of r.rows || []) {
      if (p.kind === 'g') await db.run(sql`UPDATE aegis_goals SET raised = max(0, raised - ${Number(p.stars)}) WHERE id = ${toInt(p.item) || 0} AND status = 'open'`);
    }
  }

  /* ----- 🎯 goals ----- */
  const goal = (id) => db.get(sql`SELECT * FROM aegis_goals WHERE id = ${Number(id) || 0}`);
  /* the goal in play: open, being delivered, failed (the owner decides) or canceled (refunds going out) */
  const current = () => db.get(sql`SELECT * FROM aegis_goals WHERE status IN ('open', 'reached', 'failed', 'canceled') ORDER BY id DESC LIMIT 1`);
  const lastDone = () => db.get(sql`SELECT * FROM aegis_goals WHERE status = 'done' ORDER BY id DESC LIMIT 1`);
  async function newGoal(ctx, actorId, { kind, months = 0, giftId = '', emoji = '', target }, now) {
    if (await current()) return 0;
    const r = await db.run(sql`INSERT INTO aegis_goals (at, kind, months, gift_id, emoji, target) VALUES (${now}, ${kind}, ${months}, ${giftId}, ${emoji}, ${target}) RETURNING id`);
    const id = r.rows && r.rows[0] ? Number(r.rows[0].id) : 0;
    await audit.log(actorId, 'system.gifts_goal', { details: { id, kind, months, target } });
    return id;
  }
  /* A share paid: counted; gives the goal after it and whether this share reached it. */
  async function addShare(row, now) {
    const gid = toInt(row.item) || 0;
    const again = await db.get(sql`SELECT id FROM aegis_presents WHERE kind = 'g' AND status = 'paid' AND item = ${String(gid)} AND user_id = ${Number(row.user_id)} AND id != ${row.id} LIMIT 1`);
    await db.run(sql`UPDATE aegis_goals SET raised = raised + ${Number(row.stars)}, givers = givers + ${again ? 0 : 1} WHERE id = ${gid}`);
    await bump(Number(row.user_id), { stars: Number(row.stars) }, now);
    const reached = await db.run(sql`UPDATE aegis_goals SET status = 'reached', next_at = 0, tries = 0 WHERE id = ${gid} AND status = 'open' AND raised >= target`);
    return { g: await goal(gid), reached: !!reached.rowsAffected };
  }
  /* Delivers a reached goal to the owner: null when Telegram took it, else its answer. */
  async function sendGoal(ctx, g, text) {
    const cut = [...String(text || '')].slice(0, 128).join('');
    try {
      if (g.kind === 'premium') await call(ctx, 'giftPremiumSubscription', { user_id: OWNER_ID, month_count: Number(g.months), star_count: Number(g.target), text: cut }, 'goal-premium');
      else await call(ctx, 'sendGift', { user_id: OWNER_ID, gift_id: String(g.gift_id), text: cut }, 'goal-gift');
    } catch (err) {
      return describeError(err);
    }
    return null;
  }
  async function goalDone(g, now) {
    await db.run(sql`UPDATE aegis_goals SET status = 'done', done_at = ${now}, error = NULL WHERE id = ${g.id}`);
  }
  /* Telegram refused a goal: tried again later; false when the tries are used up (the goal waits for the owner). */
  async function goalFailed(g, why, now) {
    const tries = Number(g.tries) + 1;
    const more = tries <= RETRY.length;
    await db.run(sql`UPDATE aegis_goals SET status = ${more ? 'reached' : 'failed'}, tries = ${tries}, next_at = ${more ? now + RETRY[tries - 1] : 0},
      error = ${String(why).slice(0, 300)} WHERE id = ${g.id}`);
    return more;
  }
  const goalRetry = (id) => db.run(sql`UPDATE aegis_goals SET status = 'reached', tries = 0, next_at = 0 WHERE id = ${id} AND status = 'failed'`);
  async function goalCancel(actorId, id) {
    const r = await db.run(sql`UPDATE aegis_goals SET status = 'canceled' WHERE id = ${id} AND status IN ('open', 'failed')`);
    if (r.rowsAffected) await audit.log(actorId, 'system.gifts_goal_cancel', { details: { id } });
    return !!r.rowsAffected;
  }
  const dueGoal = (now) => db.get(sql`SELECT * FROM aegis_goals WHERE status = 'reached' AND next_at <= ${now} ORDER BY id LIMIT 1`);
  const canceling = () => db.get(sql`SELECT * FROM aegis_goals WHERE status = 'canceled' ORDER BY id LIMIT 1`);
  const toRefund = (g, limit) => db.all(sql`SELECT * FROM aegis_presents WHERE kind = 'g' AND status = 'paid' AND item = ${String(g.id)} ORDER BY id LIMIT ${limit}`);
  /* a refund Telegram refused: kept aside (the owner sees it in ⭐ payments), so the refunds go on */
  const stuck = (row, why) => db.run(sql`UPDATE aegis_presents SET status = 'stuck', error = ${String(why).slice(0, 300)} WHERE id = ${row.id}`);
  const ended = (g) => db.run(sql`UPDATE aegis_goals SET status = 'ended' WHERE id = ${g.id} AND status = 'canceled'`);
  /* the shares whose givers haven't heard that a delivered goal was reached */
  const toTell = (g, limit) => db.all(sql`SELECT * FROM aegis_presents WHERE kind = 'g' AND status = 'paid' AND item = ${String(g.id)} AND id > ${Number(g.told)} ORDER BY id LIMIT ${limit}`);
  const told = (g, lastId) => db.run(sql`UPDATE aegis_goals SET told = ${lastId} WHERE id = ${g.id}`);
  const tellDue = () => db.get(sql`SELECT g.* FROM aegis_goals g WHERE g.status = 'done' AND EXISTS
    (SELECT 1 FROM aegis_presents p WHERE p.kind = 'g' AND p.status = 'paid' AND p.item = CAST(g.id AS TEXT) AND p.id > g.told) ORDER BY g.id DESC LIMIT 1`);

  /* ----- 🎨 the owner's own gifts ----- */
  /* Adds one: null when added, else why not: full (CUSTOM_ON shown already) · same (that emoji is shown already). */
  async function addCustom(ctx, actorId, x) {
    const cfg = await config(ctx);
    const on = cfg.custom.filter((c) => !c.off);
    if (on.length >= CUSTOM_ON) return 'full';
    if (on.some((c) => c.e === x.e) || ITEMS.some(([, e]) => e === x.e)) return 'same';
    const n = cfg.custom.reduce((m, c) => Math.max(m, toInt(c.c.slice(1)) || 0), 0) + 1;
    const kept = [...cfg.custom, { c: `c${n}`, e: x.e, n: x.n, m: x.m, off: false }];
    const drop = kept.filter((c) => c.off).slice(0, Math.max(0, kept.length - CUSTOM_KEEP)).map((c) => c.c);
    await setConfig(ctx, actorId, { custom: kept.filter((c) => !drop.includes(c.c)) }, 'custom_add');
    return null;
  }
  async function offCustom(ctx, actorId, code) {
    const cfg = await config(ctx);
    if (!cfg.custom.some((c) => c.c === code && !c.off)) return false;
    await setConfig(ctx, actorId, { custom: cfg.custom.map((c) => (c.c === code ? { ...c, off: true } : c)) }, 'custom_remove');
    return true;
  }

  /* ----- 🫙 the gratitude jar: a month's gifts ----- */
  /* The month `back` months before the one `now` is in, for time zone tz (minutes): key 'YYYY-MM', [start, end). */
  /* A month for the jar, in the owner's clock and calendar ('j' Persian, 'g' Gregorian): its key, its name's numbers and bounds. */
  function monthOf(now, tz, back = 0, cal = 'g') {
    const off = Number(tz) * 60;
    if (cal === 'j') {
      const jOf = (day) => {
        const g = dateOf(day * 86400, 0);
        return toJalali(g.y, g.m, g.d);
      };
      let s = Math.floor((now + off) / 86400);
      s -= jOf(s)[2] - 1;
      for (let k = 0; k < back; k += 1) s -= jOf(s - 1)[2];
      let e = s + 29;
      while (jOf(e)[2] !== 1) e += 1;
      const [y, m] = jOf(s);
      return { key: `j${y}-${String(m).padStart(2, '0')}`, y, m, cal, start: s * 86400 - off, end: e * 86400 - off };
    }
    const d = dateOf(now, tz);
    let y = d.y;
    let m = d.m - back;
    while (m < 1) {
      m += 12;
      y -= 1;
    }
    const start = Date.UTC(y, m - 1, 1) / 1000 - off;
    const end = Date.UTC(y, m, 1) / 1000 - off;
    return { key: `${y}-${String(m).padStart(2, '0')}`, y, m, cal: 'g', start, end };
  }
  async function jar(start, end) {
    const sym = sql`at >= ${start} AND at < ${end} AND kind = 's' AND status = 'sent'`;
    return {
      n: await count(sql`SELECT count(*) AS n FROM aegis_presents WHERE ${sym}`),
      notes: await count(sql`SELECT count(*) AS n FROM aegis_presents WHERE ${sym} AND note != ''`),
      people: await count(sql`SELECT count(*) AS n FROM (SELECT DISTINCT user_id FROM aegis_presents WHERE ${sym} LIMIT 100000)`),
      tg: await count(sql`SELECT count(*) AS n FROM aegis_presents WHERE at >= ${start} AND at < ${end} AND kind = 't' AND status = 'sent'`),
      cards: await count(sql`SELECT count(*) AS n FROM aegis_presents WHERE at >= ${start} AND at < ${end} AND kind = 'c' AND status = 'sent'`),
      passed: await count(sql`SELECT count(*) AS n FROM aegis_chain WHERE opened_at > 0 AND opened_at >= ${start} AND opened_at < ${end}`),
      top: await db.all(sql`SELECT item, count(*) AS n FROM aegis_presents WHERE ${sym} GROUP BY item ORDER BY n DESC LIMIT 3`),
      quotes: await db.all(sql`SELECT * FROM aegis_presents WHERE ${sym} AND note != '' ORDER BY pinned DESC, at DESC LIMIT 3`),
    };
  }

  /* ----- 🔒 the time capsule: a symbolic gift sealed until the owner's birthday or Nowruz -----
   * A draft's opens ('nowruz' | 'bday') says it is to be sealed; given, it is status 'sealed' with next_at = the start of
   * that day in the owner's time zone, and only counts (never its giver, gift or note) show before then. The minute's
   * sweep opens it (status 'sent', next_at kept: which opening it belonged to). */
  const CAPSULES = ['nowruz', 'bday'];
  /* the start (time zone tz, minutes) of the first day after today that passes test(gregorian {y, m, d}, jalali [y, m, d]) */
  function nextDay(now, tz, test) {
    const off = Number(tz) * 60;
    const today = Math.floor((now + off) / 86400);
    for (let k = 1; k <= 400; k += 1) {
      const g = dateOf((today + k) * 86400, 0);
      if (test(g, toJalali(g.y, g.m, g.d))) return (today + k) * 86400 - off;
    }
    return 0;
  }
  /* when a capsule for this occasion would open now (0: it can't be sealed — capsules off, or no birthday set) */
  function capsuleAt(cfg, opens, now, tz) {
    if (!cfg.capsule || !CAPSULES.includes(opens)) return 0;
    if (opens === 'nowruz') return nextDay(now, tz, (g, j) => j[1] === 1 && j[2] === 1);
    const m = /^([jg]):(\d{2})-(\d{2})$/.exec(String(cfg.bday || ''));
    if (!m) return 0;
    const mo = Number(m[2]);
    const d = Number(m[3]);
    return nextDay(now, tz, (g, j) => (m[1] === 'j' ? j[1] === mo && j[2] === d : g.m === mo && g.d === d));
  }
  const setOpens = (id, opens) => db.run(sql`UPDATE aegis_presents SET opens = ${CAPSULES.includes(opens) ? opens : ''} WHERE id = ${id} AND status = 'draft' AND kind = 's'`);
  /* waiting capsules by opening: [{ at, opens, n, people }] */
  const sealedList = () => db.all(sql`SELECT next_at AS at, opens, COUNT(*) AS n, COUNT(DISTINCT user_id) AS people FROM aegis_presents
    WHERE status = 'sealed' GROUP BY next_at, opens ORDER BY next_at LIMIT 6`);
  const mySealed = (userId, limit) => db.all(sql`SELECT * FROM aegis_presents WHERE user_id = ${userId} AND status = 'sealed' ORDER BY next_at LIMIT ${limit}`);
  const dueCapsules = (now, limit) => db.all(sql`SELECT * FROM aegis_presents WHERE status = 'sealed' AND next_at <= ${now} ORDER BY next_at LIMIT ${limit}`);
  async function openCapsule(row) {
    const r = await db.run(sql`UPDATE aegis_presents SET status = 'sent' WHERE id = ${row.id} AND status = 'sealed'`);
    return r.rowsAffected > 0;
  }
  /* the gifts of the capsule that opened at `at`, in the order they were given */
  const capsule = (at, limit, offset = 0) => db.all(sql`SELECT * FROM aegis_presents WHERE status = 'sent' AND next_at = ${at} AND kind = 's'
    ORDER BY id LIMIT ${limit} OFFSET ${offset}`);
  async function capsuleCount(at) {
    const r = await db.get(sql`SELECT COUNT(*) AS n, COUNT(DISTINCT user_id) AS people FROM aegis_presents WHERE status = 'sent' AND next_at = ${at} AND kind = 's'`);
    return { n: Number(r.n), people: Number(r.people) };
  }
  /* the latest openings: [{ at, n }] */
  const openings = (limit) => db.all(sql`SELECT next_at AS at, COUNT(*) AS n FROM aegis_presents WHERE status = 'sent' AND next_at > 0 AND kind = 's'
    GROUP BY next_at ORDER BY next_at DESC LIMIT ${limit}`);

  /* ----- 🎆 the year with gifts: from Nowruz to Nowruz (the Persian year), in the owner's time zone ----- */
  function yearOf(now, tz, back = 0) {
    const off = Number(tz) * 60;
    const jOf = (day) => {
      const g = dateOf(day * 86400, 0);
      return toJalali(g.y, g.m, g.d);
    };
    let day = Math.floor((now + off) / 86400);
    let start = day;
    let jy = 0;
    for (let k = 0; k <= back; k += 1) {
      const [y, m, d] = jOf(day);
      start = day - ((m <= 6 ? (m - 1) * 31 : 186 + (m - 7) * 30) + d - 1);
      jy = y;
      day = start - 1;
    }
    const after = jOf(start + 365);
    const len = after[1] === 1 && after[2] === 1 ? 365 : 366;
    return { key: `y${jy}`, jy, gy: jy + 621, start: start * 86400 - off, end: (start + len) * 86400 - off };
  }
  /* the year's numbers, for the owner (userId 0) or one giver's own share */
  async function recap(start, end, userId = 0) {
    const sym = userId ? sql`user_id = ${userId} AND at >= ${start} AND at < ${end} AND kind = 's' AND status = 'sent'`
      : sql`at >= ${start} AND at < ${end} AND kind = 's' AND status = 'sent'`;
    const tgw = userId ? sql`user_id = ${userId} AND at >= ${start} AND at < ${end} AND ((kind = 't' AND status = 'sent') OR (kind = 'g' AND status = 'paid'))`
      : sql`at >= ${start} AND at < ${end} AND kind = 't' AND status = 'sent'`;
    const out = {
      n: await count(sql`SELECT COUNT(*) AS n FROM aegis_presents WHERE ${sym}`),
      notes: await count(sql`SELECT COUNT(*) AS n FROM aegis_presents WHERE ${sym} AND note != ''`),
      top: await db.all(sql`SELECT item, COUNT(*) AS n FROM aegis_presents WHERE ${sym} GROUP BY item ORDER BY n DESC LIMIT 3`),
      tg: await count(sql`SELECT COUNT(*) AS n FROM aegis_presents WHERE ${tgw}`),
      stars: await count(sql`SELECT coalesce(sum(stars + up * up_stars), 0) AS n FROM aegis_presents WHERE ${tgw}`),
    };
    if (userId) {
      out.passed = await count(sql`SELECT COUNT(*) AS n FROM aegis_chain WHERE from_id = ${userId} AND at >= ${start} AND at < ${end} AND opened_at > 0`);
      out.sealed = await count(sql`SELECT COUNT(*) AS n FROM (SELECT 1 FROM aegis_presents WHERE user_id = ${userId} AND status = 'sealed' LIMIT 1000)`);
      return out;
    }
    out.people = await count(sql`SELECT COUNT(*) AS n FROM (SELECT DISTINCT user_id FROM aegis_presents WHERE ${sym} LIMIT 100000)`);
    out.newPeople = await count(sql`SELECT COUNT(*) AS n FROM (SELECT 1 FROM aegis_givers WHERE first_at >= ${start} AND first_at < ${end} AND (gifts > 0 OR stars > 0) LIMIT 100000)`);
    out.cards = await count(sql`SELECT COUNT(*) AS n FROM aegis_presents WHERE at >= ${start} AND at < ${end} AND kind = 'c' AND status = 'sent'`);
    const ch = await db.get(sql`SELECT COUNT(*) AS n, coalesce(max(depth), 0) AS d FROM aegis_chain WHERE opened_at > 0 AND opened_at >= ${start} AND opened_at < ${end}`);
    out.passed = Number(ch.n);
    out.longest = Number(ch.d);
    out.capsules = await count(sql`SELECT COUNT(*) AS n FROM aegis_presents WHERE status = 'sent' AND next_at >= ${start} AND next_at < ${end} AND kind = 's'`);
    return out;
  }

  /* ----- 🔗 the kindness chain ----- */
  const CHAIN_DAY = 5; /* links a person may make a day */
  const CHAIN_TTL = 30 * 86400; /* an unopened link lapses */
  const CHAIN_FOLLOW = 7 * 86400; /* a link made within this of opening one continues that chain */
  const CHAIN_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const chainCode = () => Array.from({ length: 10 }, () => CHAIN_CHARS[Math.floor(Math.random() * CHAIN_CHARS.length)]).join('');
  const newId = (r) => (r.rows && r.rows[0] ? Number(r.rows[0].id) : 0);
  const link = (code) => db.get(sql`SELECT * FROM aegis_chain WHERE code = ${String(code)}`);
  const linkById = (id) => db.get(sql`SELECT * FROM aegis_chain WHERE id = ${Number(id) || 0}`);
  async function linksToday(userId, now) {
    return count(sql`SELECT count(*) AS n FROM aegis_chain WHERE from_id = ${userId} AND at >= ${now - 86400}`);
  }
  /* the latest link this person opened lately: the chain they are part of */
  const opened = (userId, now) => db.get(sql`SELECT * FROM aegis_chain WHERE to_id = ${userId} AND opened_at >= ${now - CHAIN_FOLLOW} ORDER BY opened_at DESC LIMIT 1`);
  /* A new link: the row, or why not: limit · blocked. */
  async function newLink(userId, item, now) {
    const g = await giver(userId);
    if (g && Number(g.blocked)) return { error: 'blocked' };
    if ((await linksToday(userId, now)) >= CHAIN_DAY) return { error: 'limit' };
    const from = await opened(userId, now);
    for (let k = 0; k < 3; k += 1) {
      const code = chainCode();
      if (await link(code)) continue;
      const r = await db.run(sql`INSERT INTO aegis_chain (code, root, parent, depth, from_id, item, emoji, at) VALUES (${code}, ${from ? Number(from.root) || Number(from.id) : 0},
        ${from ? Number(from.id) : 0}, ${from ? Number(from.depth) + 1 : 1}, ${userId}, ${item}, ${emojiOf(item)}, ${now}) RETURNING id`);
      const id = newId(r);
      if (!from) await db.run(sql`UPDATE aegis_chain SET root = ${id} WHERE id = ${id}`);
      await audit.log(userId, 'system.gifts_chain_link', { details: { item, depth: from ? Number(from.depth) + 1 : 1 } });
      return { row: await linkById(id) };
    }
    return { error: 'limit' };
  }
  /* Opens a link: { row, root } when this person is the first to open it, else why not: gone · own · used · old. */
  async function openLink(code, userId, now) {
    const row = await link(code);
    if (!row) return { error: 'gone' };
    if (Number(row.from_id) === userId) return { error: 'own', row };
    if (Number(row.opened_at)) return { error: Number(row.to_id) === userId ? 'again' : 'used', row };
    if (Number(row.at) < now - CHAIN_TTL) return { error: 'old', row };
    const r = await db.run(sql`UPDATE aegis_chain SET to_id = ${userId}, opened_at = ${now} WHERE id = ${row.id} AND opened_at = 0`);
    if (!r.rowsAffected) return { error: 'used', row };
    await db.run(sql`UPDATE aegis_chain SET size = size + 1 WHERE id = ${Number(row.root) || Number(row.id)}`);
    return { row: await linkById(row.id), root: await linkById(Number(row.root) || Number(row.id)) };
  }
  /* people the chains reached, and the longest chain (by the latest 5000 opened links) */
  async function chainTotals() {
    const r = await db.get(sql`SELECT count(*) AS n, coalesce(max(depth), 0) AS d FROM (SELECT depth FROM aegis_chain WHERE opened_at > 0 ORDER BY opened_at DESC LIMIT 5000)`);
    return { people: Number(r.n), longest: Number(r.d) };
  }
  const myLinks = (userId, limit) => db.all(sql`SELECT * FROM aegis_chain WHERE from_id = ${userId} ORDER BY at DESC LIMIT ${limit}`);

  /* ----- 💌 a group's thank-you card ----- */
  const CARD_TTL = 7 * 86400; /* an open card lapses */
  const CARD_GAP = 86400; /* a group's next card, after one was sent */
  const CARD_SIGNS = 500;
  const card = (id) => db.get(sql`SELECT * FROM aegis_cards WHERE id = ${Number(id) || 0}`);
  const openCard = (chatId, now) => db.get(sql`SELECT * FROM aegis_cards WHERE chat_id = ${chatId} AND status = 'open' AND at >= ${now - CARD_TTL} ORDER BY id DESC LIMIT 1`);
  /* A new card for the group: { row } or why not: open (one is open: { row }) · soon (one was sent in the last day). */
  async function newCard(chatId, byId, title, now) {
    const cur = await openCard(chatId, now);
    if (cur) return { error: 'open', row: cur };
    await db.run(sql`UPDATE aegis_cards SET status = 'lapsed' WHERE chat_id = ${chatId} AND status = 'open'`);
    const last = await db.get(sql`SELECT sent_at FROM aegis_cards WHERE chat_id = ${chatId} AND status = 'sent' ORDER BY id DESC LIMIT 1`);
    if (last && Number(last.sent_at) > now - CARD_GAP) return { error: 'soon' };
    const r = await db.run(sql`INSERT INTO aegis_cards (chat_id, by_id, at, title) VALUES (${chatId}, ${byId}, ${now}, ${String(title || '').slice(0, 128)}) RETURNING id`);
    await audit.log(byId, 'system.gifts_card_open', { chatId, details: { card: newId(r) } });
    return { row: await card(newId(r)) };
  }
  const setCardMsg = (id, msgId) => db.run(sql`UPDATE aegis_cards SET msg_id = ${msgId} WHERE id = ${id}`);
  /* Signs a card: null when signed, else why not: gone · again · blocked · full. */
  async function sign(id, userId, name, now) {
    const c = await card(id);
    if (!c || c.status !== 'open' || Number(c.at) < now - CARD_TTL) return 'gone';
    const g = await giver(userId);
    if (g && Number(g.blocked)) return 'blocked';
    if (Number(c.signs) >= CARD_SIGNS) return 'full';
    const r = await db.run(sql`INSERT INTO aegis_card_signs (card_id, user_id, name, at) VALUES (${id}, ${userId}, ${String(name || '').slice(0, 32)}, ${now}) ON CONFLICT DO NOTHING`);
    if (!r.rowsAffected) return 'again';
    await db.run(sql`UPDATE aegis_cards SET signs = signs + 1 WHERE id = ${id}`);
    return null;
  }
  const signers = (id, limit) => db.all(sql`SELECT * FROM aegis_card_signs WHERE card_id = ${Number(id) || 0} ORDER BY at LIMIT ${limit}`);
  /* Sends a card to the owner: the aegis_presents row (kind 'c'), or null when it was not open (or has no signature). */
  async function sendCard(id, actorId, now) {
    const c = await card(id);
    if (!c || c.status !== 'open' || !Number(c.signs)) return null;
    const r = await db.run(sql`UPDATE aegis_cards SET status = 'sent', sent_at = ${now} WHERE id = ${id} AND status = 'open'`);
    if (!r.rowsAffected) return null;
    const p = await db.run(sql`INSERT INTO aegis_presents (at, user_id, kind, item, emoji, stars, note, status) VALUES (${now}, ${actorId}, 'c', ${String(id)}, '💌',
      ${Number(c.signs)}, ${String(c.title || '')}, 'sent') RETURNING id`);
    await audit.log(actorId, 'system.gifts_card_sent', { chatId: Number(c.chat_id), details: { card: Number(id), signs: Number(c.signs) } });
    return get(newId(p));
  }
  async function closeCard(id, actorId) {
    const r = await db.run(sql`UPDATE aegis_cards SET status = 'closed' WHERE id = ${id} AND status = 'open'`);
    if (r.rowsAffected) await audit.log(actorId, 'system.gifts_card_closed', { details: { card: Number(id) } });
    return !!r.rowsAffected;
  }

  /* ----- 💐 gifts to a group's admins ----- */
  const ADMIN_DAY = 3; /* gifts a member may give a group's admins a day */
  async function adminGive(chatId, fromId, toId, item, now) {
    if (!ADMIN_ITEMS.includes(item)) return 'gone';
    const n = await count(sql`SELECT count(*) AS n FROM aegis_admin_gifts WHERE chat_id = ${chatId} AND from_id = ${fromId} AND at >= ${now - 86400}`);
    if (n >= ADMIN_DAY) return 'limit';
    await db.run(sql`INSERT INTO aegis_admin_gifts (chat_id, from_id, to_id, item, at) VALUES (${chatId}, ${fromId}, ${toId}, ${item}, ${now})`);
    return null;
  }
  async function adminCount(chatId, userId) {
    return count(sql`SELECT count(*) AS n FROM (SELECT 1 FROM aegis_admin_gifts WHERE chat_id = ${chatId} AND to_id = ${userId} LIMIT 100000)`);
  }

  /* 🖼 pictures of the wall sent to a person's own chat in the last hour (the Mini App: endpoints/media.js) */
  const PICS_HOUR = 5;
  async function picsLately(userId, now) {
    return count(sql`SELECT count(*) AS n FROM aegis_audit WHERE actor_id = ${userId} AND at >= ${now - 3600} AND action = 'system.gifts_wall_pic'`);
  }

  /* For the mother bot's daily counts: sums and counts only, never who gave. */
  async function counts(now) {
    const tot = await totals(now);
    const g = await current();
    return { gifts_30d: tot.month, gifts_total: tot.all, gift_givers_30d: tot.people30, tg_gifts_30d: tot.tg30,
      goal: g ? { status: g.status, raised: Number(g.raised), target: Number(g.target) } : null };
  }

  return {
    ITEMS, OCCASIONS, WEEKLY, ADMIN_ITEMS, LEVELS, LIMITS, NOTE_MAX, WORDS_MAX, NAME_MAX, WISH_MAX, PREMIUM, CUSTOM_ON, CHAIN_DAY, ADMIN_DAY, CARD_SIGNS,
    weekly, levelOf, customOf, giftable, parseCustom, addCustom, offCustom, streakNow, monthOf, jar, newLink, openLink, link, linkById, chainTotals, myLinks,
    card, openCard, newCard, setCardMsg, sign, signers, sendCard, closeCard, adminGive, adminCount, PICS_HOUR, picsLately,
    emojiOf, known, config, setConfig, nextLimit, nextNotify, markSeen,
    CAPSULES, capsuleAt, setOpens, sealedList, mySealed, dueCapsules, openCapsule, capsule, capsuleCount, openings, yearOf, recap,
    parseBirthday, isBirthday, occasions, cleanNote, cleanName, get, mine, draft, setNote, setAnon, setUp, setThanked, setPinned, total, giver, bump,
    setShown, setBlocked, blockedList, blockedCount, everNamed, givenToday, give, inbox, unseen, latestId, payments, mineRecent, totals, byItem, friends, pinned,
    badged, catalog, findGift, sendTg, markPaid, delivered, failed, dueRetries, refund, onRefunded, goal, current, lastDone, newGoal, addShare, sendGoal,
    goalDone, goalFailed, goalRetry, goalCancel, dueGoal, canceling, toRefund, stuck, ended, toTell, told, tellDue, counts,
  };
})();

/*
 * ---------- usage: how often each feature is used ----------
 * One row per UTC day and key: c.<command> (slash commands and moderation words), f.<fun feature>, x.<other> (set by the
 * code that runs it). Counted once per update (lib/router.js, ctx.used); never breaks the update. Kept KEEP_DAYS days.
 */
export const usage = (() => {
  const KEEP_DAYS = 90;
  const KEY = /^[a-z]\.[a-z0-9_]{1,30}$/;
  const today = (now) => Math.floor(now / 86400);
  async function hit(key, now = nowSec()) {
    if (!KEY.test(String(key || ''))) return false;
    try {
      await db.run(sql`INSERT INTO aegis_usage (day, key, n) VALUES (${today(now)}, ${key}, 1) ON CONFLICT(day, key) DO UPDATE SET n = n + 1`);
      return true;
    } catch (err) {
      console.warn(`usage.hit: ${String((err && err.message) || err)}`);
      return false;
    }
  }
  /* the most used keys over the last `days` days (today included) */
  const top = (days, limit, now = nowSec()) => db.all(sql`SELECT key, sum(n) AS n FROM aegis_usage WHERE day > ${today(now) - days}
    GROUP BY key ORDER BY sum(n) DESC, key LIMIT ${limit}`);
  async function totals(days, now = nowSec()) {
    const r = await db.get(sql`SELECT coalesce(sum(n), 0) AS n, COUNT(DISTINCT key) AS k FROM aegis_usage WHERE day > ${today(now) - days}`);
    return { n: Number(r.n) || 0, keys: Number(r.k) || 0 };
  }
  async function sweep(now = nowSec()) {
    const r = await db.run(sql`DELETE FROM aegis_usage WHERE rowid IN (SELECT rowid FROM aegis_usage WHERE day < ${today(now) - KEEP_DAYS} LIMIT 500)`);
    return r.rowsAffected;
  }
  return { KEEP_DAYS, hit, top, totals, sweep };
})();
