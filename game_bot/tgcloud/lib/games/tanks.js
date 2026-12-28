/*
 * Two battles for two to four: tanks on hills, and the arena. Pure.
 *
 * Tanks: by turns, choose an angle, a power and a weapon; the wind pushes the shell. A blast hurts everyone
 *   near it (the shooter too) and digs a hole in the hill. The last tank wins; after twelve rounds, the
 *   healthiest. Shells are free; the heavy, the triple and the digger come in small numbers.
 * Arena: seven by seven squares, three hearts each. Everyone secretly chooses a step and what to do (shoot in
 *   one of four directions, hold up the shield, or charge), then all of it happens at once: steps first, then
 *   shots along the line to the first one hit. A charged shot hurts twice. From round six the edge burns.
 *
 * Tanks' log: { type: 'shot', seat, w, x, y, v, wind, hits: [{ x, y, r, n }], dmg }: n is the tick of each blast,
 * so the Mini App can fly the shells without knowing the hill they flew over.
 */
import { anySeat, leaders, nextSeat, perSeat, rules, seatsOf } from './cards.js';
import { clone, logEvent, randInt, shuffle } from './util.js';

const num = (x) => typeof x === 'number' && Number.isFinite(x);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const r1 = (x) => Math.round(x * 10) / 10;

/* ---------- tanks ---------- */

export const FIELD = { w: 160, h: 90, g: 0.05, max: 3.6 };
/* radius of the blast, most damage, how many there are */
export const WEAPONS = [
  { id: 'shell', r: 9, dmg: 34, n: 99 },
  { id: 'heavy', r: 15, dmg: 48, n: 2 },
  { id: 'triple', r: 7, dmg: 24, n: 2 },
  { id: 'digger', r: 21, dmg: 14, n: 1 },
];
const ROUNDS = 12;

/* The height of the hill at every 2 units (81 values), from three waves. */
function hills(rng) {
  const a = [0, 1, 2].map(() => [rng() * 6.28, 0.5 + rng()]);
  return Array.from({ length: 81 }, (_, i) => Math.round(24 + 10 * a[0][1] * Math.sin(i / 11 + a[0][0]) + 6 * a[1][1] * Math.sin(i / 6 + a[1][0]) + 2 * a[2][1] * Math.sin(i / 2.7 + a[2][0])));
}
export function groundAt(land, x) {
  const i = clamp(x / 2, 0, 80);
  const k = Math.floor(i);
  return k >= 80 ? land[80] : land[k] + (land[k + 1] - land[k]) * (i - k);
}
/* Digs a round hole. */
export function dig(land, x, y, r) {
  return land.map((h, i) => {
    const dx = i * 2 - x;
    if (Math.abs(dx) >= r) return h;
    const half = Math.sqrt(r * r - dx * dx);
    const top = y + half;
    const bottom = y - half;
    if (h <= bottom) return h;
    return Math.max(3, Math.round(h > top ? h - 2 * half : bottom));
  });
}
/* Where a shell is after n ticks. */
export const shellAt = (x, y, vx, vy, wind, n) => [x + vx * n + (wind * n * n) / 2, y + vy * n - (FIELD.g * n * n) / 2];
const WIND = 0.006;

/* Flies one shell: { x, y, n } where it blows up, or null if it leaves the field. */
function fly(s, seat, x, y, vx, vy) {
  for (let n = 1; n < 400; n += 1) {
    const [px, py] = shellAt(x, y, vx, vy, s.wind * WIND, n);
    if (px < -20 || px > FIELD.w + 20) return { x: null, n };
    const hit = n > 4 && s.active.some((t) => s.hp[t] > 0 && (px - s.x[t]) ** 2 + (py - tankY(s, t) - 2) ** 2 < 14);
    if (hit || (px >= 0 && px <= FIELD.w && py <= groundAt(s.land, px)) || py < 0) return { x: r1(clamp(px, 0, FIELD.w)), y: r1(Math.max(0, py)), n };
  }
  return { x: null, n: 400 };
}
const tankY = (s, seat) => groundAt(s.land, s.x[seat]);
export const muzzle = (s, seat, a) => [r1(s.x[seat] + Math.cos(a) * 5), r1(tankY(s, seat) + 3 + Math.sin(a) * 5)];
const newWind = (rng) => Math.round((rng() * 2 - 1) * 10) / 10;

export const tanks = rules({
  SEATS: 4,
  MIN_SEATS: 2,
  TURN_SEC: 45,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 4, 2);
    const spots = shuffle(active, rng);
    const gap = FIELD.w / active.length;
    const s = {
      active, land: hills(rng), x: perSeat(4, active, (i) => Math.round(gap * (spots.indexOf(i) + 0.5) + (rng() - 0.5) * gap * 0.4)), hp: perSeat(4, active, () => 100),
      ammo: perSeat(4, active, () => WEAPONS.map((w) => w.n)), wind: newWind(rng), turns: 0, turn: anySeat(active, rng), w: null, log: [], seq: 0,
    };
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a || a.type !== 'fire' || !num(a.a) || !num(a.p) || a.p <= 0 || a.p > 1 || !WEAPONS[a.w]) return { error: 'BAD_ACTION' };
    if (state.ammo[seat][a.w] < 1) return { error: 'NO_AMMO' };
    const s = clone(state);
    const w = WEAPONS[a.w];
    const angle = clamp(a.a, 0, Math.PI);
    if (w.n < 99) s.ammo[seat][a.w] -= 1;
    const [x, y] = muzzle(s, seat, angle);
    const before = s.hp.slice();
    const hits = [];
    for (const d of w.id === 'triple' ? [0, -0.09, 0.09] : [0]) {
      const v = [Math.cos(angle + d) * a.p * FIELD.max, Math.sin(angle + d) * a.p * FIELD.max].map((q) => Math.round(q * 1000) / 1000);
      const h = fly(s, seat, x, y, v[0], v[1]);
      hits.push({ ...h, v, r: w.r });
      if (h.x === null) continue;
      for (const t of s.active) {
        if (s.hp[t] <= 0) continue;
        const dist = Math.sqrt((s.x[t] - h.x) ** 2 + (tankY(s, t) + 2 - h.y) ** 2);
        if (dist < w.r + 3) s.hp[t] = Math.max(0, s.hp[t] - Math.round(w.dmg * (1 - (dist / (w.r + 3)) * 0.7)));
      }
      s.land = dig(s.land, h.x, h.y, w.id === 'digger' ? w.r : w.r * 0.8);
    }
    const dmg = perSeat(4, s.active, (t) => before[t] - s.hp[t]);
    logEvent(s, { type: 'shot', seat, w: a.w, x, y, wind: s.wind, hits, dmg });
    s.log = s.log.slice(-10);
    s.turns += 1;
    const alive = s.active.filter((t) => s.hp[t] > 0);
    for (const t of s.active) if (before[t] > 0 && s.hp[t] <= 0) logEvent(s, { type: 'dead', seat: t });
    if (alive.length <= 1 || s.turns >= ROUNDS * s.active.length) {
      s.w = alive.length ? leaders(s.hp, alive) : [seat];
      s.turn = -1;
      return { state: s };
    }
    s.turn = nextSeat(s.active, seat, 1, (t) => s.hp[t] > 0);
    s.wind = newWind(rng);
    return { state: s };
  },
  /* Tries a number of shots at the nearest rival (each flown for real), keeps the nearest one and shakes it. */
  auto(s, seat, rng = Math.random) {
    const foes = s.active.filter((t) => t !== seat && s.hp[t] > 0);
    const foe = foes[randInt(foes.length, rng)];
    let best = null;
    for (let k = 0; k < 60; k += 1) {
      const right = s.x[foe] > s.x[seat];
      const a = right ? 0.35 + rng() * 1.1 : Math.PI - 0.35 - rng() * 1.1;
      const p = 0.35 + rng() * 0.65;
      const [x, y] = muzzle(s, seat, a);
      const h = fly(s, seat, x, y, Math.cos(a) * p * FIELD.max, Math.sin(a) * p * FIELD.max);
      if (h.x === null) continue;
      const d = Math.sqrt((h.x - s.x[foe]) ** 2 + (h.y - tankY(s, foe)) ** 2) + (Math.abs(h.x - s.x[seat]) < 14 ? 60 : 0);
      if (!best || d < best.d) best = { d, a, p };
    }
    const special = [1, 2].filter((w) => s.ammo[seat][w] > 0);
    const w = special.length && rng() < 0.3 ? special[randInt(special.length, rng)] : 0;
    const shake = () => (rng() + rng() - 1) * 0.05;
    return { type: 'fire', a: (best ? best.a : Math.PI / 2 + 0.4) + shake(), p: clamp((best ? best.p : 0.5) + shake(), 0.05, 1), w };
  },
  view: (s) => clone(s),
});

/* ---------- arena ---------- */

export const SIZE = 7;
export const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]]; /* up, right, down, left */
const at = (x, y) => y * SIZE + x;
const STARTS = [[0, 0], [6, 6], [6, 0], [0, 6]];
const BURN_FROM = 6;
/* How many rings of the edge burn in a round. */
export const burning = (round) => (round < BURN_FROM ? 0 : Math.min(3, 1 + Math.floor((round - BURN_FROM) / 3)));
export const hot = (cell, round) => {
  const b = burning(round);
  const x = cell % SIZE;
  const y = Math.floor(cell / SIZE);
  return x < b || y < b || x >= SIZE - b || y >= SIZE - b;
};
const WALLS = [at(2, 2), at(4, 2), at(2, 4), at(4, 4)];

export const arena = rules({
  SEATS: 4,
  MIN_SEATS: 2,
  TURN_SEC: 25,
  LOOSE: true,
  WALLS,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 4, 2);
    /* two start in opposite corners, more of them anywhere */
    const corners = active.length === 2 ? shuffle(STARTS.slice(0, 2), rng) : shuffle(STARTS, rng);
    const s = { active, pos: perSeat(4, active, (i) => at(...corners[active.indexOf(i)])), hp: perSeat(4, active, () => 3), power: perSeat(4, active, () => 0), pick: perSeat(4, active, () => null), heart: at(3, 3), round: 1, turn: -1, w: null, log: [], seq: 0 };
    logEvent(s, { type: 'start' });
    return s;
  },
  clock: (s) => s.round,
  waiting: (s) => (s.w ? [] : s.active.filter((i) => s.hp[i] > 0 && !s.pick[i])),
  /* the squares a fighter can step onto (its own included) */
  steps: (s, seat) => {
    const x = s.pos[seat] % SIZE;
    const y = Math.floor(s.pos[seat] / SIZE);
    return [s.pos[seat], ...DIRS.map(([dx, dy]) => (x + dx >= 0 && x + dx < SIZE && y + dy >= 0 && y + dy < SIZE ? at(x + dx, y + dy) : -1)).filter((c) => c >= 0 && !WALLS.includes(c))];
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (state.hp[seat] <= 0 || state.hp[seat] === null) return { error: 'YOU_ARE_OUT' };
    if (state.pick[seat]) return { error: 'ALREADY_CHOSEN' };
    if (!a || a.type !== 'plan' || !arena.steps(state, seat).includes(a.to) || !['shoot', 'shield', 'charge'].includes(a.do)) return { error: 'BAD_ACTION' };
    if (a.do === 'shoot' && !DIRS[a.dir]) return { error: 'BAD_ACTION' };
    const s = clone(state);
    s.pick[seat] = { to: a.to, do: a.do, dir: a.do === 'shoot' ? a.dir : -1 };
    if (!arena.waiting(s).length) resolve(s, rng);
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    const next = s.round;
    const steps = arena.steps(s, seat);
    const foes = s.active.filter((i) => i !== seat && s.hp[i] > 0);
    const line = (from, cell) => {
      const [x0, y0, x1, y1] = [from % SIZE, Math.floor(from / SIZE), cell % SIZE, Math.floor(cell / SIZE)];
      if (from === cell || (x0 !== x1 && y0 !== y1)) return -1;
      const dir = x0 === x1 ? (y1 < y0 ? 0 : 2) : x1 > x0 ? 1 : 3;
      for (let c = from; c !== cell; c += DIRS[dir][0] + DIRS[dir][1] * SIZE) if (WALLS.includes(c)) return -1;
      return dir;
    };
    let best = null;
    for (const to of steps) {
      let v = rng() * 1.6 - (hot(to, next + 1) ? 3 : 0) - (hot(to, next) ? 4 : 0) + (to === s.heart ? 1.6 : 0) - (Math.abs((to % SIZE) - 3) + Math.abs(Math.floor(to / SIZE) - 3)) * 0.12;
      let dir = -1;
      for (const f of foes) {
        const cells = arena.steps(s, f);
        const aim = cells[rng() < 0.45 ? 0 : randInt(cells.length, rng)];
        const d = line(to, aim);
        if (d >= 0 && dir < 0) { dir = d; v += 1.2 + s.power[seat]; }
        if (line(s.pos[f], to) >= 0) v -= 0.5 + s.power[f];
      }
      if (!best || v > best.v) best = { v, to, dir };
    }
    if (best.dir >= 0) return { type: 'plan', to: best.to, do: 'shoot', dir: best.dir };
    return { type: 'plan', to: best.to, do: !s.power[seat] && rng() < 0.7 ? 'charge' : 'shield' };
  },
  /* others see only who has chosen */
  view(state, seat) {
    const v = clone(state);
    v.pick = state.pick.map((p, i) => (i === seat ? p : !!p));
    return v;
  },
});

function resolve(s, rng) {
  const alive = s.active.filter((i) => s.hp[i] > 0);
  const from = s.pos.slice();
  /* steps: two on the same square, or two changing places, all stay where they were */
  const to = {};
  for (const i of alive) to[i] = s.pick[i].to;
  for (let again = true; again;) {
    again = false;
    for (const i of alive) {
      if (to[i] === from[i]) continue;
      if (alive.some((j) => j !== i && (to[j] === to[i] || (to[j] === from[i] && to[i] === from[j])))) {
        to[i] = from[i];
        again = true;
      }
    }
  }
  for (const i of alive) s.pos[i] = to[i];
  const hurt = perSeat(4, s.active, () => 0);
  const shots = [];
  for (const i of alive) {
    const p = s.pick[i];
    if (p.do !== 'shoot') continue;
    const [dx, dy] = DIRS[p.dir];
    let x = (s.pos[i] % SIZE) + dx;
    let y = Math.floor(s.pos[i] / SIZE) + dy;
    let hit = -1;
    while (x >= 0 && y >= 0 && x < SIZE && y < SIZE && !WALLS.includes(at(x, y))) {
      hit = alive.find((j) => s.pos[j] === at(x, y)) ?? -1;
      if (hit >= 0) break;
      x += dx;
      y += dy;
    }
    const n = 1 + s.power[i];
    if (hit >= 0 && s.pick[hit].do !== 'shield') hurt[hit] += n;
    shots.push({ seat: i, dir: p.dir, to: [clamp(x, -1, SIZE), clamp(y, -1, SIZE)], hit, n, stopped: hit >= 0 && s.pick[hit].do === 'shield' });
    s.power[i] = 0;
  }
  for (const i of alive) if (s.pick[i].do === 'charge') s.power[i] = 1;
  const burnt = alive.filter((i) => hot(s.pos[i], s.round));
  for (const i of burnt) hurt[i] += 1;
  let healed = -1;
  const h = alive.find((i) => s.pos[i] === s.heart);
  if (h !== undefined) {
    healed = h;
    s.hp[h] = Math.min(4, s.hp[h] + 1);
    s.heart = null;
  }
  for (const i of alive) s.hp[i] = Math.max(0, s.hp[i] - hurt[i]);
  logEvent(s, { type: 'round', round: s.round, from, to: s.pos, did: s.pick.map((p) => (p ? p.do : null)), shots, hurt, burnt, healed });
  s.log = s.log.slice(-8);
  s.pick = perSeat(4, s.active, () => null);
  const left = alive.filter((i) => s.hp[i] > 0);
  if (left.length <= 1 || s.round >= 30) {
    s.w = left.length ? leaders(s.hp, left) : alive.filter((i) => hurt[i] > 0);
    return;
  }
  s.round += 1;
  if (s.heart === null && s.round % 4 === 0) {
    const cells = Array.from({ length: SIZE * SIZE }, (_, i) => i).filter((c) => !WALLS.includes(c) && !hot(c, s.round + 1) && !left.some((i) => s.pos[i] === c));
    if (cells.length) s.heart = cells[randInt(cells.length, rng)];
  }
}
