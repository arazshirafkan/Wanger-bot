import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const filename = resolve(process.env.GAME_DB_PATH || './data/wanger-game.sqlite');
mkdirSync(dirname(filename), { recursive: true });
const database = new DatabaseSync(filename);
database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

database.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL, password_hash TEXT NOT NULL, email_verified_at INTEGER,
  lang TEXT NOT NULL DEFAULT 'en', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL, revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS password_resets (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL, used_at INTEGER);
CREATE TABLE IF NOT EXISTS email_verifications (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL, used_at INTEGER
);
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY, game TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'waiting',
  creator TEXT NOT NULL DEFAULT '', seats TEXT NOT NULL DEFAULT '[]', state TEXT,
  opts TEXT NOT NULL DEFAULT '{}', meta TEXT NOT NULL DEFAULT '{}', ver INTEGER NOT NULL DEFAULT 0,
  chat TEXT, inline_id TEXT, lang TEXT NOT NULL DEFAULT 'en', deadline INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_rooms_status ON rooms(status, updated_at);
CREATE TABLE IF NOT EXISTS stats (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, game TEXT NOT NULL,
  played INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id, game)
);
CREATE INDEX IF NOT EXISTS idx_stats_game_score ON stats(game, score DESC);
CREATE TABLE IF NOT EXISTS codeword (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lang TEXT NOT NULL, mode TEXT NOT NULL, day INTEGER NOT NULL DEFAULT 0, answer TEXT NOT NULL,
  guesses TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'play', chat TEXT, updated_at INTEGER NOT NULL,
  UNIQUE(user_id,lang,mode,day)
);
CREATE TABLE IF NOT EXISTS fusion_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seed INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'play', score INTEGER NOT NULL DEFAULT 0,
  chat TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, hits INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS external_identities (provider TEXT NOT NULL, provider_subject TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, linked_at INTEGER NOT NULL, PRIMARY KEY(provider,provider_subject), UNIQUE(provider,user_id));
CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS migration_imports (telegram_user_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, payload_hash TEXT NOT NULL, imported_at INTEGER NOT NULL);
`);

export const sql = (strings, ...values) => {
  let text = '';
  const params = [];
  for (let i = 0; i < strings.length; i += 1) {
    text += strings[i];
    if (i < values.length) {
      const value = values[i];
      if (value && typeof value === 'object' && typeof value.text === 'string' && Array.isArray(value.params)) {
        text += value.text;
        params.push(...value.params);
      } else {
        text += '?';
        params.push(value);
      }
    }
  }
  return { text, params };
};

function statement(query) {
  if (!query || typeof query.text !== 'string' || !Array.isArray(query.params)) throw new TypeError('Invalid SQL statement');
  return database.prepare(query.text);
}
export const db = {
  get(query) { return statement(query).get(...query.params) || null; },
  all(query) { return statement(query).all(...query.params); },
  run(query) {
    const stmt = statement(query);
    if (/\bRETURNING\b/i.test(query.text)) {
      const rows = stmt.all(...query.params);
      return { rows, rowsAffected: rows.length };
    }
    const result = stmt.run(...query.params);
    return { rows: [], rowsAffected: Number(result.changes || 0), lastInsertRowid: result.lastInsertRowid };
  },
};
export { database };
