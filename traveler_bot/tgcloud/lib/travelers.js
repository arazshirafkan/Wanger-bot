// The only code that moves a traveler. Each move is one conditional UPDATE of its row: of two updates that
// try the same move, one wins and the other changes nothing (docs/DESIGN.md, part 1).
import { db, n, nowSec, sql } from './base.js';
import { HOUR, KNOCK_SEC, ROAD_SEC, STAGE_AT, STAY } from './config.js';
import { LANGS } from './core/i18n.js';

export function rowT(r) {
  if (!r) return null;
  return {
    lang: r.lang, trip: n(r.trip), state: r.state, gid: r.gid === null || r.gid === undefined ? null : n(r.gid), stage: n(r.stage), dueAt: n(r.due_at),
    openedAt: n(r.opened_at), staySec: n(r.stay_sec), route: r.route, opens: n(r.opens),
  };
}
export const vkeyOf = (T) => `${T.lang}${T.trip}`;
/** "fa12" -> { lang, trip } or null */
export function parseVkey(s) {
  const m = /^([a-z]{2})(\d{1,9})$/.exec(String(s || ''));
  return m ? { lang: m[1], trip: Number(m[2]) } : null;
}

export async function seed() {
  for (const lang of LANGS) await db.run(sql`INSERT OR IGNORE INTO tv_travelers (lang) VALUES (${lang})`);
}
export const getT = async (lang) => rowT(await db.get(sql`SELECT * FROM tv_travelers WHERE lang = ${lang}`));
export const guestOf = async (gid) => rowT(await db.get(sql`SELECT * FROM tv_travelers WHERE gid = ${gid}`));
/** The traveler whose next step has waited longest. due_at 0: on the road with nobody to visit. */
export const nextDue = async () => rowT(await db.get(sql`SELECT * FROM tv_travelers WHERE due_at > 0 AND due_at <= ${nowSec()} ORDER BY due_at LIMIT 1`));

const first = (r) => rowT(r.rows[0]);

/** road -> knock. The group must still be called, of this language and active. */
export async function arrive(T, gid, staySec) {
  const now = nowSec();
  return first(await db.run(sql`UPDATE tv_travelers SET state = 'knock', gid = ${gid}, trip = trip + 1, stage = 1, due_at = ${now + KNOCK_SEC}, opened_at = 0, stay_sec = ${staySec}
    WHERE lang = ${T.lang} AND trip = ${T.trip} AND state = 'road'
      AND EXISTS (SELECT 1 FROM tv_groups WHERE gid = ${gid} AND lang = ${T.lang} AND active = 1 AND lamp = 'called')
    RETURNING *`));
}

/** knock -> visit (the third person opened the door). */
export async function enter(T) {
  const now = nowSec();
  return first(await db.run(sql`UPDATE tv_travelers SET state = 'visit', stage = 2, opened_at = ${now}, due_at = ${stageTime({ ...T, openedAt: now }, 3)}, opens = opens + 1
    WHERE lang = ${T.lang} AND trip = ${T.trip} AND state = 'knock' AND stage = 1 RETURNING *`));
}

/** Takes a stage (so nobody else plays it); null when someone else did. */
export async function take(T, stage, dueAt) {
  return first(await db.run(sql`UPDATE tv_travelers SET stage = ${stage}, due_at = ${dueAt}
    WHERE lang = ${T.lang} AND trip = ${T.trip} AND state = ${T.state} AND stage = ${T.stage} RETURNING *`));
}

/** Telegram said the stage's message was not sent: give the stage back and try again later. */
export async function giveBack(T, stage, after) {
  await db.run(sql`UPDATE tv_travelers SET stage = ${stage}, due_at = ${nowSec() + after} WHERE lang = ${T.lang} AND trip = ${T.trip} AND state = ${T.state} AND stage = ${T.stage}`);
}

/** knock / visit -> road. The last write of a visit: until it happens the traveler is still there. */
export async function depart(T, route) {
  return first(await db.run(sql`UPDATE tv_travelers SET state = 'road', gid = NULL, stage = 0, due_at = ${nowSec() + ROAD_SEC}, route = ${route || T.route}
    WHERE lang = ${T.lang} AND trip = ${T.trip} AND state IN ('knock', 'visit') RETURNING *`));
}

/** On the road: when to look again (0 = when a group is called). */
export const waitUntil = (T, at) => db.run(sql`UPDATE tv_travelers SET due_at = ${at} WHERE lang = ${T.lang} AND trip = ${T.trip} AND state = 'road'`);

/** A step failed with an error: try again later instead of on every update. */
export const postpone = (T, sec) => db.run(sql`UPDATE tv_travelers SET due_at = ${nowSec() + sec} WHERE lang = ${T.lang} AND trip = ${T.trip} AND state = ${T.state} AND due_at <= ${nowSec()}`);

export const stageTime = (T, stage) => T.openedAt + Math.round(STAGE_AT[stage] * T.staySec);
/** The latest stage whose time has come (only it is played when several were missed). */
export function stageNow(T, now) {
  let k = 2;
  for (const s of [3, 4, 5, 6, 7, 8]) if (now >= stageTime(T, s)) k = s;
  return k;
}

export const stayFor = (lit) => STAY.find((s) => lit > s.over || s.over === 0).sec;
/** One group's share of the traveler's time, for estimates: the stay, the road and some waiting outside. */
export const cycleFor = (lit) => stayFor(lit) + ROAD_SEC + HOUR / 2;
