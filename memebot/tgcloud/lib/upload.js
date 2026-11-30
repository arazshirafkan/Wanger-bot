/*
 * Upload flow (private chat): the user sends a meme → the bot checks duplicates and the daily
 * limit and asks for keywords (users.state = 'kw', the media's ids in state_data) → the user
 * writes keywords → the meme is saved, backed up to the channel, and the user gets a "try it"
 * button. One pending meme per user; a new one replaces it. Albums are refused.
 *
 * Moderation (Phase 2): a new meme is `pending` (only its uploader sees it) unless moderation is
 * off, the uploader is an admin, or they are trusted (settings.trust admin-approved memes). Admins
 * are told about waiting memes (throttled). Sending a meme that already exists answers with its
 * state; for someone else's public meme it offers 🚩 Report (lib/review.js).
 *
 * Phase 6: while the user thinks about keywords, the AI (lib/ai.js) looks at the image; its
 * suggestions are added to the keywords question with "✅ Use the suggested keywords" (up:s:<id>),
 * its OCR text is saved and indexed, and a flagged meme always waits for approval (not for staff).
 *
 * Phase 7: voice and short videos are heard too (speech indexed), Finglish spellings are indexed,
 * invited friends raise the daily limit (REF_BONUS each), and a meme uploaded after "📤 I have it"
 * on a request (lib/requests.js) fulfils that request.
 *
 * Phase 3: "🔒 Save privately" on the keywords question (up:p:<mediaMsgId>) saves the meme to the
 * user's private collection: status private, no approval, only they see it, stored under
 * store.privateKey so it never blocks a public upload of the same file. Keywords may hold #tags.
 */
import { APPROVED, DAILY_UPLOADS, HIDDEN, KW_MAX_CHARS, PENDING, PENDING_TTL, PRIVATE, REF_BONUS, REF_BONUS_MAX, REJECTED } from './config.js';
import * as admin from './adminstore.js';
import * as ai from './ai.js';
import { backupMeme, memeRemoved } from './backup.js';
import { botUsername, notifyAdmins } from './bot.js';
import { t } from './i18n.js';
import { existingKeyboard } from './collection.js';
import { bumpDay } from './statsstore.js';
import { cleanKeywords, firstWord, indexWords, withExtra } from './normalize.js';
import { fulfilClaimed } from './requests.js';
import * as store from './store.js';
import { answer, edit, editKeyboard, send } from './tg.js';
import { LINK_RE, charCount, cut, esc, iso, parseJson, tehranDay } from './util.js';

export const STATE_KEYWORDS = 'kw';

function largestPhoto(sizes) {
  let best = sizes[0];
  for (const s of sizes) if ((s.width || 0) * (s.height || 0) >= (best.width || 0) * (best.height || 0)) best = s;
  return best;
}

/* The meme in a message, or null: { kind, fileId, fileUniqueId }. */
export function mediaOf(msg) {
  let kind = null;
  let file = null;
  if (msg.animation) [kind, file] = ['animation', msg.animation];
  else if (Array.isArray(msg.photo) && msg.photo.length) [kind, file] = ['photo', largestPhoto(msg.photo)];
  else if (msg.video) [kind, file] = ['video', msg.video];
  else if (msg.sticker) [kind, file] = ['sticker', msg.sticker];
  else if (msg.voice) [kind, file] = ['voice', msg.voice];
  if (!file || !file.file_id || !file.file_unique_id) return null;
  return { kind, fileId: file.file_id, fileUniqueId: file.file_unique_id };
}

/* Links, @usernames and e-mails are refused in keywords (they'd be advertising in inline results). */
const LINK_ENTITIES = ['url', 'text_link', 'mention', 'text_mention', 'email'];

function hasLink(msg) {
  return LINK_RE.test(msg.text || '') || (msg.entities || []).some((e) => LINK_ENTITIES.includes(e.type));
}

/* Uploads a day: staff have no limit; each invited friend adds REF_BONUS (at most REF_BONUS_MAX). */
export const dailyMax = (role, user = null) => (role ? 1e9 : DAILY_UPLOADS + Math.min(REF_BONUS_MAX, REF_BONUS * ((user && user.ref_n) || 0)));

/* The meme already exists: say in what state; offer ⭐ (and 🚩 for someone else's public meme). */
export async function sayDuplicate(ctx, user, dup, replyTo) {
  const kb = existingKeyboard(ctx.lang, dup, user.id, await store.isFav(user.id, dup.id));
  if (dup.uploader_id === user.id) {
    const key = dup.status === PRIVATE ? 'upload.dup_private' : 'upload.dup_own';
    const text = t(ctx.lang, key, { kw: iso(dup.keywords), status: t(ctx.lang, `status.${dup.status}`) });
    const rows = dup.status === PRIVATE ? [[{ text: t(ctx.lang, 'publish.btn'), callback_data: `mp:${dup.id}:0:0` }]] : kb;
    return send(ctx, key, text, rows, { replyTo });
  }
  if (dup.status === APPROVED) return send(ctx, 'upload.dup', t(ctx.lang, 'upload.dup', { kw: iso(dup.keywords) }), kb, { replyTo });
  const key = { [PENDING]: 'upload.dup_pending', [HIDDEN]: 'upload.dup_hidden', [REJECTED]: 'upload.dup_rejected' }[dup.status] || 'upload.dup_pending';
  return send(ctx, key, t(ctx.lang, key), null, { replyTo });
}

/* Public at once, or waiting for an admin? (also used when keywords change and when a private
   meme is published) */
export function initialStatus(user, role, settings) {
  if (!settings.moderation || role) return APPROVED;
  if (settings.trust > 0 && user.approved_n >= settings.trust) return APPROVED;
  return PENDING;
}

/* Validates keywords typed by a user (links refused, length, at least one word). Returns
   { keywords, words }, or null after telling the user what is wrong. */
export async function checkKeywords(ctx, msg) {
  const keywords = cleanKeywords(msg.text);
  const words = indexWords(keywords);
  let error = null;
  if (hasLink(msg)) error = ['kw.links'];
  else if (charCount(keywords) > KW_MAX_CHARS) error = ['kw.long', { max: KW_MAX_CHARS }];
  else if (!words.length) error = ['kw.empty'];
  if (!error) return { keywords, words };
  await send(ctx, error[0], t(ctx.lang, error[0], error[1]));
  return null;
}

const askKeyboard = (lang, msgId, priv, suggest = false) => [
  ...(suggest ? [[{ text: t(lang, 'ai.use_btn'), callback_data: `up:s:${msgId}` }]] : []),
  [{ text: t(lang, priv ? 'upload.private_on' : 'upload.private_off'), callback_data: `up:p:${msgId}` }],
  [{ text: t(lang, 'upload.cancel_btn'), callback_data: `up:x:${msgId}` }],
];

const hasSuggestions = (p) => !!(p && p.ai && p.ai.k && p.ai.k.length);

/* A meme arrived. */
export async function onMedia(ctx, user, msg, role, settings, nowSec) {
  if (msg.media_group_id) {
    if (await store.claimAlbum(user.id, msg.media_group_id)) await send(ctx, 'upload.album', t(ctx.lang, 'upload.album'));
    return;
  }
  const media = mediaOf(msg);
  const dup = (await store.memeByUniqueId(media.fileUniqueId)) || (await store.memeByUniqueId(store.privateKey(user.id, media.fileUniqueId)));
  if (dup) return sayDuplicate(ctx, user, dup, msg.message_id);
  if (user.up_day === tehranDay(nowSec) && user.up_count >= dailyMax(role, user)) {
    await send(ctx, 'upload.limit', t(ctx.lang, 'upload.limit', { limit: dailyMax(role, user) }));
    return;
  }
  const replaced = user.state === STATE_KEYWORDS && nowSec - user.state_at < PENDING_TTL;
  const text = (replaced ? t(ctx.lang, 'upload.replaced') + '\n\n' : '') + t(ctx.lang, 'upload.ask');
  const ask = await send(ctx, 'upload.ask', text, askKeyboard(ctx.lang, msg.message_id, false), { replyTo: msg.message_id });
  const data = {
    kind: media.kind,
    fileId: media.fileId,
    fileUniqueId: media.fileUniqueId,
    msgId: msg.message_id,
    askId: ask ? ask.message_id : 0,
    priv: false,
  };
  await store.setState(user.id, STATE_KEYWORDS, data, nowSec);

  /* Phase 6: the AI looks at the meme (Phase 7: and listens) while the user thinks about keywords. */
  const key = await ai.ready(settings, nowSec);
  const media2 = key ? ai.pickMedia(msg) : null;
  const res = media2 ? await ai.analyze(media2, key, nowSec) : null;
  if (res && res.ok) await applyAi(ctx, user, role, data, text, res, nowSec);
}

/* The AI's result as kept on a pending upload (users.state_data, compact). */
export const aiData = (res) => ({ k: res.keywords, o: res.ocr, s: res.speech, a: res.alt, f: res.nsfw ? 1 : 0, r: res.reason });

/* The suggestions line under the keywords question (and what was heard, if anything). */
export function suggestText(lang, res) {
  const lines = [];
  if (res.keywords.length) lines.push(t(lang, 'ai.suggest', { kw: iso(res.keywords.join('، ')) }));
  if (res.speech) lines.push(t(lang, 'ai.heard', { text: iso(cut(res.speech, 120)) }));
  return lines.join('\n');
}

/* Puts an AI result on the pending upload (and shows the suggestions), or — if the user was faster
   and the meme is saved already — on the saved meme. A newer upload is never touched. */
async function applyAi(ctx, user, role, data, askText, res, nowSec) {
  const ai2 = aiData(res);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const now = await store.getUser(user.id);
    const cur = now && now.state === STATE_KEYWORDS ? parseJson(now.state_data) : null;
    if (!cur || cur.msgId !== data.msgId) break;
    const next = { ...cur, ai: ai2 };
    if (await store.updatePendingData(user.id, now.state_data, next)) {
      const extra = suggestText(ctx.lang, res);
      if (cur.askId && extra) {
        await edit(ctx, 'upload.ask.ai', cur.askId, `${askText}\n\n${extra}`, askKeyboard(ctx.lang, cur.msgId, cur.priv, hasSuggestions(next)));
      }
      return;
    }
  }
  const words = withExtra([], ai2);
  for (const k of [data.fileUniqueId, store.privateKey(user.id, data.fileUniqueId)]) {
    const before = await store.attachAi(k, res, words, nowSec);
    if (!before) continue;
    if (res.nsfw && before.status === APPROVED && !role && (await store.setStatus(before.id, APPROVED, PENDING, nowSec))) {
      await memeRemoved(ctx, before);
      await notifyQueue(ctx, nowSec);
    }
    return;
  }
}

/* up:p:<mediaMsgId> — the "save privately" switch on the keywords question. */
export async function togglePrivate(ctx, user, msgId, askMsgId, nowSec) {
  const p = user.state === STATE_KEYWORDS ? parseJson(user.state_data) : null;
  if (!p || p.msgId !== msgId) return answer(ctx, t(ctx.lang, 'upload.expired'), true);
  p.priv = !p.priv;
  await store.setState(user.id, STATE_KEYWORDS, p, nowSec);
  await editKeyboard(ctx, 'upload.ask', askMsgId, askKeyboard(ctx.lang, msgId, p.priv, hasSuggestions(p)));
  return answer(ctx, t(ctx.lang, p.priv ? 'upload.private_toast_on' : 'upload.private_toast_off'));
}

/* The pending upload, if it is still valid; otherwise tells the user it expired. */
async function pending(ctx, user, nowSec) {
  const p = user.state === STATE_KEYWORDS ? parseJson(user.state_data) : null;
  if (p && nowSec - user.state_at < PENDING_TTL) return p;
  await store.clearState(user.id);
  await send(ctx, 'upload.expired', t(ctx.lang, 'upload.expired'));
  return null;
}

/* Text while a meme waits for keywords. */
export async function onKeywords(ctx, user, msg, role, settings, nowSec) {
  const p = await pending(ctx, user, nowSec);
  if (!p) return;
  const kw = await checkKeywords(ctx, msg);
  if (kw) await saveMeme(ctx, user, p, kw.keywords, kw.words, role, settings, nowSec);
}

/* The AI's keyword suggestions as one keywords text (as many as fit in KW_MAX_CHARS). */
export function joinSuggestions(list) {
  let keywords = '';
  for (const k of list || []) {
    const next = cleanKeywords(keywords ? `${keywords}، ${k}` : k);
    if (charCount(next) > KW_MAX_CHARS) break;
    keywords = next;
  }
  return keywords;
}

/* up:s:<mediaMsgId> — save with the AI's suggested keywords. */
export async function useSuggestions(ctx, user, msgId, role, settings, nowSec) {
  const p = user.state === STATE_KEYWORDS ? parseJson(user.state_data) : null;
  if (!p || p.msgId !== msgId || !hasSuggestions(p) || nowSec - user.state_at >= PENDING_TTL) return answer(ctx, t(ctx.lang, 'upload.expired'), true);
  const keywords = joinSuggestions(p.ai.k);
  const words = indexWords(keywords);
  if (!words.length) return answer(ctx, t(ctx.lang, 'kw.empty'), true);
  await answer(ctx);
  return saveMeme(ctx, user, p, keywords, words, role, settings, nowSec);
}

async function saveMeme(ctx, user, p, keywords, words, role, settings, nowSec) {
  await store.clearState(user.id);
  if (p.askId) await editKeyboard(ctx, 'upload.ask.done', p.askId, null);
  const day = tehranDay(nowSec);
  const max = dailyMax(role, user);
  const used = await store.consumeUpload(user.id, day, max);
  if (used === null) return void (await send(ctx, 'upload.limit', t(ctx.lang, 'upload.limit', { limit: max })));
  const a = p.ai || null;
  let status = p.priv ? PRIVATE : initialStatus(user, role, settings);
  if (a && a.f && status === APPROVED && !role) status = PENDING;
  const key = p.priv ? store.privateKey(user.id, p.fileUniqueId) : p.fileUniqueId;
  const id = await store.insertMeme({
    fileId: p.fileId, fileUniqueId: key, kind: p.kind, keywords, uploaderId: user.id, words: withExtra(words, a), t: nowSec, status, ...aiColumns(a, nowSec),
  });
  if (!id) {
    await store.refundUpload(user.id, day);
    const dup = await store.memeByUniqueId(key);
    if (dup) await sayDuplicate(ctx, user, dup, p.msgId);
    return;
  }
  await bumpDay('upload', nowSec);
  await backupMeme(ctx, { id, kind: p.kind, file_id: p.fileId, keywords, status, likes: 0 }, user.id, p.msgId, nowSec);

  const bot = await botUsername(ctx, nowSec);
  const q = firstWord(keywords);
  const textKey = { [PENDING]: 'upload.saved_pending', [PRIVATE]: 'upload.saved_private' }[status] || 'upload.saved';
  const text = t(ctx.lang, textKey, { kw: iso(keywords), bot: esc(bot), q: esc(q), used, limit: role ? '∞' : max });
  await send(ctx, textKey, text, [[{ text: t(ctx.lang, 'upload.try_btn'), switch_inline_query_current_chat: q }]], { replyTo: p.msgId });
  if (status === PENDING) await notifyQueue(ctx, nowSec);
  if (status !== PRIVATE) await fulfilClaimed(ctx, user, { id, keywords, status }, nowSec);
}

/* The memes columns for a pending upload's AI data (none: the AI hasn't looked at it). */
export const aiColumns = (a, nowSec) => (a ? {
  ocr: a.o || null, speech: a.s || null, aiAlt: a.a && a.a.length ? a.a.join(' ') : null, aiFlag: a.f ? 1 : 0, aiReason: a.r || null, aiAt: nowSec,
} : {});

/* Tells the admins that memes wait for approval (throttled in notifyAdmins). */
export async function notifyQueue(ctx, nowSec) {
  const n = await admin.countStatus(PENDING);
  await notifyAdmins(ctx, 'queue', (lang) => [t(lang, 'notify.queue', { n }), [[{ text: t(lang, 'adm.queue_btn', { n }), callback_data: 'a:q' }]]], nowSec);
}

/* /cancel or the cancel button (msgId = the media message the button belongs to, if any). */
export async function cancel(ctx, user, msgId = null) {
  const p = user.state === STATE_KEYWORDS ? parseJson(user.state_data) : null;
  if (!p || (msgId !== null && p.msgId !== msgId)) return false;
  await store.clearState(user.id);
  return true;
}
