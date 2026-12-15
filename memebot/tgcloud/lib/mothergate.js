/*
 * The mother bot's gate for inline mode, in one query (inline_query fires on every keystroke and
 * the inline budget is a few queries, see test/e2e.mjs). True when the mother has banned this user
 * or closed the bot; slow mode doesn't apply to typing. It reads the storage of lib/mother.js
 * (keys 'cfg' and 'ban:<user id>' in mother_hub, see its gate()); the router then asks the full
 * gate for the notice and checks staff, only on that rare path.
 */
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { HUB_CHAT } from './mother.js';

export async function motherMayBlock(userId, nowSec) {
  if (!HUB_CHAT) return false;
  try {
    const rows = await db.all(sql`SELECT key, value FROM mother_hub WHERE key IN ('cfg', ${`ban:${Number(userId)}`}) LIMIT 2`);
    for (const r of rows) {
      if (r.key === 'cfg') {
        let cfg = null;
        try {
          cfg = JSON.parse(r.value);
        } catch {
          cfg = null;
        }
        if (cfg && cfg.mode === 'closed' && (!Number(cfg.until) || Number(cfg.until) > nowSec)) return true;
      } else if (r.value !== null && (Number(r.value) === 0 || Number(r.value) > nowSec)) {
        return true;
      }
    }
    return false;
  } catch (err) {
    /* fail-open, like lib/mother.js: a hub problem never stops the bot */
    console.warn(`mother inline gate failed: ${String((err && err.message) || err)}`);
    return false;
  }
}
