// endpoints/hubStatus — owner-only, allowlisted hub status of every bot in the catalog, for CI
// (.github/workflows/read-mother-diag-summary.yml). Only catalog keys, minutes, version numbers and
// counts: never a token, a name or username, a user or chat id, or any text the team or a bot wrote.
import { EndpointError, db } from 'sdk';
import { sql } from 'sdk/db';
import { MAX_BOTS, OWNER_ID } from '../lib/config.js';

const DAY = 86400;
const VERSION = /^\d{1,3}(\.\d{1,3}){0,3}$/; // a child reports its client version; anything else is dropped

export default async function (input, ctx) {
  const uid = ctx && ctx.initData && ctx.initData.user ? Number(ctx.initData.user.id) : null;
  if (uid !== OWNER_ID) throw new EndpointError('Forbidden', { code: 'FORBIDDEN' });

  const now = Math.floor(Date.now() / 1000);
  const rows = await db.all(sql`SELECT key, last_event_at, version, cfg_ver, cfg_ack, users_known, blocked_known, err_count
    FROM bots ORDER BY sort, key LIMIT ${MAX_BOTS}`);
  const bots = rows.map((b) => {
    const last = Number(b.last_event_at) || 0;
    return {
      key: String(b.key),
      lastReportMinutesAgo: last ? Math.max(0, Math.floor((now - last) / 60)) : null,
      clientVersion: VERSION.test(String(b.version || '')) ? String(b.version) : null,
      configVersion: Number(b.cfg_ver) || 0,
      ackedVersion: Number(b.cfg_ack) || 0,
      knownUsers: Number(b.users_known) || 0,
      blocked: Number(b.blocked_known) || 0,
      recentErrors: Number(b.err_count) || 0,
    };
  });
  return {
    ok: true,
    // the same rule as the panel's "📡 فعال در هاب (۲۴ ساعت)"
    activeOnHubLast24h: rows.filter((b) => Number(b.last_event_at) > now - DAY).length,
    bots,
  };
}
