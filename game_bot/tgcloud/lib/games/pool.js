/*
 * Eight-ball pool, carrom and glow discs, for two. Pure; the shots run in physics.js.
 *
 * Pool: the first ball you legally pocket decides your group (1–7 or 9–15); clear it, then the eight wins.
 *   Pocket the eight too early, or together with the cue ball: you lose. A foul (hitting the wrong ball or
 *   none, or the cue ball in a pocket) gives the other player the cue ball to place anywhere.
 * Carrom: flick the striker from your line. Nine pieces each and the red queen; pocket the queen and then
 *   one of your own (in the same turn or the next shot) to keep her. Pocketing the striker costs a piece.
 *   The first to clear their pieces wins, but not before somebody has kept the queen.
 * Glow discs: slide your discs by turns onto the rings; the inner ring counts most, and discs can be knocked
 *   away. Four discs each, three rounds.
 *
 * state: balls [[id, x, y]], turn, phase, … and in the log { type: 'shot', seat, from: [[id, x, y]], ball, v }:
 * what the Mini App needs to show the shot by running the same simulation.
 */
import { anySeat, rules } from './cards.js';
import { r2, run } from './physics.js';
import { clone, logEvent, randInt, shuffle } from './util.js';

const TWO = [0, 1];
const pack = (balls) => balls.map((b) => [b.id, r2(b.x), r2(b.y)]);
/* Shots carry positions: only the last few stay in the log. */
function logShot(s, ev) {
  logEvent(s, ev);
  s.log = s.log.slice(-14);
}
const toward = (x0, y0, x1, y1) => {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  return [dx / d, dy / d, d];
};
const num = (x) => typeof x === 'number' && Number.isFinite(x);

/* ---------- eight-ball ---------- */

const R = 2.9;
export const POOL = {
  w: 200, h: 100, r: R, mu: 0.0135, drag: 0.0085, e: 0.95, ew: 0.74, max: 6.6,
  pockets: [[1, 1, 6.6], [100, -1.2, 5.4], [199, 1, 6.6], [1, 99, 6.6], [100, 101.2, 5.4], [199, 99, 6.6]],
};
const groupOf = (id) => (id === 0 || id === 8 ? null : id < 8 ? 'low' : 'high');
const poolBalls = (list) => list.map(([id, x, y]) => ({ id, x, y, r: R, m: 1 }));
const free = (balls, x, y, r) => x >= r && x <= POOL.w - r && y >= r && y <= POOL.h - r && !balls.some(([id, bx, by]) => id !== 0 && (bx - x) ** 2 + (by - y) ** 2 < 4 * r * r + 0.05);

function rack(rng) {
  const order = shuffle([1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15], rng);
  order.splice(4, 0, 8); /* the eight in the middle */
  const out = [[0, 50, 50]];
  let k = 0;
  for (let row = 0; row < 5; row += 1) for (let i = 0; i <= row; i += 1) out.push([order[k++], r2(140 + row * 5.1), r2(50 + (i - row / 2) * 5.9)]);
  return out;
}
/* What a player may hit first. */
export function targets(s, seat) {
  const g = s.group[seat];
  const left = s.balls.filter(([id]) => id !== 0 && (g ? groupOf(id) === g : id !== 8));
  return left.length ? left : s.balls.filter(([id]) => id === 8);
}

/* Applies the rules to a finished shot. */
function poolRules(s, seat, sim) {
  const own = targets(s, seat).map((b) => b[0]);
  const onEight = own.length === 1 && own[0] === 8;
  const first = sim.events.find((e) => e.t === 'hit' && (e.a === 0 || e.b === 0));
  const hit = first ? (first.a === 0 ? first.b : first.a) : null;
  const down = sim.events.filter((e) => e.t === 'in').map((e) => e.a);
  const scratch = down.includes(0);
  let foul = scratch ? 'scratch' : hit === null ? 'none' : !own.includes(hit) ? 'wrong' : '';
  s.balls = pack(sim.balls);
  if (scratch) s.balls.unshift([0, 50, 50]);
  s.balls.sort((a, b) => a[0] - b[0]);
  if (down.includes(8)) {
    if (s.breaking) {
      /* on the break the eight just comes back */
      let x = 150;
      while (!free(s.balls, x, 50, R) && x < 190) x += 1;
      s.balls.push([8, x, 50]);
    } else {
      s.w = [onEight && !foul ? seat : 1 - seat];
      s.why = onEight && !foul ? 'eight' : 'early';
    }
  }
  const scored = down.filter((id) => id !== 0 && id !== 8);
  if (!s.group[0] && scored.length && !foul && !s.breaking) {
    const g = groupOf(scored[0]);
    s.group[seat] = g;
    s.group[1 - seat] = g === 'low' ? 'high' : 'low';
    logEvent(s, { type: 'group', seat, g });
  }
  const mine = scored.some((id) => !s.group[seat] || groupOf(id) === s.group[seat]);
  s.breaking = false;
  s.hand = !!foul;
  if (scratch && !free(s.balls, 50, 50, R)) {
    for (let y = 10; y < 95; y += 5) if (free(s.balls, 50, y, R)) { s.balls[0] = [0, 50, y]; break; }
  }
  logEvent(s, { type: 'end', seat, down, foul });
  if (s.w) {
    s.turn = -1;
    return;
  }
  s.turn = foul || !mine ? 1 - seat : seat;
  s.left = s.group.map((g) => (g ? s.balls.filter(([id]) => groupOf(id) === g).length : 7));
}

export const pool = rules({
  SEATS: 2,
  LEAVER_BECOMES_BOT: false,
  TURN_SEC: 60,
  WORLD: POOL,
  ball: (id) => ({ r: R, m: 1, id }),
  create(opts, rng = Math.random) {
    const s = { active: TWO, balls: rack(rng), turn: anySeat(TWO, rng), group: [null, null], left: [7, 7], breaking: true, hand: false, w: null, log: [], seq: 0 };
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  free: (s, x, y) => free(s.balls, x, y, R),
  act(state, seat, a) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a || a.type !== 'shot' || !num(a.a) || !num(a.p) || a.p <= 0 || a.p > 1) return { error: 'BAD_ACTION' };
    const s = clone(state);
    if (s.hand && num(a.x) && num(a.y)) {
      if (!free(s.balls, a.x, a.y, R)) return { error: 'NO_ROOM_THERE' };
      s.balls[0] = [0, r2(a.x), r2(a.y)];
    }
    const v = [r2(Math.cos(a.a) * a.p * POOL.max), r2(Math.sin(a.a) * a.p * POOL.max)];
    logShot(s, { type: 'shot', seat, from: s.balls, ball: 0, v });
    const balls = poolBalls(s.balls);
    [balls[0].vx, balls[0].vy] = v;
    poolRules(s, seat, run(POOL, balls));
    return { state: s };
  },
  /* Ghost-ball aiming: for each ball it may play and each pocket, where the cue ball must be at the hit. */
  auto(s, seat, rng = Math.random) {
    const cue = s.balls[0];
    const own = targets(s, seat);
    if (s.breaking) return { type: 'shot', a: (rng() - 0.5) * 0.03, p: 0.96 };
    const clear = (x0, y0, x1, y1, skip) => {
      const [ux, uy, d] = toward(x0, y0, x1, y1);
      return !s.balls.some(([id, x, y]) => {
        if (skip.includes(id)) return false;
        const t = (x - x0) * ux + (y - y0) * uy;
        return t > 0 && t < d && ((x - x0) * uy - (y - y0) * ux) ** 2 < (2 * R) ** 2 * 0.97;
      });
    };
    const spots = s.hand ? [[cue[1], cue[2]], [60, 30], [60, 70], [100, 50], [140, 30], [140, 70], [170, 50], [30, 50]].filter(([x, y]) => free(s.balls, x, y, R)) : [[cue[1], cue[2]]];
    let best = null;
    for (const [cx, cy] of spots) {
      for (const [id, x, y] of own) {
        for (const [px, py] of POOL.pockets) {
          const [ux, uy, far] = toward(x, y, px, py);
          const gx = x - ux * 2 * R;
          const gy = y - uy * 2 * R;
          const [ax, ay, near] = toward(cx, cy, gx, gy);
          const cut = ax * ux + ay * uy;
          if (cut < 0.22 || !clear(x, y, px, py, [id, 0]) || !clear(cx, cy, gx, gy, [id, 0])) continue;
          const side = Math.abs(py) < 5 && Math.abs(px - 100) < 5 ? Math.abs(uy) : 1;
          const v = cut * 2 - (far + near) / 160 - (side < 0.5 ? 1 : 0);
          if (!best || v > best.v) best = { v, a: Math.atan2(ay, ax), p: Math.min(1, 0.3 + (near + far / cut) / 330), x: cx, y: cy };
        }
      }
    }
    const at = s.hand && best ? { x: best.x, y: best.y } : {};
    if (!best) {
      /* nothing on: just touch one of its own balls */
      const [id, x, y] = own.find(([i, bx, by]) => clear(cue[1], cue[2], bx, by, [i, 0])) || own[randInt(own.length, rng)];
      return { type: 'shot', a: Math.atan2(y - cue[2], x - cue[1]) + (rng() - 0.5) * 0.04, p: 0.45 + rng() * 0.2, id };
    }
    return { type: 'shot', a: best.a + (rng() + rng() - 1) * 0.022, p: best.p, ...at };
  },
  view: (s) => clone(s),
});

/* ---------- carrom ---------- */

export const CARROM = { w: 100, h: 100, mu: 0.02, drag: 0.011, e: 0.92, ew: 0.7, max: 5.4, r: 2.3, sr: 3, pockets: [[3, 3, 4.1], [97, 3, 4.1], [3, 97, 4.1], [97, 97, 4.1]] };
export const LINE = [82, 18]; /* where each seat's striker stands (y); x runs from 20 to 80 */
/* pieces: 1–9 seat 0, 11–19 seat 1, 10 the queen, 0 the striker */
const ownerOf = (id) => (id === 10 || id === 0 ? null : id < 10 ? 0 : 1);
const carromBalls = (list) => list.map(([id, x, y]) => ({ id, x, y, r: id === 0 ? CARROM.sr : CARROM.r, m: id === 0 ? 2.2 : 1 }));
const carromFree = (balls, x, y, r) => !balls.some(([, bx, by]) => (bx - x) ** 2 + (by - y) ** 2 < (r + CARROM.r) ** 2 + 0.02);
function carromStart() {
  const out = [[10, 50, 50]];
  let a = 1;
  let b = 11;
  /* the ring positions, worked out once: six around the queen, twelve around those */
  const ring = [[4.8, 0], [2.4, 4.16], [-2.4, 4.16], [-4.8, 0], [-2.4, -4.16], [2.4, -4.16]];
  ring.forEach(([x, y], i) => out.push([i % 2 ? a++ : b++, r2(50 + x), r2(50 + y)]));
  ring.forEach(([x, y], i) => {
    const [nx, ny] = ring[(i + 1) % 6];
    out.push([i % 2 ? b++ : a++, r2(50 + x * 2), r2(50 + y * 2)]);
    out.push([i % 2 ? a++ : b++, r2(50 + x + nx), r2(50 + y + ny)]);
  });
  return out.sort((p, q) => p[0] - q[0]);
}
/* Puts a piece back near the middle. */
function comeBack(s, id) {
  for (let k = 0; k < 200; k += 1) {
    const x = 50 + (((k * 7) % 21) - 10) * (k / 60);
    const y = 50 + (((k * 11) % 21) - 10) * (k / 60);
    if (carromFree(s.balls, x, y, CARROM.r)) {
      s.balls.push([id, r2(x), r2(y)]);
      s.balls.sort((p, q) => p[0] - q[0]);
      return;
    }
  }
}
const leftOf = (s, seat) => s.balls.filter(([id]) => ownerOf(id) === seat).length;

export const carrom = rules({
  SEATS: 2,
  LEAVER_BECOMES_BOT: false,
  TURN_SEC: 60,
  WORLD: CARROM,
  create(opts, rng = Math.random) {
    const s = { active: TWO, balls: carromStart(), turn: anySeat(TWO, rng), left: [9, 9], queen: null, cover: null, w: null, log: [], seq: 0 };
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  free: (s, x, seat) => x >= 20 && x <= 80 && carromFree(s.balls, x, LINE[seat], CARROM.sr),
  act(state, seat, a) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a || a.type !== 'shot' || !num(a.a) || !num(a.p) || a.p <= 0 || a.p > 1 || !num(a.x)) return { error: 'BAD_ACTION' };
    if (!carrom.free(state, a.x, seat)) return { error: 'NO_ROOM_THERE' };
    const s = clone(state);
    const v = [r2(Math.cos(a.a) * a.p * CARROM.max), r2(Math.sin(a.a) * a.p * CARROM.max)];
    const from = [[0, r2(a.x), LINE[seat]]].concat(s.balls);
    logShot(s, { type: 'shot', seat, from, ball: 0, v });
    const balls = carromBalls(from);
    [balls[0].vx, balls[0].vy] = v;
    const sim = run(CARROM, balls);
    const down = sim.events.filter((e) => e.t === 'in').map((e) => e.a);
    s.balls = pack(sim.balls.filter((b) => b.id !== 0));
    const mine = down.filter((id) => ownerOf(id) === seat);
    const foul = down.includes(0);
    let again = mine.length > 0 && !foul;
    if (down.includes(10)) {
      if (foul) comeBack(s, 10);
      else if (mine.length) s.queen = seat;
      else {
        s.cover = seat;
        again = true;
      }
    } else if (s.cover === seat) {
      if (mine.length && !foul) s.queen = seat;
      else comeBack(s, 10);
      s.cover = null;
    }
    /* the last piece can't go down while the queen is on the board */
    if (!leftOf(s, seat) && s.queen === null) {
      comeBack(s, mine[mine.length - 1] || (seat ? 11 : 1));
      if (!s.balls.some(([id]) => id === 10)) comeBack(s, 10);
      s.cover = null;
      again = false;
    }
    if (foul) {
      const lost = (seat ? [11, 12, 13, 14, 15, 16, 17, 18, 19] : [1, 2, 3, 4, 5, 6, 7, 8, 9]).find((id) => !s.balls.some((b) => b[0] === id));
      if (lost !== undefined) comeBack(s, lost);
    }
    s.left = TWO.map((x) => leftOf(s, x));
    logEvent(s, { type: 'end', seat, down, foul: foul ? 'striker' : '' });
    const done = TWO.filter((x) => !s.left[x]);
    if (done.length && s.queen !== null) {
      s.w = [done.includes(seat) ? seat : 1 - seat];
      s.turn = -1;
      return { state: s };
    }
    s.turn = again ? seat : 1 - seat;
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    const y0 = LINE[seat];
    const want = s.balls.filter(([id]) => ownerOf(id) === seat || (id === 10 && s.left[seat] < 7));
    let best = null;
    const reach = CARROM.r + CARROM.sr;
    for (let x0 = 20; x0 <= 80; x0 += 6) {
      if (!carrom.free(s, x0, seat)) continue;
      for (const [id, x, y] of want) {
        for (const [px, py] of CARROM.pockets) {
          const [ux, uy, far] = toward(x, y, px, py);
          const [ax, ay, near] = toward(x0, y0, x - ux * reach, y - uy * reach);
          const cut = ax * ux + ay * uy;
          if (cut < 0.3) continue;
          const blocked = s.balls.some(([i, bx, by]) => {
            if (i === id) return false;
            const t = (bx - x0) * ax + (by - y0) * ay;
            const q = (bx - x) * ux + (by - y) * uy;
            return (t > 0 && t < near && ((bx - x0) * ay - (by - y0) * ax) ** 2 < reach * reach) || (q > 0 && q < far && ((bx - x) * uy - (by - y) * ux) ** 2 < 4 * CARROM.r * CARROM.r);
          });
          const v = cut * 2 - (near + far) / 110 - (blocked ? 1.5 : 0);
          if (!best || v > best.v) best = { v, x: x0, a: Math.atan2(ay, ax), p: Math.min(1, 0.34 + (near + far / cut) / 230) };
        }
      }
    }
    if (!best) {
      let x = 50;
      for (let k = 0; k < 60 && !carrom.free(s, x, seat); k += 1) x = 20 + ((k * 7) % 61);
      best = { x, a: Math.atan2(50 - y0, 50 - x), p: 0.7 };
    }
    return { type: 'shot', x: best.x, a: best.a + (rng() + rng() - 1) * 0.045, p: best.p };
  },
  view: (s) => clone(s),
});

/* ---------- glow discs ---------- */

export const SLIDE = { w: 60, h: 130, mu: 0.017, drag: 0.006, e: 0.9, ew: 0.6, max: 3.1, r: 3.6, open: true, cx: 30, cy: 26, rings: [[5, 5], [11, 3], [18, 2], [25, 1]] };
export const discPoints = (x, y) => {
  const d2 = (x - SLIDE.cx) ** 2 + (y - SLIDE.cy) ** 2;
  const ring = SLIDE.rings.find(([r]) => d2 <= r * r);
  return ring ? ring[1] : 0;
};
const DISCS = 4;
const ROUNDS = 3;
const slideBalls = (list) => list.map(([id, x, y]) => ({ id, x, y, r: SLIDE.r, m: 1 }));
/* discs: id = seat * 10 + k */
export const discSeat = (id) => (id >= 10 ? 1 : 0);

export const slide = rules({
  SEATS: 2,
  LEAVER_BECOMES_BOT: false,
  TURN_SEC: 45,
  WORLD: SLIDE,
  DISCS,
  ROUNDS,
  create(opts, rng = Math.random) {
    const s = { active: TWO, balls: [], pts: [0, 0], round: 1, lead: anySeat(TWO, rng), thrown: [0, 0], w: null, log: [], seq: 0 };
    s.turn = s.lead;
    logEvent(s, { type: 'round', round: 1, seat: s.turn });
    return s;
  },
  now: (s) => s.balls.reduce((p, [id, x, y]) => { p[discSeat(id)] += discPoints(x, y); return p; }, [0, 0]),
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a || a.type !== 'shot' || !num(a.a) || !num(a.p) || a.p <= 0 || a.p > 1 || !num(a.x) || a.x < 8 || a.x > 52) return { error: 'BAD_ACTION' };
    const s = clone(state);
    const id = seat * 10 + s.thrown[seat];
    /* a hand isn't a machine: a little is left to chance */
    const angle = a.a + (rng() - 0.5) * 0.012;
    const v = [r2(Math.cos(angle) * a.p * SLIDE.max), r2(Math.sin(angle) * a.p * SLIDE.max)];
    const from = s.balls.concat([[id, r2(a.x), 118]]);
    logShot(s, { type: 'shot', seat, from, ball: id, v });
    const balls = slideBalls(from);
    const b = balls[balls.length - 1];
    [b.vx, b.vy] = v;
    s.balls = pack(run(SLIDE, balls).balls).filter(([, , y]) => y < 96); /* short of the line: taken off */
    s.thrown[seat] += 1;
    logEvent(s, { type: 'end', seat, now: slide.now(s) });
    s.turn = 1 - seat;
    if (s.thrown[0] < DISCS || s.thrown[1] < DISCS) return { state: s };
    const add = slide.now(s);
    s.pts = s.pts.map((p, i) => p + add[i]);
    logEvent(s, { type: 'score', add, round: s.round, balls: s.balls });
    if (s.round >= ROUNDS && s.pts[0] !== s.pts[1]) {
      s.w = [s.pts[0] > s.pts[1] ? 0 : 1];
      s.turn = -1;
      return { state: s };
    }
    if (s.round >= ROUNDS + 3) {
      s.w = TWO;
      s.turn = -1;
      return { state: s };
    }
    s.round += 1;
    s.lead = 1 - s.lead;
    s.turn = s.lead;
    s.thrown = [0, 0];
    s.balls = [];
    logEvent(s, { type: 'round', round: s.round, seat: s.turn });
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    /* tries a few slides and keeps the best, then its hand shakes */
    let best = null;
    const now = slide.now(s);
    for (let k = 0; k < 12; k += 1) {
      const x = 14 + rng() * 32;
      const theirs = s.balls.filter(([id, bx, by]) => discSeat(id) !== seat && discPoints(bx, by) >= 2);
      const aim = theirs.length && rng() < 0.45 ? theirs[randInt(theirs.length, rng)] : [0, SLIDE.cx + (rng() - 0.5) * 6, SLIDE.cy];
      const a = Math.atan2(aim[2] - 118, aim[1] - x);
      const p = 0.72 + rng() * 0.24;
      const balls = slideBalls(s.balls.concat([[seat * 10 + s.thrown[seat], x, 118]]));
      const b = balls[balls.length - 1];
      b.vx = Math.cos(a) * p * SLIDE.max;
      b.vy = Math.sin(a) * p * SLIDE.max;
      const after = slide.now({ balls: pack(run(SLIDE, balls).balls) });
      const v = after[seat] - now[seat] - (after[1 - seat] - now[1 - seat]) + rng() * 0.5;
      if (!best || v > best.v) best = { v, x, a, p };
    }
    return { type: 'shot', x: best.x, a: best.a + (rng() + rng() - 1) * 0.05, p: Math.max(0.1, Math.min(1, best.p + (rng() + rng() - 1) * 0.05)) };
  },
  view: (s) => clone(s),
});
