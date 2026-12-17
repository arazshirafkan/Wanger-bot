/*
 * Phase 8: experience points, levels and badges.
 *   XP goes to uploaders when their public memes are sent (XP.use) or liked (XP.like, taken back on
 *   unlike), when a meme first becomes public (XP.public), and for awards: a won battle, a won
 *   weekly challenge, a fulfilled request. Levels are thresholds (config.LEVELS, names level.<i> in
 *   the locales); reaching one is announced to the user. A meme reaching config.MILESTONES sends
 *   is announced to its uploader. Badges on the profile come from awards, invites and stats.
 * Notifications go only to people who opened the bot (a user row, not blocked).
 */
import { LEVELS, MILESTONES } from './config.js';
import { langOf, t } from './i18n.js';
import { firstWord } from './normalize.js';
import * as social from './socialstore.js';
import * as store from './store.js';
import { send } from './tg.js';
import { cut, iso } from './util.js';

export function levelOf(xp) {
  let i = 0;
  while (i + 1 < LEVELS.length && xp >= LEVELS[i + 1]) i += 1;
  return i;
}

/* "▰▰▰▱▱" towards the next level (full at the top level). */
export function progress(xp) {
  const i = levelOf(xp);
  if (i + 1 >= LEVELS.length) return { bar: '▰▰▰▰▰▰▰▰▰▰', next: null };
  const from = LEVELS[i];
  const to = LEVELS[i + 1];
  const filled = Math.max(0, Math.min(10, Math.floor(((xp - from) * 10) / (to - from))));
  return { bar: '▰'.repeat(filled) + '▱'.repeat(10 - filled), next: to };
}

async function tell(ctx, uid, key, vars, kb = null) {
  const u = await store.getUser(uid);
  if (!u || u.blocked) return;
  const lang = langOf(u, null);
  await send(ctx, key, t(lang, key, typeof vars === 'function' ? vars(lang) : vars), kb ? kb(lang) : null, { chatId: uid });
}

/* XP for a user; announces a new level. */
export async function giveXp(ctx, uid, n) {
  if (!uid || !n) return null;
  const r = await social.addXp(uid, n);
  if (r && levelOf(r.after) > levelOf(r.before)) {
    const lvl = levelOf(r.after);
    await tell(ctx, uid, 'level.up', (lang) => ({ level: t(lang, `level.${lvl}`), xp: r.after }));
  }
  return r;
}

/* A counted send (store.recordUse's answer): XP for the uploader and the milestone notice. */
export async function onUse(ctx, use, xpPerUse) {
  if (!use || use === true || use.status !== 'approved') return;
  await giveXp(ctx, use.uploaderId, xpPerUse);
  if (MILESTONES.includes(use.uses)) {
    const q = firstWord(use.keywords);
    await tell(ctx, use.uploaderId, 'level.milestone', { n: use.uses, kw: iso(cut(use.keywords, 60)) },
      (lang) => [[{ text: t(lang, 'upload.try_btn'), switch_inline_query_current_chat: q }]]);
  }
}

/* The profile's badges: a line of emoji with names, or ''. */
export async function badges(lang, u) {
  const a = await social.awardCounts(u.id);
  const list = [];
  if (a.battle) list.push(t(lang, 'badge.battle', { n: a.battle }));
  if (a.challenge) list.push(t(lang, 'badge.challenge', { n: a.challenge }));
  if (a.request) list.push(t(lang, 'badge.request', { n: a.request }));
  if ((u.ref_n || 0) >= 5) list.push(t(lang, 'badge.inviter'));
  if ((await social.topMemeUses(u.id)) >= 100) list.push(t(lang, 'badge.hundred'));
  return list.join(' · ');
}
