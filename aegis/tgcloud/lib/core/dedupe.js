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
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { UPDATE_RETRY_SEC } from '../config.js';
import { nowSec } from './util.js';

export async function begin(updateId, kind = '') {
  if (!Number.isSafeInteger(updateId)) return true;
  const now = nowSec();
  const r = await db.run(sql`INSERT INTO aegis_updates (update_id, status, at, kind) VALUES (${updateId}, 0, ${now}, ${String(kind)}) ON CONFLICT(update_id) DO NOTHING`);
  if (r.rowsAffected > 0) return true;
  const retry = await db.run(sql`UPDATE aegis_updates SET at = ${now} WHERE update_id = ${updateId} AND status = 0 AND at <= ${now - UPDATE_RETRY_SEC}`);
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
