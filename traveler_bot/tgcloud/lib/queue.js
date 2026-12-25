// Whose turn is it: lamps, the order of the queue, telling a group a day ahead, and honest estimates.
// Order: a place kept after nobody opened, then groups that never had the traveler, then the longest wait;
// a group visited in the last REVISIT_SEC only when nobody else waits. A told ("called") group keeps its turn.
import { db, deactivate, getGroup, gsend, n, nowSec, rowG, sql, t, tryCall } from './base.js';
import { DAY_FROM, DAY_TO, HOUR, MIN, MIN_MEMBERS, NOTICE_SEC, RETRY_SEC, REVISIT_MIN_SEC, REVISIT_SEC, ROAD_SEC } from './config.js';
import { num } from './core/text.js';
import { kvGet } from './core/store.js';
import { arrive, cycleFor, getT, guestOf, stayFor, vkeyOf, waitUntil } from './travelers.js';
import { voice } from './voices.js';

const localMin = (at, offsetMin) => (((Math.floor(at / 60) + offsetMin) % 1440) + 1440) % 1440;
export const isDay = (at, offsetMin) => {
  const m = localMin(at, offsetMin);
  return m >= DAY_FROM * 60 && m < DAY_TO * 60;
};
/** `at`, or the next local morning when that is at night. */
export function dayTime(at, offsetMin) {
  if (isDay(at, offsetMin)) return at;
  return at + ((DAY_FROM * 60 - localMin(at, offsetMin) + 1440) % 1440) * 60;
}
export function clockText(at, offsetMin) {
  const m = localMin(at, offsetMin);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export const litCount = async (lang) => n((await db.get(sql`SELECT count(*) AS c FROM tv_groups WHERE lang = ${lang} AND active = 1 AND lamp IN ('on', 'called')`)).c);

/** People in the group without this bot, or null when Telegram didn't say. */
export async function people(c, g) {
  const count = await tryCall(c, 'getChatMemberCount', { chat_id: g.chatId });
  return count === null ? null : n(count) - 1;
}

/** Lights the lamp: 'lit', 'already' or 'few'. */
export async function light(c, g) {
  const count = await people(c, g);
  if (count !== null && count < MIN_MEMBERS) return 'few';
  const r = await db.run(sql`UPDATE tv_groups SET lamp = 'on', queued_at = ${nowSec()}, no_show = 0, held = 0, active = 1, pending_by = NULL WHERE gid = ${g.gid} AND lamp = 'off'`);
  if (r.rowsAffected > 0) await plan(c, g.lang);
  return r.rowsAffected > 0 ? 'lit' : 'already';
}
/** Puts it out; a guest who is already there finishes the visit. */
export const putOut = (gid) => db.run(sql`UPDATE tv_groups SET lamp = 'off', held = 0 WHERE gid = ${gid} AND lamp IN ('on', 'called')`);

const RANK = (now) => sql`CASE WHEN held = 1 THEN 0 WHEN visits = 0 THEN 1 WHEN last_visit_at <= ${now - REVISIT_SEC} THEN 2 ELSE 3 END`;

/** When the traveler can be somewhere new, after everyone already called. */
async function freeAt(T, lit) {
  const now = nowSec();
  let at = Math.max(T.dueAt, now);
  if (T.state === 'knock') at = Math.max(T.dueAt, now) + T.staySec + ROAD_SEC;
  if (T.state === 'visit') at = Math.max(T.openedAt + T.staySec, now) + ROAD_SEC;
  const last = await db.get(sql`SELECT max(eta_at) AS e FROM tv_groups WHERE lang = ${T.lang} AND active = 1 AND lamp = 'called' AND gid <> ${T.gid || 0}`);
  if (last && last.e) at = Math.max(at, n(last.e)) + cycleFor(lit);
  return at;
}

/** Tells the groups whose turn comes within NOTICE_SEC. A short queue simply gets a shorter notice. */
export async function plan(c, lang) {
  for (let i = 0; i < 6; i += 1) {
    const T = await getT(lang);
    if (!T) return;
    const now = nowSec();
    const free = Math.max(await freeAt(T, await litCount(lang)), now + HOUR);
    if (free > now + NOTICE_SEC) return;
    const r = await db.run(sql`UPDATE tv_groups SET lamp = 'called', called_at = ${now} WHERE lamp = 'on' AND gid = (
      SELECT gid FROM tv_groups WHERE lang = ${lang} AND active = 1 AND lamp = 'on' AND not_before <= ${free} AND gid <> ${T.gid || 0}
      ORDER BY ${RANK(now)}, queued_at, gid LIMIT 1) RETURNING *`);
    const g = rowG(r.rows[0]);
    if (!g) return;
    const eta = dayTime(free, g.offsetMin);
    await db.run(sql`UPDATE tv_groups SET eta_at = ${eta} WHERE gid = ${g.gid}`);
    if (T.state === 'road') await waitUntil(T, T.dueAt ? Math.min(Math.max(T.dueAt, now + 1), eta) : eta);
    const v = voice(lang);
    const sent = await gsend(c, g, 'notice', `${t(lang, g.visits ? 'notice_back' : 'notice', { name: v.name, when: about(lang, eta - now) })}\n\n<i>${t(lang, 'fiction', { name: v.name })}</i>`);
    if (sent.kind === 'gone') await deactivate(g.gid);
  }
}

/** "~5 h" / "~3 d" */
export function about(lang, sec) {
  if (sec < 36 * HOUR) return t(lang, 'dur_h', { n: num(lang, Math.max(1, Math.round(sec / HOUR))) });
  return t(lang, 'dur_d', { n: num(lang, Math.round(sec / 86400)) });
}

/** How long until the traveler reaches g: { from, to } in seconds (an honest range), or null when its lamp is out. */
export async function estimate(g) {
  if (!g.active || (g.lamp !== 'on' && g.lamp !== 'called')) return null;
  const now = nowSec();
  if (g.lamp === 'called') return { from: Math.max(HOUR, g.etaAt - now), to: Math.max(HOUR, g.etaAt - now) };
  const T = await getT(g.lang);
  if (!T) return null;
  const lit = await litCount(g.lang);
  const rank = g.held ? 0 : g.visits === 0 ? 1 : g.lastVisitAt <= now - REVISIT_SEC ? 2 : 3;
  const r = await db.get(sql`SELECT count(*) AS c FROM tv_groups WHERE lang = ${g.lang} AND active = 1 AND lamp = 'on' AND gid <> ${g.gid}
    AND (${RANK(now)} < ${rank} OR (${RANK(now)} = ${rank} AND queued_at < ${g.queuedAt}))`);
  const wait = Math.max((await freeAt(T, lit)) - now, g.notBefore - now, HOUR) + n(r.c) * cycleFor(lit);
  return { from: wait, to: Math.round(wait * 1.4) };
}
export function etaText(lang, e) {
  const a = about(lang, e.from);
  const b = about(lang, e.to);
  return a === b ? a : `${a} – ${b}`;
}

/** The traveler is on the road and it is time: the next called group where it is daytime. Returns the new row or null. */
export async function goNext(c, T) {
  const now = nowSec();
  const blocked = n(await kvGet('tv_block'));
  if (blocked > now) {
    await waitUntil(T, blocked);
    return null;
  }
  await plan(c, T.lang);
  const rows = (await db.all(sql`SELECT * FROM tv_groups WHERE lang = ${T.lang} AND active = 1 AND lamp = 'called' ORDER BY eta_at LIMIT 8`)).map(rowG);
  let next = 0;
  const later = (at) => {
    next = next ? Math.min(next, at) : at;
  };
  for (const g of rows) {
    if (g.etaAt - 30 * MIN > now) {
      later(g.etaAt - 30 * MIN);
      continue;
    }
    if (!isDay(now, g.offsetMin)) {
      later(dayTime(now, g.offsetMin));
      continue;
    }
    const count = await people(c, g);
    if (count !== null && count < MIN_MEMBERS) {
      await putOut(g.gid);
      continue;
    }
    if (await guestOf(g.gid)) continue;
    const moved = await arrive(T, g.gid, stayFor(await litCount(T.lang)));
    if (moved) return { T: moved, g: await getGroup(g.gid) };
    return null; // someone else moved it, or the group changed this moment
  }
  await waitUntil(T, next);
  return null;
}

/** The group's side of a finished trip; repeating it changes nothing (last_trip). */
export async function settle(T, outcome) {
  const now = nowSec();
  const once = sql`gid = ${T.gid} AND last_trip < ${T.trip}`;
  await db.run(sql`UPDATE tv_visits SET ended_at = ${now}, outcome = ${outcome} WHERE vkey = ${vkeyOf(T)} AND outcome IS NULL`);
  if (outcome === 'done') {
    await db.run(sql`UPDATE tv_groups SET last_trip = ${T.trip}, visits = visits + 1, last_visit_at = ${now}, queued_at = ${now}, not_before = ${now + REVISIT_MIN_SEC},
      held = 0, no_show = 0, lamp = CASE WHEN lamp = 'called' THEN 'on' ELSE lamp END WHERE ${once}`);
  } else if (outcome === 'noshow') {
    await db.run(sql`UPDATE tv_groups SET last_trip = ${T.trip}, not_before = ${now + RETRY_SEC}, held = CASE WHEN no_show = 0 THEN 1 ELSE 0 END,
      lamp = CASE WHEN lamp <> 'called' THEN lamp WHEN no_show = 0 THEN 'on' ELSE 'off' END, no_show = no_show + 1 WHERE ${once}`);
  } else if (outcome === 'unsure') {
    await db.run(sql`UPDATE tv_groups SET last_trip = ${T.trip}, not_before = ${now + HOUR}, held = 1, lamp = CASE WHEN lamp = 'called' THEN 'on' ELSE lamp END WHERE ${once}`);
  } else {
    await db.run(sql`UPDATE tv_groups SET last_trip = ${T.trip} WHERE ${once}`);
    await deactivate(T.gid);
  }
}
