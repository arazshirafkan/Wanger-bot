/*
 * Phase 7: AI for memes uploaded before it existed (or while it was off): owner panel → 🤖. Each
 * press analyses AI_BACKFILL_BATCH memes the AI never looked at (memes.ai_at IS NULL), oldest
 * first: their OCR text, words spoken and Finglish spellings become searchable. Keywords are not
 * changed. A public meme the AI flags goes to the approval queue (its channel post is removed),
 * unless a staff member uploaded it. A file the AI can't read is marked as looked at; a quota
 * pause stops the batch. No scheduler: it only moves when the owner presses the button.
 *
 * callback_data: a:aib (show) | a:aibx (analyse the next batch), owner only.
 */
import { AI_BACKFILL_BATCH, APPROVED, PENDING } from './config.js';
import * as ai from './ai.js';
import * as admin from './adminstore.js';
import { memeRemoved } from './backup.js';
import { roleOf } from './bot.js';
import { t } from './i18n.js';
import { withExtra } from './normalize.js';
import * as store from './store.js';
import { answer, edit, send } from './tg.js';
import { notifyQueue } from './upload.js';

const keyboard = (lang, left) => [
  ...(left ? [[{ text: t(lang, 'aib.run_btn', { n: Math.min(left, AI_BACKFILL_BATCH) }), callback_data: 'a:aibx' }]] : []),
  [{ text: t(lang, 'adm.back'), callback_data: 'a:p' }],
];

async function show(ctx, messageId, lines = []) {
  const left = await store.countNoAi();
  const text = [...lines, t(ctx.lang, left ? 'aib.left' : 'aib.done', { n: left })].join('\n');
  if (messageId && (await edit(ctx, 'aib', messageId, text, keyboard(ctx.lang, left)))) return;
  await send(ctx, 'aib', text, keyboard(ctx.lang, left));
}

/* a:aib */
export async function showBackfill(ctx, messageId) {
  await answer(ctx);
  return show(ctx, messageId, [t(ctx.lang, 'aib.title')]);
}

/* a:aibx */
export async function runBatch(ctx, messageId, nowSec) {
  const key = await ai.ready(await admin.getSettings(), nowSec);
  if (!key) return answer(ctx, t(ctx.lang, 'aib.unavailable'), true);
  await answer(ctx);
  let done = 0;
  let flagged = 0;
  let unreadable = 0;
  let paused = false;
  for (const m of await store.noAiMemes(AI_BACKFILL_BATCH)) {
    const res = await ai.analyze(ai.pickStored(m), key, nowSec);
    if (!res.ok) {
      if (res.retry) {
        paused = true;
        break;
      }
      await store.attachAiById(m.id, null, [], nowSec);
      unreadable += 1;
      continue;
    }
    await store.attachAiById(m.id, res, withExtra([], { o: res.ocr, s: res.speech, a: res.alt }), nowSec);
    done += 1;
    if (res.nsfw && m.status === APPROVED && !(await roleOf(m.uploader_id)) && (await store.setStatus(m.id, APPROVED, PENDING, nowSec))) {
      await memeRemoved(ctx, m);
      flagged += 1;
    }
  }
  if (flagged) await notifyQueue(ctx, nowSec);
  const lines = [t(ctx.lang, 'aib.result', { done, flagged, unreadable })];
  if (paused) lines.push(t(ctx.lang, 'aib.paused'));
  return show(ctx, messageId, lines);
}
