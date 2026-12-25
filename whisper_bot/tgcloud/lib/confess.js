// 🧱 The Anonymous Wall (called "confessions" in the code and tables). A user writes a post in the bot
// and chooses, before review, whether people may comment under it and whether they may message the
// author anonymously (or opens or closes both at once). The owner, or an admin with the cf permission
// (lib/staff.js), reviews it — seeing the text, those choices and what the filters noticed, never who
// wrote it — and an approved post goes to the channel the owner set (/admin → 🧱).
// Comments: when the channel has a discussion group, Telegram's own comments are used, and for a post
// whose author closed comments the bot deletes Telegram's copy of it in the group, which closes its
// comments (onAutoForward; the bot must be an admin there, allowed to delete messages). Without a
// group, comments are written and read in the bot (cm_<id>). An anonymous message to the author goes
// to their inbox through the usual pipeline (lib/anon.js) without showing their profile (cx_<id>).
// Channels per language: a post goes to its writer's language's own channel if the owner set one,
// else to the main channel; a language can also be closed (wallFor below). Each channel has its own
// discussion group and its own "🔥 the week's top".
// Storage: lib/cstore.js.
import {
  CF_COMMENT_GAP_SEC, CF_COMMENT_MAX, CF_COMMENTS_PAGE, CF_PER_DAY, CONFESSION_MAX, LANGS, OWNER_ID,
  CF_TOP_N, CF_TOPICS,
} from './config.js';
import { aiCheck, aiFlagged, aiSelfHarm } from './ai.js';
import { refuses } from './anon.js';
import { botInfo, startLink } from './bot.js';
import {
  addComment, countByAuthorSince, countPendingConfessions, countPublished, createConfession, decide, firstReport,
  bumpGroupComments, getComment, getConfession, getConfessionByPost, hideComment as hideCommentRow, lastCommentAt, listComments, listPending,
  setPosted, setReactions, topSince, undecide,
} from './cstore.js';
import {
  hasLink, hasPhone, isOffensive, normalize,
} from './filter.js';
import {
  ago, LANG_NAMES, langOf, num, t,
} from './i18n.js';
import { can, getStaff, staffWith } from './staff.js';
import {
  clearState, getState, getUser, setBanned, setKv, setState,
} from './store.js';
import {
  answer, btn, call, describeError, editMarkup, send, show, urlBtn,
} from './tg.js';
import {
  esc, localDay, nowSec, toAsciiDigits, truncate,
} from './util.js';

const T = (ctx, k, v) => t(ctx.lang, k, v);
const N = (ctx, n) => num(ctx.lang, n);
const toPanel = (ctx) => [btn(T(ctx, 'adm.btn_panel'), 'a')];
const home = (ctx) => [btn(T(ctx, 'btn.home'), 'm')];
const flag = (l) => String(LANG_NAMES[l] || '').split(' ')[0];

// ---------- which channel: the main one, or a language's own ----------
// kv cf_chat, cf_chat_title, cf_username, cf_lang (the posts' language), cf_group, cf_group_title: the main
// channel. kv cf_langs (JSON { <lang>: { off: 1 } | { chat, title, username, group, groupTitle } }): a
// language's own channel (posted in that language), or the wall closed for it.

export function wallLangs(kv) {
  try {
    const o = JSON.parse((kv && kv.cf_langs) || '{}');
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch (err) {
    return {};
  }
}

async function saveWallLangs(kv, map) {
  const v = Object.keys(map).length ? JSON.stringify(map) : null;
  await setKv('cf_langs', v);
  kv.cf_langs = v;
}

function mainWall(kv) {
  if (!kv.cf_chat) return null;
  return {
    key: '', chat: String(kv.cf_chat), title: kv.cf_chat_title || '', username: kv.cf_username || '', lang: kv.cf_lang || 'fa',
    group: kv.cf_group || null, groupTitle: kv.cf_group_title || '',
  };
}

const ownWall = (lang, o) => ({
  key: lang, chat: String(o.chat), title: o.title || '', username: o.username || '', lang, group: o.group || null, groupTitle: o.groupTitle || '',
});

/** 'own' (its own channel) · 'main' (the main channel) · 'off' (closed for it) */
export function wallMode(kv, lang) {
  const o = wallLangs(kv)[lang];
  if (o && o.off) return 'off';
  return o && o.chat ? 'own' : 'main';
}

/** The channel posts written in `lang` go to; null when the wall is closed for it or has no channel. */
export function wallFor(kv, lang) {
  const o = wallLangs(kv)[lang];
  if (o && o.off) return null;
  if (o && o.chat) return ownWall(lang, o);
  return mainWall(kv);
}

/** Every channel of the wall, each once: the main one first, then the languages' own. */
export function allWalls(kv) {
  const out = [];
  const main = mainWall(kv);
  if (main) out.push(main);
  const map = wallLangs(kv);
  for (const l of LANGS) {
    const o = map[l];
    if (o && o.chat && !out.some((w) => w.chat === String(o.chat))) out.push(ownWall(l, o));
  }
  return out;
}

const wallByChat = (kv, chatId) => allWalls(kv).find((w) => w.chat === String(chatId)) || null;

/** A channel's discussion group, saved wherever that channel is set (main and/or a language's own). */
async function saveGroup(kv, chatId, groupId, title) {
  const id = groupId ? String(groupId) : null;
  const name = String(title || '').slice(0, 64);
  if (String(kv.cf_chat || '') === String(chatId)) {
    if (String(kv.cf_group || '') !== String(id || '')) {
      await setKv('cf_group', id);
      kv.cf_group = id;
    }
    if (id && name && name !== (kv.cf_group_title || '')) {
      await setKv('cf_group_title', name);
      kv.cf_group_title = name;
    }
  }
  const map = wallLangs(kv);
  let changed = false;
  for (const o of Object.values(map)) {
    if (!o || String(o.chat) !== String(chatId)) continue;
    if (String(o.group || '') !== String(id || '')) {
      o.group = id;
      changed = true;
    }
    if (id && name && o.groupTitle !== name) {
      o.groupTitle = name;
      changed = true;
    }
  }
  if (changed) await saveWallLangs(kv, map);
}

/** May people writing in `lang` post now? (the wall is on and their language has a channel) */
export const isOpen = (kv, lang) => kv.cf_on === '1' && !!wallFor(kv, lang);
/** Is the wall switched on, with at least one channel? */
const isOn = (kv) => kv.cf_on === '1' && allWalls(kv).length > 0;

/** What the filters noticed in a text: shown to the reviewer (a comment with any of these is refused). */
export function flagsOf(text) {
  const flags = [];
  if (isOffensive(normalize(text))) flags.push('offensive');
  if (hasLink(text)) flags.push('link');
  if (hasPhone(text)) flags.push('phone');
  return flags;
}

// ---------- writing a confession ----------

export async function showHome(ctx, user, kv) {
  const open = isOpen(kv, ctx.lang);
  const kb = open ? [[btn(T(ctx, 'cf.btn_write'), 'cw')], home(ctx)] : [home(ctx)];
  return show(ctx, 'cf_home', `${T(ctx, 'cf.home')}${open ? '' : `\n\n${T(ctx, 'cf.closed')}`}`, kb);
}

async function refusal(ctx, user, kv) {
  if (!isOpen(kv, ctx.lang)) return 'cf.closed';
  if (user.restrictedUntil > nowSec()) return 'cf.restricted';
  if ((await countByAuthorSince(user.id, nowSec() - 86400, CF_PER_DAY)) >= CF_PER_DAY) return 'cf.limit';
  return null;
}

export async function startWrite(ctx, user, kv) {
  const no = await refusal(ctx, user, kv);
  if (no) return answer(ctx, T(ctx, no, { n: N(ctx, CF_PER_DAY) }), { alert: true });
  await setState(user.id, 'cf_write');
  await answer(ctx);
  return show(ctx, 'cf_write', T(ctx, 'cf.write', { max: N(ctx, CONFESSION_MAX) }), [[btn(T(ctx, 'btn.cancel'), 'cf')]]);
}

/** The confession's text arrived (state cf_write): on to the author's choices. */
export async function onText(ctx, user, message) {
  const text = typeof message.text === 'string' ? message.text.trim() : '';
  if (!text) return send(ctx, 'cf_text_only', T(ctx, 'cf.text_only'));
  if (text.length > CONFESSION_MAX) return send(ctx, 'cf_too_long', T(ctx, 'cf.too_long', { max: N(ctx, CONFESSION_MAX) }));
  const data = { b: text, c: 1, d: 0, f: flagsOf(text) };
  await setState(user.id, 'cf_options', data);
  return showOptions(ctx, user, data);
}

function optionsKeyboard(ctx, user, data) {
  const kb = [[btn(T(ctx, data.c ? 'cf.opt_comments_on' : 'cf.opt_comments_off'), 'co:c')]];
  kb.push([btn(T(ctx, user.anonOn ? (data.d ? 'cf.opt_dm_on' : 'cf.opt_dm_off') : 'cf.opt_dm_locked'), 'co:d')]);
  kb.push([btn(T(ctx, 'cf.btn_both_on'), 'co:a'), btn(T(ctx, 'cf.btn_both_off'), 'co:n')]);
  // a topic (optional): a hashtag under the post
  const topic = (k) => btn(`${data.t === k ? '✅ ' : ''}${T(ctx, `cf.topic.${k}`)}`, `ct:${k}`);
  kb.push(CF_TOPICS.slice(0, 4).map(topic), CF_TOPICS.slice(4).map(topic));
  kb.push([btn(T(ctx, 'cf.btn_submit'), 'cs')]);
  kb.push([btn(T(ctx, 'cf.btn_rewrite'), 'cw'), btn(T(ctx, 'btn.cancel'), 'cf')]);
  return kb;
}

async function showOptions(ctx, user, data, note = '') {
  const lines = [T(ctx, 'cf.options', { preview: esc(truncate(data.b, 300)) })];
  lines.push('', T(ctx, 'cf.topic_line', { topic: data.t ? T(ctx, `cf.topic.${data.t}`) : T(ctx, 'cf.topic_none') }));
  if (data.f && data.f.length) lines.push('', T(ctx, 'cf.options_flags', { flags: flagNames(ctx, data.f) }));
  return show(ctx, 'cf_options', `${note ? `${note}\n\n` : ''}${lines.join('\n')}`, optionsKeyboard(ctx, user, data), { secret: true });
}

/** "ct:<key>": the post's topic (the same again clears it). */
export async function toggleTopic(ctx, user, key) {
  const st = await getState(user.id);
  if (!st || st.state !== 'cf_options') return answer(ctx, T(ctx, 'cf.draft_gone'), { alert: true });
  if (!CF_TOPICS.includes(key)) return answer(ctx);
  const data = st.data;
  data.t = data.t === key ? null : key;
  await setState(user.id, 'cf_options', data);
  await answer(ctx);
  return showOptions(ctx, user, data);
}

/** "co:c" comments / "co:d" anonymous messages to the author / "co:a" both open / "co:n" both closed: the author's choice. */
export async function toggleOption(ctx, user, which) {
  const st = await getState(user.id);
  if (!st || st.state !== 'cf_options') return answer(ctx, T(ctx, 'cf.draft_gone'), { alert: true });
  const data = st.data;
  if (which === 'd' && !user.anonOn) return answer(ctx, T(ctx, 'cf.dm_needs_link'), { alert: true });
  if (which === 'c') data.c = data.c ? 0 : 1;
  else if (which === 'd') data.d = data.d ? 0 : 1;
  else if (which === 'a') {
    data.c = 1;
    data.d = user.anonOn ? 1 : 0; // anonymous messages need their link on
  } else if (which === 'n') {
    data.c = 0;
    data.d = 0;
  } else return answer(ctx);
  await setState(user.id, 'cf_options', data);
  await answer(ctx);
  return showOptions(ctx, user, data);
}

export async function submit(ctx, user, kv) {
  const st = await getState(user.id);
  if (!st || st.state !== 'cf_options') return answer(ctx, T(ctx, 'cf.draft_gone'), { alert: true });
  const no = await refusal(ctx, user, kv);
  if (no) return answer(ctx, T(ctx, no, { n: N(ctx, CF_PER_DAY) }), { alert: true });
  const d = st.data;
  // the smart filter marks the card for the reviewers (it decides nothing itself)
  const flags = [...(d.f || [])];
  const v = await aiCheck(ctx, String(d.b));
  if (aiFlagged(v)) flags.push(`ai_${v.category}`);
  if (aiSelfHarm(v)) flags.push('self_harm');
  const id = await createConfession({
    authorId: user.id, body: String(d.b), allowComments: !!d.c, allowDm: !!d.d && user.anonOn, flags, lang: ctx.lang,
    topic: CF_TOPICS.includes(d.t) ? d.t : null,
  });
  await clearState(user.id);
  await answer(ctx, T(ctx, 'cf.sent_short'));
  await notifyReviewers(ctx, await getConfession(id));
  return show(ctx, 'cf_sent', T(ctx, 'cf.sent', { id: N(ctx, id) }), [home(ctx)]);
}

// ---------- review (owner / admins with cf) ----------

const yes = (lang, on) => t(lang, on ? 'cf.allowed' : 'cf.not_allowed');

export function flagNames(ctx, flags) {
  return flags.map((f) => T(ctx, `cf.flag_${f}`)).join(T(ctx, 'w.sep'));
}

/** The review card: the text, the author's choices, what the filters noticed — never who wrote it. */
function reviewText(ctx, c) {
  const lines = [T(ctx, 'cf.review_head', { id: N(ctx, c.id), ago: ago(ctx.lang, c.createdAt, nowSec()) }), '', esc(c.body), ''];
  lines.push(T(ctx, 'cf.review_choices'));
  lines.push(T(ctx, 'cf.review_comments', { v: yes(ctx.lang, c.allowComments) }));
  lines.push(T(ctx, 'cf.review_dm', { v: yes(ctx.lang, c.allowDm) }));
  if (c.topic) lines.push(T(ctx, 'cf.topic_line', { topic: T(ctx, `cf.topic.${c.topic}`) }));
  lines.push(T(ctx, 'cf.review_lang', { lang: LANG_NAMES[c.lang] || c.lang })); // which channel it goes to
  if (c.flags.length) lines.push(T(ctx, 'cf.review_flags', { flags: flagNames(ctx, c.flags) }));
  if (c.status !== 'pending') lines.push('', T(ctx, `cf.status_${c.status}`));
  lines.push('', T(ctx, 'cf.review_privacy'));
  return lines.join('\n');
}

function reviewKeyboard(ctx, staff, c) {
  if (c.status !== 'pending') return [[btn(T(ctx, 'cf.btn_queue'), 'a:cf')]];
  const kb = [[btn(T(ctx, 'cf.btn_approve'), `a:cfa:${c.id}`), btn(T(ctx, 'cf.btn_reject'), `a:cfr:${c.id}`)]];
  if (can(staff, 'ban')) kb.push([btn(T(ctx, 'cf.btn_ban'), `a:cfb:${c.id}`)]);
  kb.push([btn(T(ctx, 'cf.btn_queue'), 'a:cf')]);
  return kb;
}

/** Every reviewer gets the card in their own language, with the buttons their permissions allow. */
async function notifyReviewers(ctx, c) {
  for (const id of await staffWith('cf')) {
    const reviewer = await getUser(id);
    if (!reviewer || !reviewer.started || !reviewer.active) continue;
    const rctx = { ...ctx, lang: langOf(reviewer) };
    await send(ctx, 'cf_review', reviewText(rctx, c), reviewKeyboard(rctx, await getStaff(id), c), id, { secret: true });
  }
}

export async function showQueue(ctx, staff) {
  const list = await listPending(10);
  await answer(ctx);
  const kb = list.map((c) => [btn(`#${c.id} · ${truncate(c.body.replace(/\s+/g, ' '), 40)}`, `a:cfv:${c.id}`)]);
  kb.push(toPanel(ctx));
  const n = await countPendingConfessions();
  return show(ctx, 'cf_queue', list.length ? T(ctx, 'cf.queue', { n: N(ctx, n) }) : T(ctx, 'cf.queue_empty'), kb, { secret: true });
}

export async function showForReview(ctx, staff, id) {
  const c = await getConfession(id);
  if (!c) return answer(ctx, T(ctx, 'cf.not_found'), { alert: true });
  await answer(ctx);
  return show(ctx, 'cf_review', reviewText(ctx, c), reviewKeyboard(ctx, staff, c), { secret: true });
}

/** The post's buttons. With a discussion group, Telegram shows its own comments: no button for them. */
function postKeyboard(lang, c, botUsername, wall) {
  const kb = [];
  if (c.allowComments && !(wall && wall.group)) {
    kb.push([urlBtn(t(lang, 'cf.btn_comments', { n: num(lang, c.comments) }), startLink(botUsername, `cm_${c.id}`))]);
  }
  if (c.allowDm) kb.push([urlBtn(t(lang, 'cf.btn_dm'), startLink(botUsername, `cx_${c.id}`))]);
  kb.push([urlBtn(t(lang, 'cf.btn_yours'), startLink(botUsername, 'cf'))]);
  return kb;
}

export async function approve(ctx, staff, id, kv) {
  const c = await getConfession(id);
  if (!c) return answer(ctx, T(ctx, 'cf.not_found'), { alert: true });
  if (c.status !== 'pending') return showDecided(ctx, staff, c);
  const wall = wallFor(kv, c.lang); // the channel of the writer's language, else the main one
  if (!wall) {
    const key = wallMode(kv, c.lang) === 'off' ? 'cf.closed_lang' : 'cf.no_channel';
    return answer(ctx, T(ctx, key, { lang: LANG_NAMES[c.lang] || c.lang }), { alert: true });
  }
  if (!(await decide(c.id, 'approved'))) return showDecided(ctx, staff, await getConfession(c.id));
  const bot = await botInfo(ctx, kv);
  const { lang } = wall;
  let posted;
  try {
    const tag = c.topic ? `\n\n${t(lang, `cf.tag.${c.topic}`)}` : '';
    posted = await send(ctx, 'cf_post', t(lang, 'cf.post', { id: num(lang, c.id), body: esc(c.body) }) + tag,
      postKeyboard(lang, c, bot.username, wall), Number(wall.chat), { rethrow: true, secret: true });
  } catch (err) {
    await undecide(c.id); // stays in the queue: the channel refused the post
    return answer(ctx, T(ctx, 'cf.post_failed', { err: truncate(describeError(err), 120) }), { alert: true });
  }
  await setPosted(c.id, Number(wall.chat), posted.message_id);
  await answer(ctx, T(ctx, 'cf.approved_short'));
  const author = await getUser(c.authorId);
  if (author && author.started && author.active) {
    const alang = langOf(author);
    const kb = [];
    if (wall.username) kb.push([urlBtn(t(alang, 'cf.btn_see_post'), `https://t.me/${wall.username}/${posted.message_id}`)]);
    if (c.allowComments && !wall.group) kb.push([btn(t(alang, 'cf.btn_see_comments'), `cm:${c.id}:0`)]);
    await send(ctx, 'cf_author', t(alang, 'cf.published', { id: num(alang, c.id) }), kb, author.id);
  }
  return show(ctx, 'cf_review', reviewText(ctx, await getConfession(c.id)), reviewKeyboard(ctx, staff, { status: 'approved' }), { secret: true });
}

async function showDecided(ctx, staff, c) {
  await answer(ctx, T(ctx, 'cf.decided_already'), { alert: true });
  return show(ctx, 'cf_review', reviewText(ctx, c), reviewKeyboard(ctx, staff, c), { secret: true });
}

async function tellRejected(ctx, c) {
  const author = await getUser(c.authorId);
  if (!author || !author.started || !author.active || author.banned) return;
  const alang = langOf(author);
  await send(ctx, 'cf_author', t(alang, 'cf.rejected', { id: num(alang, c.id) }), null, author.id);
}

export async function reject(ctx, staff, id) {
  const c = await getConfession(id);
  if (!c) return answer(ctx, T(ctx, 'cf.not_found'), { alert: true });
  if (!(await decide(c.id, 'rejected'))) return showDecided(ctx, staff, c);
  await answer(ctx, T(ctx, 'cf.rejected_short'));
  await tellRejected(ctx, c);
  return show(ctx, 'cf_review', reviewText(ctx, await getConfession(c.id)), reviewKeyboard(ctx, staff, { status: 'rejected' }), { secret: true });
}

/** Rejects it and bans the author — without ever showing who that is. */
export async function rejectAndBan(ctx, staff, id) {
  if (!can(staff, 'ban')) return answer(ctx, T(ctx, 'e.no_permission'), { alert: true });
  const c = await getConfession(id);
  if (!c) return answer(ctx, T(ctx, 'cf.not_found'), { alert: true });
  if (c.authorId === OWNER_ID || (!staff.owner && (await getStaff(c.authorId)))) return answer(ctx, T(ctx, 'adm.ban_staff'), { alert: true });
  await decide(c.id, 'rejected');
  if (c.authorId) await setBanned(c.authorId, true); // 0: the author deleted their data
  await answer(ctx, T(ctx, 'cf.banned_author'), { alert: true });
  return show(ctx, 'cf_review', reviewText(ctx, await getConfession(c.id)), reviewKeyboard(ctx, staff, { status: 'rejected' }), { secret: true });
}

// ---------- comments (in the bot) ----------

async function refreshPost(ctx, kv, c) {
  if (!c.channelId || !c.channelMsg) return;
  const bot = await botInfo(ctx, kv);
  const wall = wallByChat(kv, c.channelId) || { lang: kv.cf_lang || 'fa', group: null }; // a channel since removed keeps its post
  await editMarkup(ctx, 'cf_post_kb', c.channelId, c.channelMsg, postKeyboard(wall.lang, c, bot.username, wall));
}

/** A posted confession with its comments, a page at a time (as many as fit in one message). */
export async function showComments(ctx, user, id, offset = 0, note = '') {
  const c = await getConfession(id);
  if (!c || c.status !== 'approved') return show(ctx, 'cf_comments', T(ctx, 'cf.not_found'), [home(ctx)]);
  const head = T(ctx, 'cf.comments_head', { id: N(ctx, c.id), body: esc(truncate(c.body, 1200)) });
  if (!c.allowComments) return show(ctx, 'cf_comments', `${head}\n\n${T(ctx, 'cf.comments_off')}`, [home(ctx)], { secret: true });
  const start = Math.max(0, Number(offset) || 0);
  const rows = await listComments(c.id, start, CF_COMMENTS_PAGE);
  const now = nowSec();
  let text = `${note ? `${note}\n\n` : ''}${head}\n\n${T(ctx, 'cf.comments_title', { n: N(ctx, c.comments) })}`;
  const shown = [];
  for (const r of rows) {
    const line = `\n\n${N(ctx, start + shown.length + 1)}. ${esc(truncate(r.body, 350))}\n<i>— ${ago(ctx.lang, r.createdAt, now)}</i>`;
    if (text.length + line.length > 3700) break;
    text += line;
    shown.push(r);
  }
  if (!shown.length) text += `\n\n${T(ctx, start ? 'cf.comments_end' : 'cf.comments_none')}`;
  const kb = [[btn(T(ctx, 'cf.btn_comment'), `cc:${c.id}`)]];
  const reports = shown.map((r, i) => btn(`🚩${N(ctx, start + i + 1)}`, `cr:${r.id}`));
  for (let i = 0; i < reports.length; i += 5) kb.push(reports.slice(i, i + 5));
  const pager = [];
  if (start > 0) pager.push(btn(T(ctx, 'btn.prev'), `cm:${c.id}:${Math.max(0, start - CF_COMMENTS_PAGE)}`));
  if (shown.length && start + shown.length < c.comments) pager.push(btn(T(ctx, 'btn.next'), `cm:${c.id}:${start + shown.length}`));
  if (pager.length) kb.push(pager);
  kb.push(home(ctx));
  return show(ctx, 'cf_comments', text, kb, { secret: true, meta: { id: c.id, shown: shown.map((r) => r.id) } });
}

export async function startComment(ctx, user, id) {
  const c = await getConfession(id);
  if (!c || c.status !== 'approved' || !c.allowComments) return answer(ctx, T(ctx, 'cf.comments_off_short'), { alert: true });
  if (user.restrictedUntil > nowSec()) return answer(ctx, T(ctx, 'cf.restricted'), { alert: true });
  const wait = (await lastCommentAt(user.id)) + CF_COMMENT_GAP_SEC - nowSec();
  if (wait > 0) return answer(ctx, T(ctx, 'cf.comment_wait', { n: N(ctx, wait) }), { alert: true });
  await setState(user.id, 'cf_comment', { id: c.id });
  await answer(ctx);
  ctx.messageId = null;
  return send(ctx, 'cf_comment_ask', T(ctx, 'cf.comment_ask', { id: N(ctx, c.id), max: N(ctx, CF_COMMENT_MAX) }), [[btn(T(ctx, 'btn.cancel'), `cm:${c.id}:0`)]]);
}

/** A comment arrived (state cf_comment). Comments are public, so the filters refuse instead of hiding. */
export async function onComment(ctx, user, kv, message, st) {
  const c = await getConfession(st.data.id);
  if (!c || c.status !== 'approved' || !c.allowComments) {
    await clearState(user.id);
    return send(ctx, 'cf_comment_closed', T(ctx, 'cf.comments_off_short'), [home(ctx)]);
  }
  const text = typeof message.text === 'string' ? message.text.trim() : '';
  if (!text) return send(ctx, 'cf_text_only', T(ctx, 'cf.text_only'));
  if (text.length > CF_COMMENT_MAX) return send(ctx, 'cf_too_long', T(ctx, 'cf.too_long', { max: N(ctx, CF_COMMENT_MAX) }));
  const flags = flagsOf(text);
  if (!flags.length && aiFlagged(await aiCheck(ctx, text))) flags.push('ai'); // comments are public
  if (flags.length) return send(ctx, 'cf_comment_refused', T(ctx, 'cf.comment_refused', { why: flagNames(ctx, flags) }));
  const count = await addComment(c.id, user.id, text);
  await clearState(user.id);
  await refreshPost(ctx, kv, { ...c, comments: count });
  if (c.authorId !== user.id) {
    const author = await getUser(c.authorId);
    if (author && author.started && author.active && !author.banned) {
      const alang = langOf(author);
      await send(ctx, 'cf_new_comment', t(alang, 'cf.new_comment', { id: num(alang, c.id) }),
        [[btn(t(alang, 'cf.btn_see_comments'), `cm:${c.id}:0`)]], author.id, { silent: true });
    }
  }
  return showComments(ctx, user, c.id, Math.max(0, count - CF_COMMENTS_PAGE), T(ctx, 'cf.comment_saved'));
}

export async function reportComment(ctx, user, cid) {
  const cm = await getComment(cid);
  if (!cm || cm.hidden) return answer(ctx, T(ctx, 'cf.comment_gone'), { alert: true });
  if (await firstReport(cm.id)) {
    for (const id of await staffWith('cf')) {
      const reviewer = await getUser(id);
      if (!reviewer || !reviewer.started || !reviewer.active) continue;
      const rlang = langOf(reviewer);
      await send(ctx, 'cf_comment_report', t(rlang, 'cf.comment_report', { id: num(rlang, cm.confessionId), body: esc(cm.body) }),
        [[btn(t(rlang, 'cf.btn_hide_comment'), `a:cfh:${cm.id}`)]], id, { secret: true });
    }
  }
  return answer(ctx, T(ctx, 'cf.comment_reported'), { alert: true });
}

export async function hideComment(ctx, staff, cid, kv) {
  const r = await hideCommentRow(cid);
  if (!r) return answer(ctx, T(ctx, 'cf.comment_gone'), { alert: true });
  const c = await getConfession(r.confessionId);
  if (c && kv) await refreshPost(ctx, kv, { ...c, comments: r.count });
  return answer(ctx, T(ctx, 'cf.comment_hidden'), { alert: true });
}

// ---------- an anonymous message to the author ----------

/**
 * cx_<id>: write to the author anonymously — through their inbox, without seeing their profile. The
 * target is remembered first (state anon_send), so it survives the language and join screens; returns
 * false after telling the user why it can't be done.
 */
export async function prepareDm(ctx, user, id) {
  const c = await getConfession(id);
  const author = c && c.status === 'approved' && c.allowDm ? await getUser(c.authorId) : null;
  if (!author || !author.anonOn || author.banned) {
    await send(ctx, 'cf_dm_closed', T(ctx, 'cf.dm_closed'), [home(ctx)]);
    return false;
  }
  if (author.id === user.id) {
    await send(ctx, 'cf_dm_self', T(ctx, 'cf.dm_self'), [home(ctx)]);
    return false;
  }
  if (await refuses(author.id, user.id)) {
    await send(ctx, 'anon_refused', T(ctx, 'a.refused'), [home(ctx)]);
    return false;
  }
  const alang = langOf(author);
  await setState(user.id, 'anon_send', {
    to: author.id, code: null, cat: 'c', q: t(alang, 'cf.dm_q', { id: num(alang, c.id) }), via: 'cf', cf: c.id,
  });
  return true;
}

/** "✍️ another message" after one was sent to the author. */
export async function openDm(ctx, user, id) {
  await answer(ctx);
  if (await prepareDm(ctx, user, id)) return showDmCard(ctx, Number(id));
  return null;
}

export async function showDmCard(ctx, id) {
  ctx.messageId = null;
  return send(ctx, 'cf_dm_card', T(ctx, 'cf.dm_card', { id: N(ctx, id) }), [[btn(T(ctx, 'btn.cancel'), 'm')]]);
}

// ---------- settings (the owner) ----------

const canDelete = (m) => !!m && (m.status === 'creator' || (m.status === 'administrator' && m.can_delete_messages !== false));

/**
 * A wall channel's discussion group (getChat → linked_chat_id), kept with the channel's settings for
 * the post buttons, and whether the bot may delete messages there (to close a post's comments). null
 * without one.
 */
async function discussionGroup(ctx, kv, wall, bot) {
  if (!wall) return null;
  let groupId;
  try {
    groupId = (await call(ctx, 'getChat', { chat_id: Number(wall.chat) }, 'cf_get_channel')).linked_chat_id || null;
  } catch (err) {
    return wall.group ? { id: Number(wall.group), title: wall.groupTitle || '', ok: false } : null;
  }
  if (String(groupId || '') !== String(wall.group || '')) await saveGroup(kv, wall.chat, groupId, '');
  if (!groupId) return null;
  let title = wall.groupTitle || '';
  let ok = false;
  try {
    title = (await call(ctx, 'getChat', { chat_id: groupId }, 'cf_get_group')).title || title;
    ok = canDelete(await call(ctx, 'getChatMember', { chat_id: groupId, user_id: bot.id }, 'admin_check'));
  } catch (err) {
    ok = false;
  }
  if (title !== (wall.groupTitle || '')) await saveGroup(kv, wall.chat, groupId, title);
  return { id: groupId, title, ok };
}

const groupLine = (ctx, g) => (g
  ? T(ctx, g.ok ? 'cf.group_ok' : 'cf.group_bad', { name: esc(g.title || String(g.id)) })
  : T(ctx, 'cf.group_none'));

/**
 * Telegram copies every post of a channel into its discussion group (is_automatic_forward), and the
 * comments are replies to that copy. For a wall post whose author closed comments the copy is deleted,
 * which closes its comments. Matched by the post's message id — or, when the copy arrives before the
 * post was recorded, by its "🧱 … #id" header (the post is approved before it is sent).
 */
export async function onAutoForward(ctx, kv, message) {
  if (!message.is_automatic_forward) return;
  const origin = message.forward_origin || {};
  const from = (origin.type === 'channel' && origin.chat) || message.forward_from_chat || message.sender_chat || null;
  const wall = from ? wallByChat(kv, from.id) : null;
  if (!wall) return;
  if (String(message.chat.id) !== String(wall.group || '')) { // the group was linked after the settings page was seen
    await saveGroup(kv, wall.chat, message.chat.id, message.chat.title || '');
  }
  const postId = Number(origin.message_id || message.forward_from_message_id || 0);
  let c = postId ? await getConfessionByPost(Number(wall.chat), postId) : null;
  if (!c) { // "🧱 Anonymous Wall #12", "🧱 Mur anonyme n°12", "🧱 Анонімна стіна №12"…: the first number
    const head = /^🧱[^\n\d]*(\d+)/.exec(toAsciiDigits(String(message.text || message.caption || '')));
    const byText = head ? await getConfession(Number(head[1])) : null;
    if (byText && byText.status === 'approved' && (!byText.channelMsg || byText.channelMsg === postId)) c = byText;
  }
  if (!c || c.allowComments) return;
  try {
    await call(ctx, 'deleteMessage', { chat_id: message.chat.id, message_id: message.message_id }, 'cf_close_comments');
  } catch (err) {
    console.warn(`closing the comments of wall post #${c.id} failed: ${describeError(err)}`);
  }
}

const WALL_MARK = { main: '↪️', own: '📍', off: '⛔' };

export async function showSettings(ctx, kv, note = '') {
  await answer(ctx);
  const main = mainWall(kv);
  const name = main ? esc(main.title || main.chat) : T(ctx, 'cf.no_channel_set');
  const group = main ? await discussionGroup(ctx, kv, main, await botInfo(ctx, kv)) : null;
  const text = T(ctx, 'cf.settings', {
    group: groupLine(ctx, group),
    channel: name,
    status: T(ctx, isOn(kv) ? 'common.on' : 'common.off'),
    pending: N(ctx, await countPendingConfessions()),
    published: N(ctx, await countPublished()),
  });
  const changed = LANGS.filter((l) => wallMode(kv, l) !== 'main');
  const langsLine = changed.length
    ? `\n\n${T(ctx, 'cf.langs_line', { list: changed.map((l) => `${flag(l)} ${WALL_MARK[wallMode(kv, l)]}`).join(' · ') })}`
    : '';
  const kb = [[btn(T(ctx, 'cf.btn_set_channel'), 'a:cfsc')], [btn(T(ctx, 'cf.btn_langs'), 'a:cfl')]];
  if (allWalls(kv).length) {
    kb.push([btn(T(ctx, isOn(kv) ? 'cf.btn_turn_off' : 'cf.btn_turn_on'), 'a:cfst')]);
    kb.push([btn(T(ctx, kv.cf_top === '1' ? 'cf.btn_top_on' : 'cf.btn_top_off'), 'a:cfsw')]);
  }
  if (main) kb.push([btn(T(ctx, 'cf.btn_remove_channel'), 'a:cfsx')]);
  kb.push(toPanel(ctx));
  return show(ctx, 'cf_settings', `${note ? `${note}\n\n` : ''}${text}${langsLine}`, kb);
}

/** "a:cfl": where each language's posts go — ↪️ the main channel · 📍 its own · ⛔ closed. */
export async function showLangWalls(ctx, kv) {
  await answer(ctx);
  const kb = [];
  for (let i = 0; i < LANGS.length; i += 2) {
    kb.push(LANGS.slice(i, i + 2).map((l) => btn(`${WALL_MARK[wallMode(kv, l)]} ${LANG_NAMES[l]}`, `a:cflv:${l}`)));
  }
  kb.push([btn(T(ctx, 'btn.back'), 'a:cfs')]);
  return show(ctx, 'cf_langs', T(ctx, 'cf.langs_title'), kb);
}

/** "a:cflv:<lang>": one language's wall, and how to change it. */
export async function showLangWall(ctx, kv, lang, note = '') {
  if (!LANGS.includes(lang)) return answer(ctx);
  await answer(ctx);
  const mode = wallMode(kv, lang);
  const own = wallLangs(kv)[lang];
  const main = mainWall(kv);
  let where;
  if (mode === 'own') where = `📍 ${esc(own.title || own.chat)}`;
  else if (mode === 'off') where = `⛔ ${T(ctx, 'cf.l_off')}`;
  else where = `↪️ ${T(ctx, 'cf.l_main')} (${main ? esc(main.title || main.chat) : T(ctx, 'cf.no_channel_set')})`;
  const kb = [
    [btn(T(ctx, 'cf.btn_l_channel'), `a:cflc:${lang}`)],
    [btn(T(ctx, 'cf.btn_l_main'), `a:cfld:${lang}`), btn(T(ctx, 'cf.btn_l_off'), `a:cflo:${lang}`)],
    [btn(T(ctx, 'btn.back'), 'a:cfl')],
  ];
  return show(ctx, 'cf_lang', `${note ? `${note}\n\n` : ''}${T(ctx, 'cf.lang_panel', { lang: LANG_NAMES[lang], where })}`, kb);
}

/** "a:cfld:<lang>" back to the main channel · "a:cflo:<lang>" closed for that language. */
export async function setLangWall(ctx, kv, lang, mode) {
  if (!LANGS.includes(lang)) return answer(ctx);
  const map = wallLangs(kv);
  if (mode === 'off') map[lang] = { off: 1 };
  else delete map[lang];
  await saveWallLangs(kv, map);
  return showLangWall(ctx, kv, lang, T(ctx, 'cf.saved'));
}

/** "a:cfsc" the main channel · "a:cflc:<lang>" a language's own channel. */
export async function askChannel(ctx, user, lang = null) {
  if (lang && !LANGS.includes(lang)) return answer(ctx);
  await setState(user.id, 'cf_chat', lang ? { lang } : null);
  await answer(ctx);
  return show(ctx, 'cf_channel_ask', T(ctx, 'cf.channel_ask'), [[btn(T(ctx, 'btn.cancel'), lang ? `a:cflv:${lang}` : 'a:cfs')]]);
}

/**
 * A post forwarded from the channel, @name or its numeric id; the bot must post and edit there.
 * With `data.lang` it becomes that language's own channel, else the main one.
 */
export async function onChannelInput(ctx, user, kv, message, data = null) {
  const origin = message.forward_origin || {};
  const fromForward = (origin.type === 'channel' && origin.chat) || message.forward_from_chat || null;
  const text = toAsciiDigits(String(message.text || '').trim());
  const m = /^(?:https?:\/\/)?(?:t\.me\/|telegram\.me\/)?@?([A-Za-z][A-Za-z0-9_]{3,31})$/.exec(text);
  const ref = fromForward ? fromForward.id : /^-100\d{5,}$/.test(text) ? Number(text) : m ? `@${m[1]}` : null;
  if (!ref) return send(ctx, 'cf_channel_invalid', T(ctx, 'cf.channel_invalid'));
  let chat;
  try {
    chat = await call(ctx, 'getChat', { chat_id: ref }, 'admin_get_chat');
  } catch (err) {
    return send(ctx, 'cf_channel_invalid', T(ctx, 'cf.channel_invalid'));
  }
  if (chat.type !== 'channel') return send(ctx, 'cf_channel_invalid', T(ctx, 'cf.channel_invalid'));
  const bot = await botInfo(ctx, kv);
  let ok = false;
  try {
    const member = await call(ctx, 'getChatMember', { chat_id: chat.id, user_id: bot.id }, 'admin_check');
    ok = member.status === 'creator' || (member.status === 'administrator' && member.can_post_messages !== false && member.can_edit_messages !== false);
  } catch (err) {
    console.warn(`confession channel check failed: ${describeError(err)}`);
  }
  const name = esc(chat.title || String(chat.id));
  if (!ok) return send(ctx, 'cf_channel_not_admin', T(ctx, 'cf.channel_not_admin', { name }));
  const lang = data && LANGS.includes(data.lang) ? data.lang : null;
  if (lang) {
    const first = !allWalls(kv).length;
    const known = wallByChat(kv, chat.id); // the same channel set for another language, or as the main one
    const map = wallLangs(kv);
    map[lang] = { chat: String(chat.id), title: String(chat.title || '').slice(0, 64), username: chat.username || '' };
    if (known && known.group) Object.assign(map[lang], { group: known.group, groupTitle: known.groupTitle });
    await saveWallLangs(kv, map);
    if (first) { // the wall's first channel opens it, as the main one does
      await setKv('cf_on', '1');
      kv.cf_on = '1';
    }
    await clearState(user.id);
    ctx.messageId = null;
    return showLangWall(ctx, kv, lang, T(ctx, 'cf.lang_saved', { name, lang: LANG_NAMES[lang] }));
  }
  await setKv('cf_chat', String(chat.id));
  await setKv('cf_chat_title', String(chat.title || '').slice(0, 64));
  await setKv('cf_username', chat.username || '');
  await setKv('cf_lang', ctx.lang);
  await setKv('cf_on', '1');
  Object.assign(kv, {
    cf_chat: String(chat.id), cf_chat_title: chat.title || '', cf_username: chat.username || '', cf_lang: ctx.lang, cf_on: '1',
  });
  await clearState(user.id);
  ctx.messageId = null;
  return showSettings(ctx, kv, T(ctx, 'cf.channel_saved', { name }));
}

export async function toggleOn(ctx, kv) {
  if (!allWalls(kv).length) return answer(ctx, T(ctx, 'cf.no_channel'), { alert: true });
  const on = !isOn(kv);
  await setKv('cf_on', on ? '1' : '0');
  kv.cf_on = on ? '1' : '0';
  return showSettings(ctx, kv, T(ctx, on ? 'cf.turned_on' : 'cf.turned_off'));
}

/** Removes the main channel; languages with their own channel keep them (and the wall stays on for them). */
export async function removeChannel(ctx, kv) {
  for (const k of ['cf_chat', 'cf_chat_title', 'cf_username', 'cf_group', 'cf_group_title']) {
    await setKv(k, null);
    kv[k] = null;
  }
  if (!allWalls(kv).length) {
    await setKv('cf_on', '0');
    kv.cf_on = '0';
  }
  return showSettings(ctx, kv, T(ctx, 'cf.channel_removed'));
}

/** Lines for the 🩺 page: can the bot post in each wall channel, and close comments in its group? */
export async function confessionChannelStatus(ctx, kv, bot) {
  const walls = allWalls(kv);
  if (!walls.length) return T(ctx, 'hl.cf_none');
  const out = [];
  for (const w of walls) {
    const name = `${esc(w.title || w.chat)}${w.key ? ` · ${LANG_NAMES[w.key]}` : ''}`;
    let ok = false;
    try {
      const m = await call(ctx, 'getChatMember', { chat_id: Number(w.chat), user_id: bot.id }, 'admin_check');
      ok = m.status === 'creator' || (m.status === 'administrator' && m.can_post_messages !== false);
    } catch (err) {
      ok = false;
    }
    out.push(T(ctx, ok ? 'hl.cf_ok' : 'hl.cf_bad', { name }) + (isOn(kv) ? '' : ` ${T(ctx, 'hl.cf_off')}`));
    out.push(groupLine(ctx, await discussionGroup(ctx, kv, w, bot)));
  }
  return out.join('\n');
}

// ---------- reactions, discussion-group comments, the week's top ----------

/** message_reaction_count for a post of a wall channel: its reaction total, for the week's top. */
export async function onReactionCount(ctx, kv, upd) {
  const wall = upd && upd.chat ? wallByChat(kv, upd.chat.id) : null;
  if (!wall) return;
  const total = (upd.reactions || []).reduce((s, r) => s + (Number(r.total_count) || 0), 0);
  await setReactions(Number(wall.chat), upd.message_id, total);
}

/** A reply to a wall post's copy in its discussion group: one more comment for the week's top. */
export async function onGroupComment(ctx, kv, message) {
  const copy = message.reply_to_message;
  if (!copy || !copy.is_automatic_forward) return;
  const origin = copy.forward_origin || {};
  const from = (origin.type === 'channel' && origin.chat) || copy.forward_from_chat || copy.sender_chat || null;
  const wall = from ? wallByChat(kv, from.id) : null;
  if (!wall) return;
  const postId = Number(origin.message_id || copy.forward_from_message_id || 0);
  if (postId) await bumpGroupComments(Number(wall.chat), postId);
}

/** A link to post `msg` of a wall channel: public by username, private by its id (members only). */
function postLink(wall, msg) {
  if (wall.username) return `https://t.me/${wall.username}/${msg}`;
  return `https://t.me/c/${String(wall.chat).replace(/^-100/, '')}/${msg}`;
}

/**
 * "🔥 The week's top", once a week in every wall channel (lib/weekly.js calls this after claiming the
 * week): the CF_TOP_N posts of that channel in the past seven days with the most reactions and comments.
 */
export async function postWeeklyTop(ctx, kv) {
  try {
    const walls = allWalls(kv);
    if (!walls.length || kv.cf_top !== '1' || !isOn(kv)) return false;
    const week = String(localDay());
    if (kv.cf_top_week === week) return false;
    await setKv('cf_top_week', week);
    kv.cf_top_week = week;
    const bot = await botInfo(ctx, kv);
    let posted = false;
    for (const wall of walls) {
      try {
        const top = await topSince(Number(wall.chat), nowSec() - 7 * 86400, CF_TOP_N);
        if (!top.length) continue;
        const { lang } = wall;
        const lines = [t(lang, 'cf.top_head'), ''];
        top.forEach((c, i) => {
          const n = c.reactions + c.gComments + c.comments;
          lines.push(t(lang, 'cf.top_line', {
            i: num(lang, i + 1),
            link: `<a href="${postLink(wall, c.channelMsg)}">#${num(lang, c.id)}</a>`,
            preview: esc(truncate(c.body.replace(/\s+/g, ' '), 60)),
            n: num(lang, n),
          }));
        });
        await send(ctx, 'cf_top', lines.join('\n'), [[urlBtn(t(lang, 'cf.btn_yours'), startLink(bot.username, 'cf'))]], Number(wall.chat), { rethrow: true });
        posted = true;
      } catch (err) {
        console.warn(`the wall's weekly top in ${wall.chat} failed: ${describeError(err)}`);
      }
    }
    return posted;
  } catch (err) {
    console.warn(`the wall's weekly top failed: ${describeError(err)}`);
    return false;
  }
}

/** /admin → 🧱 → "🔥 the week's top" on or off. */
export async function toggleTop(ctx, kv) {
  const on = kv.cf_top !== '1';
  await setKv('cf_top', on ? '1' : '0');
  kv.cf_top = on ? '1' : '0';
  return showSettings(ctx, kv);
}
