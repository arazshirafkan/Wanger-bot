/*
 * Phase 4: profiles and the weekly leaderboard (private chat).
 *
 * /profile (m:me): the user's public memes, total uses and likes, this week's points and rank, and
 * a switch to show their name in the leaderboard as "anonymous" (pv:t).
 * /top (m:top): this week's (lb:w) or last week's (lb:l) top memes and uploaders. Weeks run
 * Saturday to Friday, Tehran time; points = uses + 3 × likes of public memes in that week. A top
 * meme opens as a card (lm:<id>: the meme, ⭐, 👍, try it); an uploader who didn't hide their name
 * opens their profile (pf:<uid>). Banned users are left out.
 *
 * Phase 7: invites (/invite, m:inv, and on the profile): the user's link t.me/<bot>?start=r<id>,
 * how many joined through it and the bonus uploads it gives; lb:i lists the top inviters.
 * 🎲 a random public meme (/random, m:rnd; rnd = another one).
 */
import { APPROVED, KIND_ICON, LB_TOP, LIKE_WEIGHT, REF_BONUS, REF_BONUS_MAX, REF_TOP } from './config.js';
import { botUsername } from './bot.js';
import { favButton, likeButton } from './collection.js';
import { date, langOf, num, t } from './i18n.js';
import { firstWord } from './normalize.js';
import * as social from './socialstore.js';
import * as store from './store.js';
import { answer, captionable, edit, send, sendMeme } from './tg.js';
import { dailyMax } from './upload.js';
import { badges, levelOf, progress } from './levels.js';
import { makerButton } from './maker.js';
import { cut, esc, firstDayOfWeek, iso, tehranWeek } from './util.js';

const MEDALS = ['🥇', '🥈', '🥉', '🏅', '🏅'];

async function profileText(lang, u, own, nowSec) {
  const st = await social.profileStats(u.id);
  const wr = await social.weekRank(u.id, tehranWeek(nowSec));
  const name = iso(cut(u.first_name || '—', 40));
  const lines = [
    t(lang, own ? 'profile.title_own' : 'profile.title', { name }),
    t(lang, 'profile.stats', { memes: st.memes, uses: st.uses, likes: st.likes }),
    wr.rank ? t(lang, 'profile.week', { n: wr.score, rank: wr.rank }) : t(lang, 'profile.week_none'),
  ];
  const xp = u.xp || 0;
  const pr = progress(xp);
  lines.push(t(lang, 'profile.level', { level: t(lang, `level.${levelOf(xp)}`), bar: pr.bar, xp, next: pr.next === null ? '∞' : pr.next }));
  const bd = await badges(lang, u);
  if (bd) lines.push(t(lang, 'profile.badges', { list: bd }));
  if (own) {
    lines.push(t(lang, 'profile.invites', { n: u.ref_n || 0 }));
    lines.push(t(lang, u.lb_hidden ? 'profile.hidden' : 'profile.visible'));
  }
  return lines.join('\n');
}

/* /profile, m:me (messageId: edit that message instead of sending a new one). */
export async function showProfile(ctx, user, nowSec, messageId = null) {
  const text = await profileText(ctx.lang, user, true, nowSec);
  const kb = [
    [{ text: t(ctx.lang, user.lb_hidden ? 'profile.show_btn' : 'profile.hide_btn'), callback_data: 'pv:t' }],
    [{ text: t(ctx.lang, 'menu.top'), callback_data: 'lb:w' }, { text: t(ctx.lang, 'menu.invite'), callback_data: 'm:inv' }],
  ];
  if (messageId && (await edit(ctx, 'profile', messageId, text, kb))) return;
  await send(ctx, 'profile', text, kb);
}

/* pv:t */
export async function toggleVisibility(ctx, user, messageId, nowSec) {
  user.lb_hidden = user.lb_hidden ? 0 : 1;
  await social.setLbHidden(user.id, user.lb_hidden);
  await showProfile(ctx, user, nowSec, messageId);
  return answer(ctx);
}

/* pf:<uid> — someone else's profile (from the leaderboard). */
export async function showOtherProfile(ctx, uid, nowSec) {
  const u = await store.getUser(uid);
  if (!u || u.lb_hidden || u.banned) return answer(ctx, t(ctx.lang, 'profile.private'), true);
  await send(ctx, 'profile.other', await profileText(ctx.lang, u, false, nowSec));
  return answer(ctx);
}

/* /top, m:top, lb:w | lb:l */
export async function showLeaderboard(ctx, which, nowSec, messageId = null) {
  const lang = ctx.lang;
  const week = tehranWeek(nowSec) - (which === 'l' ? 1 : 0);
  const start = firstDayOfWeek(week);
  const memes = await social.topMemes(week, LB_TOP);
  const ups = await social.topUploaders(week, LB_TOP);
  const memeLines = memes.map((m, i) => `${MEDALS[i]} ${KIND_ICON[m.kind] || ''} ${iso(cut(m.keywords, 32))} — ${t(lang, 'lb.points', { n: m.score })} (📤 ${num(lang, m.uses)} · 👍 ${num(lang, m.likes)})`);
  const upLines = ups.map((u, i) => `${MEDALS[i]} ${u.hidden ? t(lang, 'lb.anon') : iso(cut(u.first_name || '—', 24))} — ${t(lang, 'lb.points', { n: u.score })}`);
  const text = [
    t(lang, which === 'l' ? 'lb.last' : 'lb.this', { from: date(lang, start), to: date(lang, start + 6) }),
    '',
    t(lang, 'lb.memes'),
    ...(memeLines.length ? memeLines : [t(lang, 'lb.none')]),
    '',
    t(lang, 'lb.uploaders'),
    ...(upLines.length ? upLines : [t(lang, 'lb.none')]),
    '',
    t(lang, 'lb.rule', { w: LIKE_WEIGHT }),
  ].join('\n');
  const kb = [];
  if (memes.length) kb.push(memes.map((m, i) => ({ text: MEDALS[i], callback_data: `lm:${m.id}` })));
  const visible = ups.filter((u) => !u.hidden);
  for (let i = 0; i < visible.length; i += 2) {
    kb.push(visible.slice(i, i + 2).map((u) => ({ text: `👤 ${cut(u.first_name || String(u.id), 20)}`, callback_data: `pf:${u.id}` })));
  }
  kb.push([
    which === 'l' ? { text: t(lang, 'lb.this_btn'), callback_data: 'lb:w' } : { text: t(lang, 'lb.last_btn'), callback_data: 'lb:l' },
    { text: t(lang, 'lb.inviters_btn'), callback_data: 'lb:i' },
  ]);
  if (messageId && (await edit(ctx, 'leaderboard', messageId, text, kb))) return;
  await send(ctx, 'leaderboard', text, kb);
}

/* lm:<id> — a public meme as a card: the meme, ⭐, 👍, try it. */
export async function showPublicCard(ctx, user, id) {
  const m = await store.memeById(id);
  if (!m || m.status !== APPROVED) return answer(ctx, t(ctx.lang, 'fav.gone'), true);
  const kb = [
    [favButton(ctx.lang, id, await store.isFav(user.id, id)), storyButton(ctx.lang, id)],
    [likeButton(id, m.likes), { text: t(ctx.lang, 'upload.try_btn'), switch_inline_query_current_chat: firstWord(m.keywords) }],
    ...remixRow(ctx.lang, m),
  ];
  const caption = captionable(m.kind) ? t(ctx.lang, 'card.public', { kw: iso(m.keywords), uses: m.uses, likes: m.likes }) : null;
  try {
    await sendMeme(ctx, 'card.public', ctx.chatId, m.kind, m.file_id, caption, kb);
  } catch (err) {
    return answer(ctx, t(ctx.lang, 'error'), true);
  }
  return answer(ctx);
}

/* Phase 8: 📖 the meme's story (lib/story.js) and 🎨 remix in the meme maker (photos only). */
export const storyButton = (lang, id) => ({ text: t(lang, 'story.btn'), callback_data: `ms:${id}` });
export function remixRow(lang, m) {
  const b = m.kind === 'photo' ? makerButton(lang, m.id) : null;
  return b ? [[b]] : [];
}

/* ---------- Phase 7: invites, random memes ---------- */

export const inviteLink = (bot, uid) => `https://t.me/${bot}?start=r${uid}`;

/* /invite, m:inv */
export async function showInvite(ctx, user, nowSec) {
  const bot = await botUsername(ctx, nowSec);
  const link = inviteLink(bot, user.id);
  const n = user.ref_n || 0;
  const text = t(ctx.lang, 'invite.card', {
    link: esc(link), n, limit: dailyMax(null, user), bonus: Math.min(REF_BONUS_MAX, REF_BONUS * n), per: REF_BONUS, max: REF_BONUS_MAX,
  });
  const share = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(t(ctx.lang, 'invite.share_text'))}`;
  await send(ctx, 'invite', text, [[{ text: t(ctx.lang, 'invite.share_btn'), url: share }], [{ text: t(ctx.lang, 'lb.inviters_btn'), callback_data: 'lb:i' }]]);
}

/* A new user came through someone's link: the inviter is told. */
export async function tellInviter(ctx, inviterId, newcomer, n) {
  const u = await store.getUser(inviterId);
  if (!u || u.blocked) return;
  const lang = langOf(u, null);
  const text = t(lang, 'invite.joined', { name: iso(cut(newcomer.first_name || '—', 30)), n, bonus: Math.min(REF_BONUS_MAX, REF_BONUS * n) });
  await send(ctx, 'invite.joined', text, null, { chatId: inviterId });
}

/* lb:i — the top inviters (all time). */
export async function showInviters(ctx, messageId = null) {
  const rows = await social.topInviters(REF_TOP);
  const medal = (i) => (i < MEDALS.length ? MEDALS[i] : '▫\uFE0F');
  const lines = rows.map((u, i) => `${medal(i)} ${u.hidden ? t(ctx.lang, 'lb.anon') : iso(cut(u.first_name || '—', 24))} — ${t(ctx.lang, 'invite.count', { n: u.ref_n })}`);
  const text = [t(ctx.lang, 'invite.top'), '', ...(lines.length ? lines : [t(ctx.lang, 'lb.none')])].join('\n');
  const kb = [[{ text: t(ctx.lang, 'lb.this_btn'), callback_data: 'lb:w' }, { text: t(ctx.lang, 'menu.invite'), callback_data: 'm:inv' }]];
  if (messageId && (await edit(ctx, 'inviters', messageId, text, kb))) return;
  await send(ctx, 'inviters', text, kb);
}

/* /random, m:rnd, rnd — a random public meme as a card, with "🎲 another". */
export async function showRandom(ctx, user) {
  const [m] = await store.randomMemes(1);
  if (!m) {
    await answer(ctx);
    return send(ctx, 'random.none', t(ctx.lang, 'random.none'));
  }
  const kb = [
    [favButton(ctx.lang, m.id, await store.isFav(user.id, m.id)), storyButton(ctx.lang, m.id)],
    [likeButton(m.id, m.likes), { text: t(ctx.lang, 'upload.try_btn'), switch_inline_query_current_chat: firstWord(m.keywords) }],
    ...remixRow(ctx.lang, m),
    [{ text: t(ctx.lang, 'random.again_btn'), callback_data: 'rnd' }],
  ];
  const caption = captionable(m.kind) ? t(ctx.lang, 'card.public', { kw: iso(m.keywords), uses: m.uses || 0, likes: m.likes || 0 }) : null;
  try {
    await sendMeme(ctx, 'random', ctx.chatId, m.kind, m.file_id, caption, kb);
  } catch (err) {
    return answer(ctx, t(ctx.lang, 'error'), true);
  }
  return answer(ctx);
}
