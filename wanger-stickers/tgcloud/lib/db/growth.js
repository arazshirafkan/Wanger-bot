// Phase 7 SQL: inline search, group packs, challenges. Every query is index-backed and LIMITed.
import { db } from 'sdk';
import { sql } from 'sdk/db';

const first = (r) => (r && r.rows && r.rows[0]) || null;

export const inline = {
  /**
   * Stickers for an inline query: the user's own Telegram packs first, then gallery packs. `q` is
   * matched against the emojis and keywords JSON (already lower case); '' = the user's newest.
   */
  async search(userId, q, limit) {
    const like = `%${String(q).replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const own = await db.all(sql`
      SELECT i.id, i.file_id, i.format FROM pack_items i JOIN packs p ON p.id = i.pack_id
      WHERE p.tg_id = ${userId} AND p.platform = 'telegram' AND p.kind != 'emoji'
        AND (${q} = '' OR lower(i.emojis) LIKE ${like} ESCAPE '\\' OR lower(i.keywords) LIKE ${like} ESCAPE '\\')
      ORDER BY p.updated_at DESC, i.position LIMIT ${limit}`);
    if (own.length >= limit) return own;
    const pub = await db.all(sql`
      SELECT i.id, i.file_id, i.format FROM pack_items i JOIN packs p ON p.id = i.pack_id
      WHERE p.gallery_at IS NOT NULL AND p.gallery_hidden = 0 AND p.tg_id != ${userId} AND p.kind != 'emoji'
        AND (${q} = '' OR lower(i.emojis) LIKE ${like} ESCAPE '\\' OR lower(i.keywords) LIKE ${like} ESCAPE '\\')
      ORDER BY p.likes DESC, i.position LIMIT ${limit - own.length}`);
    return [...own, ...pub];
  },
};

export const groups = {
  get: (chatId) => db.get(sql`SELECT * FROM group_packs WHERE chat_id = ${chatId}`),
  byPack: (packId) => db.get(sql`SELECT * FROM group_packs WHERE pack_id = ${packId}`),
  create: (chatId, packId, by, title, now) => db.run(sql`
    INSERT INTO group_packs (chat_id, pack_id, created_by, title, added, created_at) VALUES (${chatId}, ${packId}, ${by}, ${title}, 1, ${now})
    ON CONFLICT (chat_id) DO NOTHING`).then((r) => r.rowsAffected > 0),
  bump: (chatId) => db.run(sql`UPDATE group_packs SET added = added + 1 WHERE chat_id = ${chatId}`),
  remove: (chatId) => db.run(sql`DELETE FROM group_packs WHERE chat_id = ${chatId}`),
  removeByPack: (packId) => db.run(sql`DELETE FROM group_packs WHERE pack_id = ${packId}`),
};

export const challenges = {
  open: () => db.get(sql`SELECT * FROM challenges WHERE status = 'open' ORDER BY id DESC LIMIT 1`),
  get: (id) => db.get(sql`SELECT * FROM challenges WHERE id = ${id}`),
  recent: (n) => db.all(sql`SELECT * FROM challenges ORDER BY id DESC LIMIT ${n}`),
  async create(title, days, prize, now) {
    const r = await db.run(sql`
      INSERT INTO challenges (title, status, prize_days, created_at, ends_at) VALUES (${title}, 'open', ${prize}, ${now}, ${now + days * 86400}) RETURNING *`);
    return first(r);
  },
  /** Closes once (the conditional UPDATE is the claim). */
  close: (id, winners, now) => db.run(sql`
    UPDATE challenges SET status = 'closed', closed_at = ${now}, winners = ${JSON.stringify(winners)} WHERE id = ${id} AND status = 'open'`).then((r) => r.rowsAffected > 0),
  /** One entry per person per challenge (a new pick replaces the old one). */
  async enter(id, packId, userId, now) {
    await db.run(sql`DELETE FROM challenge_entries WHERE challenge_id = ${id} AND tg_id = ${userId}`);
    await db.run(sql`INSERT INTO challenge_entries (challenge_id, pack_id, tg_id, at) VALUES (${id}, ${packId}, ${userId}, ${now}) ON CONFLICT DO NOTHING`);
  },
  entryOf: (id, userId) => db.get(sql`SELECT * FROM challenge_entries WHERE challenge_id = ${id} AND tg_id = ${userId}`),
  count: (id) => db.get(sql`SELECT count(*) AS n FROM challenge_entries WHERE challenge_id = ${id}`).then((r) => (r ? Number(r.n) : 0)),
  /** Entries by gallery likes (packs still in the gallery). */
  top: (id, n) => db.all(sql`
    SELECT e.pack_id, e.tg_id, p.title, p.tg_name, p.likes FROM challenge_entries e JOIN packs p ON p.id = e.pack_id
    WHERE e.challenge_id = ${id} AND p.gallery_at IS NOT NULL AND p.gallery_hidden = 0
    ORDER BY p.likes DESC, e.at ASC LIMIT ${n}`),
};
