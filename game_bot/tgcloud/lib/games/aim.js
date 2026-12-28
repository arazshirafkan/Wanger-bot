/*
 * Games of aiming: darts, archery, hoops, cup toss, roll-up and penalties. Pure.
 *
 * The Mini App lets the player aim while the hand sways, and sends where they let go; the server adds the last
 * bit of chance, decides what it hit, and puts it in the log for everyone to see.
 *
 * Darts (2–4): from 301 exactly to nothing, three darts a turn; going over (or to less than nothing) gives
 *   the turn's points back. Archery (2–4): five rounds of three arrows, with wind. Hoops (2–4): ten shots
 *   from five places; a clean one counts three, off the board two, and a row of them one more. Roll-up (2–4):
 *   nine balls up the ramp into rings of 10 to 50 and the corners of 100. Cup toss (2): six cups each, two
 *   balls a turn, both in and you go again. Penalties (2): five each, shooter and keeper choose at the same
 *   moment; level after five, then one by one.
 */
import { anySeat, leaders, nextSeat, perSeat, rules, seatsOf } from './cards.js';
import { clone, logEvent, randInt } from './util.js';

const TWO = [0, 1];
const num = (x) => typeof x === 'number' && Number.isFinite(x);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const r3 = (x) => Math.round(x * 1000) / 1000;
/* Chance with a hump in the middle, about -1…1. */
const wobble = (rng) => (rng() + rng() + rng() - 1.5) / 1.5;
const point = (a) => a && a.type === 'throw' && num(a.x) && num(a.y);

/* ---------- darts ---------- */

export const WEDGE = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
export const RINGS = { bull: 0.055, outer: 0.115, treble: [0.56, 0.63], double: [0.93, 1] };
/* What a dart at (x, y) scores; the board's edge is at distance 1, y goes down. */
export function dartAt(x, y) {
  const d = Math.sqrt(x * x + y * y);
  if (d > 1) return { p: 0, k: 0, n: 0 };
  if (d <= RINGS.bull) return { p: 50, k: 2, n: 25 };
  if (d <= RINGS.outer) return { p: 25, k: 1, n: 25 };
  const turn = (Math.atan2(x, -y) / (2 * Math.PI) + 1 + 1 / 40) % 1;
  const n = WEDGE[Math.floor(turn * 20) % 20];
  const k = d >= RINGS.treble[0] && d <= RINGS.treble[1] ? 3 : d >= RINGS.double[0] ? 2 : 1;
  return { p: n * k, k, n };
}
const spot = (n, k) => {
  const a = (WEDGE.indexOf(n) / 20) * 2 * Math.PI;
  const d = k === 3 ? 0.595 : k === 2 ? 0.965 : 0.76;
  return [Math.sin(a) * d, -Math.cos(a) * d];
};

export const darts = rules({
  SEATS: 4,
  MIN_SEATS: 2,
  TURN_SEC: 40,
  FROM: 301,
  LOW: true,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 4, 2);
    const s = { active, pts: perSeat(4, active, () => 301), turn: anySeat(active, rng), thrown: [], start: 301, rounds: 0, w: null, log: [], seq: 0 };
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!point(a)) return { error: 'BAD_ACTION' };
    const s = clone(state);
    const x = r3(clamp(a.x, -1.3, 1.3) + wobble(rng) * 0.035);
    const y = r3(clamp(a.y, -1.3, 1.3) + wobble(rng) * 0.035);
    const h = dartAt(x, y);
    if (!s.thrown.length) s.start = s.pts[seat];
    s.thrown.push([x, y, h.p]);
    const left = s.pts[seat] - h.p;
    const bust = left < 0;
    logEvent(s, { type: 'dart', seat, x, y, ...h, left: bust ? s.start : left, bust });
    s.pts[seat] = bust ? s.start : left;
    if (left === 0) {
      s.w = [seat];
      s.turn = -1;
      return { state: s };
    }
    if (bust || s.thrown.length === 3) {
      s.thrown = [];
      s.turn = nextSeat(s.active, seat);
      s.rounds += 1;
      if (s.rounds >= 25 * s.active.length) {
        s.w = leaders(s.pts, s.active, true);
        s.turn = -1;
      }
    }
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    const left = s.pts[seat];
    let [x, y] = spot(20, 3);
    if (left <= 20) [x, y] = spot(left, 1);
    else if (left <= 40 && left % 2 === 0) [x, y] = spot(left / 2, 2);
    else if (left < 60) [x, y] = spot(Math.min(20, left - 20 > 0 ? left - 20 : 19), 1);
    return { type: 'throw', x: x + wobble(rng) * 0.34, y: y + wobble(rng) * 0.34 };
  },
  view: (s) => clone(s),
});

/* A game of `each` throws per player, `per` at a time; score(x, y, state, seat, rng) gives the event of one. */
function series({ id, each, per, sec, begin, score, auto, round }) {
  const g = rules({
    SEATS: 4,
    MIN_SEATS: 2,
    TURN_SEC: sec,
    EACH: each,
    PER: per,
    create(opts, rng = Math.random) {
      const active = seatsOf(opts, 4, 2);
      const s = { active, pts: perSeat(4, active, () => 0), thrown: perSeat(4, active, () => 0), streak: perSeat(4, active, () => 0), first: anySeat(active, rng), last: [], w: null, log: [], seq: 0 };
      s.turn = s.first;
      begin?.(s, rng);
      logEvent(s, { type: 'start', seat: s.turn });
      return s;
    },
    act(state, seat, a, rng = Math.random) {
      if (state.w) return { error: 'GAME_OVER' };
      if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
      if (!point(a)) return { error: 'BAD_ACTION' };
      const s = clone(state);
      if (s.thrown[seat] % per === 0) s.last = [];
      const e = score(clamp(a.x, -2, 2), clamp(a.y, -2, 2), s, seat, rng);
      s.pts[seat] += e.p;
      s.thrown[seat] += 1;
      s.last.push([e.x, e.y, e.p]);
      logEvent(s, { type: 'throw', seat, k: s.thrown[seat], ...e });
      if (s.thrown[seat] % per) return { state: s };
      s.turn = nextSeat(s.active, seat);
      if (s.turn !== s.first) return { state: s };
      if (s.thrown[s.first] >= each) {
        s.w = leaders(s.pts, s.active);
        s.turn = -1;
        logEvent(s, { type: 'end' });
      } else round?.(s, rng);
      return { state: s };
    },
    auto,
    view: (s) => clone(s),
  });
  g.id = id;
  return g;
}

/* ---------- archery ---------- */

const wind = (s, rng) => { s.wind = Math.round((rng() * 2 - 1) * 10) / 10; };
export const archery = series({
  id: 'archery', each: 15, per: 3, sec: 40, begin: wind, round: wind,
  /* rings 10 to 1, each a tenth of the target wide */
  score(x, y, s, seat, rng) {
    const px = r3(x + s.wind * 0.3 + wobble(rng) * 0.05);
    const py = r3(y + wobble(rng) * 0.05);
    const d = Math.sqrt(px * px + py * py);
    return { x: px, y: py, p: d >= 1 ? 0 : 10 - Math.floor(d * 10) };
  },
  auto: (s, seat, rng = Math.random) => ({ type: 'throw', x: -s.wind * 0.3 * (0.7 + rng() * 0.5) + wobble(rng) * 0.32, y: wobble(rng) * 0.32 }),
});

/* ---------- hoops ---------- */

/* Places to shoot from: how far (0 near … 1 far) and how far to the side. */
export const PLACES = [[0.1, 0], [0.35, -0.6], [0.35, 0.6], [0.7, -0.25], [0.95, 0.2]];
/*
 * x: how far to the side of the ring the ball comes down, y: how far too long (+) or short (−), both 0 for a
 * perfect shot. The Mini App works them out from the throw.
 */
export const hoops = series({
  id: 'hoops', each: 10, per: 2, sec: 40,
  score(x, y, s, seat, rng) {
    const px = r3(x + wobble(rng) * 0.09);
    const py = r3(y + wobble(rng) * 0.09);
    const d = Math.sqrt(px * px + py * py);
    const how = d < 0.2 ? 'clean' : d < 0.34 || (py > 0 && py < 0.62 && Math.abs(px) < 0.24) ? 'board' : d < 0.55 ? 'rim' : 'miss';
    const inside = how === 'clean' || how === 'board';
    s.streak[seat] = inside ? s.streak[seat] + 1 : 0;
    const place = Math.floor(s.thrown[seat] / 2);
    return { x: px, y: py, how, place, p: inside ? (how === 'clean' ? 3 : 2) + (s.streak[seat] >= 3 ? 1 : 0) : 0 };
  },
  auto: (s, seat, rng = Math.random) => ({ type: 'throw', x: wobble(rng) * 0.42, y: wobble(rng) * 0.5 }),
});

/* ---------- roll-up ---------- */

/* The holes: [x, y, radius, points], in a field 2 wide and 2 high; the ball goes into the smallest it fits. */
export const RAMP = [[-0.78, -0.82, 0.15, 100], [0.78, -0.82, 0.15, 100], [0, -0.72, 0.17, 50], [0, -0.38, 0.2, 40], [0, -0.02, 0.23, 30], [0, 0.4, 0.42, 20]];
export const skee = series({
  id: 'skee', each: 9, per: 3, sec: 40,
  score(x, y, s, seat, rng) {
    const px = r3(x + wobble(rng) * 0.06);
    const py = r3(y + wobble(rng) * 0.09);
    const hole = RAMP.find(([hx, hy, r]) => (px - hx) ** 2 + (py - hy) ** 2 < r * r);
    return { x: px, y: py, p: hole ? hole[3] : py > 1 || Math.abs(px) > 1.05 ? 0 : 10 };
  },
  auto(s, seat, rng = Math.random) {
    const [x, y] = RAMP[rng() < 0.2 ? randInt(2, rng) : 2 + randInt(3, rng)];
    return { type: 'throw', x: x + wobble(rng) * 0.22, y: y + wobble(rng) * 0.34 };
  },
});

/* ---------- cup toss ---------- */

/* Six cups in a triangle, seen from the thrower: [x, y] in a field 2 wide; the far row first. */
export const CUPS = [[-0.44, -0.6], [0, -0.6], [0.44, -0.6], [-0.22, -0.22], [0.22, -0.22], [0, 0.16]];
export const CUP_R = 0.185;

export const cups = rules({
  SEATS: 2,
  LEAVER_BECOMES_BOT: false,
  TURN_SEC: 35,
  create(opts, rng = Math.random) {
    const s = { active: TWO, cups: [CUPS.map((_, i) => i), CUPS.map((_, i) => i)], turn: anySeat(TWO, rng), balls: 2, hits: 0, w: null, log: [], seq: 0 };
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  /* cups[seat]: the cups that player still has to hit */
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!point(a)) return { error: 'BAD_ACTION' };
    const s = clone(state);
    const x = r3(clamp(a.x, -2, 2) + wobble(rng) * 0.06);
    const y = r3(clamp(a.y, -2, 2) + wobble(rng) * 0.07);
    const cup = s.cups[seat].find((i) => (x - CUPS[i][0]) ** 2 + (y - CUPS[i][1]) ** 2 < CUP_R * CUP_R);
    if (cup !== undefined) {
      s.cups[seat] = s.cups[seat].filter((i) => i !== cup);
      s.hits += 1;
    }
    s.balls -= 1;
    logEvent(s, { type: 'toss', seat, x, y, cup: cup ?? -1, left: s.cups[seat].length });
    if (!s.cups[seat].length) {
      s.w = [seat];
      s.turn = -1;
      return { state: s };
    }
    if (s.balls) return { state: s };
    if (s.hits === 2) logEvent(s, { type: 'again', seat });
    else s.turn = 1 - seat;
    s.balls = 2;
    s.hits = 0;
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    const left = s.cups[seat];
    const [x, y] = CUPS[left[randInt(left.length, rng)]];
    return { type: 'throw', x: x + wobble(rng) * 0.4, y: y + wobble(rng) * 0.44 };
  },
  view: (s) => clone(s),
});

/* ---------- penalties ---------- */

/* The goal is 2 wide (x −1…1) and 1 high (y 0 ground … 1 bar). The keeper picks one of six places. */
export const DIVES = [[-0.68, 0.25], [0, 0.3], [0.68, 0.25], [-0.68, 0.75], [0, 0.8], [0.68, 0.75]];
export const penalty = rules({
  SEATS: 2,
  LEAVER_BECOMES_BOT: false,
  TURN_SEC: 25,
  LOOSE: true,
  create(opts, rng = Math.random) {
    const s = { active: TWO, pts: [0, 0], shots: [[], []], shooter: anySeat(TWO, rng), picks: [null, null], kick: 1, turn: -1, w: null, log: [], seq: 0 };
    s.first = s.shooter;
    logEvent(s, { type: 'start', seat: s.shooter });
    return s;
  },
  clock: (s) => s.kick,
  waiting: (s) => (s.w ? [] : TWO.filter((i) => !s.picks[i])),
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (state.picks[seat]) return { error: 'ALREADY_CHOSEN' };
    const s = clone(state);
    if (seat === s.shooter) {
      if (!point(a)) return { error: 'BAD_ACTION' };
      s.picks[seat] = [clamp(a.x, -1.6, 1.6), clamp(a.y, 0, 1.6)];
    } else {
      if (!a || a.type !== 'dive' || !DIVES[a.i]) return { error: 'BAD_ACTION' };
      s.picks[seat] = a.i;
      if (a.i === 0) s.picks[seat] = '0';
    }
    if (!s.picks[0] || !s.picks[1]) return { state: s };
    const k = s.shooter;
    const [ax, ay] = s.picks[k];
    const dive = Number(s.picks[1 - k]);
    const x = r3(ax + wobble(rng) * 0.1);
    const y = r3(Math.max(0.05, ay + wobble(rng) * 0.1));
    const [dx, dy] = DIVES[dive];
    const wide = Math.abs(x) > 0.97 || y > 0.96;
    const saved = !wide && (x - dx) ** 2 / 0.17 + (y - dy) ** 2 / 0.12 < 1;
    const goal = !wide && !saved;
    s.shots[k].push(goal ? 1 : 0);
    if (goal) s.pts[k] += 1;
    logEvent(s, { type: 'kick', seat: k, x, y, dive, how: goal ? 'goal' : saved ? 'saved' : 'wide' });
    s.picks = [null, null];
    s.kick += 1;
    s.shooter = 1 - k;
    const [a0, b0] = s.shots.map((q) => q.length);
    const rest = [Math.max(0, 5 - a0), Math.max(0, 5 - b0)];
    const early = a0 <= 5 && b0 <= 5 && (s.pts[0] > s.pts[1] + rest[1] || s.pts[1] > s.pts[0] + rest[0]);
    const sudden = a0 === b0 && a0 >= 5 && s.pts[0] !== s.pts[1];
    if (early || sudden) s.w = [s.pts[0] > s.pts[1] ? 0 : 1];
    else if (a0 === b0 && a0 >= 15) s.w = TWO;
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    if (seat !== s.shooter) return { type: 'dive', i: rng() < 0.2 ? (rng() < 0.5 ? 1 : 4) : [0, 2, 3, 5][randInt(4, rng)] };
    const side = rng() < 0.5 ? -1 : 1;
    return { type: 'throw', x: side * (0.55 + rng() * 0.35), y: 0.15 + rng() * 0.7 };
  },
  view(state, seat) {
    const v = clone(state);
    v.picks = state.picks.map((p, i) => (i === seat ? p : !!p));
    return v;
  },
});
