import assert from 'node:assert/strict';
import { rawDatabase, setupDatabase } from './sdk/db.mjs';
import * as schema from '../tgcloud/schema.js';

setupDatabase(schema);
const db = rawDatabase();

db.prepare("INSERT INTO bots (key, name) VALUES ('private-key', 'PRIVATE_BOT_NAME')").run();
db.prepare("INSERT INTO users (user_id, username) VALUES (123456789, 'PRIVATE_USERNAME')").run();
db.prepare("INSERT INTO kv (key, value) VALUES ('hub_chat', '-1001234567890')").run();
db.prepare("INSERT INTO kv (key, value) VALUES ('log_chat', '-1009876543210')").run();
db.prepare("INSERT INTO kv (key, value) VALUES ('diag_updates', ?)").run(JSON.stringify([{ kind: 'message', s: 'private update summary' }]));
db.prepare("INSERT INTO kv (key, value) VALUES ('diag_errors', ?)").run(JSON.stringify([{ err: 'PRIVATE_EXCEPTION_TEXT' }]));

const { default: diagSummary } = await import('../tgcloud/endpoints/diag-summary.js');
const { EndpointError } = await import('sdk');

await assert.rejects(
  diagSummary({}, { initData: { user: { id: 42 } } }),
  (err) => err instanceof EndpointError && err.parameters?.code === 'FORBIDDEN',
);

const result = await diagSummary({}, { initData: { user: { id: 5557901897 } } });
assert.deepEqual(result, {
  ok: true,
  recentUpdateCount: 1,
  recentErrorCount: 1,
  registeredBotCount: 1,
  registeredUserCount: 1,
  hubConfigured: true,
  logConfigured: true,
});
const serialized = JSON.stringify(result);
for (const secret of ['PRIVATE_BOT_NAME', 'PRIVATE_USERNAME', 'PRIVATE_EXCEPTION_TEXT', '123456789', '-1001234567890']) {
  assert.ok(!serialized.includes(secret), `summary leaked ${secret}`);
}
console.log('✔ diagnostics summary: owner gate, aggregate counts, allowlisted fields only');
