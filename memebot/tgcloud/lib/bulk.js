/*
 * Phase 7: bulk upload for the owner and admins (/bulk, or 📦 in the panel). While it is on
 * (users.state 'bulk', at most BULK_TTL seconds), every meme sent or forwarded — albums too — is
 * saved at once, without the keywords question:
 *   - keywords = the AI's suggestions; without AI, the caption (links and @usernames removed);
 *     the caption's words are searchable either way, like the AI's OCR / speech / Finglish words;
 *   - nothing usable → the bot asks for keywords: reply to that message with them;
 *   - saved → "✅ #m<id> · keywords"; replying to that message with text replaces the keywords.
 * Staff uploads are public at once, except that in bulk mode a meme the AI flags goes to the
 * approval queue (the owner forwards in bulk without looking at each one). Duplicates are skipped.
 * Each bot reply is remembered in kv (bulk:<uid>:<reply message id>) for BULK_WAIT seconds.
 * Google's free tier allows only so many calls a minute: a big album may get a pause, and the
 * memes after it fall back to their captions or wait for a reply.
 *
 * callback_data: bk:x stop.
 */
import { APPROVED, BULK_TTL, BULK_WAIT, KW_MAX_CHARS, PENDING } from './config.js';
import * as ai from './ai.js';
import { backupMeme, keywordsChanged } from './backup.js';
import { t } from './i18n.js';
import { cleanKeywords, indexWords, withExtra } from './normalize.js';
import * as store from './store.js';
import { bumpDay } from './statsstore.js';
import { answer, edit, send } from './tg.js';
import { aiColumns, aiData, checkKeywords, joinSuggestions, mediaOf, notifyQueue, sayDuplicate } from './upload.js';
import { LINK_RE, charCount, cut, iso, parseJson } from './util.js';

export const STATE_BULK = 'bulk';
const ROLES = ['owner', 'admin'];

export const canBulk = (role) => ROLES.includes(role);
export const inBulk = (user, role, nowSec) => user.state === STATE_BULK && canBulk(role) && nowSec - user.state_at < BULK_TTL;

const stopRow = (lang) => [{ text: t(lang, 'bulk.stop_btn'), callback_data: 'bk:x' }];
const kvKey = (uid, msgId) => `bulk:${uid}:${msgId}`;

/* /bulk or a:bk — on; /bulk again (or bk:x) — off with a count. */
export async function toggle(ctx, user, role, nowSec, messageId = null) {
  if (!canBulk(role)) return answer(ctx, t(ctx.lang, 'adm.denied'), true);
  await answer(ctx);
  if (inBulk(user, role, nowSec)) return stop(ctx, user, messageId);
  await store.setState(user.id, STATE_BULK, { start: nowSec }, nowSec);
  await send(ctx, 'bulk.on', t(ctx.lang, 'bulk.on', { hours: Math.round(BULK_TTL / 3600) }), [stopRow(ctx.lang)]);
}

export async function stop(ctx, user, messageId = null) {
  const p = user.state === STATE_BULK ? parseJson(user.state_data) : null;
  if (p) await store.clearState(user.id);
  await answer(ctx);
  const n = p ? await store.countOwnSince(user.id, p.start || 0) : 0;
  const text = t(ctx.lang, 'bulk.off', { n });
  if (messageId && (await edit(ctx, 'bulk.off', messageId, text, null))) return;
  await send(ctx, 'bulk.off', text);
}

/* The caption as keywords: links and @usernames removed, at most KW_MAX_CHARS. */
function captionKeywords(msg) {
  const raw = String(msg.caption || '').replace(new RegExp(LINK_RE.source + '\\S*', 'gi'), ' ');
  let kw = cleanKeywords(raw);
  if (charCount(kw) > KW_MAX_CHARS) kw = cut(kw, KW_MAX_CHARS).replace(/…$/, '').trim();
  return indexWords(kw).length ? kw : '';
}

async function save(ctx, user, m, keywords, words, a, nowSec) {
  const status = a && a.f ? PENDING : APPROVED;
  const id = await store.insertMeme({
    fileId: m.fileId, fileUniqueId: m.fileUniqueId, kind: m.kind, keywords, uploaderId: user.id, words, t: nowSec, status, ...aiColumns(a, nowSec),
  });
  if (!id) return null;
  await bumpDay('upload', nowSec);
  await backupMeme(ctx, { id, kind: m.kind, file_id: m.fileId, keywords, status, likes: 0 }, user.id, m.msgId, nowSec);
  const key = status === PENDING ? 'bulk.saved_flagged' : 'bulk.saved';
  const r = await send(ctx, key, t(ctx.lang, key, { id: String(id), kw: iso(keywords) }), null, { replyTo: m.msgId });
  if (r) await store.kvSet(kvKey(user.id, r.message_id), JSON.stringify({ id }), nowSec);
  if (status === PENDING) await notifyQueue(ctx, nowSec);
  return id;
}

/* A meme in bulk mode. */
export async function onMedia(ctx, user, msg, settings, nowSec) {
  const media = mediaOf(msg);
  const dup = await store.memeByUniqueId(media.fileUniqueId);
  if (dup) return sayDuplicate(ctx, user, dup, msg.message_id);
  const key = await ai.ready(settings, nowSec);
  const pick = key ? ai.pickMedia(msg) : null;
  const res = pick ? await ai.analyze(pick, key, nowSec) : null;
  const a = res && res.ok ? aiData(res) : null;
  const caption = captionKeywords(msg);
  const keywords = (a && joinSuggestions(a.k)) || caption;
  const m = { kind: media.kind, fileId: media.fileId, fileUniqueId: media.fileUniqueId, msgId: msg.message_id };
  if (keywords) {
    const words = [...new Set([...withExtra(indexWords(keywords), a), ...indexWords(caption)])];
    if (!(await save(ctx, user, m, keywords, words, a, nowSec))) {
      const again = await store.memeByUniqueId(media.fileUniqueId);
      if (again) await sayDuplicate(ctx, user, again, msg.message_id);
    }
    return;
  }
  const r = await send(ctx, 'bulk.ask', t(ctx.lang, 'bulk.ask'), null, { replyTo: msg.message_id });
  if (r) await store.kvSet(kvKey(user.id, r.message_id), JSON.stringify({ m, a }), nowSec);
}

/* Text in bulk mode: a reply to one of the bot's bulk messages sets (or replaces) keywords. */
export async function onText(ctx, user, msg, settings, nowSec) {
  const to = msg.reply_to_message && msg.reply_to_message.message_id;
  const row = to ? await store.kvGet(kvKey(user.id, to)) : null;
  const p = row && row.n > nowSec - BULK_WAIT ? parseJson(row.value) : null;
  if (!p) return void (await send(ctx, 'bulk.hint', t(ctx.lang, 'bulk.hint'), [stopRow(ctx.lang)]));
  const kw = await checkKeywords(ctx, msg);
  if (!kw) return;
  if (p.id) {
    const meme = await store.memeById(p.id);
    if (!meme || meme.uploader_id !== user.id) return;
    await store.updateKeywords(meme.id, user.id, kw.keywords, withExtra(kw.words, meme), meme.status, nowSec);
    await keywordsChanged(ctx, meme.id, nowSec);
    await send(ctx, 'bulk.edited', t(ctx.lang, 'bulk.edited', { id: String(meme.id), kw: iso(kw.keywords) }), null, { replyTo: msg.message_id });
    return;
  }
  await store.kvSet(kvKey(user.id, to), '', 0);
  const id = await save(ctx, user, p.m, kw.keywords, withExtra(kw.words, p.a), p.a, nowSec);
  if (!id) {
    const again = await store.memeByUniqueId(p.m.fileUniqueId);
    if (again) await sayDuplicate(ctx, user, again, p.m.msgId);
  }
}
