// endpoints/diag — owner-only diagnostics: the last updates and errors (lib/diag.js) and a few
// settings (never a token or a key). Run: npx tgcloud run endpoints/diag '{}' --ctx '{ initData: { user: { id: 5557901897 } } }'
import { EndpointError, db } from 'sdk';
import { sql } from 'sdk/db';
import { OWNER_ID } from '../lib/config.js';
import { readDiag } from '../lib/diag.js';

export default async function (input, ctx) {
  const uid = ctx && ctx.initData && ctx.initData.user ? Number(ctx.initData.user.id) : null;
  if (uid !== OWNER_ID) throw new EndpointError('Forbidden', { code: 'FORBIDDEN' });
  const d = await readDiag();
  const kv = await db.all(sql`SELECT key, value FROM kv WHERE key IN ('hub_chat', 'hub_title', 'log_chat', 'seeded', 'bot_username', 'bot_id', 'bc_on', 'due_at', 'join_on', 'auto_news') LIMIT 20`);
  const owner = await db.get(sql`SELECT user_id, started, blocked, role, state, state_at, last_seen FROM users WHERE user_id = ${OWNER_ID}`);
  const bots = await db.all(sql`SELECT key, username, hidden, last_event_at, cfg_ver, cfg_ack FROM bots ORDER BY sort LIMIT 60`);
  const users = await db.get(sql`SELECT count(*) AS n FROM users`);
  return { ...d, kv: kv.map((r) => [r.key, r.value]), owner, users: users.n, bots: bots.map((b) => [b.key, b.username || '', b.hidden, b.last_event_at, b.cfg_ver, b.cfg_ack]) };
}
