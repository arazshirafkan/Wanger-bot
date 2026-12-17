/*
 * Phase 8: ⚔\uFE0F the daily meme battle. With the first update after BATTLE_HOUR (Tehran) each day,
 * yesterday's battle closes (more votes wins; a tie has no winner) — the winner is announced in
 * the channel, its uploader gets BATTLE_XP and a 🥇 award — and a new one starts between two public
 * memes that weren't in a battle for BATTLE_NO_REPEAT days: both memes and a vote message go to
 * the channel. Anyone votes, once, and may switch sides: in the channel, or in private (⚔\uFE0F in the
 * menu, /battle). The vote buttons show the counts. Switched off in ⚙\uFE0F Settings.
 *
 * callback_data: bt:<battle id>:a | bt:<battle id>:b (works in any chat, like 👍).
 */
import { ENV } from './env.js';
import { BATTLE_HOUR, BATTLE_NO_REPEAT, XP } from './config.js';
import * as admin from './adminstore.js';
import { botUsername } from './bot.js';
import { date, num, t } from './i18n.js';
import { giveXp } from './levels.js';
import { DEFAULT_LANG } from './locales/index.js';
import * as social from './socialstore.js';
import * as store from './store.js';
import { answer, call, captionable, describeError, keyboard, send, sendMeme } from './tg.js';
import { cut, esc, iso, tehranDay, tehranHour } from './util.js';

const channel = () => ENV.motdChannelId || ENV.backupChannelId || 0;

export const voteKeyboard = (lang, b) => [[
  { text: `🅰\uFE0F ${num(lang, b.a_votes)}`, callback_data: `bt:${b.id}:a` },
  { text: `🅱\uFE0F ${num(lang, b.b_votes)}`, callback_data: `bt:${b.id}:b` },
]];

async function postMeme(ctx, chatId, m, label, view) {
  const caption = `${label} ${iso(cut(m.keywords, 80))}`;
  if (captionable(m.kind)) return sendMeme(ctx, view, chatId, m.kind, m.file_id, caption, null);
  await sendMeme(ctx, view, chatId, m.kind, m.file_id, null, null);
  return send(ctx, view, caption, null, { chatId, rethrow: true });
}

/* Closes the open battle (if it is from before `day`): the winner is announced and rewarded. */
async function closeOld(ctx, day, nowSec) {
  const b = await social.openBattle();
  if (!b || b.day >= day) return;
  const winner = b.a_votes > b.b_votes ? b.a_id : b.b_votes > b.a_votes ? b.b_id : null;
  if (!(await social.closeBattle(b.id, winner))) return;
  const m = winner ? await store.memeById(winner) : null;
  if (m && (await social.addAward(m.uploader_id, 'battle', b.id, nowSec))) await giveXp(ctx, m.uploader_id, XP.battle);
  const chat = channel();
  if (!chat) return;
  const lang = DEFAULT_LANG;
  const text = m
    ? t(lang, 'battle.winner', { kw: iso(cut(m.keywords, 80)), a: b.a_votes, b: b.b_votes })
    : t(lang, 'battle.tie', { a: b.a_votes, b: b.b_votes });
  try {
    await send(ctx, 'battle.result', text, null, { chatId: chat, rethrow: true, ...(b.msg_id ? { replyTo: b.msg_id } : {}) });
  } catch (err) {
    console.warn(`battle result post failed: ${describeError(err)}`);
  }
}

/* Side task: after BATTLE_HOUR, close yesterday's battle and start today's. True when started. */
export async function maybeBattle(ctx, nowSec) {
  if (tehranHour(nowSec) < BATTLE_HOUR) return false;
  const day = tehranDay(nowSec);
  const last = await store.kvGet('battle:day');
  if (last && last.n >= day) return false;
  if (!(await store.claimEvery('battle:try', nowSec, 1800))) return false;
  await store.kvSet('battle:day', '', day);
  if (!(await admin.getSettings()).battle) return false;
  await closeOld(ctx, day, nowSec);
  const pair = await social.battlePair(day - BATTLE_NO_REPEAT);
  if (pair.length < 2) return false;
  const id = await social.createBattle(day, pair[0].id, pair[1].id, nowSec);
  if (!id) return false;
  const chat = channel();
  if (!chat) return true;
  const lang = DEFAULT_LANG;
  const bot = await botUsername(ctx, nowSec);
  try {
    await postMeme(ctx, chat, pair[0], '🅰\uFE0F', 'battle.a');
    await postMeme(ctx, chat, pair[1], '🅱\uFE0F', 'battle.b');
    const b = await social.battleById(id);
    const kb = [...voteKeyboard(lang, b), [{ text: t(lang, 'battle.open_btn'), url: `https://t.me/${bot}?start=battle` }]];
    const r = await send(ctx, 'battle.vote', t(lang, 'battle.post', { date: date(lang, day) }), kb, { chatId: chat, rethrow: true });
    await social.setBattlePost(id, r.chat.id, r.message_id);
  } catch (err) {
    console.warn(`battle post failed: ${describeError(err)}`);
  }
  return true;
}

/* /battle, m:bt, /start battle — today's battle in private, and the last winners. */
export async function showBattle(ctx, nowSec) {
  await answer(ctx);
  const b = await social.openBattle();
  const winners = await social.recentWinners(3);
  const past = winners.map((w) => `🥇 ${iso(cut(w.keywords, 40))} (${num(ctx.lang, w.a_votes)} : ${num(ctx.lang, w.b_votes)})`);
  if (!b) {
    await send(ctx, 'battle.none', [t(ctx.lang, 'battle.none', { hour: BATTLE_HOUR }), ...(past.length ? ['', t(ctx.lang, 'battle.past'), ...past] : [])].join('\n'));
    return;
  }
  const [a, c] = [await store.memeById(b.a_id), await store.memeById(b.b_id)];
  if (!a || !c) return;
  try {
    await postMeme(ctx, ctx.chatId, a, '🅰\uFE0F', 'battle.a');
    await postMeme(ctx, ctx.chatId, c, '🅱\uFE0F', 'battle.b');
  } catch (err) {
    console.warn(`battle in private failed: ${describeError(err)}`);
  }
  const text = [t(ctx.lang, 'battle.private'), ...(past.length ? ['', t(ctx.lang, 'battle.past'), ...past] : [])].join('\n');
  await send(ctx, 'battle.vote', text, voteKeyboard(ctx.lang, b));
}

/* bt:<id>:<a|b> — a vote from any chat; the pressed message's buttons get the new counts. */
export async function onVote(ctx, user, id, pick, cq, nowSec) {
  if (pick !== 'a' && pick !== 'b') return answer(ctx);
  const b = await social.battleById(id);
  if (!b || b.status !== 'open') return answer(ctx, t(ctx.lang, 'battle.closed'), true);
  const r = await social.vote(id, user.id, pick, nowSec);
  if (!r) return answer(ctx, t(ctx.lang, 'battle.closed'), true);
  if (r.changed) {
    const where = cq.message && cq.message.chat && cq.message.chat.type === 'private' ? ctx.lang : DEFAULT_LANG;
    const rows = voteKeyboard(where, { id, a_votes: r.a, b_votes: r.b });
    const old = cq.message && cq.message.reply_markup && cq.message.reply_markup.inline_keyboard;
    const kb = old ? [...rows, ...old.slice(1)] : rows;
    try {
      if (cq.inline_message_id) await call(ctx, 'editMessageReplyMarkup', { inline_message_id: cq.inline_message_id, reply_markup: keyboard(kb) }, 'battle.count');
      else if (cq.message) await call(ctx, 'editMessageReplyMarkup', { chat_id: cq.message.chat.id, message_id: cq.message.message_id, reply_markup: keyboard(kb) }, 'battle.count');
    } catch (err) {
      /* "not modified" or an old message: the vote counts anyway */
    }
  }
  return answer(ctx, t(ctx.lang, pick === 'a' ? 'battle.voted_a' : 'battle.voted_b'));
}
