/*
 * Bot-wide settings and small state in aegis_kv. Keys:
 *   data_version   data migrations applied (lib/core/migrations.js)
 *   join_enabled   '1' / '0' — forced join on or off
 *   join_rev       bumped on every change to the forced-join list (invalidates cached passes)
 *   bot_id, bot_username   from getMe, cached
 *   gc_at          last housekeeping run
 *   err_notify_at  last time the owner was told about a failure
 *   cmd_rev        revision of the command menus set with setMyCommands (cmd_prog: how far a new revision has got,
 *                  a few calls per private message — core/commands.js; owner_cmd_rev: the owner's own menu)
 *   beat_at        the last heartbeat (endpoints/bcLive.js «beat», from an outside scheduler)
 *   abk_on, abk_at, abk_off   the automatic weekly backup: '0' when off; when the last one started; the
 *                  next part of the chats while one is being sent ('' when idle) — ui/admin.js autoBackup
 *   wake_*, tick_last   the self-wake and the outside clock (core/tg.js)
 *   desc_rev       revision of the bot's descriptions (setMyDescription / setMyShortDescription; desc_prog: how far)
 *   gv_cfg, gv_seen  the gifts to the creator: the owner's settings (JSON) and the last gift the owner has seen
 *   shutdown       '1' while the owner has shut Aegis down (/shutdown); shutdown_at, shutdown_by,
 *                  activated_at
 * all(ctx) reads every key once per update and caches it on ctx. Per-chat state does not belong
 * here (it would crowd the bot-wide keys out of all()'s LIMIT): use settings.claim and the chat's rows.
 */
import { db } from 'sdk';
import { sql } from 'sdk/db';

export async function all(ctx) {
  if (ctx && ctx.kv) return ctx.kv;
  const rows = await db.all(sql`SELECT key, value FROM aegis_kv LIMIT 200`);
  const out = {};
  for (const r of rows) out[r.key] = r.value;
  if (ctx) ctx.kv = out;
  return out;
}

export async function get(key) {
  const r = await db.get(sql`SELECT value FROM aegis_kv WHERE key = ${key}`);
  return r ? r.value : null;
}

export async function set(ctx, key, value) {
  const v = value === null || value === undefined ? null : String(value);
  await db.run(sql`INSERT INTO aegis_kv (key, value) VALUES (${key}, ${v}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
  if (ctx && ctx.kv) ctx.kv[key] = v;
}

export async function incr(ctx, key, by = 1) {
  const step = Math.trunc(Number(by)) || 0;
  const r = await db.run(sql`INSERT INTO aegis_kv (key, value) VALUES (${key}, ${String(step)})
    ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(COALESCE(aegis_kv.value, '0') AS INTEGER) + CAST(${String(step)} AS INTEGER) AS TEXT) RETURNING value`);
  const v = r.rows[0].value;
  if (ctx && ctx.kv) ctx.kv[key] = v;
  return Number(v);
}

/* Compare-and-set: moves `key` from `from` to `to`; true for exactly one caller. */
export async function swap(ctx, key, from, to) {
  const r = await db.run(sql`UPDATE aegis_kv SET value = ${String(to)} WHERE key = ${key} AND value = ${String(from)}`);
  if (r.rowsAffected && ctx && ctx.kv) ctx.kv[key] = String(to);
  return r.rowsAffected > 0;
}

/*
 * True for exactly one caller per `interval` seconds: the key holds the last claim time and the
 * claim is a conditional write, so concurrent invocations can't both win.
 */
export async function claim(key, now, interval) {
  await db.run(sql`INSERT INTO aegis_kv (key, value) VALUES (${key}, '0') ON CONFLICT(key) DO NOTHING`);
  const r = await db.run(sql`UPDATE aegis_kv SET value = ${String(now)}
    WHERE key = ${key} AND CAST(COALESCE(value, '0') AS INTEGER) <= ${now - interval}`);
  return r.rowsAffected > 0;
}
