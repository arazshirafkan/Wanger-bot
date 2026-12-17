/*
 * Phase 8: 📖 the story of a meme — where it comes from (a film, a series, a person, an event) and
 * when people use it, written by the AI from its keywords, the text in it and the words said (and
 * the picture itself for photos and static stickers). Cached in memes.story, so each meme costs
 * one AI call ever; each new story uses the asker's daily AI allowance. Marked as the AI's guess.
 * callback_data: ms:<meme id> (on public cards, favourites, random memes, finder results).
 */
import * as admin from './adminstore.js';
import * as ai from './ai.js';
import { canSee } from './collection.js';
import { t } from './i18n.js';
import * as store from './store.js';
import { answer, send } from './tg.js';
import { cut, esc, iso } from './util.js';

const SCHEMA = {
  type: 'OBJECT',
  properties: { story: { type: 'STRING' }, known: { type: 'BOOLEAN' } },
  required: ['story', 'known'],
};
const prompt = (m) => 'A meme from a Persian meme bot.'
  + ` Keywords: ${cut(m.keywords, 200)}.`
  + (m.ocr ? ` Text in it: ${cut(m.ocr, 200)}.` : '')
  + (m.speech ? ` Words said in it: ${cut(m.speech, 200)}.` : '')
  + ' story: in Persian, 2 to 4 short sentences: where it comes from (film, series, person, event, internet trend) and when people use it.'
  + ' If you do not recognise its origin, say so in one short sentence and only explain how it is used. Never invent names, dates or facts.'
  + ' known: true only if you are confident about the origin.';

/* The picture to show the AI, for kinds that are pictures. */
const pictureOf = (m) => (m.kind === 'photo' || m.kind === 'sticker' ? ai.pickStored(m) : null);

/* ms:<id> */
export async function showStory(ctx, user, role, id, nowSec) {
  const m = await store.memeById(id);
  if (!canSee(m, user.id)) return answer(ctx, t(ctx.lang, 'fav.gone'), true);
  let story = m.story;
  if (!story) {
    const a = await ai.allowance(user.id, role, await admin.getSettings(), nowSec);
    if (!a.key) return answer(ctx, t(ctx.lang, a.why === 'limit' ? 'ai.limit' : 'story.no_ai'), true);
    await answer(ctx, t(ctx.lang, 'story.wait'));
    const r = await ai.askJson(a.key, nowSec, prompt(m), SCHEMA, { media: pictureOf(m), temperature: 0.3 });
    if (!r.ok || !r.data.story) return send(ctx, 'story.fail', t(ctx.lang, 'story.fail'));
    story = `${r.data.known ? '' : '❔ '}${cut(String(r.data.story).replace(/\s+/g, ' ').trim(), 600)}`;
    await store.setStory(id, story);
  } else {
    await answer(ctx);
  }
  return send(ctx, 'story', t(ctx.lang, 'story.text', { kw: iso(cut(m.keywords, 60)), story: esc(story) }));
}
