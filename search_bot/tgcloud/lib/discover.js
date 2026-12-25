// Finding without searching: a good channel, small gems, "my list", lists people share, the Wanger family.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { CATS, NO_SUGGEST } from './categories.js';
import { FAMILY, MAX_LIST_ITEMS, MAX_LISTS, MAX_SAVED, PAGE } from './config.js';
import { bump, getLive, getMany, nowSec } from './entries.js';
import { reopen } from './find.js';
import { entryVerdict } from './safety.js';
import { int, line } from './ui.js';
import { whoAmI } from './core/peers.js';

const n = (v) => Number(v || 0);

async function suggestions(c, view, title, ids, again) {
  const rows = await getMany(ids);
  if (!rows.length) return c.show(view, c.t('suggest_none'), [[c.btn(c.t('btn_cats'), 'cs')], [c.menuBtn()]]);
  await bump(rows.map((e) => e.id), 'shown');
  return c.show(view, c.dir(`${c.t(title)}\n\n${rows.map((e, i) => line(c, e, i + 1)).join('\n\n')}`), [
    rows.map((e, i) => c.btn(c.num(i + 1), `e:${e.id}`)), [c.btn(c.t('btn_again'), again)], [c.menuBtn()]]);
}

/** One of the 30 best of every category (never society and religion), so every topic has the same chance. */
export async function good(c) {
  const parts = CATS.filter(([id]) => id !== NO_SUGGEST)
    .map(([id]) => sql`SELECT * FROM (SELECT id, flags, reports FROM entries WHERE status = 'live' AND cat = ${id} ORDER BY r LIMIT 30)`);
  const rows = await db.all(sql`SELECT id FROM (${parts.reduce((a, b) => (a ? sql`${a} UNION ALL ${b}` : b), null)}) WHERE flags IS NULL AND reports = 0 ORDER BY random() LIMIT 1`);
  return suggestions(c, 'good', 'good_title', rows.map((x) => n(x.id)), 'g');
}

/** Under 1000 members, described, unreported, and among the best 300 small ones. */
export async function gems(c) {
  const rows = await db.all(sql`SELECT id FROM (SELECT id, cat, flags, reports, about FROM entries WHERE status = 'live' AND size = 1 ORDER BY r LIMIT 300)
    WHERE cat <> ${NO_SUGGEST} AND flags IS NULL AND reports = 0 AND length(about) >= 20 ORDER BY random() LIMIT ${PAGE}`);
  return suggestions(c, 'gems', 'gems_title', rows.map((x) => n(x.id)), 'gm');
}

export const family = (c) => c.show('family', c.t('family'), [...FAMILY.map(([name, u]) => [c.urlBtn(`🤖 ${name}`, `https://t.me/${u}`)]), [c.menuBtn()]]);

// ---------- my list ----------

export async function save(c, [arg]) {
  const e = await getLive(int(arg));
  if (!e) return c.answer(c.t('gone'), true);
  const gone = await db.run(sql`DELETE FROM saved WHERE user_id = ${c.userId} AND entry_id = ${e.id}`);
  if (gone.rowsAffected) await c.answer(c.t('unsaved'));
  else {
    const have = await db.get(sql`SELECT count(*) AS c FROM (SELECT 1 FROM saved WHERE user_id = ${c.userId} LIMIT ${MAX_SAVED})`);
    if (n(have.c) >= MAX_SAVED) return c.answer(c.t('list_full'), true);
    await db.run(sql`INSERT OR IGNORE INTO saved (user_id, entry_id, at) VALUES (${c.userId}, ${e.id}, ${nowSec()})`);
    await c.answer(c.t('saved'));
  }
  return reopen(c, [arg]);
}

/** A page of entries with number buttons. nav(p) = the button data of page p. */
async function entriesPage(c, view, title, ids, p, nav, rowsBelow) {
  const at = Math.min(p, Math.max(0, Math.ceil(ids.length / PAGE) - 1));
  const rows = await getMany(ids.slice(at * PAGE, at * PAGE + PAGE));
  const kb = rows.length ? [rows.map((e, i) => c.btn(c.num(at * PAGE + i + 1), `e:${e.id}`))] : [];
  const move = [];
  if (at > 0) move.push(c.btn(c.t('btn_prev'), nav(at - 1)));
  if ((at + 1) * PAGE < ids.length) move.push(c.btn(c.t('btn_next'), nav(at + 1)));
  if (move.length) kb.push(move);
  return c.show(view, c.dir(`${title}\n\n${rows.map((e, i) => line(c, e, at * PAGE + i + 1)).join('\n\n') || c.t('list_empty')}`), [...kb, ...rowsBelow]);
}

export async function mySaved(c, [p]) {
  const ids = (await db.all(sql`SELECT s.entry_id AS id FROM saved s JOIN entries e ON e.id = s.entry_id AND e.status = 'live' WHERE s.user_id = ${c.userId} ORDER BY s.at DESC LIMIT ${MAX_SAVED}`)).map((x) => n(x.id));
  return entriesPage(c, 'saved', c.t('saved_title'), ids, int(p), (x) => `l:${x}`, [[c.btn(c.t('btn_lists'), 'ls')], [c.menuBtn()]]);
}

// ---------- lists with a link ----------

const itemsOf = async (id) => (await db.all(sql`SELECT i.entry_id AS id FROM list_items i JOIN entries e ON e.id = i.entry_id AND e.status = 'live' WHERE i.list_id = ${id} LIMIT ${MAX_LIST_ITEMS}`)).map((x) => n(x.id));
const mine = (c) => db.all(sql`SELECT id, title FROM lists WHERE user_id = ${c.userId} ORDER BY id LIMIT ${MAX_LISTS}`);
const myList = (c, arg) => db.get(sql`SELECT id, code, title FROM lists WHERE id = ${int(arg)} AND user_id = ${c.userId}`);

export async function lists(c) {
  const rows = await mine(c);
  return c.show('lists', c.t('lists_title'), [...rows.map((l) => [c.btn(`📋 ${c.short(l.title, 40)}`, `lv:${l.id}`)]), ...(rows.length < MAX_LISTS ? [[c.btn(c.t('btn_list_new'), 'ln')]] : []), [c.btn(c.t('btn_back'), 'l')]]);
}
/** ln or ln:<entry>: the new list may start with an entry. */
export async function newAsk(c, [entry]) {
  await c.ask('list', { entry: int(entry) });
  return c.show('list_ask', c.t('list_ask'), [[c.btn(c.t('btn_cancel'), 'ls')]]);
}
export async function onTitle(c, message, { entry }) {
  const title = c.short(c.normalize(message.text || '').replace(/https?:\/\/\S+|t\.me\/\S+|@\w+/gi, '').replace(/\n/g, ' '), 50);
  const v = entryVerdict({ title, about: '', keywords: '' });
  if (title.length < 2 || v.refuse) return c.send('list_bad', c.t('list_bad'), [[c.btn(c.t('btn_cancel'), 'ls')]]);
  await c.clear();
  if ((await mine(c)).length >= MAX_LISTS) return c.send('list_full', c.t('list_full'), [[c.btn(c.t('btn_back'), 'ls')]]);
  const r = await db.run(sql`INSERT INTO lists (code, user_id, title, created_at) VALUES (lower(hex(randomblob(6))), ${c.userId}, ${title}, ${nowSec()}) RETURNING id`);
  const id = n(r.rows[0].id);
  if (entry) await db.run(sql`INSERT OR IGNORE INTO list_items (list_id, entry_id) VALUES (${id}, ${entry})`);
  return listView(c, [String(id)]);
}
export async function listView(c, [arg, p]) {
  const l = await myList(c, arg);
  if (!l) return c.answer(c.t('expired'), true);
  const me = await whoAmI(c);
  const link = `https://t.me/${me.username}?start=l_${l.code}`;
  return entriesPage(c, 'list', `📋 <b>${c.esc(l.title)}</b>\n${c.t('list_link')} <code>${link}</code>`, await itemsOf(n(l.id)), int(p), (x) => `lv:${l.id}:${x}`,
    [[c.btn(c.t('btn_list_edit'), `le:${l.id}`), c.btn(c.t('btn_list_delete'), `ld:${l.id}`)], [c.btn(c.t('btn_back'), 'ls')]]);
}
export async function addAsk(c, [arg]) {
  const e = await getLive(int(arg));
  if (!e) return c.answer(c.t('gone'), true);
  const rows = await mine(c);
  return c.show('list_pick', c.t('list_pick', { title: c.esc(e.title) }), [...rows.map((l) => [c.btn(`📋 ${c.short(l.title, 40)}`, `li:${l.id}:${e.id}`)]),
    ...(rows.length < MAX_LISTS ? [[c.btn(c.t('btn_list_new'), `ln:${e.id}`)]] : []), [c.btn(c.t('btn_back'), `eo:${e.id}`)]]);
}
export async function addTo(c, [arg, entry]) {
  const l = await myList(c, arg);
  const e = await getLive(int(entry));
  if (!l || !e) return c.answer(c.t('expired'), true);
  const r = await db.run(sql`INSERT OR IGNORE INTO list_items (list_id, entry_id) SELECT ${l.id}, ${e.id} WHERE (SELECT count(*) FROM list_items WHERE list_id = ${l.id}) < ${MAX_LIST_ITEMS}`);
  if (!r.rowsAffected && (await itemsOf(n(l.id))).length >= MAX_LIST_ITEMS) return c.answer(c.t('list_full'), true);
  await c.answer(c.t('list_added'));
  return listView(c, [String(l.id)]);
}
export async function editList(c, [arg, entry]) {
  const l = await myList(c, arg);
  if (!l) return c.answer(c.t('expired'), true);
  if (int(entry)) await db.run(sql`DELETE FROM list_items WHERE list_id = ${l.id} AND entry_id = ${int(entry)}`);
  const rows = await getMany(await itemsOf(n(l.id)));
  return c.show('list_edit', c.t('list_edit'), [...rows.map((e) => [c.btn(`🗑 ${c.short(e.title, 40)}`, `le:${l.id}:${e.id}`)]), [c.btn(c.t('btn_back'), `lv:${l.id}`)]]);
}
export async function deleteList(c, [arg, yes]) {
  const l = await myList(c, arg);
  if (!l) return c.answer(c.t('expired'), true);
  if (yes !== 'y') return c.show('list_delete', c.t('list_delete', { title: c.esc(l.title) }), [[c.btn(c.t('btn_list_delete'), `ld:${l.id}:y`)], [c.btn(c.t('btn_cancel'), `lv:${l.id}`)]]);
  await db.run(sql`DELETE FROM lists WHERE id = ${l.id}`);
  await db.run(sql`DELETE FROM list_items WHERE list_id = ${l.id}`);
  return lists(c);
}

/** A shared list, opened from its link: no word about who made it. */
export async function shared(c, [code, p]) {
  const l = /^[0-9a-f]{12}$/.test(code || '') ? await db.get(sql`SELECT id, code, title FROM lists WHERE code = ${code}`) : null;
  if (!l) return c.show('gone', c.t('list_gone'), [[c.menuBtn()]]);
  return entriesPage(c, 'shared', `📋 <b>${c.esc(l.title)}</b>\n${c.t('shared_note')}`, await itemsOf(n(l.id)), int(p), (x) => `lp:${l.code}:${x}`, [[c.menuBtn()]]);
}
