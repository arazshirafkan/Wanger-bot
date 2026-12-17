/*
 * Phase 4 queries: likes, per-week and per-day counters (leaderboards, meme of the day), profile
 * stats. Same rules as lib/store.js: sql`…` only, index-backed, LIMITed.
 * The ranking score is uses + LIKE_WEIGHT × likes, both on memes (all time) and in the counters.
 * Only approved (public) memes feed the counters; memes.uses / likes / score are kept for all.
 */
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { APPROVED, KEEP_DAYS, KEEP_WEEKS, LIKE_WEIGHT } from './config.js';
import { tehranDay, tehranWeek } from './util.js';

/* Adds uses / likes to a meme's week and day counters and to its uploader's week (at time t). */
export async function bumpStats(memeId, uploaderId, t, uses, likes) {
  const week = tehranWeek(t);
  const score = uses + LIKE_WEIGHT * likes;
  await db.run(sql`
    INSERT INTO meme_week (week, meme_id, uses, likes, score) VALUES (${week}, ${memeId}, ${uses}, ${likes}, ${score})
    ON CONFLICT(week, meme_id) DO UPDATE SET uses = meme_week.uses + excluded.uses, likes = meme_week.likes + excluded.likes, score = meme_week.score + excluded.score`);
  await db.run(sql`
    INSERT INTO user_week (week, user_id, uses, likes, score) VALUES (${week}, ${uploaderId}, ${uses}, ${likes}, ${score})
    ON CONFLICT(week, user_id) DO UPDATE SET uses = user_week.uses + excluded.uses, likes = user_week.likes + excluded.likes, score = user_week.score + excluded.score`);
  await db.run(sql`
    INSERT INTO meme_day (day, meme_id, score) VALUES (${tehranDay(t)}, ${memeId}, ${score})
    ON CONFLICT(day, meme_id) DO UPDATE SET score = meme_day.score + excluded.score`);
}

/* ---------- likes ---------- */

export const hasLiked = async (uid, memeId) => !!(await db.get(sql`SELECT meme_id FROM likes WHERE user_id = ${uid} AND meme_id = ${memeId}`));

/* Likes or unlikes. Returns { liked, likes } (likes = the meme's new total), or null if the meme
   is gone. An unlike is taken off the week and day the like was given in. */
export async function toggleLike(uid, memeId, t) {
  const m = await db.get(sql`SELECT id, uploader_id, status FROM memes WHERE id = ${memeId}`);
  if (!m) return null;
  const prev = await db.get(sql`SELECT created_at FROM likes WHERE user_id = ${uid} AND meme_id = ${memeId}`);
  let liked;
  let changed = false;
  if (prev) {
    const r = await db.run(sql`DELETE FROM likes WHERE user_id = ${uid} AND meme_id = ${memeId}`);
    changed = r.rowsAffected > 0;
    if (r.rowsAffected) {
      await db.run(sql`UPDATE memes SET likes = likes - 1, score = score - ${LIKE_WEIGHT} WHERE id = ${memeId} AND likes > 0`);
      if (m.status === APPROVED) await bumpStats(memeId, m.uploader_id, prev.created_at, 0, -1);
    }
    liked = false;
  } else {
    const r = await db.run(sql`INSERT INTO likes (user_id, meme_id, created_at) VALUES (${uid}, ${memeId}, ${t}) ON CONFLICT(user_id, meme_id) DO NOTHING`);
    changed = r.rowsAffected > 0;
    if (r.rowsAffected) {
      await db.run(sql`UPDATE memes SET likes = likes + 1, score = score + ${LIKE_WEIGHT} WHERE id = ${memeId}`);
      if (m.status === APPROVED) await bumpStats(memeId, m.uploader_id, t, 0, 1);
    }
    liked = true;
  }
  const after = await db.get(sql`SELECT likes FROM memes WHERE id = ${memeId}`);
  return { liked, likes: after ? after.likes : 0, changed };
}

/* ---------- leaderboards ---------- */

export const topMemes = (week, limit) => db.all(sql`
  SELECT w.meme_id AS id, w.uses AS uses, w.likes AS likes, w.score AS score, m.kind AS kind, m.keywords AS keywords
  FROM meme_week w JOIN memes m ON m.id = w.meme_id
  WHERE w.week = ${week} AND w.score > 0 AND m.status = ${APPROVED}
  ORDER BY w.score DESC, w.meme_id DESC LIMIT ${limit}`);

export const topUploaders = (week, limit) => db.all(sql`
  SELECT w.user_id AS id, w.uses AS uses, w.likes AS likes, w.score AS score, u.first_name AS first_name, u.lb_hidden AS hidden
  FROM user_week w LEFT JOIN users u ON u.id = w.user_id
  WHERE w.week = ${week} AND w.score > 0 AND coalesce(u.banned, 0) = 0
  ORDER BY w.score DESC, w.user_id LIMIT ${limit}`);

/* ---------- profiles ---------- */

/* A user's public memes: how many, total uses, total likes. */
export const profileStats = (uid) => db.get(sql`
  SELECT count(*) AS memes, coalesce(sum(uses), 0) AS uses, coalesce(sum(likes), 0) AS likes
  FROM memes WHERE uploader_id = ${uid} AND status = ${APPROVED}`);

/* This week's points and rank (null rank = no points yet). */
export async function weekRank(uid, week) {
  const me = await db.get(sql`SELECT score FROM user_week WHERE week = ${week} AND user_id = ${uid}`);
  if (!me || me.score <= 0) return { score: 0, rank: null };
  const above = await db.get(sql`SELECT count(*) AS n FROM user_week WHERE week = ${week} AND score > ${me.score}`);
  return { score: me.score, rank: above.n + 1 };
}

export async function setLbHidden(uid, hidden) {
  await db.run(sql`UPDATE users SET lb_hidden = ${hidden ? 1 : 0} WHERE id = ${uid}`);
}

/* ---------- meme of the day ---------- */

const MOTD_COLS = sql`m.id AS id, m.kind AS kind, m.file_id AS file_id, m.keywords AS keywords, m.uses AS uses, m.likes AS likes`;

/* The best public meme of `day` (by that day's score), not posted since day `since`. */
export const pickOfDay = (day, since) => db.get(sql`
  SELECT ${MOTD_COLS} FROM meme_day d JOIN memes m ON m.id = d.meme_id
  WHERE d.day = ${day} AND d.score > 0 AND m.status = ${APPROVED} AND m.id NOT IN (SELECT meme_id FROM motd WHERE day > ${since})
  ORDER BY d.score DESC, m.id DESC LIMIT 1`);

export const pickOfWeek = (week, since) => db.get(sql`
  SELECT ${MOTD_COLS} FROM meme_week w JOIN memes m ON m.id = w.meme_id
  WHERE w.week = ${week} AND w.score > 0 AND m.status = ${APPROVED} AND m.id NOT IN (SELECT meme_id FROM motd WHERE day > ${since})
  ORDER BY w.score DESC, m.id DESC LIMIT 1`);

export const pickOfAllTime = (since) => db.get(sql`
  SELECT ${MOTD_COLS} FROM memes m
  WHERE m.status = ${APPROVED} AND m.id NOT IN (SELECT meme_id FROM motd WHERE day > ${since})
  ORDER BY m.score DESC, m.id DESC LIMIT 1`);

export async function recordMotd(day, memeId, chatId, msgId, t) {
  await db.run(sql`INSERT INTO motd (day, meme_id, chat_id, msg_id, posted_at) VALUES (${day}, ${memeId}, ${chatId}, ${msgId}, ${t}) ON CONFLICT(day) DO NOTHING`);
}

/* Drops counters older than KEEP_DAYS / KEEP_WEEKS (index range deletes). */
export async function pruneStats(t) {
  await db.run(sql`DELETE FROM meme_day WHERE day < ${tehranDay(t) - KEEP_DAYS}`);
  await db.run(sql`DELETE FROM meme_week WHERE week < ${tehranWeek(t) - KEEP_WEEKS}`);
  await db.run(sql`DELETE FROM user_week WHERE week < ${tehranWeek(t) - KEEP_WEEKS}`);
}

/* ---------- Phase 7: invites ---------- */

/* A new user came through someone's invite link: sets ref_by once and counts it for the inviter.
   Returns the inviter's new count, or null (already invited, self, unknown or banned inviter). */
export async function recordInvite(uid, refBy) {
  if (uid === refBy) return null;
  const inviter = await db.get(sql`SELECT id FROM users WHERE id = ${refBy} AND banned = 0`);
  if (!inviter) return null;
  const r = await db.run(sql`UPDATE users SET ref_by = ${refBy} WHERE id = ${uid} AND ref_by IS NULL`);
  if (!r.rowsAffected) return null;
  const n = await db.run(sql`UPDATE users SET ref_n = ref_n + 1 WHERE id = ${refBy} RETURNING ref_n`);
  return n.rows.length ? n.rows[0].ref_n : null;
}

/* The users who invited the most (partial index idx_users_ref), banned ones left out. */
export const topInviters = (limit) => db.all(sql`
  SELECT id, first_name, lb_hidden AS hidden, ref_n FROM users WHERE ref_n > 0 AND banned = 0 ORDER BY ref_n DESC, id LIMIT ${limit}`);

/* A meme sent through inline mode (counts the free sends before forced join applies). */
export async function addSend(uid) {
  await db.run(sql`UPDATE users SET sends = sends + 1 WHERE id = ${uid}`);
}

/* ---------- Phase 7: meme requests ---------- */

const REQ_COLS = sql`r.id AS id, r.user_id AS user_id, r.text AS text, r.status AS status, r.created_at AS created_at, r.meme_id AS meme_id, u.first_name AS first_name`;

export async function addRequest(uid, text, t) {
  const r = await db.run(sql`INSERT INTO requests (user_id, text, status, created_at) VALUES (${uid}, ${text}, 'open', ${t}) RETURNING id`);
  return r.rows[0].id;
}

export const countOpenOf = async (uid, since) => (await db.get(sql`
  SELECT count(*) AS n FROM requests WHERE user_id = ${uid} AND status = 'open' AND created_at >= ${since}`)).n;

export const countOpen = async (since) => (await db.get(sql`SELECT count(*) AS n FROM requests WHERE status = 'open' AND created_at >= ${since}`)).n;

/* Open requests newer than `since`, newest first. */
export const openRequests = (since, limit, offset) => db.all(sql`
  SELECT ${REQ_COLS} FROM requests r LEFT JOIN users u ON u.id = r.user_id
  WHERE r.status = 'open' AND r.created_at >= ${since} ORDER BY r.id DESC LIMIT ${limit} OFFSET ${offset}`);

export const getRequest = (id) => db.get(sql`SELECT ${REQ_COLS} FROM requests r LEFT JOIN users u ON u.id = r.user_id WHERE r.id = ${id}`);

/* open → done (compare-and-set: one meme fulfils a request once). */
export async function closeRequest(id, memeId, by, t) {
  const r = await db.run(sql`UPDATE requests SET status = 'done', meme_id = ${memeId}, done_by = ${by}, done_at = ${t} WHERE id = ${id} AND status = 'open'`);
  return r.rowsAffected > 0;
}

export async function deleteRequest(id) {
  const r = await db.run(sql`UPDATE requests SET status = 'deleted' WHERE id = ${id} AND status = 'open'`);
  return r.rowsAffected > 0;
}

/* ---------- Phase 8: experience points and awards ---------- */

/* Adds XP (never below 0). Returns { before, after }, or null if the user has no row. */
export async function addXp(uid, n) {
  const r = await db.run(sql`
    UPDATE users SET xp = CASE WHEN xp + ${n} < 0 THEN 0 ELSE xp + ${n} END WHERE id = ${uid} RETURNING xp`);
  if (!r.rows.length) return null;
  const after = r.rows[0].xp;
  return { before: Math.max(0, after - n), after };
}

/* An award (battle / challenge / request) counted once. True when new. */
export async function addAward(uid, kind, ref, t) {
  const r = await db.run(sql`INSERT INTO awards (user_id, kind, ref, at) VALUES (${uid}, ${kind}, ${ref}, ${t}) ON CONFLICT(user_id, kind, ref) DO NOTHING`);
  return r.rowsAffected > 0;
}

export async function awardCounts(uid) {
  const rows = await db.all(sql`SELECT kind, count(*) AS n FROM awards WHERE user_id = ${uid} GROUP BY kind LIMIT 10`);
  return Object.fromEntries(rows.map((r) => [r.kind, r.n]));
}

/* The best meme and the totals of a user's public memes uploaded since `since` (the year card). */
export const yearStats = (uid, since) => db.get(sql`
  SELECT count(*) AS memes, coalesce(sum(uses), 0) AS uses, coalesce(sum(likes), 0) AS likes
  FROM memes WHERE uploader_id = ${uid} AND created_at >= ${since} AND status = ${APPROVED}`);
export const yearBest = (uid, since) => db.get(sql`
  SELECT id, keywords, uses, likes FROM memes WHERE uploader_id = ${uid} AND created_at >= ${since} AND status = ${APPROVED}
  ORDER BY score DESC, id DESC LIMIT 1`);
export const yearKinds = (uid, since) => db.all(sql`
  SELECT kind, count(*) AS n FROM memes WHERE uploader_id = ${uid} AND created_at >= ${since} GROUP BY kind ORDER BY n DESC LIMIT 5`);
export const topMemeUses = async (uid) => (await db.get(sql`SELECT coalesce(max(uses), 0) AS n FROM memes WHERE uploader_id = ${uid} AND status = ${APPROVED}`)).n;
export const xpRank = async (xp) => (await db.get(sql`SELECT count(*) AS n FROM users WHERE xp > ${xp}`)).n + 1;

/* ---------- Phase 8: battles ---------- */

const BATTLE_COLS = sql`id, day, a_id, b_id, a_votes, b_votes, status, winner_id, chat_id, msg_id, created_at`;
export const openBattle = () => db.get(sql`SELECT ${BATTLE_COLS} FROM battles WHERE status = 'open' ORDER BY id DESC LIMIT 1`);
export const battleById = (id) => db.get(sql`SELECT ${BATTLE_COLS} FROM battles WHERE id = ${id}`);
export const battleOfDay = (day) => db.get(sql`SELECT ${BATTLE_COLS} FROM battles WHERE day = ${day}`);
export const recentWinners = (limit) => db.all(sql`
  SELECT b.id AS id, b.day AS day, b.a_votes AS a_votes, b.b_votes AS b_votes, m.id AS meme_id, m.keywords AS keywords
  FROM battles b JOIN memes m ON m.id = b.winner_id WHERE b.status = 'done' ORDER BY b.id DESC LIMIT ${limit}`);

/* Two public memes for a new battle: a random place among those not in a battle since `sinceDay`. */
export async function battlePair(sinceDay) {
  const top = await db.get(sql`SELECT max(id) AS n FROM memes`);
  if (!top || !top.n) return [];
  const start = 1 + Math.floor(Math.random() * top.n);
  const fresh = sql`status = ${APPROVED} AND id NOT IN (SELECT a_id FROM battles WHERE day >= ${sinceDay}) AND id NOT IN (SELECT b_id FROM battles WHERE day >= ${sinceDay})`;
  const cols = sql`id, kind, file_id, keywords, likes, uses, uploader_id`;
  let rows = await db.all(sql`SELECT ${cols} FROM memes WHERE ${fresh} AND id >= ${start} ORDER BY id LIMIT 2`);
  if (rows.length < 2) rows = [...rows, ...(await db.all(sql`SELECT ${cols} FROM memes WHERE ${fresh} AND id < ${start} ORDER BY id LIMIT ${2 - rows.length}`))];
  return rows;
}

/* A new battle for `day` (null if one exists already: the day is UNIQUE). */
export async function createBattle(day, aId, bId, t) {
  const r = await db.run(sql`INSERT INTO battles (day, a_id, b_id, status, created_at) VALUES (${day}, ${aId}, ${bId}, 'open', ${t}) ON CONFLICT(day) DO NOTHING RETURNING id`);
  return r.rows.length ? r.rows[0].id : null;
}

export async function setBattlePost(id, chatId, msgId) {
  await db.run(sql`UPDATE battles SET chat_id = ${chatId}, msg_id = ${msgId} WHERE id = ${id}`);
}

/* open → done with the winner (null on a tie). Compare-and-set: only one update closes it. */
export async function closeBattle(id, winnerId) {
  const r = await db.run(sql`UPDATE battles SET status = 'done', winner_id = ${winnerId} WHERE id = ${id} AND status = 'open'`);
  return r.rowsAffected > 0;
}

/* A vote (or a switch). Returns { a, b, pick, changed } with the new totals. */
export async function vote(battleId, uid, pick, t) {
  const prev = await db.get(sql`SELECT pick FROM battle_votes WHERE battle_id = ${battleId} AND user_id = ${uid}`);
  if (prev && prev.pick === pick) {
    const b = await battleById(battleId);
    return { a: b.a_votes, b: b.b_votes, pick, changed: false };
  }
  await db.run(sql`
    INSERT INTO battle_votes (battle_id, user_id, pick, at) VALUES (${battleId}, ${uid}, ${pick}, ${t})
    ON CONFLICT(battle_id, user_id) DO UPDATE SET pick = excluded.pick, at = excluded.at`);
  const da = (pick === 'a' ? 1 : 0) - (prev && prev.pick === 'a' ? 1 : 0);
  const dbv = (pick === 'b' ? 1 : 0) - (prev && prev.pick === 'b' ? 1 : 0);
  const r = await db.run(sql`UPDATE battles SET a_votes = a_votes + ${da}, b_votes = b_votes + ${dbv} WHERE id = ${battleId} AND status = 'open' RETURNING a_votes, b_votes`);
  if (!r.rows.length) return null;
  return { a: r.rows[0].a_votes, b: r.rows[0].b_votes, pick, changed: true };
}

/* ---------- Phase 8: keyword alerts ---------- */

export const listSubs = (uid) => db.all(sql`SELECT id, word FROM subs WHERE user_id = ${uid} ORDER BY id LIMIT 20`);
export const countSubs = async (uid) => (await db.get(sql`SELECT count(*) AS n FROM subs WHERE user_id = ${uid}`)).n;
export async function addSub(uid, word, t) {
  const r = await db.run(sql`INSERT INTO subs (user_id, word, created_at) VALUES (${uid}, ${word}, ${t}) ON CONFLICT(user_id, word) DO NOTHING`);
  return r.rowsAffected > 0;
}
export async function removeSub(id, uid) {
  const r = await db.run(sql`DELETE FROM subs WHERE id = ${id} AND user_id = ${uid}`);
  return r.rowsAffected > 0;
}

const TOP = String.fromCodePoint(0x10ffff);

/* Who wants to hear about this meme: a subscribed word is a prefix of one of its words. */
export const subscribersOf = (memeId, limit) => db.all(sql`
  SELECT s.user_id AS uid, min(s.id) AS sub_id, min(s.word) AS word FROM meme_words w
  JOIN subs s ON s.word <= w.word AND w.word < s.word || ${TOP}
  WHERE w.meme_id = ${memeId} GROUP BY s.user_id LIMIT ${limit}`);

/* One of the user's alerts for today (atomic). Today's count, or null when the limit is reached. */
export async function consumeAlert(uid, day, max) {
  const r = await db.run(sql`
    UPDATE users SET alert_n = CASE WHEN alert_day = ${day} THEN alert_n + 1 ELSE 1 END, alert_day = ${day}
    WHERE id = ${uid} AND blocked = 0 AND banned = 0 AND (alert_day != ${day} OR alert_n < ${max})
    RETURNING alert_n, lang`);
  return r.rows.length ? r.rows[0] : null;
}

/* ---------- Phase 8: groups ---------- */

export async function upsertGroup(chatId, title, t) {
  await db.run(sql`
    INSERT INTO groups (chat_id, title, added_at, active) VALUES (${chatId}, ${title || null}, ${t}, 1)
    ON CONFLICT(chat_id) DO UPDATE SET title = excluded.title, active = 1`);
}
export async function leaveGroup(chatId) {
  await db.run(sql`UPDATE groups SET active = 0, daily = 0 WHERE chat_id = ${chatId}`);
}
export const getGroup = (chatId) => db.get(sql`SELECT chat_id, title, active, daily, daily_day FROM groups WHERE chat_id = ${chatId}`);
export async function setGroupDaily(chatId, on) {
  await db.run(sql`UPDATE groups SET daily = ${on ? 1 : 0} WHERE chat_id = ${chatId}`);
}
export const countGroups = async () => (await db.get(sql`SELECT count(*) AS n FROM groups WHERE active = 1`)).n;

/* Groups due their daily meme (partial index idx_groups_daily), claimed for `day` one by one. */
export const dueGroups = (day, limit) => db.all(sql`SELECT chat_id FROM groups WHERE daily = 1 AND active = 1 AND daily_day < ${day} ORDER BY daily_day, chat_id LIMIT ${limit}`);
export async function claimGroupDay(chatId, day) {
  const r = await db.run(sql`UPDATE groups SET daily_day = ${day} WHERE chat_id = ${chatId} AND daily_day < ${day}`);
  return r.rowsAffected > 0;
}

/* One AI request of a group today (atomic). Today's count, or null at the limit. */
export async function consumeGroupAi(chatId, day, max) {
  const r = await db.run(sql`
    UPDATE groups SET ai_n = CASE WHEN ai_day = ${day} THEN ai_n + 1 ELSE 1 END, ai_day = ${day}
    WHERE chat_id = ${chatId} AND (ai_day != ${day} OR ai_n < ${max})
    RETURNING ai_n`);
  return r.rows.length ? r.rows[0].ai_n : null;
}

/* ---------- Phase 8: personal sticker pack ---------- */

/* The user's stickers (favourites they can see, and their own uploads) not in their pack yet. */
export const packCandidates = (uid, limit) => db.all(sql`
  SELECT m.id AS id, m.file_id AS file_id FROM memes m
  WHERE m.kind = 'sticker' AND (m.status = ${APPROVED} OR m.uploader_id = ${uid})
    AND (m.uploader_id = ${uid} OR m.id IN (SELECT meme_id FROM favorites WHERE user_id = ${uid}))
    AND m.id NOT IN (SELECT meme_id FROM pack_items WHERE user_id = ${uid})
  ORDER BY m.id LIMIT ${limit}`);
export const countPack = async (uid) => (await db.get(sql`SELECT count(*) AS n FROM pack_items WHERE user_id = ${uid}`)).n;
export async function addPackItem(uid, memeId, t) {
  await db.run(sql`INSERT INTO pack_items (user_id, meme_id, at) VALUES (${uid}, ${memeId}, ${t}) ON CONFLICT(user_id, meme_id) DO NOTHING`);
}

/* ---------- Phase 8: the weekly challenge ---------- */

/* Public memes tagged `tag` (an index word '#…') uploaded since `start`, by points of `week`. */
export const challengeEntries = (tag, start, week, limit) => db.all(sql`
  SELECT m.id AS id, m.kind AS kind, m.file_id AS file_id, m.keywords AS keywords, m.likes AS likes, m.uses AS uses,
    m.uploader_id AS uploader_id, coalesce(w.score, 0) AS points
  FROM meme_words t JOIN memes m ON m.id = t.meme_id
  LEFT JOIN meme_week w ON w.meme_id = m.id AND w.week = ${week}
  WHERE t.word = ${tag} AND m.status = ${APPROVED} AND m.created_at >= ${start}
  ORDER BY points DESC, m.likes DESC, m.id LIMIT ${limit}`);
