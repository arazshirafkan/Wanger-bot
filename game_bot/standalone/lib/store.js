import { database } from './db.js';
export const nowSec = () => Math.floor(Date.now() / 1000);
export async function bumpCounter(key, amount = 1) {
  database.prepare('INSERT INTO counters(key,n) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET n=n+excluded.n').run(key, amount);
}
export async function recordResult(userId, game, add, _chat = null, best = false) {
  const a = { played: 0, wins: 0, losses: 0, draws: 0, score: 0, ...add };
  database.prepare(`INSERT INTO stats(user_id,game,played,wins,losses,draws,score,updated_at)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id,game) DO UPDATE SET
    played=played+excluded.played,wins=wins+excluded.wins,losses=losses+excluded.losses,
    draws=draws+excluded.draws,score=${best ? 'MAX(stats.score,excluded.score)' : 'stats.score+excluded.score'},
    updated_at=excluded.updated_at`).run(userId,game,a.played,a.wins,a.losses,a.draws,a.score,nowSec());
}
