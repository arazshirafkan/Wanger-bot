// Bot API access for one update. Every call goes through call(), which also records it in ctx.trace; the
// handlers return that trace, so `npx tgcloud run` (and the tests) show exactly what the bot sent and
// what Telegram answered. `ctx` is the per-update context that app.js builds (c in the bot's code).
import { api, BotApiError } from 'sdk';
import { reportBlocked } from './mother.js';
import { markBlocked } from './store.js';

/** True for a failed Bot API call (BotApiError carries .code and .description). */
export function isApiError(err) {
  return err instanceof BotApiError || (!!err && typeof err.code === 'number' && typeof err.description === 'string');
}

export function describeError(err) {
  if (isApiError(err)) return `${err.code} ${err.description}`;
  return String((err && err.message) || err);
}

/** Seconds Telegram asked us to wait (a 429), else 0. */
export function retryAfter(err) {
  if (!isApiError(err) || err.code !== 429) return 0;
  return Math.max(1, Number((err.parameters && err.parameters.retry_after) || 5));
}

function keyboardSummary(markup) {
  const rows = markup && markup.inline_keyboard;
  if (!rows) return undefined;
  return rows.map((row) => row.map((b) => (b.url ? `${b.text} -> ${b.url}` : `${b.text} [${b.callback_data}]`)));
}

/** Calls a Bot API method, records it in the trace and rethrows failures. */
export async function call(ctx, method, params = {}, view) {
  const entry = { m: method };
  if (view) entry.view = view;
  if (params.chat_id !== undefined) entry.chat = params.chat_id;
  if (params.user_id !== undefined) entry.user = params.user_id;
  if (params.text !== undefined) entry.text = params.text;
  const kb = keyboardSummary(params.reply_markup);
  if (kb) entry.kb = kb;
  ctx.trace.push(entry);
  try {
    const result = await api[method](params);
    entry.ok = true;
    if (result && result.status) entry.status = result.status;
    return result;
  } catch (err) {
    entry.ok = false;
    entry.err = describeError(err);
    throw err;
  }
}

const markup = (kb) => (kb ? { reply_markup: { inline_keyboard: kb } } : {});

/**
 * Sends a new HTML message (to the current chat unless chatId is given). Failures are logged, not thrown:
 * it returns null. A private chat that answers 403 blocked the bot: the user is marked blocked (broadcasts
 * skip them) and the mother bot hears about it.
 */
export async function send(ctx, view, text, kb, chatId = ctx.chatId) {
  try {
    return await call(ctx, 'sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...markup(kb),
    }, view);
  } catch (err) {
    console.warn(`sendMessage(${view}) failed: ${describeError(err)}`);
    if (isApiError(err) && err.code === 403 && Number(chatId) > 0) {
      await markBlocked(Number(chatId), true);
      await reportBlocked(Number(chatId));
    }
    return null;
  }
}

const EDIT_FALLBACK = /message to edit not found|message can't be edited|there is no text in the message|message_id_invalid/i;

/**
 * Shows a screen: after a button press it replaces the pressed message, otherwise it sends a new one.
 * If the old message can't be edited (too old, deleted, a photo), a new message is sent instead.
 */
export async function show(ctx, view, text, kb) {
  if (!ctx.messageId) return send(ctx, view, text, kb);
  try {
    return await call(ctx, 'editMessageText', {
      chat_id: ctx.chatId,
      message_id: ctx.messageId,
      text,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...markup(kb),
    }, view);
  } catch (err) {
    const desc = isApiError(err) ? err.description : '';
    if (/message is not modified/i.test(desc)) return null;
    if (EDIT_FALLBACK.test(desc)) return send(ctx, view, text, kb);
    console.warn(`editMessageText(${view}) failed: ${describeError(err)}`);
    return null;
  }
}

/** Answers the pressed button, once per update. The text is plain (no HTML), at most 200 characters. */
export async function answer(ctx, text, alert = false) {
  if (!ctx.callbackId || ctx.answered) return;
  ctx.answered = true;
  const params = { callback_query_id: ctx.callbackId };
  if (text) {
    params.text = String(text).slice(0, 200);
    if (alert) params.show_alert = true;
  }
  try {
    await call(ctx, 'answerCallbackQuery', params);
  } catch (err) {
    console.warn(`answerCallbackQuery failed: ${describeError(err)}`);
  }
}

/** A callback button. callback_data is ASCII by construction; Telegram allows 1-64 bytes. */
export function btn(text, data) {
  if (typeof data !== 'string' || data.length < 1 || data.length > 64 || /[^\x20-\x7e]/.test(data)) {
    throw new Error(`bad callback_data: ${data}`);
  }
  return { text, callback_data: data };
}

export function urlBtn(text, url) {
  return { text, url };
}
