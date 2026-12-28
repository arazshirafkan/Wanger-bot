// Telegram's side of the own server: checking the Mini App's init data, and receiving updates by long
// polling and handing each to its handler (tgcloud/handlers/<update type>.js), as the platform would.
import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { callApi } from './sdk/api.mjs';

const INIT_DATA_SEC = 48 * 3600; /* how long after opening the Mini App its init data is accepted */

/**
 * The init data as endpoints get it, or null when it wasn't signed by Telegram for this bot or is too old
 * (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).
 */
export function verifyInitData(raw, token, now = Date.now() / 1000) {
  const q = new URLSearchParams(String(raw || ''));
  const hash = q.get('hash') || '';
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  q.delete('hash');
  const check = [...q.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  if (!timingSafeEqual(createHmac('sha256', secret).update(check).digest(), Buffer.from(hash, 'hex'))) return null;
  const at = Number(q.get('auth_date'));
  if (!(at > now - INIT_DATA_SEC)) return null;
  try {
    const out = { user: JSON.parse(q.get('user')), auth_date: at };
    for (const k of ['chat_instance', 'chat_type', 'start_param', 'query_id']) if (q.get(k)) out[k] = q.get(k);
    return Number.isInteger(out.user?.id) ? out : null;
  } catch {
    return null;
  }
}

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/**
 * Starts receiving updates. `handlers`: { message: fn, … }. One person's updates are handled in order,
 * different people's at the same time. Gives { stop } (finishes what has arrived and confirms it).
 */
export function startPolling(handlers, { timeoutSec = 50, log = console } = {}) {
  let running = true;
  let offset = 0;
  const busy = new Map(); // person → the promise of their last update

  function handle(update) {
    const type = Object.keys(handlers).find((k) => update[k]);
    if (!type) return;
    const p = update[type];
    const who = (p.from && p.from.id) || (p.chat && p.chat.id) || 0;
    const job = (busy.get(who) || Promise.resolve())
      .then(() => handlers[type](p, { update }))
      .catch((err) => log.error(`${type} handler: ${(err && err.stack) || err}`))
      .finally(() => { if (busy.get(who) === job) busy.delete(who); });
    busy.set(who, job);
  }

  const loop = (async () => {
    let wait = 1000;
    while (running) {
      try {
        const updates = await callApi('getUpdates', { offset, timeout: timeoutSec, allowed_updates: Object.keys(handlers) }, (timeoutSec + 15) * 1000);
        for (const u of updates) {
          offset = u.update_id + 1;
          handle(u);
        }
        wait = 1000;
        while (running && busy.size > 200) await sleep(50);
      } catch (err) {
        if (!running) return;
        if (err.code === 401) log.error('Telegram refused the bot token (BOT_TOKEN)');
        else if (err.code === 409) log.error(`Another program receives this bot's updates (Telegram Serverless, or a second copy of this server): ${err.description}`);
        else log.error(`getUpdates failed: ${err.message}`);
        await sleep(err.parameters?.retry_after ? err.parameters.retry_after * 1000 : wait);
        wait = Math.min(wait * 2, 30000);
      }
    }
  })();

  return {
    async stop() {
      running = false;
      if (offset) await callApi('getUpdates', { offset, timeout: 0, limit: 1 }, 5000).catch(() => {});
      await Promise.race([Promise.allSettled([loop, ...busy.values()]), sleep(8000)]);
    },
  };
}
