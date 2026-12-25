// Everything that happens inside a group: being added, the admins' panel, commands, buttons and replies.
// The core runs none of its checks in groups, so every entry asks the mother bot first, admin rights are asked
// from Telegram at that moment, and forced join is asked only of the admin who lights the lamp.
import * as mother from './core/mother.js';
import { kvClaim, kvGet } from './core/store.js';
import { dir, LANG_NAMES, LANGS, pickLang } from './core/i18n.js';
import { checkJoin } from './core/join.js';
import { charLength, normalize, num, parseCommand } from './core/text.js';
import { byChat, db, deactivate, gedit, getGroup, gsend, msgAt, n, nowSec, parse, rowG, sql, t, tryCall, vote, votes } from './base.js';
import { DAY, ITEM_MAX, MIN, OFFSETS } from './config.js';
import { inTrouble, problem } from './filter.js';
import * as items from './items.js';
import * as q from './queue.js';
import { role } from './role.js';
import * as story from './story.js';
import { getT, guestOf, parseVkey, vkeyOf } from './travelers.js';
import * as visit from './visit.js';
import { voice } from './voices.js';

const btn = (text, data) => ({ text, callback_data: data });

export async function ensure(chatId, languageCode, threadId = null) {
  const lang = pickLang(null, languageCode);
  await db.run(sql`INSERT OR IGNORE INTO tv_groups (chat_id, thread_id, lang, offset_min, created_at) VALUES (${chatId}, ${threadId}, ${lang}, ${OFFSETS[lang]}, ${nowSec()})`);
  return byChat(chatId);
}

/** Is this person an admin of the group, this moment? */
export async function isAdmin(c, g, userId) {
  const list = await tryCall(c, 'getChatAdministrators', { chat_id: g.chatId });
  return Array.isArray(list) && list.some((m) => m.user && n(m.user.id) === n(userId));
}

// ---------- the bot's own membership ----------

export async function member(c, u) {
  const status = u.new_chat_member && u.new_chat_member.status;
  const inside = ['member', 'administrator', 'restricted'].includes(status) && !(status === 'restricted' && u.new_chat_member.is_member === false);
  if (!inside) {
    const g = await byChat(u.chat.id);
    if (!g) return;
    await deactivate(g.gid);
    const T = await guestOf(g.gid);
    if (T) await visit.leave(c, T, 'gone');
    return;
  }
  const g = await ensure(u.chat.id, u.from && u.from.language_code);
  if (!g.active) await db.run(sql`UPDATE tv_groups SET active = 1 WHERE gid = ${g.gid}`);
  const was = u.old_chat_member && u.old_chat_member.status;
  if (was && was !== 'left' && was !== 'kicked') return; // only its rights changed
  const r = await role(c);
  if (!r.main) {
    await standby(c, g, r);
    return;
  }
  await gsend(c, g, 'hello', t(g.lang, 'hello'), langButtons(g.lang), { loud: true });
}

const standby = (c, g, r) => gsend(c, g, 'standby', t(g.lang, 'standby', { bot: r.username ? `@${r.username}` : '…' }), r.username ? [[{ text: t(g.lang, 'btn_add'), url: `https://t.me/${r.username}?startgroup=lamp` }]] : null);

function langButtons(current) {
  const kb = [];
  for (let i = 0; i < LANGS.length; i += 3) kb.push(LANGS.slice(i, i + 3).map((l) => btn(`${l === current ? '✅ ' : ''}${LANG_NAMES[l]}`, `g:l:${l}`)));
  return kb;
}

// ---------- the admins' panel ----------

async function panel(g) {
  const { lang } = g;
  const T = await guestOf(g.gid);
  const e = T ? null : await q.estimate(g);
  const state = T ? 'lamp_guest' : g.lamp === 'called' ? 'lamp_called' : g.lamp === 'on' ? 'lamp_on' : 'lamp_off';
  const text = t(lang, 'panel', {
    name: voice(lang).name, lang: LANG_NAMES[lang], lamp: t(lang, state).replace(/^\u200F/, ''), eta: e ? q.etaText(lang, e).replace(/^\u200F/, '') : '—',
    time: num(lang, q.clockText(nowSec(), g.offsetMin)), cards: t(lang, g.cards ? 'on' : 'off').replace(/^\u200F/, ''),
  });
  return {
    text,
    kb: [
      [btn(t(lang, g.lamp === 'off' ? 'btn_lamp_on' : 'btn_lamp_off'), g.lamp === 'off' ? 'g:lamp' : 'g:off')],
      [btn(t(lang, 'btn_lang_group'), 'g:lang'), btn(t(lang, 'btn_cards'), 'g:card')],
      [btn('🕘 −3', 'g:t:-180'), btn('−½', 'g:t:-30'), btn('+½', 'g:t:30'), btn('+3 🕘', 'g:t:180')],
      [btn(t(lang, 'btn_wipe'), 'g:wipe')],
    ],
  };
}

/** After the admin joined the channels in the private chat: the group they came from, or null. */
export async function pendingLamp(c, userId) {
  const g = rowG(await db.get(sql`SELECT * FROM tv_groups WHERE pending_by = ${userId} AND pending_at > ${nowSec() - DAY} ORDER BY pending_at DESC LIMIT 1`));
  if (!g || !g.active) return null;
  await db.run(sql`UPDATE tv_groups SET pending_by = NULL WHERE gid = ${g.gid}`);
  if (!(await role(c)).main || !(await isAdmin(c, g, userId))) return null;
  const r = await q.light(c, g);
  if (r === 'lit') {
    const p = await panel(await getGroup(g.gid));
    await gsend(c, g, 'panel', p.text, p.kb);
  }
  return r;
}

async function onPanel(c, g, args, query) {
  const { lang } = g;
  const messageId = query.message.message_id;
  const [what, value] = args;
  if (what) {
    if (!(await isAdmin(c, g, c.userId))) return c.answer(t(lang, 'only_admin'), true);
  }
  const show = async () => {
    const p = await panel(await getGroup(g.gid));
    return gedit(c, g, messageId, 'panel', p.text, p.kb);
  };
  if (what === 'lamp') {
    const join = await checkJoin(c, c.userId);
    if (!join.ok) {
      await db.run(sql`UPDATE tv_groups SET pending_by = ${c.userId}, pending_at = ${nowSec()} WHERE gid = ${g.gid}`);
      const me = parse(await kvGet('me'), {});
      c.answered = true;
      const ok = await tryCall(c, 'answerCallbackQuery', { callback_query_id: c.callbackId, url: `https://t.me/${me.u}?start=lamp` });
      if (!ok) c.answered = false;
      return null;
    }
    const topic = query.message.is_topic_message ? n(query.message.message_thread_id) : null;
    await db.run(sql`UPDATE tv_groups SET thread_id = ${topic} WHERE gid = ${g.gid}`);
    const r = await q.light(c, { ...g, threadId: topic });
    await c.answer(t(lang, r === 'few' ? 'few_members' : 'lamp_lit'), r === 'few');
    return show();
  }
  if (what === 'off') await q.putOut(g.gid);
  else if (what === 'lang') {
    await c.answer();
    return gedit(c, g, messageId, 'hello', t(lang, 'hello'), langButtons(lang));
  } else if (what === 'l') {
    if (!LANGS.includes(value)) return c.answer();
    if (value !== lang) {
      // Not while the traveler is here or the group was told it is next: one statement, so a move can't slip between.
      const r = await db.run(sql`UPDATE tv_groups SET lang = ${value}, offset_min = CASE WHEN offset_min = ${OFFSETS[lang]} THEN ${OFFSETS[value]} ELSE offset_min END,
        queued_at = ${nowSec()}, held = 0, last_trip = 0, visits = 0, last_visit_at = 0
        WHERE gid = ${g.gid} AND lamp IN ('off', 'on') AND NOT EXISTS (SELECT 1 FROM tv_travelers WHERE gid = ${g.gid})`);
      if (!r.rowsAffected) return c.answer(t(lang, 'lang_busy'), true);
    }
  } else if (what === 't') {
    const d = [-180, -30, 30, 180].includes(Number(value)) ? Number(value) : 0;
    const next = g.offsetMin + d;
    await db.run(sql`UPDATE tv_groups SET offset_min = ${next > 14 * 60 ? next - 1440 : next < -12 * 60 ? next + 1440 : next} WHERE gid = ${g.gid}`);
  } else if (what === 'card') await db.run(sql`UPDATE tv_groups SET cards = 1 - cards WHERE gid = ${g.gid}`);
  else if (what === 'cardoff') {
    await db.run(sql`UPDATE tv_groups SET cards = 0 WHERE gid = ${g.gid}`);
    return c.answer(t(lang, 'cards_off_ok'));
  } else if (what === 'wipe') {
    await c.answer();
    return gedit(c, g, messageId, 'wipe_ask', t(lang, 'wipe_ask'), [[btn(t(lang, 'btn_wipe_yes'), 'g:wipe2')], [btn(t(lang, 'btn_no'), 'g:home')]]);
  } else if (what === 'wipe2') {
    await c.answer();
    await db.run(sql`UPDATE tv_groups SET lamp = 'wipe' WHERE gid = ${g.gid}`);
    await gedit(c, g, messageId, 'wiped', t(lang, 'wiped'));
    return wipe(c, g.gid);
  }
  await c.answer();
  return show();
}

/** Deletes everything about a group. Safe to run again after a cut: lamp 'wipe' stays until the last step. */
export async function wipe(c, gid) {
  const T = await guestOf(gid);
  if (T) await visit.leave(c, T, 'gone');
  const own = await db.all(sql`SELECT * FROM tv_items WHERE gid = ${gid} LIMIT 25`);
  for (const r of own) await items.erase(c, items.rowI(r));
  if (own.length === 25) return; // the rest with the next update: Telegram limits edits
  // Other groups' keepsakes stay "given"; only this shelf goes.
  await db.run(sql`DELETE FROM tv_shelf WHERE gid = ${gid}`);
  await db.run(sql`DELETE FROM tv_cards WHERE gid = ${gid}`);
  await db.run(sql`DELETE FROM tv_answers WHERE gid = ${gid}`);
  await db.run(sql`DELETE FROM tv_visits WHERE gid = ${gid}`);
  await db.run(sql`DELETE FROM tv_msgs WHERE gid = ${gid}`);
  await db.run(sql`DELETE FROM tv_notes WHERE gid = ${gid}`);
  await db.run(sql`DELETE FROM tv_solves WHERE gid = ${gid}`);
  await db.run(sql`DELETE FROM tv_groups WHERE gid = ${gid}`);
}
export async function wipeNext(c) {
  const r = await db.get(sql`SELECT gid FROM tv_groups WHERE lamp = 'wipe' LIMIT 1`);
  if (r) await wipe(c, n(r.gid));
}

// ---------- commands ----------

const reply = (c, g, msg, view, text, kb) => gsend(c, g, view, text, kb, { replyTo: msg.message_id });

async function traveler(c, g, msg) {
  const { lang } = g;
  const v = voice(lang);
  const T = await getT(lang);
  const here = T && T.gid === g.gid;
  if (here && T.state === 'knock') {
    const vkey = vkeyOf(T);
    return reply(c, g, msg, 'at_door', t(lang, 'at_door', { name: v.name }), visit.openButton(lang, vkey, await votes(`${vkey}:open`)));
  }
  if (here) return reply(c, g, msg, 'here', t(lang, 'here', { name: v.name }));
  const mood = v.moods[(T ? T.trip : 0) % v.moods.length];
  const e = await q.estimate(g);
  const where = t(lang, T && T.state !== 'road' ? 'away_guest' : 'away_road', { name: v.name });
  const eta = e ? t(lang, 'eta', { eta: q.etaText(lang, e) }) : t(lang, 'eta_dark');
  return reply(c, g, msg, 'traveler', `🎒 ${where}\n${dir(lang, mood)}\n\n${eta}`);
}

async function shelf(c, g, msg) {
  const { lang } = g;
  const lines = [];
  for (const r of await items.shelfRows(g.gid)) {
    if (r.road !== null && r.road !== undefined) lines.push(`🌫 ${String(voice(lang).roadgift[n(r.road)] || '').split('¦')[0].trim()}`);
    else if (r.text && r.status === 'shelf') lines.push(`🎒 ${items.quote(lang, r.text)} · ${num(lang, n(r.homes))} 🏠`);
  }
  return reply(c, g, msg, 'shelf', dir(lang, `🪟 <b>${t(lang, 'shelf_title')}</b>\n\n${lines.join('\n') || t(lang, 'shelf_empty')}`));
}

export async function diaryText(lang) {
  const T = (await getT(lang)) || { opens: 0 };
  const d = await items.diary(lang);
  const s = await story.season();
  let text = t(lang, 'diary', { name: voice(lang).name, open: num(lang, T.opens), shut: num(lang, d.shut), bag: num(lang, d.bag), given: num(lang, d.given) });
  if (d.last) text += `\n\n${t(lang, 'diary_last')}\n${items.quote(lang, d.last)}`;
  if (s && s.end) text += `\n\n${dir(lang, voice(lang)[s.end])}`;
  return text;
}

async function clue(c, g, msg, arg) {
  if (arg) {
    const r = await story.addCode(g, arg);
    if (r !== 'new') return reply(c, g, msg, 'clue', t(g.lang, r === 'have' ? 'clue_have' : 'clue_bad'));
  }
  const b = await story.notebook(g);
  return reply(c, g, msg, 'notebook', dir(g.lang, b.text), b.kb);
}

/** A group message: only commands and replies to the bot's own messages; anything else is dropped unread. */
export async function message(c, msg) {
  const cmd = parseCommand(msg.text);
  const to = msg.reply_to_message && msg.reply_to_message.from && msg.reply_to_message.from.is_bot ? msg.reply_to_message.message_id : null;
  if (!cmd && !to) return;
  const me = parse(await kvGet('me'), {});
  const at = cmd && /^\/\w+@(\w+)/.exec(msg.text);
  if (at && me.u && at[1].toLowerCase() !== me.u.toLowerCase()) return; // another bot's command
  let g = await byChat(msg.chat.id);
  if (cmd) {
    if (!['traveler', 'shelf', 'diary', 'settings', 'start', 'clue'].includes(cmd.name)) return;
    if (!(await mother.peek(c.userId, { admin: c.isOwner })).ok) return;
    if (!g) g = await ensure(msg.chat.id, msg.from.language_code);
    if (!g.active) await db.run(sql`UPDATE tv_groups SET active = 1 WHERE gid = ${g.gid}`);
    if (cmd.name === 'start' && g.createdAt > nowSec() - MIN) return; // the greeting was just sent
    if (!(await kvClaim(`tv_cmd:${g.gid}:${cmd.name}`, 5))) return;
    const r = await role(c);
    if (!r.main) {
      await standby(c, g, r);
      return;
    }
    if (cmd.name === 'traveler') await traveler(c, g, msg);
    else if (cmd.name === 'shelf') await shelf(c, g, msg);
    else if (cmd.name === 'diary') await reply(c, g, msg, 'diary', await diaryText(g.lang));
    else if (cmd.name === 'clue') await clue(c, g, msg, cmd.arg);
    else {
      const anonymous = msg.sender_chat && n(msg.sender_chat.id) === g.chatId;
      if (!anonymous && !(await isAdmin(c, g, c.userId))) await reply(c, g, msg, 'only_admin', t(g.lang, 'only_admin'));
      else {
        const p = await panel(g);
        await reply(c, g, msg, 'panel', p.text, p.kb);
      }
    }
    return;
  }
  if (!g || typeof msg.text !== 'string') return;
  const id = await msgAt(g.gid, to);
  const [vkey, kind] = String(id || '').split(':');
  if (kind !== 'ask' && kind !== 'keep') return;
  if (!(await mother.peek(c.userId, { admin: c.isOwner })).ok || !(await role(c)).main) return;
  if (inTrouble(msg.text)) {
    if (await vote(`help:${Math.floor(nowSec() / DAY)}`, c.userId)) await reply(c, g, msg, 'trouble', t(g.lang, 'trouble', { name: voice(g.lang).name }));
    return;
  }
  const T = await guestOf(g.gid);
  if (!T || vkeyOf(T) !== vkey || T.state !== 'visit') return;
  if (kind === 'ask') await answered(c, T, g, msg);
  else await suggested(c, T, g, msg);
}

async function answered(c, T, g, msg) {
  const vkey = vkeyOf(T);
  const text = normalize(msg.text).replace(/\s+/g, ' ');
  if (!(await vote(`${vkey}:ask`, c.userId))) return;
  if (charLength(text) >= 3 && !problem(text, 120)) {
    await db.run(sql`INSERT INTO tv_answers (gid, vkey, text) SELECT ${g.gid}, ${vkey}, ${text} WHERE (SELECT count(*) FROM tv_answers WHERE vkey = ${vkey}) < 3`);
  }
  if ((await votes(`${vkey}:ask`)) <= 20) await tryCall(c, 'setMessageReaction', { chat_id: g.chatId, message_id: msg.message_id, reaction: [{ type: 'emoji', emoji: c.userId % 2 ? '👀' : '❤' }] });
}

async function suggested(c, T, g, msg) {
  const { lang } = g;
  const say = (key, vars) => reply(c, g, msg, key, t(lang, key, vars));
  if (T.stage !== 6) return;
  // At most a few refusals per person and visit, so nobody can make the bot flood the group.
  const text = normalize(msg.text).replace(/\s+/g, ' ');
  const bad = problem(text, ITEM_MAX);
  const blocked = await items.isBlocked(c.userId);
  if (bad || blocked) {
    if (await vote(`${vkeyOf(T)}:no`, c.userId)) await say(bad === 'long' ? 'item_long' : 'item_blocked', { max: num(lang, ITEM_MAX) });
    return;
  }
  const id = await items.propose(T, c.userId, text);
  if (id === 'one' || id === 'full') {
    if (await vote(`${vkeyOf(T)}:${id}`, id === 'full' ? 0 : c.userId)) await say(id === 'one' ? 'item_one' : 'item_full');
    return;
  }
  const kinds = [];
  for (let i = 0; i < items.KINDS; i += 2) kinds.push([i, i + 1].map((k) => btn(t(lang, `btn_k${k}`), `k:${id}:${k}`)));
  const sent = await reply(c, g, msg, 'consent', t(lang, 'consent'), [...kinds, [btn(t(lang, 'btn_no'), `x:${id}`)]]);
  if (sent.ok) await items.setItemMsg(id, sent.id);
  else await items.dropDraft(id, c.userId);
}

// ---------- buttons ----------

export async function callback(c, query) {
  const m = query.message;
  if (!m || !m.chat || (m.chat.type !== 'group' && m.chat.type !== 'supergroup')) return;
  const [code, a, b] = String(query.data || '').split(':');
  let g = await byChat(m.chat.id);
  if (!g) g = await ensure(m.chat.id, query.from.language_code);
  c.lang = g.lang;
  const gate = await mother.peek(c.userId, { admin: c.isOwner });
  if (!gate.ok) {
    await c.answer(t(g.lang, gate.reason === 'ban' ? 'gate_ban' : 'gate_closed'), true);
    return;
  }
  const r = await role(c);
  if (!r.main) {
    await c.answer(t(g.lang, 'standby', { bot: r.username ? `@${r.username}` : '…' }), true);
    return;
  }
  const paused = (await kvGet('tv_paused')) === '1' || !r.ready;
  if (code === 'g') {
    await onPanel(c, g, [a, b], query);
  } else if (['o', 'f', 's', 'r'].includes(code)) {
    const v = parseVkey(a);
    const T = v && (await getT(v.lang));
    if (!T || T.trip !== v.trip || T.gid !== g.gid) await c.answer(t(g.lang, 'gone_toast'));
    else if (paused) await c.answer(t(g.lang, 'paused_toast'), true);
    else if (code === 'o') {
      if (T.state === 'knock') await visit.open(c, T, g, c.userId, m.message_id);
      else await c.answer(t(g.lang, 'closed_toast'));
    } else await visit.choose(c, T, g, code, b, c.userId, m.message_id);
  } else if (code === 'k' || code === 'x' || code === 'b') {
    const it = await items.getItem(n(a));
    if (!it || it.gid !== g.gid || !['draft', 'ballot'].includes(it.status)) await c.answer(t(g.lang, 'closed_toast'));
    else if (code === 'b') {
      await vote(`it:${it.id}`, c.userId);
      await c.answer(t(g.lang, 'vote_toast'));
      if (await kvClaim('tv_edit', 1)) await gedit(c, g, m.message_id, 'ballot', items.ballotText(it), carry(g.lang, it.id, await votes(`it:${it.id}`)));
    } else if (it.authorId !== c.userId) await c.answer(t(g.lang, 'not_yours'), true);
    else if (code === 'x') {
      await items.dropDraft(it.id, c.userId);
      await gedit(c, g, m.message_id, 'dropped', t(g.lang, 'dropped'));
    } else if (/^[0-5]$/.test(b || '') && (await items.agree(it.id, c.userId, b))) {
      await items.setItemMsg(it.id, m.message_id);
      await gedit(c, g, m.message_id, 'ballot', items.ballotText({ ...it, kind: `k${b}` }), carry(g.lang, it.id, 0));
    }
  } else if (code === 'rp') {
    const it = await items.getItem(n(a));
    if (it && (await vote(`rp:${it.id}`, c.userId))) await items.report(it.id, await votes(`rp:${it.id}`));
    await c.answer(t(g.lang, 'reported'), true);
  } else if (code === 'q') {
    await c.answer(await story.answer(g, a, b, c.userId), true);
  }
}
const carry = (lang, id, count) => [[btn(`${t(lang, 'btn_carry')} · ${num(lang, count)}`, `b:${id}`)]];
