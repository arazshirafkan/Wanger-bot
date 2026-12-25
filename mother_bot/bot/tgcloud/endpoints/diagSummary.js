// endpoints/diagSummary — owner-only, allowlisted diagnostics for CI.
// The platform only accepts identifier-like module names (letters, digits, _), so no hyphen.
// Never return raw diagnostic entries, identifiers, names, settings, or exception text.
import { EndpointError, db } from 'sdk';
import { sql } from 'sdk/db';
import { OWNER_ID } from '../lib/config.js';
import { readDiag } from '../lib/diag.js';

export default async function (input, ctx) {
  const uid = ctx && ctx.initData && ctx.initData.user ? Number(ctx.initData.user.id) : null;
  if (uid !== OWNER_ID) throw new EndpointError('Forbidden', { code: 'FORBIDDEN' });

  const [diag, bots, users, hub, log] = await Promise.all([
    readDiag(),
    db.get(sql`SELECT count(*) AS n FROM bots`),
    db.get(sql`SELECT count(*) AS n FROM users`),
    db.get(sql`SELECT value FROM kv WHERE key = 'hub_chat'`),
    db.get(sql`SELECT value FROM kv WHERE key = 'log_chat'`),
  ]);

  // Keep this response deliberately boring: only booleans and aggregate counts.
  return {
    ok: true,
    recentUpdateCount: Array.isArray(diag.updates) ? diag.updates.length : 0,
    recentErrorCount: Array.isArray(diag.errors) ? diag.errors.length : 0,
    registeredBotCount: Number(bots && bots.n) || 0,
    registeredUserCount: Number(users && users.n) || 0,
    hubConfigured: !!(hub && hub.value),
    logConfigured: !!(log && log.value),
  };
}
