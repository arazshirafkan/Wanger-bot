import { endpoint } from '../lib/endpoint.js';
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { getSettings, nowSec } from '../lib/store.js';

const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

export default endpoint(async (_input, env) => {
  const settings = await getSettings();
  const secret = settings.migration_secret;
  if (!secret) throw new Error('Migration signing key has not been provisioned by the owner.');
  const telegramUserId = String(env.user.user_id);
  const stats = await db.all(sql`SELECT game, played, wins, losses, draws, score FROM stats WHERE user_id = ${env.user.user_id} LIMIT 20`);
  const codeword = await db.all(sql`SELECT lang, mode, day, answer, guesses, status, updated_at FROM codeword WHERE user_id = ${env.user.user_id} ORDER BY updated_at DESC LIMIT 50`);
  const payload = {
    version: 1,
    telegramUserId,
    exportedAt: nowSec(),
    profile: { lang: env.user.lang },
    stats: stats.map((row) => ({ game: row.game, played: Number(row.played), wins: Number(row.wins), losses: Number(row.losses), draws: Number(row.draws), score: Number(row.score) })),
    codeword: codeword.map((row) => ({ lang: row.lang, mode: row.mode, day: Number(row.day), answer: row.answer, guesses: row.guesses, status: row.status, updatedAt: Number(row.updated_at) })),
  };
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(JSON.stringify(payload))));
  return { payload, signature };
}, { join: false });
