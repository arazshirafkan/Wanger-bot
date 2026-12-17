/*
 * Phase 8: 🔔 keyword alerts — "tell me when a new meme about … is added". A user keeps up to
 * ALERT_WORDS words (/alerts, the "more" menu); when a meme becomes public for the first time
 * (lib/events.js), everyone with a word that starts one of its search words is told, at most
 * ALERT_DAILY alerts a day each, ALERT_BATCH people per meme (never its uploader). Words are
 * stored as search stems (normalize.stem), so "گربه\u200Cها" also follows «گربه».
 *
 * callback_data: al:l list | al:a add (input users.state 'alert') | al:d:<sub id> remove.
 */
import { ALERT_BATCH, ALERT_DAILY, ALERT_WORDS } from './config.js';
import { isLang, t } from './i18n.js';
import { DEFAULT_LANG } from './locales/index.js';
import { firstWord, normalize, stem } from './normalize.js';
import * as social from './socialstore.js';
import * as store from './store.js';
import { answer, edit, send } from './tg.js';
import { cut, iso, tehranDay } from './util.js';

export const STATE_ALERT = 'alert';
const ZWNJ = String.fromCharCode(0x200c);

/* The stem to follow for what the user typed (its first word), or ''. */
export function alertWord(text) {
  const w = normalize(text).split(' ')[0] || '';
  return stem(w.split(ZWNJ).join('').replace(/^#/, ''));
}

/* al:l, /alerts */
export async function showAlerts(ctx, user, messageId = null) {
  await answer(ctx);
  const subs = await social.listSubs(user.id);
  const text = t(ctx.lang, 'alert.title', {
    list: subs.length ? subs.map((s) => `• ${iso(s.word)}`).join('\n') : t(ctx.lang, 'alert.none'), max: ALERT_WORDS, daily: ALERT_DAILY,
  });
  const kb = subs.map((s) => [{ text: `🔕 ${cut(s.word, 30)}`, callback_data: `al:d:${s.id}` }]);
  if (subs.length < ALERT_WORDS) kb.push([{ text: t(ctx.lang, 'alert.add_btn'), callback_data: 'al:a' }]);
  if (messageId && (await edit(ctx, 'alert.list', messageId, text, kb))) return;
  await send(ctx, 'alert.list', text, kb);
}

/* al:a */
export async function askWord(ctx, user, nowSec) {
  await answer(ctx);
  if ((await social.countSubs(user.id)) >= ALERT_WORDS) return send(ctx, 'alert.max', t(ctx.lang, 'alert.max', { n: ALERT_WORDS }));
  await store.setState(user.id, STATE_ALERT, {}, nowSec);
  return send(ctx, 'alert.ask', t(ctx.lang, 'alert.ask'));
}

/* Text while users.state = 'alert'. */
export async function onInput(ctx, user, msg, nowSec) {
  await store.clearState(user.id);
  const word = alertWord(msg.text);
  if (Array.from(word).length < 2) return send(ctx, 'alert.bad', t(ctx.lang, 'alert.bad'));
  if ((await social.countSubs(user.id)) >= ALERT_WORDS) return send(ctx, 'alert.max', t(ctx.lang, 'alert.max', { n: ALERT_WORDS }));
  await social.addSub(user.id, word, nowSec);
  await send(ctx, 'alert.added', t(ctx.lang, 'alert.added', { word: iso(word) }));
  return showAlerts(ctx, user);
}

/* al:d:<id> */
export async function remove(ctx, user, id, messageId) {
  const ok = await social.removeSub(id, user.id);
  await answer(ctx, t(ctx.lang, ok ? 'alert.removed' : 'adm.done_already'));
  return showAlerts(ctx, user, messageId);
}

/* A meme became public for the first time: tell the people following one of its words. */
export async function notifyFollowers(ctx, meme, nowSec) {
  const day = tehranDay(nowSec);
  let told = 0;
  for (const s of await social.subscribersOf(meme.id, ALERT_BATCH)) {
    if (s.uid === meme.uploader_id) continue;
    const u = await social.consumeAlert(s.uid, day, ALERT_DAILY);
    if (!u) continue;
    const lang = isLang(u.lang) ? u.lang : DEFAULT_LANG;
    const q = firstWord(meme.keywords);
    await send(ctx, 'alert', t(lang, 'alert.new', { word: iso(s.word), kw: iso(cut(meme.keywords, 80)) }), [
      [{ text: t(lang, 'upload.try_btn'), switch_inline_query_current_chat: q }],
      [{ text: t(lang, 'alert.stop_btn'), callback_data: `al:d:${s.sub_id}` }],
    ], { chatId: s.uid });
    told += 1;
  }
  return told;
}
