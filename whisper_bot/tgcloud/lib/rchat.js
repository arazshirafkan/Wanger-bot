// Random anonymous chat. "🔎 Find someone" connects the user at once with the person who has waited
// longest for their language (rc_queue) — skipping anyone either of them blocked — or puts them in the
// queue. While connected (users.rc_partner on both rows) whatever they send is re-sent to the partner
// by the bot itself: never forwarded, never with a name, with protect_content so it can't be forwarded
// or saved on. Texts go through the partner's offensive and phone filters (links are never relayed:
// spam); photos, videos and files only if the partner accepts them. The controls are a reply keyboard
// (next / end / report) in each side's language. A report ends the chat, keeps the two apart for good
// (rc_blocks) and counts as a strike — three different people within a week restrict the sender
// (lib/astore.js addStrike).
// Extras: up to RC_TAGS_MAX interests (users.rc_tags) — someone sharing one is preferred, and with
// "🎯 only shared interests" (users.rc_strict) they wait for such a person (and are offered only to
// them), so several people can be waiting and the choice matters. People rated 👎 often
// (users.rc_karma ≤ RC_KARMA_LOW) are chosen last and wait RC_LOW_GAP_SEC between chats. A new chat starts with
// an ice-breaker question ("🎲 another" sends a new one to both). After a chat each side may rate the
// other once (users.rc_prev, for an hour). "📇" offers to exchange usernames: only when both sides
// offered (users.rc_xid) does each get the other's — never one-sided.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import {
  RC_ICE_GAP_SEC, RC_IDLE_SEC, RC_KARMA_LOW, RC_KARMA_MAX, RC_KARMA_MIN, RC_LOW_GAP_SEC, RC_MAX_LEN, RC_MIN_GAP_SEC, RC_QUEUE_TTL_SEC,
  RC_RATE_TTL_SEC, RC_TAGS, RC_TAGS_MAX,
} from './config.js';
import { addStrike } from './astore.js';
import {
  hasLink, hasPhone, isOffensive, normalize,
} from './filter.js';
import {
  langOf, list, num, t,
} from './i18n.js';
import { whoLine } from './intro.js';
import {
  bump, getUser, markInactive, setUserField,
} from './store.js';
import {
  answer, btn, call, describeError, isApiError, send, show,
} from './tg.js';
import { esc, nowSec } from './util.js';

const T = (ctx, k, v) => t(ctx.lang, k, v);
const LANGS = ['fa', 'en', 'ru'];
// Media kinds relayed only to someone who accepts them; the rest (stickers, GIFs, voice) always.
const GATED = new Set(['photo', 'video', 'document', 'audio']);
const RELAYED = ['sticker', 'animation', 'voice', 'video_note', 'photo', 'video', 'document', 'audio'];

/** The chat controls under the message box, in `lang`. */
function controls(lang) {
  return {
    keyboard: [[{ text: t(lang, 'rc.k_next') }, { text: t(lang, 'rc.k_end') }], [{ text: t(lang, 'rc.k_xid') }, { text: t(lang, 'rc.k_report') }]],
    resize_keyboard: true,
    is_persistent: true,
    input_field_placeholder: t(lang, 'rc.placeholder'),
  };
}
const REMOVE = { remove_keyboard: true };

/** 'next' | 'end' | 'report' | 'xid' when the text is one of the control buttons (in any language). */
function controlOf(text) {
  for (const key of ['next', 'end', 'report', 'xid']) if (LANGS.some((l) => t(l, `rc.k_${key}`) === text)) return key;
  return null;
}

// "🎯" counts only with at least one interest chosen
const isStrict = (strict, tags) => !!strict && tags.length > 0;
const tagLabels = (lang, tags) => tags.map((k) => t(lang, `rc.tag.${k}`)).join('، ');
const shared = (a, b) => a.filter((k) => b.includes(k));

/** A tap on the chat controls: handled before anything else the user was in the middle of. */
export const isControl = (message) => typeof message.text === 'string' && !!controlOf(message.text.trim());

async function blockedPair(a, b) {
  const x = await db.get(sql`SELECT 1 AS x FROM rc_blocks WHERE user_id = ${a} AND blocked_id = ${b}`);
  if (x) return true;
  return !!(await db.get(sql`SELECT 1 AS x FROM rc_blocks WHERE user_id = ${b} AND blocked_id = ${a}`));
}

async function inQueue(userId) {
  return !!(await db.get(sql`SELECT 1 AS x FROM rc_queue WHERE user_id = ${userId}`));
}

async function leaveQueue(userId) {
  await db.run(sql`DELETE FROM rc_queue WHERE user_id = ${userId}`);
}

/**
 * Connects `user` with a free person of their language, or returns null: among those who waited
 * longest, only people both sides accept (someone in "🎯" mode accepts only a shared interest);
 * someone sharing an interest first, people rated down often last.
 */
async function claimPartner(user, now) {
  const lang = user.blang;
  await db.run(sql`
    DELETE FROM rc_queue WHERE user_id IN (
      SELECT user_id FROM rc_queue WHERE lang = ${lang} AND since < ${now - RC_QUEUE_TTL_SEC} ORDER BY since LIMIT 20)`);
  const rows = await db.all(sql`
    SELECT q.user_id, u.rc_tags, u.rc_strict, u.rc_karma FROM rc_queue q JOIN users u ON u.user_id = q.user_id
    WHERE q.lang = ${lang} AND q.user_id != ${user.id} ORDER BY q.since LIMIT 30`);
  const mine = user.rcTags || [];
  const strictMe = isStrict(user.rcStrict, mine);
  const candidates = [];
  rows.forEach((r, i) => {
    const tags = String(r.rc_tags || '').split(',').filter(Boolean);
    const common = shared(mine, tags).length > 0;
    if ((strictMe || isStrict(Number(r.rc_strict) === 1, tags)) && !common) return; // one of them waits for a shared interest
    candidates.push({ r, i, k: (Number(r.rc_karma) <= RC_KARMA_LOW ? 2 : 0) + (common ? 0 : 1) });
  });
  const ordered = candidates.sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.r);
  for (const r of ordered) {
    const pid = Number(r.user_id);
    if (await blockedPair(user.id, pid)) continue;
    if (!(await db.run(sql`DELETE FROM rc_queue WHERE user_id = ${pid}`)).rowsAffected) continue; // taken meanwhile
    const mine = await db.run(sql`
      UPDATE users SET rc_partner = ${pid}, rc_since = ${now}, rc_last = ${now}, rc_xid = 0 WHERE user_id = ${user.id} AND rc_partner = 0`);
    if (!mine.rowsAffected) { // this user got connected meanwhile: give the other their place back
      await db.run(sql`INSERT INTO rc_queue (user_id, lang, since) VALUES (${pid}, ${lang}, ${now}) ON CONFLICT(user_id) DO NOTHING`);
      return null;
    }
    const theirs = await db.run(sql`
      UPDATE users SET rc_partner = ${user.id}, rc_since = ${now}, rc_last = ${now}, rc_xid = 0
      WHERE user_id = ${pid} AND rc_partner = 0 AND banned = 0`);
    if (theirs.rowsAffected) return pid;
    await db.run(sql`UPDATE users SET rc_partner = 0 WHERE user_id = ${user.id} AND rc_partner = ${pid}`);
  }
  return null;
}

/**
 * Ends the chat on both rows (only while they are still each other's partner); each may then rate the
 * other for an hour, unless `rate` is false (a report).
 */
async function disconnect(a, b, { rate = true } = {}) {
  const now = nowSec();
  const prevA = rate ? b : 0;
  const prevB = rate ? a : 0;
  await db.run(sql`UPDATE users SET rc_partner = 0, rc_xid = 0, rc_prev = ${prevA}, rc_prev_at = ${now} WHERE user_id = ${a} AND rc_partner = ${b}`);
  await db.run(sql`UPDATE users SET rc_partner = 0, rc_xid = 0, rc_prev = ${prevB}, rc_prev_at = ${now} WHERE user_id = ${b} AND rc_partner = ${a}`);
}

const canRate = (user) => !!user.rcPrev && nowSec() - user.rcPrevAt < RC_RATE_TTL_SEC;
const rateRow = (lang) => [btn(t(lang, 'rc.btn_rate_up'), 'rc:u'), btn(t(lang, 'rc.btn_rate_down'), 'rc:d')];

/** An ice-breaker question (the same one for both: they share a language). */
function iceIndex() {
  return Math.floor(Math.random() * 1000000);
}
const iceText = (lang, i) => {
  const pool = list(lang, 'rc.ice');
  return pool.length ? t(lang, 'rc.ice_q', { q: esc(pool[i % pool.length]) }) : '';
};
const iceKb = (lang) => [[btn(t(lang, 'rc.btn_ice'), 'rc:q')]];

// ---------- screens ----------

export async function showHome(ctx, user, note = '') {
  if (user.rcPartner) return show(ctx, 'rc_in_chat', `${note ? `${note}\n\n` : ''}${T(ctx, 'rc.in_chat')}`, [[btn(T(ctx, 'rc.btn_end'), 'rc:e')]]);
  if (await inQueue(user.id)) return show(ctx, 'rc_waiting', T(ctx, 'rc.waiting'), [[btn(T(ctx, 'rc.btn_cancel'), 'rc:x')]]);
  const tags = user.rcTags && user.rcTags.length ? tagLabels(ctx.lang, user.rcTags) : T(ctx, 'rc.tags_none');
  const kb = [];
  if (canRate(user)) kb.push(rateRow(ctx.lang));
  kb.push([btn(T(ctx, 'rc.btn_find'), 'rc:go')]);
  kb.push([btn(T(ctx, 'rc.btn_tags', { tags }), 'rc:t')]);
  kb.push([btn(T(ctx, user.rcMedia ? 'rc.btn_media_on' : 'rc.btn_media_off'), 'rc:m')]);
  kb.push([btn(T(ctx, 'btn.home'), 'm')]);
  const rate = canRate(user) ? `${T(ctx, 'rc.rate_q')}\n\n` : '';
  return show(ctx, 'rc_home', `${note ? `${note}\n\n` : ''}${rate}${T(ctx, 'rc.home')}`, kb);
}

/** "rc:t" the interests screen; "rc:t:<key>" toggles one (at most RC_TAGS_MAX). */
export async function showTags(ctx, user, key = '') {
  const mine = [...(user.rcTags || [])];
  if (key) {
    if (!RC_TAGS.includes(key)) return answer(ctx, T(ctx, 'e.old_button'));
    const i = mine.indexOf(key);
    if (i >= 0) mine.splice(i, 1);
    else if (mine.length >= RC_TAGS_MAX) return answer(ctx, T(ctx, 'rc.tags_max', { n: num(ctx.lang, RC_TAGS_MAX) }), { alert: true });
    else mine.push(key);
    user.rcTags = mine;
    await setUserField(user.id, 'rc_tags', mine.join(','));
  }
  await answer(ctx);
  const b = (k) => btn(`${mine.includes(k) ? '✅ ' : ''}${T(ctx, `rc.tag.${k}`)}`, `rc:t:${k}`);
  const kb = [];
  for (let i = 0; i < RC_TAGS.length; i += 3) kb.push(RC_TAGS.slice(i, i + 3).map(b));
  kb.push([btn(T(ctx, user.rcStrict ? 'rc.btn_strict_on' : 'rc.btn_strict_off'), 'rc:s')]);
  kb.push([btn(T(ctx, 'btn.back'), 'rc')]);
  return show(ctx, 'rc_tags', T(ctx, 'rc.tags_title', { n: num(ctx.lang, RC_TAGS_MAX) }), kb);
}

/** "rc:s": "🎯 only shared interests" on or off (it needs at least one interest). */
export async function toggleStrict(ctx, user) {
  if (!user.rcStrict && !(user.rcTags || []).length) return answer(ctx, T(ctx, 'rc.strict_need_tags'), { alert: true });
  user.rcStrict = !user.rcStrict;
  await setUserField(user.id, 'rc_strict', user.rcStrict ? 1 : 0);
  return showTags(ctx, user);
}

/** "rc:u" / "rc:d": a 👍 or 👎 for the last partner, once, within the hour. */
export async function rate(ctx, user, up) {
  if (!canRate(user)) return answer(ctx, T(ctx, 'rc.rate_gone'), { alert: true });
  const pid = user.rcPrev;
  const done = await db.run(sql`UPDATE users SET rc_prev = 0 WHERE user_id = ${user.id} AND rc_prev = ${pid}`);
  if (done.rowsAffected) {
    await db.run(up
      ? sql`UPDATE users SET rc_karma = min(${RC_KARMA_MAX}, rc_karma + 1) WHERE user_id = ${pid}`
      : sql`UPDATE users SET rc_karma = max(${RC_KARMA_MIN}, rc_karma - 1) WHERE user_id = ${pid}`);
  }
  user.rcPrev = 0;
  await answer(ctx, T(ctx, 'rc.rated'));
  return showHome(ctx, user);
}

/** "rc:q": another ice-breaker, to both. */
export async function nextIce(ctx, user) {
  const now = nowSec();
  if (!user.rcPartner) return answer(ctx, T(ctx, 'rc.not_in_chat'), { alert: true });
  if (now - user.rcIceAt < RC_ICE_GAP_SEC) return answer(ctx, T(ctx, 'rc.ice_wait'));
  await setUserField(user.id, 'rc_ice_at', now);
  const partner = await getUser(user.rcPartner);
  if (!partner || partner.rcPartner !== user.id) return answer(ctx, T(ctx, 'rc.partner_gone'), { alert: true });
  await answer(ctx);
  const i = iceIndex();
  const plang = langOf(partner);
  await send(ctx, 'rc_ice', iceText(plang, i), iceKb(plang), partner.id);
  ctx.messageId = null;
  return send(ctx, 'rc_ice', iceText(ctx.lang, i), iceKb(ctx.lang));
}

/** "📇": offers to exchange usernames; when both offered, each gets the other's. */
export async function offerExchange(ctx, user) {
  const pid = user.rcPartner;
  const partner = pid ? await getUser(pid) : null;
  if (!partner || partner.rcPartner !== user.id) {
    if (ctx.callbackId) await answer(ctx, T(ctx, 'rc.not_in_chat'), { alert: true });
    return null;
  }
  if (ctx.callbackId) await answer(ctx);
  ctx.messageId = null;
  if (user.rcXid === pid && partner.rcXid !== user.id) return send(ctx, 'rc_xid_wait', T(ctx, 'rc.xid_again'));
  await db.run(sql`UPDATE users SET rc_xid = ${pid} WHERE user_id = ${user.id} AND rc_partner = ${pid}`);
  user.rcXid = pid;
  const plang = langOf(partner);
  if (partner.rcXid === user.id) { // both agreed
    await send(ctx, 'rc_xid_done', t(plang, 'rc.xid_done', { who: whoLine(user) }), null, pid);
    return send(ctx, 'rc_xid_done', T(ctx, 'rc.xid_done', { who: whoLine(partner) }));
  }
  await send(ctx, 'rc_xid_offer', t(plang, 'rc.xid_offer'), [[btn(t(plang, 'rc.btn_xid_yes'), 'rc:xy')]], pid);
  return send(ctx, 'rc_xid_asked', T(ctx, 'rc.xid_asked'));
}

export async function toggleMedia(ctx, user) {
  user.rcMedia = !user.rcMedia;
  await setUserField(user.id, 'rc_media', user.rcMedia ? 1 : 0);
  await answer(ctx, T(ctx, user.rcMedia ? 'rc.media_on' : 'rc.media_off'));
  return showHome(ctx, user);
}

/** "🔎": a partner now, or a place in the queue (they're told when someone comes). */
export async function find(ctx, user) {
  const now = nowSec();
  if (user.restrictedUntil > now) return answer(ctx, T(ctx, 'rc.restricted'), { alert: true });
  if (user.rcKarma <= RC_KARMA_LOW && !user.rcPartner && now - user.rcSince < RC_LOW_GAP_SEC) {
    return answer(ctx, T(ctx, 'rc.low_wait'), { alert: true }); // rated down often: a pause between chats
  }
  if (user.rcPartner) {
    const partner = await getUser(user.rcPartner);
    // a chat the other side abandoned long ago ends here; a live one stays
    if (partner && partner.rcPartner === user.id && now - Math.max(partner.rcLast, user.rcLast) < RC_IDLE_SEC) {
      return answer(ctx, T(ctx, 'rc.already'), { alert: true });
    }
    await disconnect(user.id, user.rcPartner);
    user.rcPartner = 0;
  }
  await answer(ctx);
  const pid = await claimPartner(user, now);
  if (!pid) {
    await db.run(sql`
      INSERT INTO rc_queue (user_id, lang, since) VALUES (${user.id}, ${user.blang}, ${now})
      ON CONFLICT(user_id) DO UPDATE SET lang = excluded.lang, since = excluded.since`);
    return show(ctx, 'rc_waiting', T(ctx, 'rc.waiting'), [[btn(T(ctx, 'rc.btn_cancel'), 'rc:x')]]);
  }
  await leaveQueue(user.id);
  const partner = await getUser(pid);
  const plang = langOf(partner);
  const common = shared(user.rcTags || [], partner.rcTags || []);
  const hello = (lang) => t(lang, 'rc.connected') + (common.length ? `\n${t(lang, 'rc.connected_common', { tags: tagLabels(lang, common) })}` : '');
  try {
    await call(ctx, 'sendMessage', {
      chat_id: pid, text: hello(plang), parse_mode: 'HTML', reply_markup: controls(plang),
    }, 'rc_connected');
  } catch (err) {
    await disconnect(user.id, pid);
    if (isApiError(err) && err.code === 403) await markInactive(pid);
    user.rcPartner = 0;
    return showHome(ctx, user, T(ctx, 'rc.partner_gone'));
  }
  user.rcPartner = pid;
  await bump('n_rchats', 1); // a chat that really started
  ctx.messageId = null;
  await send(ctx, 'rc_connected', hello(ctx.lang), null, ctx.chatId, { replyMarkup: controls(ctx.lang) });
  const i = iceIndex();
  await send(ctx, 'rc_ice', iceText(plang, i), iceKb(plang), pid);
  return send(ctx, 'rc_ice', iceText(ctx.lang, i), iceKb(ctx.lang));
}

export async function cancelSearch(ctx, user) {
  await leaveQueue(user.id);
  await answer(ctx, T(ctx, 'rc.search_cancelled'));
  return showHome(ctx, user);
}

/** Ends the chat for both; `report` also strikes the partner and keeps the two apart for good. */
export async function end(ctx, user, { next = false, report = false } = {}) {
  const pid = user.rcPartner;
  if (!pid) {
    await leaveQueue(user.id);
    if (ctx.callbackId) await answer(ctx);
    ctx.messageId = null;
    await send(ctx, 'rc_ended', T(ctx, 'rc.not_in_chat'), null, ctx.chatId, { replyMarkup: REMOVE });
    return next ? find(ctx, user) : showHome(ctx, user);
  }
  await disconnect(user.id, pid, { rate: !report });
  user.rcPartner = 0;
  user.rcXid = 0;
  user.rcPrev = report ? 0 : pid;
  user.rcPrevAt = nowSec();
  if (report) {
    await db.run(sql`INSERT INTO rc_blocks (user_id, blocked_id, at) VALUES (${user.id}, ${pid}, ${nowSec()}) ON CONFLICT DO NOTHING`);
    await addStrike(pid, user.id);
  }
  const partner = await getUser(pid);
  if (partner && partner.active) {
    const plang = langOf(partner);
    await send(ctx, 'rc_partner_left', t(plang, 'rc.partner_left'), null, pid, { replyMarkup: REMOVE });
    const again = [[btn(t(plang, 'rc.btn_find'), 'rc:go')], [btn(t(plang, 'btn.home'), 'm')]];
    if (!report) again.unshift(rateRow(plang));
    await send(ctx, 'rc_home', `${report ? '' : `${t(plang, 'rc.rate_q')}\n\n`}${t(plang, 'rc.again')}`, again, pid);
  }
  if (ctx.callbackId) await answer(ctx, report ? T(ctx, 'rc.reported') : undefined, report ? { alert: true } : {});
  ctx.messageId = null;
  await send(ctx, 'rc_ended', T(ctx, report ? 'rc.reported_text' : 'rc.you_left'), null, ctx.chatId, { replyMarkup: REMOVE });
  return next ? find(ctx, user) : showHome(ctx, user);
}

export async function askReport(ctx, user) {
  if (!user.rcPartner) return end(ctx, user);
  if (ctx.callbackId) await answer(ctx);
  ctx.messageId = null;
  return send(ctx, 'rc_report_ask', T(ctx, 'rc.report_ask'), [[btn(T(ctx, 'rc.btn_report_yes'), 'rc:ry'), btn(T(ctx, 'btn.no'), 'rc:rn')]]);
}

// ---------- relaying ----------

/**
 * A message from someone in a chat (lib/router.js: no pending state, not a command). The control
 * buttons are handled here; anything else goes to the partner, re-sent by the bot.
 */
export async function onMessage(ctx, user, message) {
  const control = typeof message.text === 'string' ? controlOf(message.text.trim()) : null;
  if (control === 'end') return end(ctx, user);
  if (control === 'next') return end(ctx, user, { next: true });
  if (control === 'report') return askReport(ctx, user);
  if (control === 'xid') return offerExchange(ctx, user);
  const partner = await getUser(user.rcPartner);
  if (!partner || partner.rcPartner !== user.id || partner.banned) {
    await disconnect(user.id, user.rcPartner);
    user.rcPartner = 0;
    await send(ctx, 'rc_ended', T(ctx, 'rc.partner_gone'), null, ctx.chatId, { replyMarkup: REMOVE });
    return showHome(ctx, user);
  }
  const now = nowSec();
  if (now - user.rcLast < RC_MIN_GAP_SEC) return send(ctx, 'rc_slow', T(ctx, 'rc.slow'));
  const text = typeof message.text === 'string' ? message.text : String(message.caption || '');
  const kind = typeof message.text === 'string' ? 'text' : RELAYED.find((k) => message[k]);
  if (!kind) return send(ctx, 'rc_unsupported', T(ctx, 'rc.unsupported'));
  if (kind === 'text' && text.length > RC_MAX_LEN) return send(ctx, 'rc_too_long', T(ctx, 'rc.too_long'));
  if (GATED.has(kind) && !partner.rcMedia) return send(ctx, 'rc_media_blocked', T(ctx, 'rc.media_blocked'));
  if (text) {
    const why = (partner.aFilter && isOffensive(normalize(text)) && 'offensive')
      || (hasLink(text, message.entities || message.caption_entities) && 'link')
      || (partner.aPhone && hasPhone(text) && 'phone');
    if (why) return send(ctx, 'rc_filtered', T(ctx, `rc.filtered_${why}`));
  }
  await db.run(sql`UPDATE users SET rc_last = ${now} WHERE user_id = ${user.id}`);
  try {
    if (kind === 'text') {
      await call(ctx, 'sendMessage', { chat_id: partner.id, text: esc(text), parse_mode: 'HTML', protect_content: true }, 'rc_relay', { secret: true });
    } else {
      await call(ctx, 'copyMessage', {
        chat_id: partner.id, from_chat_id: user.id, message_id: message.message_id, protect_content: true,
      }, 'rc_relay');
    }
  } catch (err) {
    if (isApiError(err) && err.code === 403) {
      await markInactive(partner.id);
      await disconnect(user.id, partner.id);
      user.rcPartner = 0;
      await send(ctx, 'rc_ended', T(ctx, 'rc.partner_gone'), null, ctx.chatId, { replyMarkup: REMOVE });
      return showHome(ctx, user);
    }
    console.warn(`random chat relay failed: ${describeError(err)}`);
    return send(ctx, 'rc_failed', T(ctx, 'rc.failed'));
  }
  return null;
}
