/*
 * Idempotent update handling. Telegram re-delivers an update when a webhook call fails or times
 * out; each update_id is processed once:
 *   begin() → true for the first delivery (row inserted, status 0 = in progress);
 *             false for a duplicate that is done, or still in progress (a concurrent delivery);
 *             true again only if an earlier attempt was left "in progress" for UPDATE_RETRY_SEC
 *             (that invocation died), so a crash doesn't lose the update.
 *   finish() → status 1.
 * Without an update_id (e.g. `tgcloud run` with a bare payload) nothing is checked.
 */
import { db, fetch } from 'sdk';
import { sql } from 'sdk/db';
import { UPDATE_RETRY_SEC } from '../config.js';
import * as kv from './kv.js';
import { nowSec } from './util.js';

export async function begin(updateId, kind = '') {
  if (!Number.isSafeInteger(updateId)) return true;
  const now = nowSec();
  const r = await db.run(sql`INSERT INTO aegis_updates (update_id, status, at, kind) VALUES (${updateId}, 0, ${now}, ${String(kind)}) ON CONFLICT(update_id) DO NOTHING`);
  if (r.rowsAffected > 0) return true;
  /*
   * Telegram sent this update again: its earlier delivery got no good answer from the platform (a 5xx such as
   * «502 Bad Gateway», or a timeout) — the only trace of those Aegis can see (getWebhookInfo is restricted
   * here). Kept in the failure log (kind «webhook»), with how long after the first delivery it came back.
   */
  const first = await db.get(sql`SELECT status, at FROM aegis_updates WHERE update_id = ${updateId}`);
  const retry = await db.run(sql`UPDATE aegis_updates SET at = ${now} WHERE update_id = ${updateId} AND status = 0 AND at <= ${now - UPDATE_RETRY_SEC}`);
  if (first) {
    await logFail({ kind: 'webhook', source: String(kind || 'update'), code: Number(first.status) === 1 ? 'redelivered' : 'redelivered-unfinished',
      message: `update ${updateId} came again ${Math.max(0, now - Number(first.at))} s after the first delivery`, updateId });
  }
  return retry.rowsAffected > 0;
}

export async function finish(updateId) {
  if (!Number.isSafeInteger(updateId)) return;
  await db.run(sql`UPDATE aegis_updates SET status = 1 WHERE update_id = ${updateId}`);
}

/* Housekeeping: forget old update ids (a small batch per run). */
export async function sweep(now, keepSec) {
  const r = await db.run(sql`DELETE FROM aegis_updates WHERE update_id IN
    (SELECT update_id FROM aegis_updates WHERE at < ${now - keepSec} ORDER BY at LIMIT 500)`);
  return r.rowsAffected;
}

/* ---------- the press log (aegis_press_log): every button press and what the person saw ---------- */

const VISIBLE = new Set(['editMessageText', 'editMessageReplyMarkup', 'editMessageCaption', 'editMessageMedia', 'sendMessage', 'sendPhoto', 'sendDocument',
  'sendAnimation', 'sendSticker', 'sendPoll', 'copyMessage', 'forwardMessage', 'deleteMessage', 'sendDice']);
export const PRESS_KEEP_SEC = 3 * 86400;

/*
 * After a callback_query is handled (and answered): «shown» when a message changed or was sent, or the
 * answer had text; «silent» when the person saw nothing. Failed Bot API calls are kept either way
 * (except «message is not modified»). Never throws.
 */
export async function logPress(ctx, data, where = '', fromId = 0) {
  try {
    const trace = ctx.trace || [];
    const shown = trace.some((e) => e.ok && (VISIBLE.has(e.m) || (e.m === 'answerCallbackQuery' && e.text)));
    const failed = trace.filter((e) => e.ok === false && !/message is not modified/i.test(String(e.err || ''))).map((e) => `${e.m}(${e.view || '-'}): ${e.err}`);
    if (ctx.error) failed.push(`error: ${ctx.error}`);
    if (where) failed.unshift(`in: ${where}`);
    await db.run(sql`INSERT INTO aegis_press_log (at, update_id, chat_id, user_id, data, outcome, detail)
      VALUES (${nowSec()}, ${Number(ctx.updateId) || 0}, ${Number(ctx.chatId) || 0}, ${Number(ctx.userId || fromId) || 0}, ${String(data || '').slice(0, 64)},
        ${shown ? 'shown' : 'silent'}, ${failed.length ? failed.join(' | ').slice(0, 600) : null})`);
  } catch (err) {
    console.warn(`dedupe.logPress: ${String((err && err.message) || err)}`);
  }
}

export async function sweepPresses(now) {
  const r = await db.run(sql`DELETE FROM aegis_press_log WHERE id IN (SELECT id FROM aegis_press_log WHERE at < ${now - PRESS_KEEP_SEC} ORDER BY at LIMIT 1000)`);
  return r.rowsAffected;
}

/* ---------- the failure log (aegis_fail_log, schema.js) and outside requests ---------- */

export const FAIL_KEEP_ROWS = 100000;
/* Bot API answers that are part of normal work, not failures */
export const BENIGN_API = /message is not modified|query is too old|bot was blocked by the user|user is deactivated|message to delete not found/i;

/* One failure; the same one (kind, source, code, message) within a minute only adds to n. Never throws. */
export async function logFail({ kind, source = '', code = '', message = '', ms = 0, chatId = 0, updateId = 0, at = 0 }) {
  try {
    const when = Number(at) || nowSec();
    const src = String(source).slice(0, 80);
    const c = String(code).slice(0, 40);
    const msg = String(message).slice(0, 400);
    const took = Math.max(0, Math.round(Number(ms) || 0));
    const r = await db.run(sql`UPDATE aegis_fail_log SET n = n + 1, ms = MAX(ms, ${took}) WHERE id = (SELECT id FROM aegis_fail_log
      WHERE at >= ${when - 60} AND kind = ${kind} AND source = ${src} AND code = ${c} AND message = ${msg} ORDER BY id DESC LIMIT 1)`);
    if (r.rowsAffected) return;
    await db.run(sql`INSERT INTO aegis_fail_log (at, kind, source, code, message, ms, chat_id, update_id, n)
      VALUES (${when}, ${kind}, ${src}, ${c}, ${msg}, ${took}, ${Number(chatId) || 0}, ${Number(updateId) || 0}, 1)`);
  } catch (err) {
    console.warn(`dedupe.logFail: ${String((err && err.message) || err)}`);
  }
}

/* Housekeeping: only rows beyond the newest FAIL_KEEP_ROWS go (no time limit). */
export async function sweepFails() {
  const top = await db.get(sql`SELECT max(id) AS m FROM aegis_fail_log`);
  const cut = Number((top && top.m) || 0) - FAIL_KEEP_ROWS;
  if (cut <= 0) return 0;
  const r = await db.run(sql`DELETE FROM aegis_fail_log WHERE id IN (SELECT id FROM aegis_fail_log WHERE id <= ${cut} ORDER BY id LIMIT 2000)`);
  return r.rowsAffected;
}

const hostOf = (url) => {
  const m = /^[a-z]+:\/\/([^/:?#]+)/i.exec(String(url));
  return m ? m[1].toLowerCase() : 'unknown';
};

/*
 * fetch for outside sites (Gemini, Wikimedia, alquran.cloud, the mother bot). The platform can't cut a
 * request short (no timers, no AbortController, `timeout` is ignored — checked live on Dec 6), so a slow
 * site is handled around the request instead: every call is timed; 5xx, 429 and «unreachable» are logged
 * (kind «net»), and so is a call slower than slowMs (kind «slow»); after a 5xx, an unreachable site or a
 * call slower than twice slowMs (a 429 too with rate: true), the host is skipped for breakSec — the caller's
 * fallback runs at once instead of waiting again (net_skip_<host> in aegis_kv). force: try even then.
 */
export async function outFetch(url, opts = {}, { source = 'net', slowMs = 5000, breakSec = 120, rate = false, force = false } = {}) {
  const host = hostOf(url);
  const skipKey = `net_skip_${host}`.slice(0, 90);
  if (!force) {
    const until = Number(await kv.get(skipKey).catch(() => 0)) || 0;
    if (until > nowSec()) {
      const e = new TypeError(`skipped: ${host} failed or was slow a moment ago`);
      e.skipped = true;
      throw e;
    }
  }
  const t0 = Date.now();
  const where = `${source}:${host}`;
  try {
    const res = await fetch(url, opts);
    const ms = Date.now() - t0;
    if (res.status >= 500 || res.status === 429) {
      await logFail({ kind: 'net', source: where, code: String(res.status), message: String(res.statusText || ''), ms });
      if (res.status >= 500 || rate) await kv.set(null, skipKey, nowSec() + breakSec).catch(() => null);
    } else if (ms > slowMs) {
      await logFail({ kind: 'slow', source: where, code: String(res.status), message: `${ms} ms`, ms });
      if (ms > slowMs * 2) await kv.set(null, skipKey, nowSec() + breakSec).catch(() => null);
    }
    return res;
  } catch (err) {
    const ms = Date.now() - t0;
    await logFail({ kind: 'net', source: where, code: 'unreachable', message: `${(err && err.name) || 'Error'}: ${String((err && err.message) || err).slice(0, 200)}`, ms });
    await kv.set(null, skipKey, nowSec() + breakSec).catch(() => null);
    throw err;
  }
}
