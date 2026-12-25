// The owner's own commands, in private: /clock (the tick channel and what waits). Others get "unknown command".
import { db } from 'sdk';
import { sql } from 'sdk/db';
import * as clock from './clock.js';
import * as K from './countries.js';
import { inventName } from './names.js';
import { ownerRow } from './politics.js';
import * as V from './views.js';
import { esc } from './core/text.js';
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

export const commands = { clock: only(showClock) };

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
  await db.run(sql`UPDATE r_countries SET away_since = CASE WHEN status = 'blocked' THEN NULL ELSE ${nowSec()} END,
    status = CASE WHEN status <> 'blocked' THEN 'blocked' WHEN slot IS NOT NULL THEN 'live' ELSE 'setup' END WHERE id = ${k.id}`);
  const now = await K.byId(k.id);
  return c.show('own_country', `${c.t('own_done')}\n${V.title(now)} — ${now.status}`, ownerRow(c, now));
}

const button = (fn) => (c, args) => (c.isOwner ? fn(c, args) : c.answer(c.t('expired'), true));
export const actions = { orn: button(rename), obl: button(block) };
