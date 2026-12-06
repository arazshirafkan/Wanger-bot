/*
 * Bot API calls. Each call is recorded in ctx.trace with a view name, and the entry points return
 * { trace } so `npx tgcloud run` shows exactly what the bot sent. Messages use parse_mode HTML.
 * A 403 when writing to a user means they blocked the bot: the user is marked blocked right here.
 */
import { api, BotApiError, db } from 'sdk';
import { sql } from 'sdk/db';
import { markBlocked } from '../engines/users.js';
import { APP_URL, OWNER_ID } from '../config.js';
import * as kv from './kv.js';
import { BENIGN_API, logFail } from './dedupe.js';

const nowSecT = () => Math.floor(Date.now() / 1000);

export function createCtx(extra = {}) {
  return { trace: [], callbackId: null, answered: false, kv: null, suspended: new Set(), funOn: true, mediaOn: true, ...extra };
}

export function isApiError(err) {
  return err instanceof BotApiError || (!!err && typeof err.code === 'number' && typeof err.description === 'string');
}

export function describeError(err) {
  if (isApiError(err)) return `${err.code} ${err.description}`;
  return String((err && err.message) || err);
}

export const isForbidden = (err) => isApiError(err) && err.code === 403;
export const isFlood = (err) => isApiError(err) && err.code === 429;
export const retryAfter = (err) => Math.max(1, Number((err && err.parameters && err.parameters.retry_after) || 5));

/* Calls a Bot API method, records it, rethrows failures. */
export async function call(ctx, method, params, view) {
  const entry = { m: method };
  if (view) entry.view = view;
  if (params.chat_id !== undefined) entry.chat = params.chat_id;
  if (params.text !== undefined) entry.text = params.text;
  ctx.trace.push(entry);
  const t0 = Date.now();
  try {
    const r = await api[method](params);
    entry.ok = true;
    if (r && r.message_id) entry.mid = r.message_id;
    const ms = Date.now() - t0;
    if (ms > SLOW_API_MS) await logFail({ kind: 'slow', source: method, code: 'ok', message: `${ms} ms`, ms, chatId: chatOf(params), updateId: ctx.updateId });
    return r;
  } catch (err) {
    entry.ok = false;
    entry.err = describeError(err);
    const blocked = isForbidden(err) && typeof params.chat_id === 'number' && params.chat_id > 0;
    if (blocked) await markBlocked(params.chat_id);
    /* every failure is kept (aegis_fail_log), except the answers that are part of normal work */
    if (!blocked && !BENIGN_API.test(entry.err)) {
      await logFail({ kind: 'api', source: method, code: isApiError(err) ? String(err.code) : 'no answer', message: entry.err, ms: Date.now() - t0,
        chatId: chatOf(params), updateId: ctx.updateId });
    }
    throw err;
  }
}
const SLOW_API_MS = 5000;
const chatOf = (p) => (typeof p.chat_id === 'number' ? p.chat_id : 0);

/* Like call(), but a failure is logged and gives null. */
export async function tryCall(ctx, method, params, view) {
  try {
    return await call(ctx, method, params, view);
  } catch (err) {
    console.warn(`${method} (${view || '-'}) failed: ${describeError(err)}`);
    return null;
  }
}

export const markup = (rows) => ({ inline_keyboard: rows });

export async function send(ctx, chatId, text, rows, view, extra = {}) {
  const params = { chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...extra };
  if (rows && rows.length) params.reply_markup = markup(rows);
  return tryCall(ctx, 'sendMessage', params, view);
}

/*
 * Edits a message ({ chat_id, message_id }, or { inline_message_id } for a button Telegram reports on an
 * inline message); "not modified" counts as done.
 */
export async function edit(ctx, place, text, rows, view) {
  const at = place.inline_message_id ? { inline_message_id: place.inline_message_id } : { chat_id: place.chat_id, message_id: place.message_id };
  const params = { ...at, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
  params.reply_markup = markup(rows && rows.length ? rows : []);
  try {
    await call(ctx, 'editMessageText', params, view);
    return true;
  } catch (err) {
    if (/message is not modified/i.test(String(err && err.description))) return true;
    console.warn(`editMessageText (${view}) failed: ${describeError(err)}`);
    return false;
  }
}

/* Shows a screen: edits `place` when given (falls back to a new message), else sends. */
export async function screen(ctx, chatId, place, text, rows, view) {
  if (place && (await edit(ctx, place, text, rows, view))) return place;
  const m = await send(ctx, chatId, text, rows, view);
  return m ? { chat_id: chatId, message_id: m.message_id } : null;
}

/* Answers the pressed button once; later calls do nothing. */
export async function answer(ctx, text = '', alert = false) {
  if (!ctx.callbackId || ctx.answered) return;
  ctx.answered = true;
  const params = { callback_query_id: ctx.callbackId };
  if (text) params.text = text.length > 200 ? `${text.slice(0, 199)}…` : text;
  if (alert) params.show_alert = true;
  await tryCall(ctx, 'answerCallbackQuery', params, 'answer');
}

export const btn = (text, data) => ({ text, callback_data: data });
export const urlBtn = (text, url) => ({ text, url });
export const appBtn = (text, url) => ({ text, web_app: { url } });

/* ========== merged from core/bot.js ========== */
/*
 * The bot's own identity (getMe, cached in aegis_kv) and the Mini App address derived from it.
 */
export async function me(ctx) {
  const s = await kv.all(ctx);
  if (s.bot_id && s.bot_username && s.bot_name !== undefined) return { id: Number(s.bot_id), username: s.bot_username, name: s.bot_name || '' };
  const r = await call(ctx, 'getMe', {}, 'me');
  await kv.set(ctx, 'bot_id', r.id);
  await kv.set(ctx, 'bot_username', r.username);
  await kv.set(ctx, 'bot_name', r.first_name || '');
  return { id: r.id, username: r.username, name: r.first_name || '' };
}

/* The Mini App's URL: APP_URL from config, else https://app<bot id>.tgcloud.ai/. */
export async function appUrl(ctx) {
  if (APP_URL) return APP_URL;
  const b = await me(ctx);
  return `https://app${b.id}.tgcloud.ai/`;
}

/* ========== the bot wakes itself (no scheduler on the platform; the way whisper_bot does it) ========== */
/*
 * Telegram doesn't tell a bot when one of its polls closes by itself, but when the bot stops its own
 * poll with stopPoll, Telegram sends it a `poll` update at once — a fresh run with a fresh CPU budget.
 * So long work goes in steps: a step that leaves work calls wakeSoon(), which sends a tiny silent poll
 * to the wake chat, stops it and deletes it; the router (onPoll → isOurWake) then runs the timed work
 * again. At most one wake is on its way (kv wake_poll), WAKE_MAX_PER_HOUR caps a runaway loop.
 * Work due at a time needs a clock: a post in the wake channel — say, by a helper bot that a cron
 * service tells to post there every few minutes — is a «tick» (isTickPost) that runs the due work and
 * is deleted. One wake channel and one cron job can wake several bots (Aegis and whisper_bot alike).
 * The wake chat is the owner's private chat, or a channel the owner picks (/staff → ⏱).
 */
export const WAKE_MAX_PER_HOUR = 600;
const WAKE_STALE_SEC = 60;

async function claimWake(now) {
  const r = await db.run(sql`INSERT INTO aegis_kv (key, value) VALUES ('wake_poll', ${`claim@${now}`})
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
    WHERE aegis_kv.value IS NULL OR aegis_kv.value = ''
      OR CAST(substr(aegis_kv.value, instr(aegis_kv.value, '@') + 1) AS INTEGER) <= ${now - WAKE_STALE_SEC}`);
  return r.rowsAffected > 0;
}

async function underCap(now) {
  const h = String(Math.floor(now / 3600));
  const r = await db.run(sql`INSERT INTO aegis_kv (key, value) VALUES ('wake_rate', ${`${h}:1`})
    ON CONFLICT(key) DO UPDATE SET value = CASE
      WHEN substr(aegis_kv.value, 1, instr(aegis_kv.value, ':') - 1) = ${h}
        THEN ${h} || ':' || (CAST(substr(aegis_kv.value, instr(aegis_kv.value, ':') + 1) AS INTEGER) + 1)
      ELSE ${`${h}:1`} END
    RETURNING value`);
  const value = String((r.rows && r.rows[0] && r.rows[0].value) || '');
  return Number(value.split(':')[1] || 0) <= WAKE_MAX_PER_HOUR;
}

/* The chat wakes go to: a channel the owner picked, else the owner's private chat. */
export const wakeChatOf = (s) => Number(s && s.wake_chat) || OWNER_ID;

/*
 * Asks Telegram to run the bot again in a moment. True if a wake is on its way; false if one already
 * was, the hourly cap is reached, or the wake chat refused (the work then goes on with the next update).
 */
export async function wakeSoon(ctx, reason) {
  const now = nowSecT();
  try {
    if (!(await claimWake(now))) return false;
    if (!(await underCap(now))) {
      await kv.set(ctx, 'wake_poll', '');
      return false;
    }
    const chatId = wakeChatOf(await kv.all(ctx));
    const m = await call(ctx, 'sendPoll', { chat_id: chatId, question: '⏱', options: [{ text: '·' }, { text: '··' }], is_anonymous: true, disable_notification: true }, 'wake');
    /* recorded before the stop: the update the stop sends may arrive while this run goes on */
    await kv.set(ctx, 'wake_poll', `${m.poll.id}@${now}`);
    await call(ctx, 'stopPoll', { chat_id: chatId, message_id: m.message_id }, 'wake');
    await tryCall(ctx, 'deleteMessage', { chat_id: chatId, message_id: m.message_id }, 'wake');
    ctx.woke = reason;
    return true;
  } catch (err) {
    console.warn(`wake (${reason}) failed: ${describeError(err)}`);
    await kv.set(ctx, 'wake_poll', '').catch(() => {});
    return false;
  }
}

/* True for the `poll` update of our own pending wake (once: a repeat delivery finds it cleared). */
export async function isOurWake(ctx, poll) {
  if (!poll || !poll.id || !poll.is_closed) return false;
  const id = `${poll.id}@`;
  const r = await db.run(sql`UPDATE aegis_kv SET value = '' WHERE key = 'wake_poll' AND substr(value, 1, ${id.length}) = ${id}`);
  if (!r.rowsAffected) return false;
  await kv.set(ctx, 'wake_last', nowSecT());
  return true;
}

/* True for a post that ticks the outside clock: a post in the wake channel that isn't one of the wake polls. */
export async function isTickPost(ctx, post) {
  if (!post || !post.chat || post.poll) return false;
  const s = await kv.all(ctx);
  if (!s.wake_chat || Number(post.chat.id) !== Number(s.wake_chat)) return false;
  await kv.set(ctx, 'tick_last', nowSecT());
  return true;
}

/* For the owner's ⏱ screen. */
export async function wakeStatus(ctx) {
  const s = await kv.all(ctx);
  const now = nowSecT();
  const [hour, n] = String(s.wake_rate || '').split(':');
  return {
    chatId: s.wake_chat ? Number(s.wake_chat) : null, chatTitle: s.wake_chat_title || null, lastWake: Number(s.wake_last || 0), lastTick: Number(s.tick_last || 0),
    lastBeat: Number(s.beat_at || 0), thisHour: Number(hour) === Math.floor(now / 3600) ? Number(n || 0) : 0, cap: WAKE_MAX_PER_HOUR,
  };
}

export async function setWakeChat(ctx, chatId, title) {
  await kv.set(ctx, 'wake_chat', chatId === null ? null : String(chatId));
  await kv.set(ctx, 'wake_chat_title', chatId === null ? null : String(title || '').slice(0, 64));
}
