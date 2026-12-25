// The three copies' shared directory. Copy 1 is the main one: people register and the owner approves only there.
// It posts every change to a private channel (not the mother bot's hub) where all three are admins, and the other
// copies apply it. Only public facts about entries travel there: never a user, never a search.
//
//   #ws1 {"k":"set","f":from,"t":to,"e":[…]}  changes number from…to, complete. A copy that has less than from-1
//                                             knows that it missed something and asks.
//   #ws1 {"k":"head","t":rev}                 pinned and edited by copy 1: the last change. Copies read it every
//                                             hour with getChat, so even a lost last message is noticed.
//   #ws1 {"k":"need","t":have}                a copy asks for everything after `have`.
//   #ws1 {"k":"flag","i":id,"w":reason}       a copy hid an entry after reports (no reporter, only the reason).
import { db, tasks } from 'sdk';
import { sql } from 'sdk/db';
import { SYNC_CHAT } from './config.js';
import { getEntry, hide, nowSec, rowsToEntries, sizeOf } from './entries.js';
import { indexEntry, unindex } from './engine.js';
import { INSTANCES } from './core/instances.js';
import { whoAmI } from './core/peers.js';
import * as store from './core/store.js';
import { call } from './core/tg.js';

const PREFIX = '#ws1 ';
const MAX_CHARS = 3900;
const POSTS_PER_RUN = 3; // a channel takes about 20 messages a minute
const n = (v) => Number(v || 0);

/** 'main' or 'copy': bot.json's order, unless the owner said otherwise with /role. */
export async function role(c) {
  const forced = await store.kvGet('role');
  if (forced === 'main' || forced === 'copy') return forced;
  if (INSTANCES.length < 2) return 'main';
  return (await whoAmI(c)).index === 0 ? 'main' : 'copy';
}
export const isMain = async (c) => (await role(c)) === 'main';
/** The main copy's username, for the links the other copies show. */
export const mainUsername = () => INSTANCES[0] || '';
export const chatId = async () => n(SYNC_CHAT) || n(await store.kvGet('sync_chat'));

const post = (c, chat, doc) => call(c, 'sendMessage', { chat_id: chat, text: PREFIX + JSON.stringify(doc), disable_notification: true, link_preview_options: { is_disabled: true } }, 'sync');

/** What travels about an entry: everything of a live one, only "gone" for the rest. */
function pack(e) {
  if (e.status !== 'live') return { i: e.id, v: e.rev, x: 1 };
  return { i: e.id, v: e.rev, c: e.chatId, u: e.username, l: e.username ? undefined : e.invite, k: e.kind, g: e.cat, a: e.lang, n: e.title, d: e.about, w: e.keywords, m: e.members, o: e.verified, r: e.r, s: e.checkedAt };
}

/** Main copy: posts what changed since the last post. Returns true when there is more to send. */
export async function flush(c, posts = POSTS_PER_RUN) {
  const chat = await chatId();
  if (!chat || !(await isMain(c))) return false;
  const last = n((await db.get(sql`SELECT max(rev) AS m FROM entries`)).m);
  if (last <= n(await store.kvGet('sync_sent'))) return false;
  if (!(await store.kvClaim('sync_lock', 20))) return true;
  try {
    for (let i = 0; i < posts; i += 1) {
      const sent = n(await store.kvGet('sync_sent'));
      const rows = rowsToEntries(await db.all(sql`SELECT * FROM entries WHERE rev > ${sent} ORDER BY rev LIMIT 40`));
      if (!rows.length) break;
      const doc = { k: 'set', f: sent + 1, t: sent, e: [] };
      for (const e of rows) {
        const p = pack(e);
        if (doc.e.length && JSON.stringify({ ...doc, e: [...doc.e, p] }).length > MAX_CHARS) break;
        doc.e.push(p);
        doc.t = e.rev;
      }
      await post(c, chat, doc);
      // A copy may have asked for older changes meanwhile (sync_sent moved back): then this doesn't undo it.
      await db.run(sql`UPDATE core_kv SET value = ${String(doc.t)} WHERE key = 'sync_sent' AND value = ${String(sent)}`);
      if (!sent) await db.run(sql`INSERT OR IGNORE INTO core_kv (key, value) VALUES ('sync_sent', ${String(doc.t)})`);
    }
    const sent = n(await store.kvGet('sync_sent'));
    if (sent >= last) await head(c, chat, sent);
    return sent < last;
  } finally {
    await store.kvSet('sync_lock', '0');
  }
}

/** The pinned message with the last change's number: edited, or posted and pinned when there is none. */
async function head(c, chat, rev) {
  const text = PREFIX + JSON.stringify({ k: 'head', t: rev });
  const [sameChat, id] = String((await store.kvGet('sync_head')) || '').split(':');
  if (id && n(sameChat) === chat) {
    try {
      await call(c, 'editMessageText', { chat_id: chat, message_id: Number(id), text }, 'sync_head');
      return;
    } catch (err) {
      if (/not modified/i.test(String(err && err.description))) return;
    }
  }
  const m = await call(c, 'sendMessage', { chat_id: chat, text, disable_notification: true }, 'sync_head');
  await call(c, 'pinChatMessage', { chat_id: chat, message_id: m.message_id, disable_notification: true }, 'sync_head');
  await store.kvSet('sync_head', `${chat}:${m.message_id}`);
}

/** Copy: asks for what it lacks (at most once a minute). */
async function need(c, chat) {
  if (await store.kvClaim('sync_need', 60)) await post(c, chat, { k: 'need', t: n(await store.kvGet('sync_have')) });
}

/** After any update: main sends what is waiting; a copy compares itself with the pinned number every hour. */
export async function keepUp(c) {
  try {
    const chat = await chatId();
    if (!chat) return;
    if (await isMain(c)) {
      if ((await flush(c)) && (await store.kvClaim('sync_task', 30))) await tasks.enqueue('sync', {}, { delay: 15 });
    } else if (await store.kvClaim('sync_look', 3600)) {
      const info = await call(c, 'getChat', { chat_id: chat }, 'sync_look');
      const doc = parse(info.pinned_message && info.pinned_message.text);
      if (doc && doc.k === 'head' && n(doc.t) > n(await store.kvGet('sync_have'))) await need(c, chat);
    }
  } catch (err) {
    console.warn(`sync failed: ${String((err && (err.description || err.message)) || err)}`);
  }
}

function parse(text) {
  if (!String(text || '').startsWith(PREFIX)) return null;
  try {
    return JSON.parse(String(text).slice(PREFIX.length));
  } catch {
    return null;
  }
}

/** Copy: one change. Older than what is here = already applied; it can come any number of times. */
async function apply(p) {
  const id = n(p.i);
  const have = await getEntry(id);
  if (!id || (have && have.rev >= n(p.v))) return;
  if (p.x) {
    if (!have) return;
    await db.run(sql`UPDATE entries SET status = 'removed', rev = ${n(p.v)} WHERE id = ${id}`);
    await unindex(id);
    return;
  }
  const members = p.m === null || p.m === undefined ? null : n(p.m);
  const twin = p.c ? await db.get(sql`SELECT id FROM entries WHERE chat_id = ${p.c} AND id <> ${id}`) : null;
  if (twin) {
    await unindex(n(twin.id));
    await db.run(sql`DELETE FROM entries WHERE id = ${n(twin.id)}`);
  }
  await db.run(sql`INSERT INTO entries (id, chat_id, ukey, username, invite, kind, cat, lang, title, about, keywords, members, size, verified, status, r, checked_at, created_at, rev)
    VALUES (${id}, ${p.c || null}, ${p.u ? String(p.u).toLowerCase() : null}, ${p.u || null}, ${p.l || null}, ${n(p.k)}, ${n(p.g)}, ${String(p.a || 'fa')}, ${String(p.n || '')}, ${String(p.d || '')}, ${String(p.w || '')},
      ${members}, ${sizeOf(members)}, ${n(p.o)}, 'live', ${n(p.r)}, ${n(p.s)}, ${nowSec()}, ${n(p.v)})
    ON CONFLICT(id) DO UPDATE SET chat_id = excluded.chat_id, ukey = excluded.ukey, username = excluded.username, invite = excluded.invite, kind = excluded.kind, cat = excluded.cat, lang = excluded.lang,
      title = excluded.title, about = excluded.about, keywords = excluded.keywords, members = excluded.members, size = excluded.size, verified = excluded.verified, status = 'live', note = NULL, reports = 0,
      r = excluded.r, checked_at = excluded.checked_at, rev = excluded.rev`);
  if (have && have.status !== 'live') await db.run(sql`DELETE FROM reports WHERE entry_id = ${id}`); // the owner looked and put it back
  await indexEntry(await getEntry(id));
}

/** A post in the sync channel. Returns the ids that became live here (for "tell me when it's found"), or null. */
export async function onPost(c, p) {
  const chat = await chatId();
  if (!chat || !p || !p.chat || n(p.chat.id) !== chat) return null;
  const doc = parse(p.text);
  if (!doc) return [];
  const main = await isMain(c);
  if (main && doc.k === 'need') {
    await db.run(sql`UPDATE core_kv SET value = ${String(n(doc.t))} WHERE key = 'sync_sent' AND CAST(value AS INTEGER) > ${n(doc.t)}`);
    await keepUp(c);
  } else if (main && doc.k === 'flag') {
    if (await hide(n(doc.i), `copy_${String(doc.w || '').replace(/[^a-z_]/g, '').slice(0, 20)}`)) await keepUp(c);
  } else if (!main && doc.k === 'set' && Array.isArray(doc.e)) {
    const have = n(await store.kvGet('sync_have'));
    if (n(doc.f) > have + 1) {
      await need(c, chat); // a message in between is missing: what comes now would hide the hole
      return [];
    }
    const items = doc.e.slice(0, 60);
    for (const e of items) await apply(e);
    await db.run(sql`INSERT INTO core_kv (key, value) VALUES ('sync_have', ${String(n(doc.t))})
      ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(core_kv.value AS INTEGER) < CAST(excluded.value AS INTEGER)`);
    return items.filter((e) => !e.x).map((e) => n(e.i));
  } else if (!main && doc.k === 'head' && n(doc.t) > n(await store.kvGet('sync_have'))) await need(c, chat);
  return [];
}

/** Copy: tells the main copy that reports hid an entry here. */
export async function flag(c, id, reason) {
  const chat = await chatId();
  if (chat && !(await isMain(c))) await post(c, chat, { k: 'flag', i: id, w: reason });
}

/** /sync <id>: the owner connects this copy to the channel. Returns an error code or null. */
export async function connect(c, id) {
  if (!/^-100\d{6,14}$/.test(String(id))) return 'bad_id';
  try {
    const me = await whoAmI(c);
    const m = await call(c, 'getChatMember', { chat_id: Number(id), user_id: me.id }, 'sync_connect');
    if (m.status !== 'administrator' || m.can_post_messages === false) return 'not_admin';
    const chat = await call(c, 'getChat', { chat_id: Number(id) }, 'sync_connect');
    if (chat.type !== 'channel' || chat.username) return 'not_private';
  } catch {
    return 'not_admin';
  }
  await store.kvSet('sync_chat', String(id));
  for (const key of ['sync_sent', 'sync_look', 'sync_have']) if (key !== 'sync_have' || !(await store.kvGet(key))) await store.kvSet(key, '0');
  return null;
}

export async function status(c) {
  const [main, chat, sent, have] = await Promise.all([isMain(c), chatId(), store.kvGet('sync_sent'), store.kvGet('sync_have')]);
  const last = n((await db.get(sql`SELECT max(rev) AS m FROM entries`)).m);
  return { main, chat, done: main ? n(sent) : n(have), last };
}
