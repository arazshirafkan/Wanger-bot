/*
 * Phase 8: the bot in groups. Group messages reach the bot (privacy mode) when they are commands
 * for it; it answers only these and stays silent otherwise:
 *   /meme (as a reply to any message) — a meme that answers it: the AI reads the message (or
 *     listens to a voice message / looks at a picture) and the smart finder picks a meme
 *     (lib/finder.js; the group's AI allowance AI_GROUP_DAILY, else the plain words); /meme <words>
 *     — a meme for those words; /meme alone — a random one. One per GROUP_COOLDOWN seconds per
 *     group. The meme comes with 👍.
 *   /daily — group admins switch the meme of the day on or off for the group (sent by the first
 *     update after MOTD_HOUR, GROUP_DAILY_BATCH groups at a time; a group that removed the bot is
 *     marked inactive).
 *   /help, /start — what the bot does in groups.
 * Commands addressed to another bot (/meme@other_bot) are ignored. Nothing creates user rows, and
 * banned users are ignored. Joining and leaving groups: lib/groups.js onMyChatMember (handler
 * my_chat_member), which also marks private chats blocked / unblocked.
 */
import { AI_GROUP_DAILY, GROUP_COOLDOWN, GROUP_DAILY_BATCH, MOTD_HOUR } from './config.js';
import * as admin from './adminstore.js';
import * as ai from './ai.js';
import { botUsername } from './bot.js';
import { likeButton } from './collection.js';
import { langOf, t } from './i18n.js';
import { DEFAULT_LANG } from './locales/index.js';
import { reportBlocked } from './mother.js';
import { findMedia, findMemes } from './finder.js';
import { indexWords } from './normalize.js';
import * as social from './socialstore.js';
import { bumpDay } from './statsstore.js';
import * as store from './store.js';
import { call, createCtx, describeError, isApiError, send, sendMeme } from './tg.js';
import { esc, now, tehranDay, tehranHour } from './util.js';

const isGroup = (chat) => !!chat && (chat.type === 'group' || chat.type === 'supergroup');
export { isGroup };

/* The text a /meme reply answers: the replied message's text or caption. */
const textOf = (m) => (m && (m.text || m.caption)) || '';

async function isGroupAdmin(ctx, msg) {
  if (msg.sender_chat && msg.sender_chat.id === msg.chat.id) return true;
  try {
    const m = await call(ctx, 'getChatMember', { chat_id: msg.chat.id, user_id: msg.from.id }, 'group.admin');
    return m.status === 'creator' || m.status === 'administrator';
  } catch (err) {
    return false;
  }
}

async function memeCommand(ctx, msg, cmd, nowSec) {
  if (!(await store.claimEvery(`gcd:${msg.chat.id}`, nowSec, GROUP_COOLDOWN))) return;
  const reply = msg.reply_to_message;
  const target = reply ? reply.message_id : msg.message_id;
  let picks = [];
  if (cmd.arg) {
    picks = await store.searchAny(indexWords(cmd.arg), 5, 0);
  } else if (reply && (textOf(reply) || findMedia(reply))) {
    const settings = await admin.getSettings();
    let key = await ai.ready(settings, nowSec);
    if (key && (await social.consumeGroupAi(msg.chat.id, tehranDay(nowSec), AI_GROUP_DAILY)) === null) key = null;
    const media = findMedia(reply);
    const input = media && key ? { media } : { text: textOf(reply) };
    if (input.text || input.media) picks = (await findMemes(key, nowSec, input, 0)).picks;
  } else {
    picks = await store.randomMemes(1);
  }
  await bumpDay('group_meme', nowSec);
  const m = cmd.arg && picks.length ? picks[Math.floor(Math.random() * Math.min(3, picks.length))] : picks[0];
  if (!m) {
    const bot = await botUsername(ctx, nowSec);
    await send(ctx, 'group.none', t(ctx.lang, 'group.none', { bot: esc(bot) }), null, { replyTo: target });
    return;
  }
  try {
    await sendMeme(ctx, 'group.meme', msg.chat.id, m.kind, m.file_id, null, [[likeButton(m.id, m.likes || 0)]],
      { reply_parameters: { message_id: target, allow_sending_without_reply: true } });
  } catch (err) {
    if (isApiError(err) && err.code === 403) await social.leaveGroup(msg.chat.id);
    console.warn(`group meme failed: ${describeError(err)}`);
  }
}

/* A message in a group (only commands for this bot are handled). */
export async function onGroupMessage(msg, cmd) {
  const ctx = createCtx();
  if (!msg.from || msg.from.is_bot || !cmd) return { trace: ctx.trace };
  const nowSec = now();
  Object.assign(ctx, { chatId: msg.chat.id, lang: langOf(null, msg.from) });
  const bot = (await botUsername(ctx, nowSec)).toLowerCase();
  if (cmd.to && cmd.to !== bot) return { trace: ctx.trace };
  if (!['meme', 'daily', 'help', 'start'].includes(cmd.name)) return { trace: ctx.trace };
  const u = await store.getUser(msg.from.id);
  if (u && u.banned) return { trace: ctx.trace };
  await social.upsertGroup(msg.chat.id, msg.chat.title, nowSec);
  if (cmd.name === 'meme') {
    await memeCommand(ctx, msg, cmd, nowSec);
  } else if (cmd.name === 'daily') {
    if (!(await isGroupAdmin(ctx, msg))) {
      await send(ctx, 'group.admins_only', t(ctx.lang, 'group.admins_only'), null, { replyTo: msg.message_id });
    } else {
      const g = await social.getGroup(msg.chat.id);
      const on = !(g && g.daily);
      await social.setGroupDaily(msg.chat.id, on);
      await send(ctx, 'group.daily', t(ctx.lang, on ? 'group.daily_on' : 'group.daily_off', { hour: MOTD_HOUR }), null, { replyTo: msg.message_id });
    }
  } else {
    await send(ctx, 'group.help', t(ctx.lang, 'group.help', { bot: esc(bot) }), [[{ text: t(ctx.lang, 'group.open_btn'), url: `https://t.me/${bot}` }]]);
  }
  return { trace: ctx.trace };
}

/* my_chat_member: the bot was added to / removed from a group, or a user blocked / unblocked it. */
export async function onMyChatMember(u) {
  const ctx = createCtx();
  if (!u || !u.chat || !u.new_chat_member) return { trace: ctx.trace };
  const nowSec = now();
  const status = u.new_chat_member.status;
  const inside = status === 'member' || status === 'administrator';
  if (u.chat.type === 'private') {
    if (status === 'kicked') {
      await admin.markBlocked(u.chat.id);
      await reportBlocked(u.chat.id); /* counted by the mother bot (lib/mother.js) */
    }
    return { trace: ctx.trace };
  }
  if (!isGroup(u.chat)) return { trace: ctx.trace };
  if (!inside) {
    await social.leaveGroup(u.chat.id);
    return { trace: ctx.trace };
  }
  const was = u.old_chat_member ? u.old_chat_member.status : 'left';
  await social.upsertGroup(u.chat.id, u.chat.title, nowSec);
  if (was === 'left' || was === 'kicked') {
    Object.assign(ctx, { chatId: u.chat.id, lang: langOf(null, u.from) });
    const bot = await botUsername(ctx, nowSec);
    await send(ctx, 'group.hello', t(ctx.lang, 'group.hello', { bot: esc(bot) }));
  }
  return { trace: ctx.trace };
}

/* Side task: the meme of the day to subscribed groups, a few per update. */
export async function groupDaily(ctx, nowSec) {
  if (tehranHour(nowSec) < MOTD_HOUR) return 0;
  const day = tehranDay(nowSec);
  const due = await social.dueGroups(day, GROUP_DAILY_BATCH);
  if (!due.length) return 0;
  const m = (await social.pickOfDay(day - 1, day + 1)) || (await social.pickOfAllTime(day + 1));
  if (!m) return 0;
  const bot = await botUsername(ctx, nowSec);
  let sent = 0;
  for (const g of due) {
    if (!(await social.claimGroupDay(g.chat_id, day))) continue;
    try {
      const caption = t(DEFAULT_LANG, 'group.daily_caption', { bot: esc(bot) });
      await sendMeme(ctx, 'group.daily', g.chat_id, m.kind, m.file_id, caption, [[likeButton(m.id, m.likes || 0)]]);
      sent += 1;
    } catch (err) {
      if (isApiError(err) && (err.code === 403 || /chat not found/i.test(err.description))) await social.leaveGroup(g.chat_id);
      console.warn(`group daily meme failed: ${describeError(err)}`);
    }
  }
  return sent;
}
