// Countries and citizens: a group becomes a country, its people become citizens.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { isMember } from './core/join.js';
import { nowSec } from './core/store.js';
import { call, isApiError } from './core/tg.js';
import { inventName } from './names.js';
import { AWAY_SEC, COLORS, dayOf, EMBLEMS, MIN_CITIZENS, SWITCH_EVERY_DAYS, SWITCH_WAIT_DAYS } from './rules.js';
import { joinLive, openWorlds } from './worlds.js';

const n = (v) => Number(v || 0);
const fix = (r) => (r ? { ...r, id: n(r.id), chat_id: n(r.chat_id), world_id: r.world_id === null ? null : n(r.world_id), slot: r.slot === null ? null : n(r.slot), color: n(r.color), emblem: n(r.emblem) } : null);

export const byChat = async (chatId) => fix(await db.get(sql`SELECT * FROM r_countries WHERE chat_id = ${chatId}`));
export const byId = async (id) => fix(await db.get(sql`SELECT * FROM r_countries WHERE id = ${id}`));
export const byCode = async (code) => fix(await db.get(sql`SELECT * FROM r_countries WHERE code = ${String(code || '').slice(0, 20)}`));
export const citizen = (userId) => db.get(sql`SELECT * FROM r_citizens WHERE user_id = ${userId}`);
export const citizenCount = async (id) => n((await db.get(sql`SELECT count(*) AS c FROM r_citizens WHERE country_id = ${id}`)).c);

export const movedCount = async (id, day) => n((await db.get(sql`SELECT count(*) AS c FROM r_moves m JOIN r_citizens z ON z.user_id = m.user_id WHERE z.country_id = ${id} AND m.day = ${day} AND m.country_id = ${id}`)).c);

const ABC = 'abcdefghjkmnpqrstuvwxyz23456789';
const newCode = () => Array.from({ length: 10 }, () => ABC[Math.floor(Math.random() * ABC.length)]).join('');

/** The group's country, made (as an unfinished one) on first contact. */
export async function ensure(chatId, lang) {
  const now = nowSec();
  await db.run(sql`INSERT INTO r_countries (chat_id, code, name, color, emblem, lang, created_at)
    VALUES (${chatId}, ${newCode()}, ${inventName()}, ${Math.floor(Math.random() * COLORS.length)}, ${Math.floor(Math.random() * EMBLEMS.length)}, ${lang}, ${now})
    ON CONFLICT(chat_id) DO NOTHING`);
  return byChat(chatId);
}

/** The bot was removed from the group: its country has AWAY_SEC to come back. */
export const leave = (chatId) => db.run(sql`UPDATE r_countries SET away_since = ${nowSec()} WHERE chat_id = ${chatId} AND away_since IS NULL`);

/** The bot is (back) in the group. A country whose land was already given up starts again from the queue. */
export async function comeBack(chatId) {
  await db.run(sql`UPDATE r_countries SET away_since = NULL WHERE chat_id = ${chatId} AND away_since IS NOT NULL`);
  await db.run(sql`UPDATE r_countries SET world_id = NULL, slot = NULL,
    status = CASE WHEN EXISTS (SELECT 1 FROM r_citizens z WHERE z.country_id = r_countries.id) THEN 'founding' ELSE 'setup' END
    WHERE chat_id = ${chatId} AND status = 'gone'`);
}

/** A group became a supergroup: the country moves to the new id. Both of Telegram's messages about it may come, in any order. */
export async function migrate(from, to) {
  if (!from || !to) return;
  // the new id may already have an empty row of its own (the bot "joined" the supergroup first)
  await db.run(sql`DELETE FROM r_countries WHERE chat_id = ${to} AND status IN ('setup', 'founding')
    AND EXISTS (SELECT 1 FROM r_countries o WHERE o.chat_id = ${from})
    AND NOT EXISTS (SELECT 1 FROM r_citizens z WHERE z.country_id = r_countries.id)`);
  await db.run(sql`UPDATE OR IGNORE r_countries SET chat_id = ${to}, away_since = NULL WHERE chat_id = ${from}`);
}

/** 'yes', 'no', or 'unknown' when Telegram won't tell (the bot isn't an admin there). */
export async function inGroup(c, chatId, userId) {
  try {
    return isMember(await call(c, 'getChatMember', { chat_id: chatId, user_id: userId }, 'member')) ? 'yes' : 'no';
  } catch (err) {
    if (isApiError(err) && err.code === 400 && /user not found|member not found|participant|user_id_invalid/i.test(err.description)) return 'no';
    return 'unknown';
  }
}

/** Is this person an admin of the group right now? Asked every time, never remembered. */
export async function isAdmin(c, chatId, userId) {
  try {
    const m = await call(c, 'getChatMember', { chat_id: chatId, user_id: userId }, 'admin');
    return m.status === 'creator' || m.status === 'administrator';
  } catch {
    try {
      const list = await call(c, 'getChatAdministrators', { chat_id: chatId }, 'admins');
      return list.some((m) => m.user && Number(m.user.id) === Number(userId));
    } catch {
      return false;
    }
  }
}

/**
 * Someone presses "become a citizen". Gives 'ok', 'already', 'ask' (a citizen elsewhere: pressing again moves
 * them), 'moved', 'no_switch' (moved already this season) or 'lost' (a race; press again).
 */
export async function enroll(userId, country, now = nowSec()) {
  const day = dayOf(now);
  const r = await db.run(sql`INSERT INTO r_citizens (user_id, country_id, active_from, checked_at, joined_at)
    VALUES (${userId}, ${country.id}, ${day}, ${now}, ${now}) ON CONFLICT(user_id) DO NOTHING`);
  if (r.rowsAffected) return 'ok';
  const z = await citizen(userId);
  if (!z) return 'lost';
  if (n(z.country_id) === country.id) return 'already';
  const old = await byId(z.country_id);
  // leaving a country that no longer exists, or never got anywhere, costs nothing, but doesn't shorten a wait
  const free = !old || ['setup', 'founding', 'gone', 'blocked'].includes(old.status);
  if (!free && z.switched_day !== null && n(z.switched_day) > day - SWITCH_EVERY_DAYS) return 'no_switch';
  if (!(n(z.move_to) === country.id && n(z.move_ask_at) > now - 120)) {
    await db.run(sql`UPDATE r_citizens SET move_to = ${country.id}, move_ask_at = ${now} WHERE user_id = ${userId}`);
    return 'ask';
  }
  const m = await db.run(sql`UPDATE r_citizens SET country_id = ${country.id}, active_from = CASE WHEN ${free ? 1 : 0} = 1 THEN max(active_from, ${day}) ELSE ${day + SWITCH_WAIT_DAYS} END,
      switched_day = CASE WHEN ${free ? 1 : 0} = 1 THEN switched_day ELSE ${day} END, move_to = NULL, move_ask_at = NULL, checked_at = ${now}
    WHERE user_id = ${userId} AND country_id = ${z.country_id}`);
  if (!m.rowsAffected) return 'lost';
  await db.run(sql`DELETE FROM r_commanders WHERE user_id = ${userId} AND country_id = ${z.country_id}`);
  // a move already made for the old country today no longer counts
  await db.run(sql`DELETE FROM r_moves WHERE user_id = ${userId} AND day = ${day} AND country_id = ${z.country_id}
    AND day > COALESCE((SELECT sealed_day FROM r_worlds w WHERE w.id = r_moves.world_id), 0)`);
  return 'moved';
}

/** A named country with enough citizens gets in line for a world. Gives 'joined' (on the map tonight), 'open' (a new world started), 'queue' or null. */
export async function tryQueue(country, now = nowSec()) {
  const r = await db.run(sql`UPDATE r_countries SET status = 'queue', queued_at = ${now}
    WHERE id = ${country.id} AND status = 'founding' AND (SELECT count(*) FROM r_citizens z WHERE z.country_id = ${country.id}) >= ${MIN_CITIZENS}`);
  if (!r.rowsAffected) return null;
  if (await joinLive(country, now)) return 'joined';
  return (await openWorlds(now)) ? 'open' : 'queue';
}

/** Everything about one person, gone. The world's history only has sums, so it stays whole. */
export async function forget(userId) {
  for (const q of [
    sql`DELETE FROM r_moves WHERE user_id = ${userId}`,
    sql`DELETE FROM r_commanders WHERE user_id = ${userId}`,
    sql`DELETE FROM r_reports WHERE user_id = ${userId}`,
    sql`UPDATE r_countries SET founder = NULL WHERE founder = ${userId}`,
    sql`DELETE FROM r_citizens WHERE user_id = ${userId}`,
  ]) await db.run(q);
}

/** Is the country's land to be given up tonight? (its own admins deleted it, or the bot has been away too long by the end of `day`) */
export const goneBy = (country, endSec) => country.status === 'gone' || (country.away_since !== null && n(country.away_since) + AWAY_SEC <= endSec);
