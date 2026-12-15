import assert from 'node:assert/strict';
import { rawDatabase, setupDatabase } from './sdk/db.mjs';
import * as schema from '../tgcloud/schema.js';

setupDatabase(schema);
const db = rawDatabase();

const NOW = 1_800_000_000;
Date.now = () => NOW * 1000;
const insert = db.prepare(`INSERT INTO bots (key, name, username, sort, token, status_note, mode_msg, health_note,
  last_event_at, version, cfg_ver, cfg_ack, users_known, blocked_known, err_count)
  VALUES (:key, :name, :username, :sort, :token, 'PRIVATE_NOTE', 'PRIVATE_MODE_MSG', 'PRIVATE_HEALTH',
  :last, :version, :cfgVer, :cfgAck, :users, :blocked, :errs)`);
insert.run({ key: 'todo', name: 'PRIVATE_BOT_NAME', username: 'private_username', sort: 1, token: '123:PRIVATE_TOKEN',
  last: NOW - 150, version: '1.0.0', cfgVer: 6, cfgAck: 6, users: 3, blocked: 1, errs: 0 });
insert.run({ key: 'xdl', name: 'X', username: 'x', sort: 2, token: null,
  last: NOW - 2 * 86400, version: '<b>PRIVATE_VERSION</b>', cfgVer: 2, cfgAck: 1, users: 0, blocked: 0, errs: 4 });
insert.run({ key: 'never', name: 'N', username: '', sort: 3, token: null,
  last: 0, version: null, cfgVer: 0, cfgAck: 0, users: 0, blocked: 0, errs: 0 });

const { default: hubStatus } = await import('../tgcloud/endpoints/hubStatus.js');
const { EndpointError } = await import('sdk');

await assert.rejects(
  hubStatus({}, { initData: { user: { id: 42 } } }),
  (err) => err instanceof EndpointError && err.parameters?.code === 'FORBIDDEN',
);

const result = await hubStatus({}, { initData: { user: { id: 5557901897 } } });
assert.deepEqual(result, {
  ok: true,
  activeOnHubLast24h: 1,
  bots: [
    { key: 'todo', lastReportMinutesAgo: 2, clientVersion: '1.0.0', configVersion: 6, ackedVersion: 6, knownUsers: 3, blocked: 1, recentErrors: 0 },
    { key: 'xdl', lastReportMinutesAgo: 2880, clientVersion: null, configVersion: 2, ackedVersion: 1, knownUsers: 0, blocked: 0, recentErrors: 4 },
    { key: 'never', lastReportMinutesAgo: null, clientVersion: null, configVersion: 0, ackedVersion: 0, knownUsers: 0, blocked: 0, recentErrors: 0 },
  ],
});
const serialized = JSON.stringify(result);
for (const secret of ['PRIVATE_BOT_NAME', 'private_username', 'PRIVATE_TOKEN', 'PRIVATE_NOTE', 'PRIVATE_MODE_MSG', 'PRIVATE_HEALTH', 'PRIVATE_VERSION']) {
  assert.ok(!serialized.includes(secret), `hub status leaked ${secret}`);
}
console.log('✔ hub status: owner gate, per-bot keys, minutes, versions and counts only');
