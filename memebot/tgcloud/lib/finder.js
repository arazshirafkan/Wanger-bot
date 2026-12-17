/*
 * Phase 8: 🧠 the smart finder. Instead of keywords, the user describes the situation ("when the
 * teacher says there's an exam tomorrow"), says the line in a voice message, or sends a screenshot
 * of a meme. The AI turns that into search words (for a voice or picture: what is said, the text in
 * it, and keywords — lib/ai.js analyze), memes matching any of the words are gathered (most words
 * first, store.searchAny), and the AI picks (and orders) up to FIND_SHOW that fit. Without AI (off, paused,
 * or the user's daily allowance used) the plain words of the text are searched.
 * Used in private (users.state 'find', FIND_TTL) and by groups (lib/groups.js, /meme as a reply).
 * Each result has "📨 Send" (inline "@bot m<id>" = exactly that meme) and "📖 Story".
 *
 * callback_data: fd:x (stop). /find, m:fd.
 */
import { FIND_CANDIDATES, FIND_SHOW } from './config.js';
import * as ai from './ai.js';
import { t } from './i18n.js';
import { indexWords } from './normalize.js';
import { offerRequest } from './requests.js';
import { bumpDay } from './statsstore.js';
import * as store from './store.js';
import { answer, captionable, edit, send, sendMeme } from './tg.js';
import { cut, iso } from './util.js';

export const STATE_FIND = 'find';

const EXPAND = {
  type: 'OBJECT',
  properties: { keywords: { type: 'ARRAY', items: { type: 'STRING' } } },
  required: ['keywords'],
};
const expandPrompt = (text) => 'A user of a Persian meme search bot describes the situation they want a meme for:\n'
  + `"${text}"\n`
  + 'keywords: up to 10 short search words (mostly Persian, one or two words each) that such a meme would be tagged with: '
  + 'the feeling, the reaction, the people or characters, typical phrases. No hashtags.';

const RANK = {
  type: 'OBJECT',
  properties: { ids: { type: 'ARRAY', items: { type: 'INTEGER' } } },
  required: ['ids'],
};
const rankPrompt = (want, rows) => `Pick the memes that best fit this request: "${want}".\nCandidates (id: keywords | text in it | words said):\n`
  + rows.map((m) => `${m.id}: ${cut(m.keywords, 80)} | ${cut(m.ocr || '', 60)} | ${cut(m.speech || '', 60)}`).join('\n')
  + `\nids: the best ${FIND_SHOW} ids, best first; fewer if few fit.`;

const words = (list) => [...new Set(list.flatMap((k) => indexWords(String(k || ''))))].filter((w) => !w.startsWith('#')).slice(0, 12);

/*
 * The core. input = { text } or { media } (lib/ai.js media). key = an AI key or null.
 * Returns { picks, heard, want } — heard = what the AI read or heard in a file.
 */
export async function findMemes(key, nowSec, input, uid) {
  let list = [];
  let heard = '';
  let want = input.text || '';
  if (input.media && key) {
    const r = await ai.analyze(input.media, key, nowSec);
    if (r.ok) {
      heard = r.speech || r.ocr || '';
      want = heard || r.keywords.join('، ');
      list = words([...r.keywords, r.ocr, r.speech]);
    }
  } else if (input.text) {
    list = words([input.text]);
    if (key) {
      const r = await ai.askJson(key, nowSec, expandPrompt(cut(input.text, 300)), EXPAND, { temperature: 0.3 });
      if (r.ok && Array.isArray(r.data.keywords)) list = words([...r.data.keywords, input.text]);
    }
  }
  if (!list.length) return { picks: [], heard, want };
  const rows = await store.searchAny(list, FIND_CANDIDATES, uid);
  let picks = rows.slice(0, FIND_SHOW);
  if (key && rows.length > 1) {
    const r = await ai.askJson(key, nowSec, rankPrompt(cut(want, 300), rows), RANK, { temperature: 0.1 });
    if (r.ok && Array.isArray(r.data.ids)) {
      const byId = new Map(rows.map((m) => [m.id, m]));
      const chosen = [...new Set(r.data.ids)].map((id) => byId.get(Number(id))).filter(Boolean).slice(0, FIND_SHOW);
      if (chosen.length) picks = chosen;
    }
  }
  return { picks, heard, want };
}

/* The media of a message the finder can look at or listen to. */
export const findMedia = (msg) => (msg.voice || msg.photo || msg.video || msg.animation || msg.sticker ? ai.pickMedia(msg) : null);

/* /find, m:fd */
export async function showFinder(ctx, user, nowSec) {
  await store.setState(user.id, STATE_FIND, {}, nowSec);
  await send(ctx, 'find.ask', t(ctx.lang, 'find.ask'), [[{ text: t(ctx.lang, 'upload.cancel_btn'), callback_data: 'fd:x' }]]);
  return answer(ctx);
}

/* fd:x */
export async function stop(ctx, user, messageId) {
  if (user.state === STATE_FIND) await store.clearState(user.id);
  await answer(ctx);
  await edit(ctx, 'find.stop', messageId, t(ctx.lang, 'find.stopped'), null);
}

/* A meme card with "📨 Send" (exactly this meme, inline) and "📖 Story". */
export async function sendPick(ctx, m, view = 'find.card') {
  const kb = [[{ text: t(ctx.lang, 'find.send_btn'), switch_inline_query: `m${m.id}` }, { text: t(ctx.lang, 'story.btn'), callback_data: `ms:${m.id}` }]];
  const caption = captionable(m.kind) ? `🔤 ${iso(m.keywords)}` : null;
  try {
    await sendMeme(ctx, view, ctx.chatId, m.kind, m.file_id, caption, kb);
  } catch (err) {
    console.warn(`finder card ${m.id}: ${String((err && err.description) || err)}`);
  }
}

/* A message while users.state = 'find': text, a voice message, or a picture. */
export async function onInput(ctx, user, msg, role, settings, nowSec) {
  const media = findMedia(msg);
  const text = typeof msg.text === 'string' ? msg.text.trim() : '';
  if (!media && !text) return send(ctx, 'find.ask', t(ctx.lang, 'find.ask'));
  await store.clearState(user.id);
  const a = await ai.allowance(user.id, role, settings, nowSec);
  if (media && !a.key) return send(ctx, 'find.need_ai', t(ctx.lang, a.why === 'limit' ? 'find.limit' : 'find.no_ai'));
  await bumpDay('find', nowSec);
  const r = await findMemes(a.key || null, nowSec, media ? { media } : { text }, user.id);
  const again = [[{ text: t(ctx.lang, 'find.again_btn'), callback_data: 'm:fd' }]];
  if (!r.picks.length) {
    await send(ctx, 'find.none', t(ctx.lang, 'find.none', { q: iso(cut(r.want || text, 80)) }), again);
    if (r.want || text) await offerRequest(ctx, user, cut(r.want || text, 80), nowSec);
    return null;
  }
  const head = [t(ctx.lang, 'find.found', { q: iso(cut(r.want || text, 80)) })];
  if (r.heard) head.push(t(ctx.lang, 'find.heard', { text: iso(cut(r.heard, 120)) }));
  if (!a.key && a.why === 'limit') head.push(t(ctx.lang, 'find.limit_plain'));
  await send(ctx, 'find.found', head.join('\n'));
  for (const m of r.picks) await sendPick(ctx, m);
  await send(ctx, 'find.more', t(ctx.lang, 'find.more'), again);
  return null;
}
