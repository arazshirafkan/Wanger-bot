// 📮 Group anonymous boxes. A group admin sends /anonbox in the group: the bot answers there with a
// "✍️ write anonymously" button (start=g_<code>) and sends that admin — the box's owner — its settings
// in private. Members of the group write in the bot's chat: text only, and since it is posted publicly,
// offensive words, links and phone numbers are refused (and whatever the smart filter flags). With
// approval on (the default) the owner gets a review card — the text, never who wrote it — and posts,
// rejects, or rejects and shuts the author out of this box (still without learning who). Posts are
// numbered in the group, with a 🚩 button: the first report goes to the owner, who can delete the post.
// Storage: lib/gstore.js.
import {
  GB_GAP_SEC, GB_MAX, GB_MAX_BOXES, GB_PER_DAY,
} from './config.js';
import { aiCheck, aiFlagged } from './ai.js';
import { botInfo, startLink } from './bot.js';
import { flagNames, flagsOf } from './confess.js';
import {
  addMsg, authorActivity, ban, boxesOf, countPending, createBox, decideMsg, deleteBox, getBox, getBoxByChat,
  getBoxByCode, getMsg, isBanned, markRemoved, markReported, setBoxField, setPosted, takeNumber, undecideMsg,
} from './gstore.js';
import {
  ago, langOf, num, t,
} from './i18n.js';
import { clearState, getUser, setState } from './store.js';
import {
  answer, btn, call, describeError, isApiError, send, show, urlBtn,
} from './tg.js';
import { esc, nowSec } from './util.js';

const T = (ctx, k, v) => t(ctx.lang, k, v);
const N = (ctx, n) => num(ctx.lang, n);
const home = (ctx) => [btn(T(ctx, 'btn.home'), 'm')];
const isAdmin = (m) => !!m && (m.status === 'creator' || m.status === 'administrator');
const isMember = (m) => !!m && (['creator', 'administrator', 'member'].includes(m.status) || (m.status === 'restricted' && m.is_member === true));
const modeOf = (lang, box) => t(lang, box.approve ? 'gb.mode_approve' : 'gb.mode_direct');

async function memberOf(ctx, chatId, userId, view) {
  try {
    return await call(ctx, 'getChatMember', { chat_id: chatId, user_id: userId }, view);
  } catch (err) {
    return null;
  }
}

// ---------- in the group ----------

/** "/anonbox" (or "/anonbox@<bot>") sent in a group. */
export const isBoxCommand = (text, botUsername) => {
  const m = /^\/anonbox(?:@([A-Za-z0-9_]+))?(?:\s|$)/i.exec(String(text || '').trim());
  return !!m && (!m[1] || !botUsername || m[1].toLowerCase() === botUsername.toLowerCase());
};

/** /anonbox in a group: an admin sets the box up, or shows its button again. */
export async function onGroupCommand(ctx, kv, message) {
  const chat = message.chat;
  const user = await getUser(message.from.id);
  const lang = langOf(user, message.from);
  const reply = { replyTo: message.message_id };
  if (!isAdmin(await memberOf(ctx, chat.id, message.from.id, 'gb_admin_check'))) {
    return send(ctx, 'gb_not_admin', t(lang, 'gb.not_admin'), null, chat.id, reply);
  }
  const bot = await botInfo(ctx, kv);
  let box = await getBoxByChat(chat.id);
  if (!box) {
    if (!user || !user.started || !user.active) {
      return send(ctx, 'gb_start_first', t(lang, 'gb.start_first'), [[urlBtn(t(lang, 'gb.btn_start'), startLink(bot.username, 'gbox'))]], chat.id, reply);
    }
    if ((await boxesOf(user.id, GB_MAX_BOXES)).length >= GB_MAX_BOXES) {
      return send(ctx, 'gb_too_many', t(lang, 'gb.too_many', { n: num(lang, GB_MAX_BOXES) }), null, chat.id, reply);
    }
    box = await createBox({ chatId: chat.id, title: chat.title || '', ownerId: user.id, lang });
    await send(ctx, 'gb_ready', `${t(lang, 'gb.ready', { name: esc(box.title), mode: modeOf(lang, box) })}\n\n${boxText(lang, box, 0)}`,
      boxKeyboard(lang, box), user.id);
  } else if (chat.title && box.title !== chat.title) {
    await setBoxField(box.id, 'title', chat.title);
    box.title = chat.title;
  }
  if (!box.open) return send(ctx, 'gb_group_closed', t(box.lang, 'gb.group_closed'), null, chat.id, reply);
  return send(ctx, 'gb_intro', t(box.lang, 'gb.group_intro', { mode: modeOf(box.lang, box) }),
    [[urlBtn(t(box.lang, 'gb.btn_write'), startLink(bot.username, `g_${box.code}`))]], chat.id);
}

/** Posts message `msgId` in the group as the next number; 0 if Telegram refused (it stays pending). */
async function publish(ctx, kv, box, msgId) {
  const m = await getMsg(msgId);
  if (!m || !(await decideMsg(m.id, 'posted'))) return 0;
  const bot = await botInfo(ctx, kv);
  const n = await takeNumber(box.id);
  const lang = box.lang;
  try {
    const posted = await send(ctx, 'gb_post', t(lang, 'gb.post', { n: num(lang, n), text: esc(m.body) }), [[
      urlBtn(t(lang, 'gb.btn_more'), startLink(bot.username, `g_${box.code}`)), btn(t(lang, 'gb.btn_report'), `gb:r:${m.id}`),
    ]], box.chatId, { rethrow: true, secret: true });
    await setPosted(m.id, n, posted.message_id);
    return n;
  } catch (err) {
    await undecideMsg(m.id);
    if (isApiError(err) && (err.code === 403 || /chat not found|rights|CHAT_WRITE_FORBIDDEN|kicked/i.test(err.description || ''))) {
      await setBoxField(box.id, 'open', false); // the bot can't post there any more: closed until reopened
      const owner = await getUser(box.ownerId);
      if (owner && owner.active) await send(ctx, 'gb_post_failed', t(langOf(owner), 'gb.post_failed', { name: esc(box.title) }), null, owner.id);
    } else {
      console.warn(`group box post ${m.id} failed: ${describeError(err)}`);
    }
    return 0;
  }
}

/** "gb:r:<id>" under a post in the group: the first report goes to the box's owner. */
export async function report(ctx, user, msgId) {
  const m = await getMsg(msgId);
  const box = m ? await getBox(m.boxId) : null;
  if (!m || !box || m.status !== 'posted') return answer(ctx, T(ctx, 'gb.report_gone'));
  if (!(await markReported(m.id))) return answer(ctx, T(ctx, 'gb.report_already'));
  const owner = await getUser(box.ownerId);
  if (owner && owner.active) {
    const lang = langOf(owner);
    await send(ctx, 'gb_report', t(lang, 'gb.report_card', { n: num(lang, m.num), name: esc(box.title), text: esc(m.body) }),
      [[btn(t(lang, 'gb.btn_delete'), `gb:d:${m.id}`), btn(t(lang, 'gb.btn_delete_ban'), `gb:db:${m.id}`)]], owner.id, { secret: true });
  }
  return answer(ctx, T(ctx, 'gb.reported'), { alert: true });
}

// ---------- writing (in the bot's chat) ----------

/** start=g_<code>: the box, if this person may write to it now (and the state waits for the text). */
export async function openBox(ctx, user, code) {
  const box = /^[0-9A-Za-z]{8}$/.test(String(code)) ? await getBoxByCode(code) : null;
  if (!box || !box.open) {
    await send(ctx, 'gb_closed', T(ctx, 'gb.closed'), [home(ctx)]);
    return null;
  }
  if (await isBanned(box.id, user.id)) {
    await send(ctx, 'gb_banned', T(ctx, 'gb.banned'), [home(ctx)]);
    return null;
  }
  if (!isMember(await memberOf(ctx, box.chatId, user.id, 'gb_member_check'))) {
    await send(ctx, 'gb_not_member', T(ctx, 'gb.not_member', { name: esc(box.title) }), [home(ctx)]);
    return null;
  }
  await setState(user.id, 'gb_write', { box: box.id });
  return box;
}

export async function showAsk(ctx, box) {
  ctx.messageId = null;
  return send(ctx, 'gb_ask', T(ctx, 'gb.ask', { name: esc(box.title), max: N(ctx, GB_MAX), mode: modeOf(ctx.lang, box) }), [[btn(T(ctx, 'btn.cancel'), 'm')]]);
}

/** The text (state gb_write). */
export async function onMessage(ctx, user, kv, message, st) {
  const box = await getBox(st.data.box);
  if (!box || !box.open) {
    await clearState(user.id);
    return send(ctx, 'gb_closed', T(ctx, 'gb.closed'), [home(ctx)]);
  }
  const text = typeof message.text === 'string' ? message.text.trim() : '';
  if (!text) return send(ctx, 'gb_text_only', T(ctx, 'cf.text_only'));
  if (text.length > GB_MAX) return send(ctx, 'gb_too_long', T(ctx, 'cf.too_long', { max: N(ctx, GB_MAX) }));
  const now = nowSec();
  if (user.restrictedUntil > now || (await isBanned(box.id, user.id))) {
    await clearState(user.id);
    return send(ctx, 'gb_banned', T(ctx, 'gb.banned'), [home(ctx)]);
  }
  const act = await authorActivity(user.id, box.id, now - 86400);
  if (act.day >= GB_PER_DAY) return send(ctx, 'gb_limit', T(ctx, 'gb.limit_day', { n: N(ctx, GB_PER_DAY) }));
  if (now - act.last < GB_GAP_SEC) return send(ctx, 'gb_wait', T(ctx, 'gb.limit_gap'));
  const flags = flagsOf(text);
  if (!flags.length && aiFlagged(await aiCheck(ctx, text))) flags.push('ai'); // posted publicly
  if (flags.length) return send(ctx, 'gb_refused', T(ctx, 'gb.refused', { why: flagNames(ctx, flags) }));
  const id = await addMsg(box.id, user.id, text);
  await clearState(user.id);
  const again = [[btn(T(ctx, 'gb.btn_again'), `gbw:${box.code}`)], home(ctx)];
  if (box.approve) {
    await sendReview(ctx, box, id);
    return send(ctx, 'gb_sent', T(ctx, 'gb.sent_pending', { name: esc(box.title) }), again);
  }
  const n = await publish(ctx, kv, box, id);
  if (!n) return send(ctx, 'gb_failed', T(ctx, 'gb.post_failed_author', { name: esc(box.title) }), [home(ctx)]);
  return send(ctx, 'gb_sent', T(ctx, 'gb.sent_posted', { name: esc(box.title), n: N(ctx, n) }), again);
}

/** "gbw:<code>": write another one. */
export async function writeAgain(ctx, user, code) {
  await answer(ctx);
  const box = await openBox(ctx, user, code);
  return box ? showAsk(ctx, box) : null;
}

// ---------- the owner: reviews, reports, settings ----------

function reviewText(lang, box, m) {
  return t(lang, 'gb.review', { name: esc(box.title), ago: ago(lang, m.createdAt, nowSec()), text: esc(m.body) });
}

async function sendReview(ctx, box, msgId) {
  const owner = await getUser(box.ownerId);
  if (!owner || !owner.active) return;
  const m = await getMsg(msgId);
  const lang = langOf(owner);
  await send(ctx, 'gb_review', reviewText(lang, box, m), [
    [btn(t(lang, 'gb.btn_post'), `gb:y:${m.id}`), btn(t(lang, 'gb.btn_reject'), `gb:n:${m.id}`)],
    [btn(t(lang, 'gb.btn_ban'), `gb:b:${m.id}`)],
  ], owner.id, { secret: true });
}

/** The message and its box when `user` owns the box; otherwise null after saying so. */
async function ownMsg(ctx, user, msgId) {
  const m = await getMsg(msgId);
  const box = m ? await getBox(m.boxId) : null;
  if (!m || !box || box.ownerId !== user.id) {
    await answer(ctx, T(ctx, 'gb.not_yours'), { alert: true });
    return null;
  }
  return { m, box };
}

async function tellAuthor(ctx, m, key, vars) {
  const author = m.authorId ? await getUser(m.authorId) : null;
  if (!author || !author.started || !author.active) return;
  const lang = langOf(author);
  const v = {};
  for (const [k, x] of Object.entries(vars)) v[k] = typeof x === 'number' ? num(lang, x) : x;
  await send(ctx, 'gb_author', t(lang, key, v), null, author.id);
}

/** "gb:y|n|b:<id>": post it, reject it, or reject it and shut its author out of the box. */
export async function decide(ctx, user, kv, msgId, what) {
  const own = await ownMsg(ctx, user, msgId);
  if (!own) return null;
  const { m, box } = own;
  if (m.status !== 'pending') {
    await answer(ctx, T(ctx, 'gb.decided'), { alert: true });
    return show(ctx, 'gb_review', reviewText(ctx.lang, box, m), null, { secret: true });
  }
  let status;
  if (what === 'y') {
    const n = await publish(ctx, kv, box, m.id);
    if (!n) return answer(ctx, T(ctx, 'gb.post_failed_short'), { alert: true });
    await tellAuthor(ctx, m, 'gb.author_posted', { name: esc(box.title), n });
    status = T(ctx, 'gb.posted_short', { n: N(ctx, n) });
  } else {
    if (!(await decideMsg(m.id, 'rejected'))) return answer(ctx, T(ctx, 'gb.decided'), { alert: true });
    if (what === 'b') await ban(box.id, m.authorId);
    else await tellAuthor(ctx, m, 'gb.author_rejected', { name: esc(box.title) });
    status = T(ctx, what === 'b' ? 'gb.banned_short' : 'gb.rejected_short');
  }
  await answer(ctx, status);
  return show(ctx, 'gb_review', `${reviewText(ctx.lang, box, m)}\n\n${status}`, null, { secret: true });
}

/** "gb:d|db:<id>" on a report: deletes the post from the group (and shuts its author out). */
export async function remove(ctx, user, msgId, andBan) {
  const own = await ownMsg(ctx, user, msgId);
  if (!own) return null;
  const { m, box } = own;
  if (!(await markRemoved(m.id))) return answer(ctx, T(ctx, 'gb.decided'), { alert: true });
  let gone = true;
  try {
    await call(ctx, 'deleteMessage', { chat_id: box.chatId, message_id: m.postMsg }, 'gb_delete');
  } catch (err) {
    gone = false; // older than 48 hours, or the bot left: the group's admins can delete it themselves
  }
  if (andBan) await ban(box.id, m.authorId);
  const status = T(ctx, gone ? 'gb.deleted' : 'gb.delete_failed');
  await answer(ctx, status, { alert: !gone });
  return show(ctx, 'gb_report', `${t(ctx.lang, 'gb.report_card', { n: N(ctx, m.num), name: esc(box.title), text: esc(m.body) })}\n\n${status}`, null, { secret: true });
}

function boxText(lang, box, pending) {
  return t(lang, 'gb.box', {
    name: esc(box.title),
    open: t(lang, box.open ? 'common.on' : 'common.off'),
    approve: t(lang, box.approve ? 'common.on' : 'common.off'),
    posts: num(lang, box.nPosts),
    pending: num(lang, pending),
  });
}

function boxKeyboard(lang, box) {
  return [
    [btn(t(lang, box.approve ? 'gb.btn_approve_on' : 'gb.btn_approve_off'), `gb:a:${box.id}`)],
    [btn(t(lang, box.open ? 'gb.btn_close' : 'gb.btn_open'), `gb:o:${box.id}`), btn(t(lang, 'gb.btn_remove'), `gb:x:${box.id}`)],
    [btn(t(lang, 'btn.back'), 'gb')],
  ];
}

/** "gb": how to set one up, and the boxes this person owns. */
export async function showHome(ctx, user) {
  await answer(ctx);
  const boxes = await boxesOf(user.id, GB_MAX_BOXES);
  const kb = boxes.map((b) => [btn(`📮 ${b.title || b.chatId}${b.open ? '' : ' ⏸'}`, `gb:s:${b.id}`)]);
  kb.push([btn(T(ctx, 'btn.back'), 'an')]);
  return show(ctx, 'gb_home', T(ctx, 'gb.home', { list: boxes.length ? '' : T(ctx, 'gb.list_none') }), kb);
}

async function ownBox(ctx, user, id) {
  const box = await getBox(id);
  if (!box || box.ownerId !== user.id) {
    await answer(ctx, T(ctx, 'gb.not_yours'), { alert: true });
    return null;
  }
  return box;
}

export async function showBox(ctx, user, id, note = '') {
  const box = await ownBox(ctx, user, id);
  if (!box) return null;
  await answer(ctx);
  return show(ctx, 'gb_box', `${note ? `${note}\n\n` : ''}${boxText(ctx.lang, box, await countPending(box.id))}`, boxKeyboard(ctx.lang, box));
}

/** "gb:a:<id>" approval on/off; "gb:o:<id>" open/closed. */
export async function toggle(ctx, user, id, which) {
  const box = await ownBox(ctx, user, id);
  if (!box) return null;
  if (which === 'a') await setBoxField(box.id, 'approve', !box.approve);
  else await setBoxField(box.id, 'open', !box.open);
  return showBox(ctx, user, box.id);
}

export async function askRemove(ctx, user, id) {
  const box = await ownBox(ctx, user, id);
  if (!box) return null;
  await answer(ctx);
  return show(ctx, 'gb_remove_ask', T(ctx, 'gb.remove_ask', { name: esc(box.title) }),
    [[btn(T(ctx, 'gb.btn_remove_yes'), `gb:xy:${box.id}`), btn(T(ctx, 'btn.no'), `gb:s:${box.id}`)]]);
}

export async function doRemove(ctx, user, id) {
  const box = await ownBox(ctx, user, id);
  if (!box) return null;
  await deleteBox(box.id);
  await answer(ctx, T(ctx, 'gb.removed'), { alert: true });
  return showHome(ctx, user);
}
