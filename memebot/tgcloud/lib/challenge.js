/*
 * Phase 8: 🎯 the weekly challenge. The owner sets a theme in the panel ("#یلدا شب یلدا و انار":
 * the first #tag, then a title); it runs until the end of the Tehran week (Saturday–Friday) and is
 * announced in the channel. Every public meme uploaded with the #tag takes part; they are ranked by
 * the week's points (sends + 3 × likes). With the first update of the next week the winner is
 * announced in the channel, its uploader is told and gets XP.challenge and a 🏆 award. Users see
 * the challenge and the leaders with 🎯 in the menu (/challenge).
 * Stored in kv: challenge (JSON { tag, title, week, start }), challenge:last (the last winner).
 *
 * callback_data: m:ch (users) | a:cg show, a:cgs set (input adm:cg), a:cgx end without a winner (owner).
 */
import { ENV } from './env.js';
import { XP } from './config.js';
import { botUsername } from './bot.js';
import { langOf, num, t } from './i18n.js';
import { giveXp } from './levels.js';
import { DEFAULT_LANG } from './locales/index.js';
import { tags } from './normalize.js';
import * as social from './socialstore.js';
import * as store from './store.js';
import { answer, edit, send } from './tg.js';
import { cut, esc, iso, parseJson, tehranWeek } from './util.js';

export const STATE_CHALLENGE = 'adm:cg';
const MEDALS = ['🥇', '🥈', '🥉', '🏅', '🏅'];
const channel = () => ENV.motdChannelId || ENV.backupChannelId || 0;

export async function current() {
  const r = await store.kvGet('challenge');
  const c = r && r.value ? parseJson(r.value) : null;
  return c && c.tag ? c : null;
}

/* m:ch, /challenge */
export async function showChallenge(ctx, nowSec, messageId = null) {
  await answer(ctx);
  const c = await current();
  if (!c) {
    const last = await store.kvGet('challenge:last');
    const w = last && last.value ? parseJson(last.value) : null;
    const text = [t(ctx.lang, 'challenge.none'), ...(w ? ['', t(ctx.lang, 'challenge.last', { tag: esc(w.tag), kw: iso(cut(w.kw, 60)) })] : [])].join('\n');
    return send(ctx, 'challenge.none', text);
  }
  const rows = await social.challengeEntries(c.tag, c.start, c.week, 5);
  const lines = rows.map((m, i) => `${MEDALS[i]} ${iso(cut(m.keywords, 40))} — ${t(ctx.lang, 'lb.points', { n: m.points })}`);
  const text = [
    t(ctx.lang, 'challenge.title', { tag: esc(c.tag), title: esc(c.title || '') }),
    '',
    ...(lines.length ? lines : [t(ctx.lang, 'challenge.empty')]),
  ].join('\n');
  const kb = [];
  if (rows.length) kb.push(rows.map((m, i) => ({ text: MEDALS[i], callback_data: `lm:${m.id}` })));
  kb.push([{ text: t(ctx.lang, 'challenge.join_btn'), callback_data: 'm:up' }, { text: t(ctx.lang, 'challenge.see_btn'), switch_inline_query_current_chat: c.tag }]);
  if (messageId && (await edit(ctx, 'challenge', messageId, text, kb))) return null;
  return send(ctx, 'challenge', text, kb);
}

/* a:cg — the owner's view. */
export async function showAdmin(ctx, messageId) {
  await answer(ctx);
  const c = await current();
  const text = c ? t(ctx.lang, 'challenge.admin_on', { tag: esc(c.tag), title: esc(c.title || '') }) : t(ctx.lang, 'challenge.admin_off');
  const kb = [[{ text: t(ctx.lang, c ? 'challenge.change_btn' : 'challenge.set_btn'), callback_data: 'a:cgs' }]];
  if (c) kb.push([{ text: t(ctx.lang, 'challenge.end_btn'), callback_data: 'a:cgx' }]);
  kb.push([{ text: t(ctx.lang, 'adm.back'), callback_data: 'a:p' }]);
  if (messageId && (await edit(ctx, 'challenge.admin', messageId, text, kb))) return;
  await send(ctx, 'challenge.admin', text, kb);
}

/* Text while adm:cg is pending: "#tag title". Starts the challenge and announces it. */
export async function onInput(ctx, user, msg, nowSec) {
  await store.clearState(user.id);
  const text = String(msg.text || '').trim();
  const [tag] = tags(text);
  if (!tag) return send(ctx, 'challenge.bad', t(ctx.lang, 'challenge.bad'));
  const title = cut(text.replace(/#\S+/, '').replace(/\s+/g, ' ').trim(), 80);
  const c = { tag, title, week: tehranWeek(nowSec), start: nowSec };
  await store.kvSet('challenge', JSON.stringify(c), nowSec);
  await send(ctx, 'challenge.started', t(ctx.lang, 'challenge.started', { tag: esc(tag) }));
  const chat = channel();
  if (chat) {
    const bot = await botUsername(ctx, nowSec);
    const lang = DEFAULT_LANG;
    await send(ctx, 'challenge.post', t(lang, 'challenge.post', { tag: esc(tag), title: esc(title) }),
      [[{ text: t(lang, 'challenge.post_btn'), url: `https://t.me/${bot}` }]], { chatId: chat });
  }
  return showAdmin(ctx);
}

/* a:cgx — end without a winner. */
export async function end(ctx, messageId) {
  await store.kvSet('challenge', '', 0);
  await answer(ctx, t(ctx.lang, 'challenge.ended'));
  return showAdmin(ctx, messageId);
}

/* Side task: the week is over — announce and reward the winner, then clear the challenge. */
export async function maybeFinish(ctx, nowSec) {
  const c = await current();
  if (!c || tehranWeek(nowSec) <= c.week) return false;
  if (!(await store.claimEvery('challenge:try', nowSec, 600))) return false;
  await store.kvSet('challenge', '', 0);
  const [w] = await social.challengeEntries(c.tag, c.start, c.week, 1);
  const lang = DEFAULT_LANG;
  const chat = channel();
  if (!w) {
    if (chat) await send(ctx, 'challenge.result', t(lang, 'challenge.no_winner', { tag: esc(c.tag) }), null, { chatId: chat });
    return true;
  }
  await store.kvSet('challenge:last', JSON.stringify({ tag: c.tag, kw: w.keywords, id: w.id }), nowSec);
  if (await social.addAward(w.uploader_id, 'challenge', c.week, nowSec)) await giveXp(ctx, w.uploader_id, XP.challenge);
  if (chat) {
    await send(ctx, 'challenge.result', t(lang, 'challenge.winner', { tag: esc(c.tag), kw: iso(cut(w.keywords, 80)), n: w.points }), null, { chatId: chat });
  }
  const u = await store.getUser(w.uploader_id);
  if (u && !u.blocked) {
    const l = langOf(u, null);
    await send(ctx, 'challenge.you_won', t(l, 'challenge.you_won', { tag: esc(c.tag), kw: iso(cut(w.keywords, 80)), xp: num(l, XP.challenge) }), null, { chatId: u.id });
  }
  return true;
}
