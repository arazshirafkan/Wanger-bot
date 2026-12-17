/*
 * Phase 8: 🎨 the meme maker — a Mini App (memebot/webapp/, hosted by the platform at ENV.appUrl)
 * where a user writes text on a picture (their own photo, or "🎨 Remix" on a photo meme's card)
 * and saves it as a new meme. The browser draws the picture (the isolate can't edit images); the
 * endpoints here only load a template, ask the AI for caption ideas, and save:
 *   makerInit  { id? }                    → { lang, keywords, template: { mime, data } | null }
 *   makerIdeas { topic, id? }             → { ideas: [{ top, bottom }] } (the daily AI allowance)
 *   makerSave  { image, keywords, text, private } → { id, status, q }
 * Saving follows the upload rules: forced join, the daily limit, approval, the channel, requests.
 * The bot sends the picture to the user's private chat (that gives it a file_id) with a "try it".
 * The typed text is stored as the meme's text (memes.ocr), so it is searchable.
 */
import { EndpointError, InputFile } from 'sdk';
import { ENV } from './env.js';
import { KW_MAX_CHARS, MAKER_MAX_B64, PENDING, PRIVATE } from './config.js';
import * as admin from './adminstore.js';
import * as ai from './ai.js';
import { backupMeme } from './backup.js';
import { botUsername, roleOf } from './bot.js';
import { canSee } from './collection.js';
import { langOf, t } from './i18n.js';
import { checkJoin } from './join.js';
import { cleanKeywords, firstWord, indexWords, withExtra } from './normalize.js';
import { fulfilClaimed } from './requests.js';
import { bumpDay } from './statsstore.js';
import * as store from './store.js';
import { call, createCtx, send } from './tg.js';
import { LINK_RE, base64, charCount, cut, esc, fromBase64, iso, tehranDay } from './util.js';
import { dailyMax, initialStatus, notifyQueue } from './upload.js';

const refuse = (code, description) => {
  throw new EndpointError(description, { code });
};

/* The caller as a user row (they must have opened the bot), with role and context. */
async function caller(c) {
  const from = c && c.initData && c.initData.user;
  if (!from || !from.id) refuse('NO_USER', 'no user');
  const user = await store.getUser(from.id);
  if (!user) refuse('START_BOT', 'start the bot first');
  if (user.banned) refuse('BANNED', 'banned');
  const role = await roleOf(user.id);
  const ctx = createCtx({ userId: user.id, chatId: user.id, lang: langOf(user, from) });
  return { user, role, ctx };
}

/* A photo meme the user may see (the template for a remix). */
async function template(user, id) {
  const m = id ? await store.memeById(Number(id)) : null;
  if (!m || m.kind !== 'photo' || !canSee(m, user.id)) return null;
  return m;
}

export async function makerInit(input, c) {
  const { user, ctx } = await caller(c);
  const m = await template(user, input.id);
  if (!m) return { lang: ctx.lang, keywords: '', template: null };
  const f = await ai.download({ fileId: m.file_id, mime: 'image/jpeg', max: 2000000 });
  return { lang: ctx.lang, keywords: m.keywords, template: f.ok ? { mime: f.mime, data: base64(f.bytes) } : null };
}

const IDEAS = {
  type: 'OBJECT',
  properties: { ideas: { type: 'ARRAY', items: { type: 'OBJECT', properties: { top: { type: 'STRING' }, bottom: { type: 'STRING' } }, required: ['top', 'bottom'] } } },
  required: ['ideas'],
};
const ideasPrompt = (topic, kw) => 'Write 5 funny meme captions in colloquial Persian (Farsi) for a picture'
  + `${kw ? ` known as: ${cut(kw, 150)}` : ''}${topic ? `, about: ${cut(topic, 150)}` : ''}. `
  + 'Each idea has a short top line and a short bottom line (bottom may be empty), at most 40 characters each, nothing rude.';

export async function makerIdeas(input, c) {
  const { user, role } = await caller(c);
  const nowSec = Math.floor(Date.now() / 1000);
  const a = await ai.allowance(user.id, role, await admin.getSettings(), nowSec);
  if (!a.key) refuse(a.why === 'limit' ? 'AI_LIMIT' : 'NO_AI', 'no AI');
  const m = await template(user, input.id);
  const pic = m ? ai.pickStored(m) : null;
  const r = await ai.askJson(a.key, nowSec, ideasPrompt(String(input.topic || ''), m && m.keywords), IDEAS, { media: pic, temperature: 1 });
  if (!r.ok || !Array.isArray(r.data.ideas)) refuse('AI_FAIL', 'no ideas');
  return { ideas: r.data.ideas.slice(0, 5).map((x) => ({ top: cut(String(x.top || '').trim(), 60), bottom: cut(String(x.bottom || '').trim(), 60) })) };
}

export async function makerSave(input, c) {
  const { user, role, ctx } = await caller(c);
  const nowSec = Math.floor(Date.now() / 1000);
  const keywords = cleanKeywords(input.keywords);
  const words = indexWords(keywords);
  if (!words.length) refuse('KEYWORDS', 'keywords');
  if (LINK_RE.test(keywords) || charCount(keywords) > KW_MAX_CHARS) refuse('KEYWORDS', 'keywords');
  const image = String(input.image || '');
  if (image.length > MAKER_MAX_B64) refuse('TOO_BIG', 'image too big');
  const bytes = fromBase64(image);
  if (!bytes || bytes.length < 100 || bytes[0] !== 0xff || bytes[1] !== 0xd8) refuse('IMAGE', 'not a JPEG');
  const settings = await admin.getSettings();
  const join = await checkJoin(ctx, user, settings, nowSec, { role });
  if (!join.ok) refuse('JOIN', 'join the channels first');
  const day = tehranDay(nowSec);
  const max = dailyMax(role, user);
  const used = await store.consumeUpload(user.id, day, max);
  if (used === null) refuse('LIMIT', 'daily limit');
  let sent;
  try {
    sent = await call(ctx, 'sendPhoto', { chat_id: user.id, photo: new InputFile(bytes, 'meme.jpg', { type: 'image/jpeg' }) }, 'maker.photo');
  } catch (err) {
    await store.refundUpload(user.id, day);
    refuse('SEND', 'could not send the picture');
  }
  const sizes = sent.photo || [];
  const big = sizes[sizes.length - 1];
  const priv = !!input.private;
  const status = priv ? PRIVATE : initialStatus(user, role, settings);
  const key = priv ? store.privateKey(user.id, big.file_unique_id) : big.file_unique_id;
  const text = cut(cleanKeywords(input.text), 300) || null;
  const id = await store.insertMeme({
    fileId: big.file_id, fileUniqueId: key, kind: 'photo', keywords, uploaderId: user.id, words: withExtra(words, { o: text }), t: nowSec, status, ocr: text,
  });
  if (!id) {
    await store.refundUpload(user.id, day);
    refuse('DUPLICATE', 'already saved');
  }
  await bumpDay('upload', nowSec);
  await bumpDay('maker', nowSec);
  await backupMeme(ctx, { id, kind: 'photo', file_id: big.file_id, keywords, status, likes: 0 }, user.id, sent.message_id, nowSec);
  const bot = await botUsername(ctx, nowSec);
  const q = firstWord(keywords);
  const textKey = { [PENDING]: 'upload.saved_pending', [PRIVATE]: 'upload.saved_private' }[status] || 'upload.saved';
  await send(ctx, textKey, t(ctx.lang, textKey, { kw: iso(keywords), bot: esc(bot), q: esc(q), used, limit: role ? '∞' : max }),
    [[{ text: t(ctx.lang, 'upload.try_btn'), switch_inline_query_current_chat: q }]], { replyTo: sent.message_id });
  if (status === PENDING) await notifyQueue(ctx, nowSec);
  if (status !== PRIVATE) await fulfilClaimed(ctx, user, { id, keywords, status }, nowSec);
  return { id, status, q };
}

/* The Mini App button: "🎨 Meme maker", or "🎨 Remix" for a photo meme (web_app buttons work in
   private chats only). null when no Mini App is configured. */
export function makerButton(lang, memeId = null) {
  if (!ENV.appUrl) return null;
  return { text: t(lang, memeId ? 'maker.remix_btn' : 'maker.open_btn'), web_app: { url: `${ENV.appUrl}${memeId ? `?m=${memeId}` : ''}` } };
}
