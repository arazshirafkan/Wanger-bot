// The owner's own commands, in private: /clock (the tick channel and what waits). Others get "unknown command".
import * as clock from './clock.js';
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
export const actions = {};
