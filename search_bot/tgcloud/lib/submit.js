// Registering a channel, group or bot (copy 1 only): username or picker -> checks -> category -> description ->
// keywords -> preview -> proof of ownership (or "just suggesting") -> the owner's queue. Also what a proven owner
// does later: edit, remove, statistics; and claiming or removing an entry someone else sent.
//
// Proof: a short code the person puts in the chat's description for a moment; getChat reads it. The code is tied
// to the person and the chat's numeric id, lives 30 minutes and works once. It proves control over the chat's
// description, which is all the ✅ says. No admin rights for the bot are needed.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { CATS, isCat } from './categories.js';
import { CODE_TTL_SEC, SUBMITS_PER_DAY } from './config.js';
import { entriesOf, findChat, getEntry, getPeople, insertEntry, nowSec, popular, quotaLeft, setPeople, takeQuota, totals, update } from './entries.js';
import { flat } from './normalize.js';
import { langOf, lookUp } from './lookup.js';
import { tellOwner } from './notices.js';
import { entryVerdict } from './safety.js';
import { isMain, mainUsername } from './sync.js';
import { card, catGrid, int, inline } from './ui.js';
import { parseChannelInput } from './core/admin.js';
import * as store from './core/store.js';

const ABOUT_MAX = 160;
const cancelKb = (c) => [[c.btn(c.t('btn_cancel'), '~m')]];

/** Registration happens in copy 1; elsewhere a button leads there. True when this copy may go on. */
export async function mainOnly(c, payload = 'add') {
  if (await isMain(c)) return true;
  const u = mainUsername();
  await c.show('main_only', c.t('main_only'), [...(u ? [[c.urlBtn(`🤖 @${u}`, `https://t.me/${u}?start=${payload}`)]] : []), [c.menuBtn()]]);
  return false;
}

// ---------- step 1: which chat ----------

export async function askChat(c) {
  if (!(await mainOnly(c))) return null;
  if (!c.isOwner && !(await quotaLeft(c.userId, 'submit', SUBMITS_PER_DAY))) return c.show('add_limit', c.t('add_limit', { n: c.num(SUBMITS_PER_DAY) }), [[c.menuBtn()]]);
  await c.ask('add');
  const pick = (key, request) => [{ text: c.t(key), ...request }];
  const chat = (id, channel) => ({ request_chat: { request_id: id, chat_is_channel: channel, chat_is_created: true, request_title: true, request_username: true } });
  return c.call('sendMessage', {
    chat_id: c.chatId, text: c.t('add_ask'), parse_mode: 'HTML', link_preview_options: { is_disabled: true },
    reply_markup: {
      keyboard: [pick('btn_pick_channel', chat(1, true)), pick('btn_pick_group', chat(2, false)),
        pick('btn_pick_bot', { request_users: { request_id: 3, user_is_bot: true, max_quantity: 1, request_name: true, request_username: true } })],
      resize_keyboard: true, one_time_keyboard: true,
    },
  }, 'add_ask');
}

export async function onChat(c, message) {
  let found;
  const picked = message.users_shared && message.users_shared.users && message.users_shared.users[0];
  if (picked) {
    if (!picked.username) return c.send('add_bad', c.t('add_not_found'), cancelKb(c));
    found = { chatId: Number(picked.user_id), username: picked.username, title: picked.first_name || picked.username, kind: 3, members: null, description: '', guess: true };
  } else if (message.chat_shared) {
    found = await lookUp(c, { chatId: Number(message.chat_shared.chat_id), username: message.chat_shared.username });
    if (found.error === 'not_found') return c.send('add_private', c.t('add_private_member'), cancelKb(c));
  } else {
    const p = parseChannelInput(message.text);
    if (p.error) return c.send('add_bad', c.t(p.error === 'private' ? 'add_private_link' : 'add_invalid'), cancelKb(c));
    found = await lookUp(c, { username: p.username });
  }
  if (found.error) return c.send('add_bad', c.t(found.error === 'busy' ? 'busy' : found.error === 'not_public' ? 'add_not_public' : 'add_not_found'), cancelKb(c));

  const old = await findChat(found.chatId, found.username);
  if (old) {
    if (old.status === 'blocked') {
      await c.clear();
      return c.send('add_blocked', c.t('add_blocked'), [[c.menuBtn()]]);
    }
    if (!['removed', 'rejected', 'dead'].includes(old.status)) {
      await c.clear();
      return c.send('add_exists', c.t('add_exists', { title: c.esc(old.title) }), old.chatId && old.kind !== 3
        ? [[c.btn(c.t('btn_claim'), `cl:${old.id}`)], [c.btn(c.t('btn_remove'), `rm:${old.id}`)], [c.menuBtn()]] : [[c.menuBtn()]]);
    }
  }
  const v = entryVerdict({ ...found, about: '', keywords: '' });
  if (v.refuse) {
    await c.clear();
    return c.send('add_refused', c.t('add_refused'), [[c.menuBtn()]]);
  }
  // A chat whose owner had it removed comes back only with proof; so does a private group.
  const proof = !found.username || (old && old.status === 'removed' && old.note === 'owner');
  const { description, ...draft } = found;
  await c.ask('add_cat', { ...draft, proof, hint: c.short(description, ABOUT_MAX) });
  await c.call('sendMessage', { chat_id: c.chatId, text: c.t('add_found', { title: c.esc(found.title) }), parse_mode: 'HTML', reply_markup: { remove_keyboard: true } }, 'add_found');
  return c.send('add_cat', c.t('add_cat'), [...catGrid(c, 'ac', CATS), ...cancelKb(c)]);
}

// ---------- steps 2-4: category, description, keywords ----------

/** The draft this person is working on, or null (it lives in the core's pending input, 30 minutes). */
async function draftOf(c, ...names) {
  const s = await store.getState(c.userId);
  if (s && names.includes(s.name)) return s.data;
  await c.answer(c.t('expired'), true);
  return null;
}

export async function pickCat(c, [arg]) {
  const d = await draftOf(c, 'add_cat');
  if (!d || !isCat(int(arg))) return null;
  await c.ask('add_about', { ...d, cat: int(arg) });
  const kb = d.hint ? [[c.btn(c.t('btn_use_own'), 'ah')], ...cancelKb(c)] : cancelKb(c);
  return c.show('add_about', c.t('add_about', { n: c.num(ABOUT_MAX) }) + (d.hint ? `\n\n${c.dir(`«${c.esc(d.hint)}»`)}` : ''), kb);
}

const cleanLine = (c, s, max) => c.short(c.normalize(s).replace(/https?:\/\/\S+|t\.me\/\S+|@\w+/gi, ''), max);

export const useHint = async (c) => {
  const d = await draftOf(c, 'add_about');
  return d ? setAbout(c, d, d.hint) : null;
};
export const onAbout = (c, message, d) => setAbout(c, d, message.text);
async function setAbout(c, d, text) {
  const about = cleanLine(c, text || '', ABOUT_MAX);
  if (about.length < 10) return c.send('add_about_short', c.t('add_about_short'), cancelKb(c));
  await c.ask('add_kw', { ...d, about });
  return c.send('add_kw', c.t('add_kw'), [[c.btn(c.t('btn_skip'), 'as')], ...cancelKb(c)]);
}

/** At most 5 keywords, each once however it is spelled. */
export function cleanKeywords(c, text) {
  const out = new Map();
  for (const w of String(text || '').split(/[,،;؛\n#]+/)) {
    const k = c.short(cleanLine(c, w, 30), 30);
    if (flat(k).length > 1 && !out.has(flat(k)) && out.size < 5) out.set(flat(k), k);
  }
  return [...out.values()].join('، ');
}

export const skipKeywords = async (c) => {
  const d = await draftOf(c, 'add_kw');
  return d ? preview(c, { ...d, keywords: '' }) : null;
};
export const onKeywords = (c, message, d) => preview(c, { ...d, keywords: cleanKeywords(c, message.text) });

const checkedNow = (d) => (d.guess ? 0 : nowSec()); // a bot Telegram said nothing about wasn't checked
const asEntry = (d) => ({ verified: 0, checkedAt: checkedNow(d), ...d });

async function preview(c, d) {
  const v = entryVerdict(d);
  if (v.refuse) {
    await c.clear();
    return c.send('add_refused', c.t('add_refused'), [[c.menuBtn()]]);
  }
  await c.ask('add_ok', d);
  const kb = [];
  if (d.kind !== 3) kb.push([c.btn(c.t('btn_mine'), 'ao')]);
  if (!d.proof) kb.push([c.btn(c.t(d.kind === 3 ? 'btn_send' : 'btn_suggest'), 'ag')]);
  return c.send('add_preview', `${c.t('add_preview')}\n\n${card(c, asEntry(d))}`, [...kb, ...cancelKb(c)]);
}

// ---------- step 5: proof, or a plain suggestion ----------

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** SQLite's random() is a good source on the platform (Web Crypto isn't promised in its documents). */
async function newCode() {
  const r = await db.get(sql`SELECT hex(CAST(random() AS TEXT) || CAST(random() AS TEXT)) AS h`);
  let x = 0;
  for (const ch of String(r.h)) x = (x * 31 + ch.charCodeAt(0)) % (LETTERS.length ** 8);
  let code = '';
  for (let i = 0; i < 8; i += 1) {
    code += LETTERS[x % LETTERS.length];
    x = Math.floor(x / LETTERS.length);
  }
  return `WS-${code}`;
}

async function showCode(c, chatId, purpose, title) {
  const code = await newCode();
  await db.run(sql`INSERT INTO claims (user_id, chat_id, code, purpose, expires_at) VALUES (${c.userId}, ${chatId}, ${code}, ${purpose}, ${nowSec() + CODE_TTL_SEC})
    ON CONFLICT(user_id, chat_id) DO UPDATE SET code = excluded.code, purpose = excluded.purpose, expires_at = excluded.expires_at`);
  return c.show('claim_code', c.t('claim_code', { title: c.esc(title), code, n: c.num(CODE_TTL_SEC / 60) }), [[c.btn(c.t('btn_check_code'), `cv:${-chatId}`)], ...cancelKb(c)]);
}

export async function mine(c) {
  const d = await draftOf(c, 'add_ok');
  return d && d.chatId ? showCode(c, d.chatId, 'add', d.title) : null;
}
export async function claim(c, [arg], purpose = 'claim') {
  if (!(await mainOnly(c))) return null;
  const e = await getEntry(int(arg));
  if (!e || !e.chatId || e.kind === 3 || ['removed', 'blocked'].includes(e.status)) return c.answer(c.t('expired'), true);
  return showCode(c, e.chatId, purpose, e.title);
}
export const claimRemove = (c, args) => claim(c, args, 'remove');

/** "I put the code": reads the description from Telegram and finishes what the code was made for. */
export async function checkCode(c, [arg]) {
  const chatId = /^\d{5,15}$/.test(arg || '') ? -Number(arg) : 0;
  const row = chatId ? await db.get(sql`SELECT code, purpose, expires_at FROM claims WHERE user_id = ${c.userId} AND chat_id = ${chatId}`) : null;
  if (!row || Number(row.expires_at) < nowSec()) return c.answer(c.t('claim_expired'), true);
  const state = await store.getState(c.userId);
  const draft = state && state.name === 'add_ok' && state.data.chatId === chatId ? state.data : null;
  if (row.purpose === 'add' && !draft) return c.answer(c.t('expired'), true);
  const e = await findChat(chatId, null);
  const now = await lookUp(c, { chatId, username: (draft || e || {}).username });
  if (now.error) return c.answer(c.t(now.error === 'busy' ? 'busy' : 'add_not_found'), true);
  if (now.chatId !== chatId || !now.description.toUpperCase().includes(row.code)) return c.answer(c.t('claim_not_yet'), true);
  const used = await db.run(sql`DELETE FROM claims WHERE user_id = ${c.userId} AND chat_id = ${chatId} AND code = ${row.code}`);
  if (!used.rowsAffected) return c.answer(c.t('claim_expired'), true); // used by a press at the same moment

  if (row.purpose === 'add') {
    if (!now.username) {
      await c.ask('add_invite', { ...draft, proven: true });
      return c.show('add_invite', c.t('add_invite'), cancelKb(c));
    }
    return finish(c, { ...draft, title: now.title, username: now.username, members: now.members }, true);
  }
  if (!e) return c.answer(c.t('expired'), true);
  if (row.purpose === 'remove') {
    await update(e.id, { status: 'removed', note: 'owner' });
    return c.show('claim_removed', c.t('claim_removed', { title: c.esc(e.title) }), [[c.menuBtn()]]);
  }
  await db.run(sql`UPDATE people SET owner = NULL WHERE entry_id = ${e.id}`); // whoever runs it now
  await setPeople(e.id, { owner: c.userId });
  await update(e.id, { verified: 1 });
  return c.show('claim_done', c.t('claim_done', { title: c.esc(e.title) }), [[c.btn(c.t('btn_my_channels'), 'my')], [c.menuBtn()]]);
}

/** A private group's link: only from the person who has just proven it. */
export async function onInvite(c, message, d) {
  const m = /^(?:https?:\/\/)?t\.me\/(\+[\w-]{8,40}|joinchat\/[\w-]{8,40})$/i.exec(String(message.text || '').trim());
  if (!m || !d.proven) return c.send('add_invite_bad', c.t('add_invite_bad'), cancelKb(c));
  return finish(c, { ...d, invite: `https://t.me/${m[1]}` }, true);
}

export async function suggest(c) {
  const d = await draftOf(c, 'add_ok');
  if (!d) return null;
  if (d.proof) return c.answer(c.t('expired'), true);
  return finish(c, d, false);
}

async function finish(c, d, proven) {
  await c.clear();
  if (!c.isOwner && !(await takeQuota(c.userId, 'submit', SUBMITS_PER_DAY))) return c.show('add_limit', c.t('add_limit', { n: c.num(SUBMITS_PER_DAY) }), [[c.menuBtn()]]);
  const v = entryVerdict(d);
  if (v.refuse) return c.show('add_refused', c.t('add_refused'), [[c.menuBtn()]]);
  const who = { submitter: c.userId, owner: proven ? c.userId : null };
  const row = { chatId: d.chatId, username: d.username, invite: d.invite || null, kind: d.kind, cat: d.cat, lang: d.lang || langOf(`${d.title} ${d.about}`), title: d.title, about: d.about, keywords: d.keywords,
    members: d.members, verified: proven ? 1 : 0, flags: v.flags.join(','), checkedAt: checkedNow(d) };
  const old = await findChat(d.chatId, d.username);
  let e = null;
  if (old && ['removed', 'rejected', 'dead'].includes(old.status)) {
    await db.run(sql`DELETE FROM people WHERE entry_id = ${old.id}`);
    e = await update(old.id, { ...row, status: 'pending', note: null, reports: 0, fails: 0 });
    await setPeople(e.id, who);
  } else if (!old) e = await insertEntry(row, who);
  if (!e) return c.show('add_exists', c.t('add_exists', { title: c.esc(d.title) }), [[c.menuBtn()]]);
  await tellOwner(c);
  return c.show('add_done', c.t('add_done', { title: c.esc(e.title) }) + (proven && !d.invite ? `\n\n${c.t('claim_clean')}` : ''), [[c.menuBtn()]]);
}

// ---------- "my channels" ----------

const STATUS_KEY = { live: 'st_live', pending: 'st_pending', rejected: 'st_rejected', hidden: 'st_hidden', blocked: 'st_rejected', dead: 'st_dead' };

export async function myChannels(c) {
  if (!(await mainOnly(c, 'my'))) return null;
  const list = await entriesOf(c.userId);
  if (!list.length) return c.show('my_none', c.t('my_none'), [[c.btn(c.t('btn_add'), 'add')], [c.menuBtn()]]);
  const lines = list.map((e) => `• ${c.esc(c.short(e.title, 40))}${e.verified ? ' ✅' : ''}: ${inline(c.t(STATUS_KEY[e.status] || 'st_hidden'))}`);
  const kb = list.map((e) => [c.btn(c.short(e.title, 40), `me:${e.id}`)]);
  return c.show('my', c.dir(`${c.t('my_title')}\n\n${lines.join('\n')}`), [...kb, [c.btn(c.t('btn_add'), 'add')], [c.menuBtn()]]);
}

/** The entry if this person proved to run it (checked at every press: ids in buttons prove nothing). */
async function owned(c, arg) {
  const e = await getEntry(int(arg));
  if (e && (await getPeople(e.id)).owner === c.userId && !['removed', 'blocked'].includes(e.status)) return e;
  return null;
}

export async function myEntry(c, [arg]) {
  const e = await getEntry(int(arg));
  const who = e ? await getPeople(e.id) : {};
  if (!e || (who.owner !== c.userId && who.submitter !== c.userId)) return c.answer(c.t('expired'), true);
  const kb = [];
  if (who.owner === c.userId) {
    kb.push([c.btn(c.t('btn_edit_about'), `ea:${e.id}`), c.btn(c.t('btn_edit_kw'), `ek:${e.id}`)]);
    kb.push([c.btn(c.t('btn_edit_cat'), `ec:${e.id}`), c.btn(c.t('btn_stats'), `es:${e.id}`)]);
    kb.push([c.btn(c.t('btn_remove'), `ed:${e.id}`)]);
  } else if (e.chatId && e.kind !== 3) kb.push([c.btn(c.t('btn_claim'), `cl:${e.id}`)]);
  kb.push([c.btn(c.t('btn_back'), 'my')]);
  return c.show('my_entry', card(c, e, [`\n${inline(c.t(STATUS_KEY[e.status] || 'st_hidden'))}`]), kb);
}

export async function editAsk(c, [arg], field) {
  const e = await owned(c, arg);
  if (!e) return c.answer(c.t('expired'), true);
  if (field === 'cat') return c.show('edit_cat', c.t('add_cat'), [...catGrid(c, `eg:${e.id}`, CATS), [c.btn(c.t('btn_back'), `me:${e.id}`)]]);
  await c.ask('edit', { id: e.id, field });
  return c.show('edit_ask', c.t(field === 'about' ? 'add_about' : 'add_kw', { n: c.num(ABOUT_MAX) }), [[c.btn(c.t('btn_cancel'), `me:${e.id}`)]]);
}
export async function editCat(c, [arg, cat]) {
  const e = await owned(c, arg);
  if (!e || !isCat(int(cat))) return c.answer(c.t('expired'), true);
  await saveEdit(c, e, { cat: int(cat) });
  return myEntry(c, [String(e.id)]);
}
export async function onEdit(c, message, { id, field }) {
  const e = await owned(c, String(id));
  if (!e) return c.send('expired', c.t('expired'), [[c.menuBtn()]]);
  const value = field === 'about' ? cleanLine(c, message.text || '', ABOUT_MAX) : cleanKeywords(c, message.text);
  if (field === 'about' && value.length < 10) return c.send('add_about_short', c.t('add_about_short'), cancelKb(c));
  await c.clear();
  const key = await saveEdit(c, e, { [field === 'about' ? 'about' : 'keywords']: value });
  return c.send('edit_done', c.t(key), [[c.btn(c.t('btn_back'), `me:${e.id}`)]]);
}
/** An edit is live at once when its words are clean; with a warning it goes back to the owner's queue. */
async function saveEdit(c, e, patch) {
  const v = entryVerdict({ ...e, ...patch });
  if (v.refuse) return 'add_refused';
  const fresh = v.flags.filter((f) => !String(e.flags || '').split(',').includes(f));
  const again = e.status === 'live' && fresh.length > 0;
  await update(e.id, { ...patch, flags: v.flags.join(',') || null, ...(again ? { status: 'pending' } : {}) });
  if (again) await tellOwner(c);
  return again ? 'edit_review' : 'edit_done';
}

export async function removeAsk(c, [arg]) {
  const e = await owned(c, arg);
  if (!e) return c.answer(c.t('expired'), true);
  return c.show('remove_ask', c.t('remove_ask', { title: c.esc(e.title) }), [[c.btn(c.t('btn_yes_remove'), `ey:${e.id}`)], [c.btn(c.t('btn_cancel'), `me:${e.id}`)]]);
}
export async function removeYes(c, [arg]) {
  const e = await owned(c, arg);
  if (!e) return c.answer(c.t('expired'), true);
  await update(e.id, { status: 'removed', note: 'owner' });
  return c.show('claim_removed', c.t('claim_removed', { title: c.esc(e.title) }), [[c.menuBtn()]]);
}

/** Totals of this copy for the proven owner. What can't be counted is said, not guessed. */
export async function stats(c, [arg]) {
  const e = await owned(c, arg);
  if (!e) return c.answer(c.t('expired'), true);
  const s = await totals(e.id);
  const mineWords = new Set(e.terms ? JSON.parse(e.terms).slice(5) : []);
  const phrases = (await popular()).filter((q) => q.split(' ').every((w) => mineWords.has(w))).slice(0, 5);
  const text = c.t('stats', { title: c.esc(e.title), shown: c.num(s.shown), opened: c.num(s.opened), chosen: c.num(s.chosen), up: c.num(e.good), down: c.num(e.bad), words: phrases.length ? phrases.map(c.esc).join('، ') : '—' });
  return c.show('stats', text, [[c.btn(c.t('btn_back'), `me:${e.id}`)]]);
}
