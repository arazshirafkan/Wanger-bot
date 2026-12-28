// Google accounts, browser sessions and the two sign-in flows (docs in AGENTS.md, "Own server"):
//   website:  /auth/google → Google → /auth/callback → a session cookie;
//   Mini App: a one-time ticket link opened in the browser → Google → /auth/callback → the Google account
//             is linked to that Telegram account (Google refuses to sign anyone in inside a webview).
// Everything here is synchronous SQLite in one process, so each function is atomic.
import { BEST_GAMES, isWebId, WEB_ID_MIN } from '../tgcloud/lib/config.js';
import { randomToken, sha256 } from './google.mjs';
import { rawDatabase, transaction } from './sdk/db.mjs';

export const SESSION_SEC = 30 * 86400;
const FLOW_SEC = 10 * 60;
const TICKET_SEC = 15 * 60;

const now = () => Math.floor(Date.now() / 1000);
const get = (sql, ...args) => rawDatabase().prepare(sql).get(...args) || null;
const run = (sql, ...args) => Number(rawDatabase().prepare(sql).run(...args).changes);

export const accountOf = (userId) => get('SELECT * FROM accounts WHERE user_id = ?', userId);

/* ---------- sessions (the website) ---------- */

export function createSession(accountId) {
  const token = randomToken();
  run('INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)', sha256(token), accountId, now(), now() + SESSION_SEC);
  return token;
}

/** The account a session cookie belongs to; `renew`: the cookie should be sent again (at most once a day). */
export function sessionAccount(token) {
  if (!token) return null;
  const hash = sha256(token);
  const row = get('SELECT a.*, s.expires_at AS session_expires FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.expires_at > ?', hash, now());
  if (!row) return null;
  const renew = row.session_expires < now() + SESSION_SEC - 86400;
  if (renew) run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', now() + SESSION_SEC, hash);
  return { account: row, renew };
}

export const endSession = (token) => token && run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));

/* ---------- the ticket the Mini App opens in the browser ---------- */

export function createTicket(user, lang) {
  const token = randomToken();
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').slice(0, 64) || String(user.id);
  run('INSERT INTO auth_tickets (token_hash, user_id, name, lang, expires_at) VALUES (?, ?, ?, ?, ?)', sha256(token), user.id, user.username ? `${name} (@${user.username})` : name, lang, now() + TICKET_SEC);
  return token;
}

export const readTicket = (token) => (token ? get('SELECT * FROM auth_tickets WHERE token_hash = ? AND expires_at > ?', sha256(token), now()) : null);

/* ---------- a sign-in on its way through Google ---------- */

export function startFlow({ browser, telegramId = null, payload = '', lang }) {
  const f = { state: randomToken(), nonce: randomToken(), verifier: randomToken() };
  run('INSERT INTO auth_flows (state_hash, browser_hash, nonce, verifier, telegram_id, payload, lang, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    sha256(f.state), sha256(browser), f.nonce, f.verifier, telegramId, payload, lang, now() + FLOW_SEC);
  return f;
}

/** The flow `state` belongs to, once, and only for the browser that started it. */
export function takeFlow(state, browser) {
  if (!state || !browser) return null;
  const f = get('SELECT * FROM auth_flows WHERE state_hash = ? AND browser_hash = ? AND expires_at > ?', sha256(state), sha256(browser), now());
  if (f) run('DELETE FROM auth_flows WHERE state_hash = ?', f.state_hash);
  return f;
}

/* ---------- accounts ---------- */

function insertAccount(person, userId) {
  const t = now();
  const id = Number(rawDatabase().prepare('INSERT INTO accounts (google_sub, email, name, user_id, created_at, last_login) VALUES (?, ?, ?, ?, ?, ?)')
    .run(person.sub, person.email, person.name || null, userId, t, t).lastInsertRowid);
  if (userId === null) run('UPDATE accounts SET user_id = ? WHERE id = ?', WEB_ID_MIN + id, id);
  return get('SELECT * FROM accounts WHERE id = ?', id);
}

/** Website sign-in: the person's account, made on their first visit. */
export function signIn(person) {
  return transaction(() => {
    const a = get('SELECT * FROM accounts WHERE google_sub = ?', person.sub);
    if (!a) return insertAccount(person, null);
    run('UPDATE accounts SET email = ?, name = ?, last_login = ? WHERE id = ?', person.email, person.name || null, now(), a.id);
    return get('SELECT * FROM accounts WHERE id = ?', a.id);
  });
}

/**
 * Links the person's Google account to a Telegram account: { ok: true }, or { ok: false, code }:
 * TAKEN — this Google account belongs to another Telegram account; OTHER — this Telegram account has
 * another Google account. A website account of that Google account is merged into the Telegram one.
 */
export function linkTelegram(person, telegramId) {
  return transaction(() => {
    const mine = accountOf(telegramId);
    const a = get('SELECT * FROM accounts WHERE google_sub = ?', person.sub);
    if (mine && (!a || a.id !== mine.id)) return { ok: false, code: 'OTHER' };
    if (a && !isWebId(a.user_id) && a.user_id !== telegramId) return { ok: false, code: 'TAKEN' };
    if (!a) insertAccount(person, telegramId);
    else {
      if (a.user_id !== telegramId) mergePlayer(a.user_id, telegramId);
      run('UPDATE accounts SET user_id = ?, email = ?, name = ?, last_login = ? WHERE id = ?', telegramId, person.email, person.name || null, now(), a.id);
    }
    run('DELETE FROM auth_tickets WHERE user_id = ?', telegramId);
    return { ok: true };
  });
}

/** Undoes linkTelegram (the Mini App's "use another Google account"); the player keeps their games and points. */
export function unlinkTelegram(telegramId) {
  return transaction(() => {
    const a = accountOf(telegramId);
    if (!a) return;
    run('DELETE FROM sessions WHERE account_id = ?', a.id);
    run('DELETE FROM accounts WHERE id = ?', a.id);
  });
}

/* Moves everything the website player `from` has to the Telegram player `to` (inside a transaction). */
function mergePlayer(from, to) {
  run(`INSERT INTO stats (user_id, game, played, wins, losses, draws, score, updated_at)
    SELECT ?, game, played, wins, losses, draws, score, updated_at FROM stats WHERE user_id = ?
    ON CONFLICT(user_id, game) DO UPDATE SET played = stats.played + excluded.played, wins = stats.wins + excluded.wins,
      losses = stats.losses + excluded.losses, draws = stats.draws + excluded.draws,
      score = CASE WHEN stats.game IN (${BEST_GAMES.map((g) => `'${g}'`).join(', ')}) THEN MAX(stats.score, excluded.score) ELSE stats.score + excluded.score END,
      updated_at = MAX(stats.updated_at, excluded.updated_at)`, to, from);
  run('DELETE FROM stats WHERE user_id = ?', from);
  run('UPDATE OR IGNORE codeword SET user_id = ? WHERE user_id = ?', to, from);
  run('DELETE FROM codeword WHERE user_id = ?', from);
  run('UPDATE fusion_runs SET user_id = ? WHERE user_id = ?', to, from);
  run('UPDATE messages SET user_id = ? WHERE user_id = ?', to, from);
  const swap = (id) => (id === from ? to : id);
  for (const r of rawDatabase().prepare("SELECT id, creator, seats, meta FROM rooms WHERE status <> 'expired' AND instr(seats, ?) > 0").all(String(from))) {
    const seats = JSON.parse(r.seats);
    /* the same person in both seats (playing against themself): leave that room as it is */
    if (seats.some((s) => s && s.id === to)) continue;
    const meta = JSON.parse(r.meta);
    for (const s of seats) if (s) s.id = swap(s.id);
    for (const k of ['rematch', 'pinged']) if (Array.isArray(meta[k])) meta[k] = meta[k].map(swap);
    run('UPDATE rooms SET creator = ?, seats = ?, meta = ?, ver = ver + 1 WHERE id = ?', swap(r.creator), JSON.stringify(seats), JSON.stringify(meta), r.id);
  }
  run('DELETE FROM users WHERE user_id = ?', from);
}

/** Forgets expired sessions, tickets and flows (every hour). */
export function cleanUp() {
  for (const t of ['sessions', 'auth_tickets', 'auth_flows']) run(`DELETE FROM ${t} WHERE expires_at <= ?`, now());
}
