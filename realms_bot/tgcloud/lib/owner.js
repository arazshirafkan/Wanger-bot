// The owner's own commands, in private: /clock (the tick channel and what waits), /worlds (stop, start, back up),
// /country (rename, block) and a file with the caption /import. Others get "unknown command".
import { db, InputFile } from 'sdk';
import { sql } from 'sdk/db';
import * as clock from './clock.js';
import * as K from './countries.js';
import { inventName } from './names.js';
import { ownerRow } from './politics.js';
import { GAME } from './rules.js';
import * as V from './views.js';
import { esc } from './core/text.js';
import { exportWorld, freeze, importWorld, thaw } from './transfer.js';
import { loadWorld, queueLength } from './worlds.js';
import { kvGet, kvSet, nowSec } from './core/store.js';

const n = (v) => Number(v || 0);

const ago = (c, at) => (n(at) ? `${c.num(Math.max(0, Math.round((nowSec() - n(at)) / 60)))} min` : '—');

async function showClock(c, arg) {
  if (arg === 'off') await kvSet('wake_chat', '');
  else if (arg) {
    const id = Number(arg);
    const m = id < 0 ? await c.send('clock_test', '⏱', null, id) : null;
    if (!m) return c.send('clock_bad', c.t('clock_bad'));
    try { await c.call('deleteMessage', { chat_id: id, message_id: m.message_id }); } catch { /* it stays */ }
    await kvSet('wake_chat', id);
  }
  const w = await clock.waiting();
  return c.send('clock', c.t('clock', {
    chat: esc((await kvGet('wake_chat')) || '—'), tick: ago(c, await kvGet('tick_last')), wake: ago(c, await kvGet('wake_last')), due: c.num(w.nights), mail: c.num(w.mail),
  }));
}

const only = (fn) => (c, arg, msg) => (c.isOwner ? fn(c, arg, msg) : c.send('unknown_command', c.t('unknown_command'), [[c.menuBtn()]]));

// ---------- worlds ----------

async function worlds(c) {
  const rows = await db.all(sql`SELECT w.*, (SELECT count(*) FROM r_countries k WHERE k.world_id = w.id) AS k,
      (SELECT count(*) FROM r_moves m WHERE m.world_id = w.id AND m.day = w.day) AS moves FROM r_worlds w WHERE w.status <> 'ended' ORDER BY w.id LIMIT 30`);
  const icon = { live: '🟢', frozen: '🧊', forming: '🌱', importing: '📥' };
  const list = rows.map((w) => `${icon[w.status] || w.status} #${n(w.id)} · 📅 ${c.num(n(w.day) - n(w.start_day) + 1)}/${c.num(GAME.seasonDays)} · 🏳️ ${c.num(w.k)} · ⚔️ ${c.num(w.moves)}`);
  return c.show('worlds', c.t('own_worlds', { list: list.join('\n') || '—', queue: c.num(await queueLength()) }), [
    ...rows.filter((w) => ['live', 'frozen'].includes(w.status)).map((w) => [c.btn(`${c.t(w.status === 'live' ? 'btn_freeze' : 'btn_unfreeze')} #${n(w.id)}`, `ofz:${n(w.id)}`), c.btn(`${c.t('btn_backup')} #${n(w.id)}`, `obk:${n(w.id)}`)]),
    [c.menuBtn()]]);
}

async function toggle(c, [id]) {
  const w = await db.get(sql`SELECT status FROM r_worlds WHERE id = ${Number(id) || 0}`);
  const done = w && (w.status === 'live' ? await freeze(Number(id)) : await thaw(Number(id)));
  await c.answer(c.t(done ? 'own_done' : 'expired'), !done);
  return worlds(c);
}

async function backup(c, [id]) {
  const text = await exportWorld(Number(id) || 0);
  if (!text) return c.answer(c.t('expired'), true);
  await c.answer();
  return c.call('sendDocument', {
    chat_id: c.userId, document: new InputFile(Uint8Array.from(text, (ch) => ch.charCodeAt(0)), `realms-world-${Number(id)}.json`, { type: 'application/json' }), caption: c.t('own_backup', { n: c.num(id) }), parse_mode: 'HTML',
  }, 'backup');
}

/** A message that is neither text nor a command: the owner's file with the caption /import; anything else isn't for us. */
export async function onMessage(c, msg) {
  if (!c.isOwner || !msg.document || !/^\/import\b/.test(msg.caption || '')) return c.send('unknown_input', c.t('unknown_input'), [[c.menuBtn()]]);
  if (n(msg.document.file_size) > 8e6) return c.send('import_bad', c.t('own_import_bad', { why: '> 8 MB' }));
  const bytes = await c.call('getFileContent', { file_id: msg.document.file_id }, 'import');
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let text = '';
  for (let i = 0; i < b.length; i += 8192) text += String.fromCharCode(...b.subarray(i, i + 8192));
  const got = await importWorld(text);
  return got.why ? c.send('import_bad', c.t('own_import_bad', { why: esc(got.why) })) : c.send('import_ok', c.t('own_import_ok', { n: c.num(got.id), k: c.num(got.countries) }));
}

/** /country <part of a name>: the countries to rename or block, up to eight. */
async function find(c, arg) {
  const q = String(arg || '').trim().slice(0, 24);
  const rows = q ? await db.all(sql`SELECT * FROM r_countries WHERE instr(lower(name), lower(${q})) > 0 AND status <> 'setup' ORDER BY id DESC LIMIT 8`) : [];
  if (!rows.length) return c.send('own_country', '/country …\n—');
  for (const k of rows) await c.send('own_country', `${V.title(k)} — ${k.status}${k.world_id ? ` · #${n(k.world_id)}` : ''}`, ownerRow(c, k));
  return null;
}

export const commands = { clock: only(showClock), worlds: only(worlds), country: only(find) };

async function rename(c, [code]) {
  const k = await K.byCode(code);
  if (!k) return c.answer(c.t('expired'), true);
  k.name = inventName();
  await db.run(sql`UPDATE r_countries SET name = ${k.name} WHERE id = ${k.id}`);
  await db.run(sql`DELETE FROM r_reports WHERE country_id = ${k.id}`);
  return c.show('own_country', `${c.t('own_done')}\n${V.title(k)}`, ownerRow(c, k));
}

/** A blocked country can do nothing; if it stays blocked for 48 hours its land becomes free. */
async function block(c, [code]) {
  const k = await K.byCode(code);
  if (!k) return c.answer(c.t('expired'), true);
  if (k.status !== 'blocked') await db.run(sql`UPDATE r_countries SET away_since = ${nowSec()}, status = 'blocked' WHERE id = ${k.id}`);
  else {
    const world = k.world_id && k.slot !== null ? await loadWorld(k.world_id) : null;
    if (world && !world.state.countries[k.slot].gone) await db.run(sql`UPDATE r_countries SET away_since = NULL, status = 'live' WHERE id = ${k.id} AND status = 'blocked'`);
    else await db.run(sql`UPDATE r_countries SET away_since = NULL, status = 'founding', world_id = NULL, slot = NULL WHERE id = ${k.id} AND status = 'blocked'`); // its land is gone: the queue again
  }
  const now = await K.byId(k.id);
  return c.show('own_country', `${c.t('own_done')}\n${V.title(now)} — ${now.status}`, ownerRow(c, now));
}

const button = (fn) => (c, args) => (c.isOwner ? fn(c, args) : c.answer(c.t('expired'), true));
export const actions = { orn: button(rename), obl: button(block), ofz: button(toggle), obk: button(backup) };
