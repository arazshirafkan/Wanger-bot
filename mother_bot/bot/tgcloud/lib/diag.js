// Diagnostics the owner (or Claude, through `npx tgcloud run endpoints/diag`) can read, because the
// platform keeps no logs we can see later: the last updates the bot received (kind, a short summary,
// how long it took, what failed) and the last exceptions with the start of their stack. Two small kv
// rings; no message text and no secrets are stored.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { kvGet } from './store.js';
import { nowSec, parseJson, truncate } from './util.js';

const KEEP_UPDATES = 25;
const KEEP_ERRORS = 15;

async function push(key, item, keep) {
  const list = parseJson(await kvGet(key), []);
  list.push(item);
  const value = JSON.stringify(list.slice(-keep));
  await db.run(sql`INSERT INTO kv (key, value) VALUES (${key}, ${value}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
}

/** Records an exception. Never throws. */
export async function noteError(where, err) {
  try {
    const stack = String((err && (err.stack || err.message)) || err).split('\n').slice(0, 6).join(' | ');
    await push('diag_errors', { t: nowSec(), where: truncate(String(where), 80), err: truncate(stack, 700) }, KEEP_ERRORS);
  } catch {
    // diagnostics must never break an update
  }
}

/** Records one update: kind, a summary without user text, duration, and the failed Bot API calls. */
export async function noteUpdate(kind, summary, ctx, started) {
  try {
    const failed = (ctx && ctx.trace ? ctx.trace : []).filter((e) => e.ok === false).map((e) => `${e.m}(${e.view || ''}): ${truncate(e.err || '', 120)}`);
    const item = { t: nowSec(), kind, s: truncate(String(summary || ''), 80), ms: Date.now() - started, calls: ctx && ctx.trace ? ctx.trace.length : 0 };
    if (failed.length) item.failed = failed.slice(0, 4);
    await push('diag_updates', item, KEEP_UPDATES);
  } catch {
    // never mind
  }
}

/** The shape of an incoming object: its keys, and for nested objects their keys and ids (no text). */
export function shapeOf(v, depth = 0) {
  if (v === null || typeof v !== 'object') return typeof v === 'string' ? `str(${v.length})` : `${typeof v}:${String(v).slice(0, 20)}`;
  if (depth >= 2) return Array.isArray(v) ? `array(${v.length})` : `{${Object.keys(v).join(',')}}`;
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === 'text' || k === 'first_name' || k === 'last_name' || k === 'username' || k === 'title') out[k] = typeof x === 'string' ? `str(${x.length})` : typeof x;
    else out[k] = shapeOf(x, depth + 1);
  }
  return out;
}

export async function noteShape(key, v) {
  try {
    await db.run(sql`INSERT INTO kv (key, value) VALUES (${key}, ${JSON.stringify(shapeOf(v)).slice(0, 3000)}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
  } catch {
    // never mind
  }
}

export async function readDiag() {
  return {
    now: nowSec(),
    updates: parseJson(await kvGet('diag_updates'), []),
    errors: parseJson(await kvGet('diag_errors'), []),
    lastCallback: parseJson(await kvGet('diag_cb_shape'), null),
    lastCallbackCtx: parseJson(await kvGet('diag_cb_ctx'), null),
    lastMessage: parseJson(await kvGet('diag_msg_shape'), null),
    lastMessageCtx: parseJson(await kvGet('diag_msg_ctx'), null),
  };
}
