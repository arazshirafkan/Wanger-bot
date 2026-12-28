// Copies the players from the bot's Telegram Serverless database into this server's: users, points,
// leaderboards, words already guessed, forced-join channels, counters and the mother bot's settings.
// Rooms and logs stay behind. It only reads from the cloud. The owner runs it once, before the server's
// first start:
//   docker compose run --rm -e TGCLOUD_TOKEN=app…:… import
//   TGCLOUD_TOKEN=app…:… npm run import:cloud      (without Docker; writes to DATA_DIR, default ./data)
//
// The cloud has no export, but `tgcloud run` runs a module there without deploying it: a small reader,
// written next to the endpoints for as long as this takes, returns the rows in pages.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from '../tgcloud/schema.js';
import * as serverSchema from './schema.mjs';
import { setupDatabase, transaction } from './sdk/db.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TABLES = ['users', 'stats', 'chat_stats', 'codeword', 'channels', 'counters', 'settings', 'mother_hub'];
/* what the bot finds out again by itself, for its new address */
const SKIP_SETTINGS = ['setup', 'owner_state', 'bot_username', 'main_app', 'bot_info_at'];
const PAGE = 100;
const READER = path.join(ROOT, 'tgcloud', 'endpoints', 'zz_export.js');
const SOURCE = `import { db } from 'sdk';
import { sql } from 'sdk/db';
export default async function (input) {
  const rows = await db.all(sql\`SELECT rowid AS rowid_, * FROM \${sql.raw(input.table)} WHERE rowid > \${input.after} ORDER BY rowid LIMIT ${PAGE}\`);
  return { data: encodeURIComponent(JSON.stringify(rows)).replace(/'/g, '%27') };
}
`;

/* the CLI of node_modules (the tests put a stand-in in its place) */
function cli() {
  if (process.env.TGCLOUD_CLI) return process.env.TGCLOUD_CLI;
  const dir = path.join(ROOT, 'node_modules', '@tgcloud', 'cli');
  const { bin } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  return path.join(dir, typeof bin === 'string' ? bin : bin.tgcloud);
}

function page(table, after) {
  const out = execFileSync(process.execPath, [cli(), '--no-pager', 'run', 'endpoints/zz_export', JSON.stringify({ table, after })], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
  const m = /data['"]?:\s*['"]([^'"]*)['"]/.exec(out);
  if (!m) throw new Error(`unexpected answer while reading "${table}" (is TGCLOUD_TOKEN set?)`);
  return JSON.parse(decodeURIComponent(m[1]));
}

const dataDir = path.resolve(process.env.DATA_DIR || 'data');
fs.mkdirSync(dataDir, { recursive: true });
const database = setupDatabase([schema, serverSchema], path.join(dataDir, 'game.db'));
if (database.prepare('SELECT count(*) AS n FROM users').get().n > 0) {
  console.error(`${path.join(dataDir, 'game.db')} already has players: nothing was imported.`);
  process.exit(1);
}

const all = {};
fs.mkdirSync(path.join(ROOT, '.tgcloud'), { recursive: true }); /* the CLI works on the nearest folder that has one */
fs.writeFileSync(READER, SOURCE);
try {
  for (const table of TABLES) {
    all[table] = [];
    for (let after = 0; ;) {
      const rows = page(table, after);
      all[table].push(...rows);
      if (rows.length < PAGE) break;
      after = rows[rows.length - 1].rowid_;
    }
  }
} finally {
  fs.rmSync(READER, { force: true });
}

transaction(() => {
  for (const table of TABLES) {
    const known = new Set(database.prepare(`PRAGMA table_info("${table}")`).all().map((c) => c.name));
    let n = 0;
    for (const row of all[table]) {
      if (table === 'settings' && SKIP_SETTINGS.includes(row.key)) continue;
      const cols = Object.keys(row).filter((c) => known.has(c));
      database.prepare(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c]));
      n += 1;
    }
    console.log(`${table}: ${n}`);
  }
});
database.close();
