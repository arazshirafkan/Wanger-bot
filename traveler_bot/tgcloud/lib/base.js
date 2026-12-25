// What every traveler module uses: group rows, texts in the group's language, sending to a group (telling a
// refusal from an unknown result), one-press-per-person votes and the messages that get replies or edits.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import * as mother from './core/mother.js';
import { t } from './core/i18n.js';
import { call, isApiError, retryAfter } from './core/tg.js';
import { nowSec } from './core/store.js';

export { db, sql, nowSec, t };
export const n = (v) => Number(v || 0);

/** A trace holder for work that no user's update asked for (the clock). */
export const newCtx = () => ({ trace: [], chatId: 0, messageId: null, callbackId: null });

export const parse = (s, d) => {
  try {
    const v = JSON.parse(s);
    return v === null || v === undefined ? d : v;
  } catch {
    return d;
  }
};

// ---------- groups ----------

export function rowG(r) {
  if (!r) return null;
  return {
    gid: n(r.gid), chatId: n(r.chat_id), threadId: r.thread_id === null || r.thread_id === undefined ? null : n(r.thread_id), lang: r.lang, active: n(r.active) === 1,
    lamp: r.lamp, queuedAt: n(r.queued_at), notBefore: n(r.not_before), calledAt: n(r.called_at), etaAt: n(r.eta_at), held: n(r.held), noShow: n(r.no_show),
    visits: n(r.visits), lastVisitAt: n(r.last_visit_at), lastTrip: n(r.last_trip), cards: n(r.cards) === 1, offsetMin: n(r.offset_min), createdAt: n(r.created_at),
  };
}
export const getGroup = async (gid) => rowG(await db.get(sql`SELECT * FROM tv_groups WHERE gid = ${gid}`));
export const byChat = async (chatId) => rowG(await db.get(sql`SELECT * FROM tv_groups WHERE chat_id = ${chatId}`));

/** The bot is out of the group, or can't write there: out of the queue (its shelf stays, in case it returns). */
export const deactivate = (gid) => db.run(sql`UPDATE tv_groups SET active = 0, lamp = CASE WHEN lamp = 'wipe' THEN 'wipe' ELSE 'off' END WHERE gid = ${gid}`);

/** A group became a supergroup: one cell changes, everything else is keyed by gid. Safe to run twice. */
export async function migrate(from, to) {
  const old = await byChat(from);
  if (!old) return;
  const fresh = await byChat(to);
  if (fresh && fresh.gid !== old.gid) {
    if (fresh.visits || (await db.get(sql`SELECT lang FROM tv_travelers WHERE gid = ${fresh.gid}`))) return;
    await db.run(sql`DELETE FROM tv_groups WHERE gid = ${fresh.gid}`);
  }
  await db.run(sql`UPDATE tv_groups SET chat_id = ${to}, active = 1 WHERE gid = ${old.gid}`);
}

const GONE = /chat not found|kicked|not a member|deactivated|not enough rights|have no rights|write_forbidden|chat_restricted|bot was blocked/i;

/**
 * Sends to a group: { ok, id } or { kind }: 'retry' (Telegram said it was not sent: try again after `after`
 * seconds), 'gone' (the bot can't write there any more), 'unknown' (it may have been sent: don't repeat it).
 */
export async function gsend(c, g, view, text, kb, { loud = false, replyTo = null } = {}) {
  const params = { chat_id: g.chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
  if (!loud) params.disable_notification = true;
  if (g.threadId) params.message_thread_id = g.threadId;
  if (kb) params.reply_markup = { inline_keyboard: kb };
  if (replyTo) params.reply_parameters = { message_id: replyTo, allow_sending_without_reply: true };
  try {
    const r = await call(c, 'sendMessage', params, view);
    return { ok: true, id: n(r.message_id) };
  } catch (err) {
    const moved = err && err.parameters && err.parameters.migrate_to_chat_id;
    if (moved) {
      await migrate(g.chatId, moved);
      return { ok: false, kind: 'retry', after: 1 };
    }
    const after = retryAfter(err);
    if (after) return { ok: false, kind: 'retry', after };
    if (!isApiError(err) || err.code >= 500) return { ok: false, kind: 'unknown' };
    if (g.threadId && /topic|thread/i.test(err.description)) {
      await db.run(sql`UPDATE tv_groups SET thread_id = NULL WHERE gid = ${g.gid}`);
      return gsend(c, { ...g, threadId: null }, view, text, kb, { loud, replyTo });
    }
    if (err.code === 403 || GONE.test(err.description)) return { ok: false, kind: 'gone' };
    await mother.reportError(`send ${view}`, err);
    return { ok: false, kind: 'unknown' };
  }
}

/** Edits one of the bot's messages; a failure (deleted, not modified, bot gone) doesn't matter. */
export async function gedit(c, g, messageId, view, text, kb) {
  if (!messageId) return false;
  try {
    await call(c, 'editMessageText', { chat_id: g.chatId, message_id: messageId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}) }, view);
    return true;
  } catch {
    return false;
  }
}

export async function gbuttons(c, g, messageId, kb) {
  try {
    await call(c, 'editMessageReplyMarkup', { chat_id: g.chatId, message_id: messageId, reply_markup: { inline_keyboard: kb } }, 'buttons');
  } catch {
    /* the same buttons, or the message is gone */
  }
}

export const tryCall = async (c, method, params, view) => {
  try {
    return await call(c, method, params, view);
  } catch {
    return null;
  }
};

// ---------- messages that get replies or edits ----------

export async function saveMsg(id, gid, messageId) {
  await db.run(sql`INSERT INTO tv_msgs (id, gid, message_id, edited_at, at) VALUES (${id}, ${gid}, ${messageId}, 0, ${nowSec()})
    ON CONFLICT(id) DO UPDATE SET message_id = excluded.message_id`);
}
export const getMsg = async (id) => {
  const r = await db.get(sql`SELECT * FROM tv_msgs WHERE id = ${id}`);
  return r ? { id: r.id, gid: n(r.gid), messageId: n(r.message_id) } : null;
};
export const msgAt = async (gid, messageId) => {
  const r = await db.get(sql`SELECT id FROM tv_msgs WHERE gid = ${gid} AND message_id = ${messageId} LIMIT 1`);
  return r ? r.id : null;
};
/** Counts on buttons are refreshed at most every 3 seconds per message (Telegram's limit for groups). */
export async function mayEdit(id) {
  const now = nowSec();
  const r = await db.run(sql`UPDATE tv_msgs SET edited_at = ${now} WHERE id = ${id} AND edited_at <= ${now - 3}`);
  return r.rowsAffected > 0;
}

// ---------- votes ----------

/** One choice per person and key; a new press changes it. True if this person had not pressed before. */
export async function vote(k, userId, choice = '1') {
  const id = `${k}:${userId}`;
  const r = await db.run(sql`INSERT OR IGNORE INTO tv_votes (id, k, choice, at) VALUES (${id}, ${k}, ${String(choice)}, ${nowSec()})`);
  if (r.rowsAffected > 0) return true;
  await db.run(sql`UPDATE tv_votes SET choice = ${String(choice)} WHERE id = ${id}`);
  return false;
}
/** choice -> votes */
export async function tally(k) {
  const rows = await db.all(sql`SELECT choice, count(*) AS c FROM tv_votes WHERE k = ${k} GROUP BY choice LIMIT 50`);
  const out = {};
  for (const r of rows) out[r.choice] = n(r.c);
  return out;
}
export const votes = async (k) => n((await db.get(sql`SELECT count(*) AS c FROM tv_votes WHERE k = ${k}`)).c);
/** The choice with the most votes (the first one when equal), or null. */
export function top(counts) {
  let best = null;
  for (const k of Object.keys(counts).sort()) if (best === null || counts[k] > counts[best]) best = k;
  return best;
}
