// The travelers' whole world as one JSON file, for moving it to another copy (each copy has its own
// database). Restoring puts every traveler on the road and jumps the trip numbers, so buttons of the old
// copy's visits can't match. The Gemini key and votes aren't in the file.
import { api, InputFile } from 'sdk';
import { db, nowSec, parse, sql } from './base.js';
import { kvGet, kvSet } from './core/store.js';

export const TABLES = {
  tv_travelers: ['lang', 'trip', 'route', 'opens'],
  tv_groups: ['gid', 'chat_id', 'thread_id', 'lang', 'active', 'lamp', 'queued_at', 'not_before', 'held', 'no_show', 'visits', 'last_visit_at', 'last_trip', 'cards', 'offset_min', 'created_at'],
  tv_visits: ['vkey', 'lang', 'trip', 'gid', 'started_at', 'ended_at', 'outcome', 'route_in', 'route_out', 'food', 'seat', 'frames'],
  tv_answers: ['id', 'gid', 'vkey', 'text'],
  tv_items: ['id', 'vkey', 'lang', 'gid', 'author_id', 'kind', 'text', 'status', 'was', 'cleared', 'created_at', 'approved_at', 'opens0', 'told'],
  tv_shelf: ['id', 'vkey', 'gid', 'item_id', 'road', 'homes', 'at'],
  tv_cards: ['item_id', 'gid', 'homes', 'status', 'due_at', 'created_at', 'sent_at'],
  tv_blocks: ['id', 'at'],
  tv_shards: ['code', 'k', 'who', 'at'],
  tv_notes: ['id', 'gid', 'k', 'who'],
  tv_solves: ['id', 'gid', 'k', 'lang', 'solved', 'at'],
};
const ORDER = { tv_travelers: 'lang', tv_visits: 'vkey', tv_cards: 'item_id', tv_shards: 'code', tv_groups: 'gid' };
const PAGE = 500;

/** UTF-8, by hand: the isolate has no TextEncoder. */
export function utf8(s) {
  const out = [];
  for (const ch of s) {
    const x = ch.codePointAt(0);
    if (x < 0x80) out.push(x);
    else if (x < 0x800) out.push(0xc0 | (x >> 6), 0x80 | (x & 63));
    else if (x < 0x10000) out.push(0xe0 | (x >> 12), 0x80 | ((x >> 6) & 63), 0x80 | (x & 63));
    else out.push(0xf0 | (x >> 18), 0x80 | ((x >> 12) & 63), 0x80 | ((x >> 6) & 63), 0x80 | (x & 63));
  }
  return new Uint8Array(out);
}
export function fromUtf8(b) {
  let s = '';
  for (let i = 0; i < b.length;) {
    const x = b[i];
    const len = x < 0x80 ? 1 : x < 0xe0 ? 2 : x < 0xf0 ? 3 : 4;
    let v = len === 1 ? x : x & (0xff >> (len + 1));
    for (let j = 1; j < len; j += 1) v = (v << 6) | (b[i + j] & 63);
    s += String.fromCodePoint(v);
    i += len;
  }
  return s;
}

export async function dump() {
  const out = { traveler: 1, at: nowSec(), season: await kvGet('tv_season'), t: {} };
  for (const [name, cols] of Object.entries(TABLES)) {
    const rows = [];
    for (let from = 0; ; from += PAGE) {
      const page = await db.all(sql`SELECT ${sql.raw(cols.join(', '))} FROM ${sql.raw(name)} ORDER BY ${sql.raw(ORDER[name] || 'id')} LIMIT ${PAGE} OFFSET ${from}`);
      for (const r of page) rows.push(cols.map((c) => r[c]));
      if (page.length < PAGE) break;
    }
    out.t[name] = rows;
  }
  return out;
}

export async function sendBackup(c) {
  const file = new InputFile(utf8(JSON.stringify(await dump())), 'traveler-backup.json', { type: 'application/json' });
  return api.sendDocument({ chat_id: c.chatId, document: file });
}

/** Replaces this copy's world with the file's. Returns the number of groups; throws when it isn't a backup. */
export async function restore(doc) {
  if (!doc || doc.traveler !== 1 || !doc.t || Object.keys(TABLES).some((x) => !Array.isArray(doc.t[x]))) throw new Error('not a traveler backup');
  for (const [name, cols] of Object.entries(TABLES)) {
    for (const row of doc.t[name]) if (!Array.isArray(row) || row.length !== cols.length) throw new Error(`bad row in ${name}`);
  }
  for (const [name, cols] of Object.entries(TABLES)) {
    await db.run(sql`DELETE FROM ${sql.raw(name)}`);
    const per = Math.max(1, Math.floor(400 / cols.length));
    for (let i = 0; i < doc.t[name].length; i += per) {
      const params = {};
      const rows = doc.t[name].slice(i, i + per).map((row, y) => `(${row.map((v, x) => {
        params[`:v${y}_${x}`] = v === undefined ? null : v;
        return `:v${y}_${x}`;
      }).join(',')})`);
      await db.run(`INSERT INTO ${name} (${cols.join(', ')}) VALUES ${rows.join(',')}`, params);
    }
  }
  await db.run(sql`DELETE FROM tv_votes`);
  await db.run(sql`DELETE FROM tv_msgs`);
  await db.run(sql`DELETE FROM tv_items WHERE status IN ('draft', 'ballot')`);
  await db.run(sql`UPDATE tv_travelers SET trip = trip + 1000, state = 'road', gid = NULL, stage = 0, due_at = ${nowSec() + 3600}`);
  await db.run(sql`UPDATE tv_visits SET outcome = 'gone', ended_at = ${nowSec()} WHERE outcome IS NULL`);
  // This copy may not be in these groups: they wait, unlit, until an admin adds it (then their past is known).
  await db.run(sql`UPDATE tv_groups SET lamp = CASE WHEN lamp = 'called' THEN 'on' ELSE lamp END, eta_at = 0`);
  if (doc.season) await kvSet('tv_season', doc.season);
  await kvSet('tv_seed', '1');
  return doc.t.tv_groups.length;
}

export async function restoreFile(fileId) {
  return restore(parse(fromUtf8(await api.getFileContent(fileId)), null));
}
