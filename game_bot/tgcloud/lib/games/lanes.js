/*
 * Bowling and mini golf, for two to four. Pure; the ball runs in physics.js.
 *
 * Bowling: five frames, two balls each. A strike scores ten and the next two balls, a spare ten and the next
 *   one; the last frame gives the extra balls. Where the ball starts, its direction and its curve are yours;
 *   the hand shakes a little.
 * Mini golf: five holes out of ten. Everyone plays each hole by turns, one stroke at a time, six at most;
 *   the fewest strokes win. Walls bounce, sand slows, water costs a stroke.
 *
 * In the log: { type: 'shot', seat, from, ball, v } to replay, as in pool.js.
 */
import { anySeat, leaders, nextSeat, perSeat, rules, seatsOf } from './cards.js';
import { r2, run } from './physics.js';
import { clone, logEvent, shuffle } from './util.js';

const num = (x) => typeof x === 'number' && Number.isFinite(x);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
function logShot(s, ev, keep = 16) {
  logEvent(s, ev);
  s.log = s.log.slice(-keep);
}

/* ---------- bowling ---------- */

/* The last part of the lane; the ball comes from the bottom. */
export const LANE = { w: 42, h: 150, mu: 0.004, drag: 0.004, e: 0.86, ew: 0.3, r: 4.4, pr: 2.6, max: 2.6, open: true };
export const PINS = [[21, 34], [15, 24], [27, 24], [9, 14], [21, 14], [33, 14], [3.2, 4], [15, 4], [27, 4], [38.8, 4]];
const FRAMES = 5;

export function bowl(standing, x, vx, vy, curve) {
  const balls = [{ id: 0, x, y: 144, vx, vy, r: LANE.r, m: 5, curve, v0: Math.sqrt(vx * vx + vy * vy) }];
  for (const i of standing) balls.push({ id: i + 1, x: PINS[i][0], y: PINS[i][1] + 6, r: LANE.pr, m: 1 });
  return balls;
}
/* The pins a finished ball has knocked over: any that moved. */
const fallen = (standing, sim) => standing.filter((i) => {
  const b = sim.balls.find((q) => q.id === i + 1);
  return !b || Math.abs(b.x - PINS[i][0]) + Math.abs(b.y - PINS[i][1] - 6) > 0.6;
});

/* Points of a player's rolls: [per frame (null: not known yet), total so far]. */
export function bowlingScore(rolls) {
  const out = [];
  let i = 0;
  let sum = 0;
  for (let f = 0; f < FRAMES; f += 1) {
    const [a, b, c] = [rolls[i], rolls[i + 1], rolls[i + 2]];
    let p = null;
    if (a === 10 || (a !== undefined && b !== undefined && a + b === 10)) p = b !== undefined && c !== undefined ? a + b + c : null;
    else if (a !== undefined && b !== undefined) p = a + b;
    if (p !== null) sum += p;
    out.push(p === null ? null : sum);
    i += a === 10 ? 1 : 2;
  }
  return [out, sum];
}

export const bowling = rules({
  SEATS: 4,
  MIN_SEATS: 2,
  TURN_SEC: 40,
  FRAMES,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 4, 2);
    const s = { active, rolls: perSeat(4, active, () => []), frame: 1, first: anySeat(active, rng), ball: 0, standing: PINS.map((_, i) => i), pts: perSeat(4, active, () => 0), w: null, log: [], seq: 0 };
    s.turn = s.first;
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a || a.type !== 'roll' || !num(a.x) || !num(a.a) || !num(a.c)) return { error: 'BAD_ACTION' };
    const s = clone(state);
    const x = r2(clamp(a.x, LANE.r, LANE.w - LANE.r));
    const dir = clamp(a.a, -0.24, 0.24) + (rng() + rng() - 1) * 0.018;
    const v = [r2(dir * LANE.max), -LANE.max];
    const curve = r2(clamp(a.c, -1, 1) * 1.1) / 100;
    const sim = run(LANE, bowl(s.standing, x, v[0], v[1], curve), 400);
    const down = fallen(s.standing, sim);
    logShot(s, { type: 'shot', seat, standing: s.standing, x, v, curve, down: down.length });
    s.standing = s.standing.filter((i) => !down.includes(i));
    s.rolls[seat].push(down.length);
    s.ball += 1;
    s.pts[seat] = bowlingScore(s.rolls[seat])[1];
    const last = s.frame === FRAMES;
    const clean = !s.standing.length;
    if (clean) logEvent(s, { type: s.ball === 1 || (last && down.length === 10) ? 'strike' : 'spare', seat });
    let over = s.ball >= 2 || clean;
    if (last) {
      const own = s.rolls[seat].slice(-s.ball);
      over = s.ball >= 3 || (s.ball === 2 && own[0] !== 10 && own[0] + own[1] !== 10);
      if (clean) s.standing = PINS.map((_, i) => i);
    }
    if (!over) return { state: s };
    s.standing = PINS.map((_, i) => i);
    s.ball = 0;
    s.turn = nextSeat(s.active, seat);
    if (s.turn !== s.first) return { state: s };
    s.frame += 1;
    if (s.frame <= FRAMES) return { state: s };
    s.frame = FRAMES;
    s.w = leaders(s.pts, s.active);
    s.turn = -1;
    logEvent(s, { type: 'end' });
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    /* for the pocket beside the head pin; for a spare, straight at the middle of what is left */
    const full = s.standing.length === 10;
    const tx = full ? 24.5 : s.standing.reduce((n, i) => n + PINS[i][0], 0) / s.standing.length;
    const ty = full ? 40 : Math.max(...s.standing.map((i) => PINS[i][1])) + 6;
    const x = 21 + (rng() - 0.5) * 8;
    return { type: 'roll', x, a: (tx - x) / (144 - ty) + (rng() + rng() - 1) * 0.035, c: 0 };
  },
  view: (s) => clone(s),
});

/* ---------- mini golf ---------- */

export const GREEN = { w: 100, h: 150, mu: 0.012, drag: 0.012, ew: 0.78, r: 2, max: 4.4, lip: 1.5, hole: 3.4 };
/* tee, hole, walls [x0, y0, x1, y1], sand and water; via: the way round the walls, for the bots */
export const HOLES = [
  { tee: [50, 135], hole: [50, 20], walls: [[30, 70, 70, 76]] },
  { tee: [20, 135], hole: [80, 20], walls: [[0, 85, 62, 91], [38, 48, 100, 54]], via: [[80, 88], [20, 51]] },
  { tee: [50, 138], hole: [50, 16], walls: [[0, 60, 38, 66], [62, 60, 100, 66]], sand: [[38, 84, 62, 104]] },
  { tee: [15, 135], hole: [85, 135], walls: [[47, 45, 53, 150]], sand: [[60, 60, 80, 78]], via: [[30, 25], [72, 25]] },
  { tee: [50, 138], hole: [50, 22], walls: [], water: [[30, 58, 70, 86]] },
  { tee: [82, 136], hole: [20, 18], walls: [[30, 100, 100, 106], [0, 62, 66, 68]], sand: [[66, 30, 100, 48]], via: [[15, 103], [83, 65]] },
  { tee: [50, 138], hole: [50, 60], walls: [[34, 44, 66, 49], [34, 44, 39, 78], [61, 44, 66, 78]], sand: [[39, 82, 61, 92]] },
  { tee: [14, 138], hole: [86, 16], walls: [[28, 40, 34, 150], [66, 0, 72, 108]], via: [[31, 22], [69, 128]] },
  { tee: [50, 138], hole: [50, 18], walls: [[20, 96, 44, 101], [56, 96, 80, 101], [40, 58, 60, 63]], water: [[0, 36, 30, 52], [70, 36, 100, 52]] },
  { tee: [84, 138], hole: [16, 138], walls: [[46, 48, 54, 150]], water: [[40, 0, 60, 10]], sand: [[0, 70, 18, 84]], via: [[66, 30], [34, 30]] },
];
const PLAYED = 5;
const LIMIT = 6;
/* The world of a hole for physics.js. */
export const greenOf = (i) => ({ ...GREEN, pockets: [[HOLES[i].hole[0], HOLES[i].hole[1], GREEN.hole]], walls: HOLES[i].walls, zones: (HOLES[i].sand || []).map((box) => ({ box, mu: 0.07 })) });
const wet = (i, b) => (HOLES[i].water || []).some(([x0, y0, x1, y1]) => b.x > x0 && b.x < x1 && b.y > y0 && b.y < y1);

/* One stroke: { x, y, in, wet }. The ball drowns where it crosses water, so the run stops there. */
export function putt(i, x, y, vx, vy) {
  const world = greenOf(i);
  let at = null;
  const sim = run({ ...world, walls: world.walls }, [{ id: 0, x, y, vx, vy, r: GREEN.r }]);
  const b = sim.balls[0];
  if (!b) at = { x: HOLES[i].hole[0], y: HOLES[i].hole[1], in: true, wet: false };
  else at = { x: r2(b.x), y: r2(b.y), in: false, wet: wet(i, b) };
  return at;
}

function golfNext(s, seat) {
  const open = (x) => !s.done[x];
  if (s.active.some(open)) {
    s.turn = nextSeat(s.active, seat, 1, open);
    return;
  }
  s.active.forEach((x) => { s.card[x].push(s.strokes[x]); s.pts[x] += s.strokes[x]; });
  logEvent(s, { type: 'holed', hole: s.hole, card: s.strokes });
  s.hole += 1;
  if (s.hole >= PLAYED) {
    s.hole = PLAYED - 1;
    s.w = leaders(s.pts, s.active, true);
    s.turn = -1;
    return;
  }
  s.first = nextSeat(s.active, s.first);
  s.turn = s.first;
  golfTee(s);
}
function golfTee(s) {
  const h = HOLES[s.course[s.hole]];
  s.at = perSeat(4, s.active, () => h.tee.slice());
  s.strokes = perSeat(4, s.active, () => 0);
  s.done = perSeat(4, s.active, () => false);
  logEvent(s, { type: 'tee', hole: s.hole });
}

export const golf = rules({
  SEATS: 4,
  MIN_SEATS: 2,
  TURN_SEC: 45,
  LOW: true,
  PLAYED,
  LIMIT,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 4, 2);
    const s = { active, course: shuffle(HOLES.map((_, i) => i), rng).slice(0, PLAYED), hole: 0, first: anySeat(active, rng), card: perSeat(4, active, () => []), pts: perSeat(4, active, () => 0), w: null, log: [], seq: 0 };
    s.turn = s.first;
    golfTee(s);
    return s;
  },
  act(state, seat, a) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a || a.type !== 'shot' || !num(a.a) || !num(a.p) || a.p <= 0 || a.p > 1) return { error: 'BAD_ACTION' };
    const s = clone(state);
    const i = s.course[s.hole];
    const [x, y] = s.at[seat];
    const v = [r2(Math.cos(a.a) * a.p * GREEN.max), r2(Math.sin(a.a) * a.p * GREEN.max)];
    const end = putt(i, x, y, v[0], v[1]);
    s.strokes[seat] += 1;
    logShot(s, { type: 'shot', seat, i, from: [x, y], v, in: end.in, wet: end.wet });
    if (end.wet) s.strokes[seat] = Math.min(LIMIT, s.strokes[seat] + 1);
    else s.at[seat] = [end.x, end.y];
    if (end.in) s.done[seat] = true;
    else if (s.strokes[seat] >= LIMIT) {
      s.strokes[seat] = LIMIT + 1;
      s.done[seat] = true;
    }
    golfNext(s, seat);
    return { state: s };
  },
  /* Tries strokes in every direction and keeps the one that ends nearest to the hole (by a way round the walls). */
  auto(s, seat, rng = Math.random) {
    const i = s.course[s.hole];
    const [x, y] = s.at[seat];
    const { hole } = HOLES[i];
    let best = null;
    for (let k = 0; k < 90; k += 1) {
      const a = k < 6 ? Math.atan2(hole[1] - y, hole[0] - x) + (k - 2.5) * 0.02 : rng() * 6.2832;
      const p = 0.2 + rng() * 0.8;
      const e = putt(i, x, y, Math.cos(a) * p * GREEN.max, Math.sin(a) * p * GREEN.max);
      const v = e.in ? -40 : e.wet ? 900 : wayLeft(i, e.x, e.y);
      if (!best || v < best.v) best = { v, a, p };
    }
    return { type: 'shot', a: best.a + (rng() + rng() - 1) * 0.05, p: clamp(best.p + (rng() + rng() - 1) * 0.04, 0.03, 1) };
  },
  view: (s) => clone(s),
});
/* How far it is to the hole, round the walls by the hole's own `via` points. */
function wayLeft(i, x, y) {
  const { hole, walls, via = [] } = HOLES[i];
  const clear = (a, b) => !walls.some((w) => crosses(a[0], a[1], b[0], b[1], ...w));
  const dist = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2);
  const stops = [...via, hole];
  let rest = 0;
  for (let k = stops.length - 1; k >= 0; k -= 1) {
    if (clear([x, y], stops[k])) return dist([x, y], stops[k]) + rest;
    if (k) rest += dist(stops[k], stops[k - 1]);
  }
  return 400 + dist([x, y], hole);
}
/* Does the segment cross the box? (tested at twenty points: enough for a bot) */
function crosses(ax, ay, bx, by, x0, y0, x1, y1) {
  for (let k = 0; k <= 20; k += 1) {
    const x = ax + ((bx - ax) * k) / 20;
    const y = ay + ((by - ay) * k) / 20;
    if (x > x0 - 2 && x < x1 + 2 && y > y0 - 2 && y < y1 + 2) return true;
  }
  return false;
}
