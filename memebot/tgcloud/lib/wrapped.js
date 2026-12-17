/*
 * Phase 8: 📊 the year card (میم\u200Cنامه) — a user's Solar Hijri year so far: memes uploaded and how
 * often they were sent and liked, the best one, memes they sent, favourites, invites, battles and
 * challenges won, their level and XP rank, and a "meme personality" from what they upload and
 * send (rules, no AI). With a share button. /wrapped, m:wr.
 */
import { TEHRAN_OFFSET } from './config.js';
import { botUsername } from './bot.js';
import { t } from './i18n.js';
import { levelOf } from './levels.js';
import * as social from './socialstore.js';
import * as store from './store.js';
import { answer, send } from './tg.js';
import { cut, esc, iso, jalali, tehranDay } from './util.js';

/* The first Tehran day of the Solar Hijri year that `day` is in. */
export function yearStart(day) {
  const [, m, d] = jalali(day);
  const dayOfYear = m <= 6 ? (m - 1) * 31 + d : 186 + (m - 7) * 30 + d;
  return day - (dayOfYear - 1);
}

/* A personality key from the year's numbers. */
export function persona(st, kinds, sends) {
  if (st.likes >= 50) return 'star';
  if (st.memes >= 3 && kinds.length) return { voice: 'voice', sticker: 'sticker', video: 'video', animation: 'gif', photo: 'photo' }[kinds[0].kind] || 'photo';
  if (sends >= 10) return 'sender';
  return 'new';
}

export async function showWrapped(ctx, user, nowSec) {
  await answer(ctx);
  const day = tehranDay(nowSec);
  const since = yearStart(day) * 86400 - TEHRAN_OFFSET;
  const [year] = jalali(day);
  const st = await social.yearStats(user.id, since);
  const best = await social.yearBest(user.id, since);
  const kinds = await social.yearKinds(user.id, since);
  const awards = await social.awardCounts(user.id);
  const u = (await store.getUser(user.id)) || user;
  const key = persona(st, kinds, u.sends || 0);
  const lines = [
    t(ctx.lang, 'wrapped.title', { year }),
    '',
    t(ctx.lang, 'wrapped.memes', { memes: st.memes, uses: st.uses, likes: st.likes }),
    best ? t(ctx.lang, 'wrapped.best', { kw: iso(cut(best.keywords, 50)), uses: best.uses }) : t(ctx.lang, 'wrapped.no_best'),
    t(ctx.lang, 'wrapped.sent', { sends: u.sends || 0, favs: await store.countFav(user.id), invites: u.ref_n || 0 }),
    t(ctx.lang, 'wrapped.wins', { battles: awards.battle || 0, challenges: awards.challenge || 0, requests: awards.request || 0 }),
    t(ctx.lang, 'wrapped.level', { level: t(ctx.lang, `level.${levelOf(u.xp || 0)}`), xp: u.xp || 0, rank: await social.xpRank(u.xp || 0) }),
    '',
    t(ctx.lang, `persona.${key}`),
  ];
  const bot = await botUsername(ctx, nowSec);
  const share = t(ctx.lang, 'wrapped.share_text', { year, memes: st.memes, uses: st.uses, persona: t(ctx.lang, `persona.${key}.short`), bot });
  const url = `https://t.me/share/url?url=${encodeURIComponent(`https://t.me/${bot}`)}&text=${encodeURIComponent(share)}`;
  await send(ctx, 'wrapped', lines.join('\n'), [[{ text: t(ctx.lang, 'wrapped.share_btn'), url }]]);
}
