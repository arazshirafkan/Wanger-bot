/*
 * Phase 7: the owner's daily report — yesterday's uploads, searches, sends, likes, new users and AI
 * calls, plus what waits (approval queue, reports, open requests, memes the AI hasn't seen) and a
 * hint when there is no moderator yet. No scheduler: the first message, button press or sent meme
 * after DIGEST_HOUR Tehran time sends it (kv digest:day, tries claimed every 30 minutes). Switched
 * off in ⚙\uFE0F Settings.
 */
import { ENV } from './env.js';
import { DIGEST_HOUR, PENDING, REQ_DAYS, TEHRAN_OFFSET } from './config.js';
import * as admin from './adminstore.js';
import { date, langOf, t } from './i18n.js';
import * as social from './socialstore.js';
import { newUsersBetween, sumsDay } from './statsstore.js';
import * as store from './store.js';
import { send } from './tg.js';
import { tehranDay, tehranHour } from './util.js';

export async function maybeDigest(ctx, nowSec) {
  if (!ENV.ownerId || tehranHour(nowSec) < DIGEST_HOUR) return false;
  const day = tehranDay(nowSec);
  const last = await store.kvGet('digest:day');
  if (last && last.n >= day) return false;
  if (!(await store.claimEvery('digest:try', nowSec, 1800))) return false;
  await store.kvSet('digest:day', '', day);
  if (!(await admin.getSettings()).digest) return false;
  const owner = await store.getUser(ENV.ownerId);
  if (!owner || owner.blocked) return false;
  const lang = langOf(owner, null);
  const y = day - 1;
  const from = y * 86400 - TEHRAN_OFFSET;
  const s = await sumsDay(y);
  const pending = await admin.countStatus(PENDING);
  const lines = [t(lang, 'digest.text', {
    date: date(lang, y), upload: s.upload, search: s.search, send: s.send, like: s.like, ai: s.ai,
    users: await newUsersBetween(from, from + 86400), pending, reported: await admin.countReported(),
    requests: await social.countOpen(nowSec - REQ_DAYS * 86400), noai: await store.countNoAi(),
  })];
  if (!(await admin.countStaff())) lines.push(t(lang, 'digest.no_staff'));
  const kb = [[{ text: t(lang, 'adm.queue_btn', { n: pending }), callback_data: 'a:q' }, { text: t(lang, 'cmd.admin'), callback_data: 'a:p' }]];
  await send(ctx, 'digest', lines.join('\n\n'), kb, { chatId: ENV.ownerId });
  return true;
}
