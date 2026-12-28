/*
 * Sea battle, the pencil-and-paper classic, for two seats on 10×10 waters. Pure.
 *
 * Both players first place their fleet in secret (one ship of 4 cells, two of 3, three of 2, four of
 * 1; ships may not touch, not even at a corner). Then they take turns firing at a cell: a hit gives
 * another shot, a miss passes the turn. A sunk ship's surroundings are marked as misses, since no
 * other ship can be there. Whoever sinks the whole fleet first wins.
 *
 * Both place at once, so this module has waiting(state); view() hides the other fleet.
 * state: phase (place / fire / over), fleet [seat] [{ cells, sunk }] or null, shots [seat] 100 chars,
 * the shots that seat has *received* (. none, o miss, x hit, # sunk), turn, first, last { seat, cell }
 * or null, w winner seat or null, score [wins0, wins1], round, log / seq.
 * actions: { type: 'place', ships: [[cell, …], …] }   { type: 'fire', cell }
 */
import { clone, logEvent, randInt } from './util.js';

export const SEATS = 2;
export const TURN_SEC = 60;
export const SIZE = 10;
export const FLEET = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1];

export function around(cells) {
  const out = new Set();
  for (const x of cells) {
    const r = Math.floor(x / SIZE);
    const c = x % SIZE;
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE) out.add(nr * SIZE + nc);
      }
    }
  }
  for (const x of cells) out.delete(x);
  return Array.from(out);
}

/* The cells of a ship of `len` starting at (r, c), or null when it doesn't fit on the board. */
export function shipCells(r, c, len, down) {
  if (r < 0 || c < 0 || (down ? r + len : r + 1) > SIZE || (down ? c + 1 : c + len) > SIZE) return null;
  return Array.from({ length: len }, (_, k) => (down ? (r + k) * SIZE + c : r * SIZE + c + k));
}

export function randomFleet(rng) {
  for (;;) {
    const taken = new Set();
    const ships = [];
    for (const len of FLEET) {
      let placed = null;
      for (let tries = 0; tries < 200 && !placed; tries += 1) {
        const cells = shipCells(randInt(SIZE, rng), randInt(SIZE, rng), len, rng() < 0.5);
        if (cells && !cells.some((x) => taken.has(x))) placed = cells;
      }
      if (!placed) break;
      ships.push(placed);
      for (const x of placed.concat(around(placed))) taken.add(x);
    }
    if (ships.length === FLEET.length) return ships;
  }
}

/* Whether `ships` is a legal fleet (the right lengths, straight, inside, not touching). */
export function validFleet(ships) {
  if (!Array.isArray(ships) || ships.length !== FLEET.length) return false;
  const lens = [];
  const taken = new Set();
  for (const cells of ships) {
    if (!Array.isArray(cells) || !cells.length || cells.length > 4 || !cells.every((x) => Number.isInteger(x) && x >= 0 && x < 100)) return false;
    const s = cells.slice().sort((a, b) => a - b);
    const step = s.length > 1 ? s[1] - s[0] : 1;
    if (step !== 1 && step !== SIZE) return false;
    for (let i = 1; i < s.length; i += 1) if (s[i] - s[i - 1] !== step) return false;
    if (step === 1 && Math.floor(s[0] / SIZE) !== Math.floor(s[s.length - 1] / SIZE)) return false;
    if (s.some((x) => taken.has(x))) return false;
    for (const x of s.concat(around(s))) taken.add(x);
    lens.push(s.length);
  }
  return lens.sort((a, b) => b - a).join() === FLEET.join();
}

function round(first, score, n) {
  return { phase: 'place', fleet: [null, null], shots: ['.'.repeat(100), '.'.repeat(100)], turn: first, first, last: null, w: null, score, round: n, log: [], seq: 0 };
}

export const create = (opts, rng = Math.random) => round(randInt(2, rng), [0, 0], 1);

export function waiting(state) {
  if (state.phase === 'over') return [];
  if (state.phase === 'place') return [0, 1].filter((s) => !state.fleet[s]);
  return [state.turn];
}

export function turn(state) {
  const w = waiting(state);
  return w.length ? w[0] : -1;
}

const mark = (str, i, ch) => str.slice(0, i) + ch + str.slice(i + 1);

export function act(state, seat, action) {
  if (state.phase === 'over') return { error: 'GAME_OVER' };
  if (seat !== 0 && seat !== 1) return { error: 'NOT_YOUR_TURN' };
  if (!action) return { error: 'BAD_ACTION' };
  if (state.phase === 'place') {
    if (action.type !== 'place') return { error: 'BAD_ACTION' };
    if (state.fleet[seat]) return { error: 'ALREADY_PLACED' };
    if (!validFleet(action.ships)) return { error: 'BAD_FLEET' };
    const s = clone(state);
    s.fleet[seat] = action.ships.map((cells) => ({ cells: cells.slice().sort((a, b) => a - b), sunk: false }));
    logEvent(s, { type: 'ready', seat });
    if (s.fleet[0] && s.fleet[1]) {
      s.phase = 'fire';
      logEvent(s, { type: 'battle', seat: s.turn });
    }
    return { state: s };
  }
  if (action.type !== 'fire' || !Number.isInteger(action.cell) || action.cell < 0 || action.cell > 99) return { error: 'BAD_ACTION' };
  if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
  const foe = 1 - seat;
  if (state.shots[foe][action.cell] !== '.') return { error: 'CELL_TAKEN' };
  const s = clone(state);
  s.last = { seat, cell: action.cell };
  const ship = s.fleet[foe].find((x) => x.cells.includes(action.cell));
  if (!ship) {
    s.shots[foe] = mark(s.shots[foe], action.cell, 'o');
    s.turn = foe;
    logEvent(s, { type: 'fire', seat, cell: action.cell, hit: false, sunk: 0 });
    return { state: s };
  }
  s.shots[foe] = mark(s.shots[foe], action.cell, 'x');
  if (ship.cells.every((x) => s.shots[foe][x] === 'x')) {
    ship.sunk = true;
    for (const x of ship.cells) s.shots[foe] = mark(s.shots[foe], x, '#');
    for (const x of around(ship.cells)) if (s.shots[foe][x] === '.') s.shots[foe] = mark(s.shots[foe], x, 'o');
  }
  logEvent(s, { type: 'fire', seat, cell: action.cell, hit: true, sunk: ship.sunk ? ship.cells.length : 0 });
  if (s.fleet[foe].every((x) => x.sunk)) {
    s.phase = 'over';
    s.turn = -1;
    s.w = seat;
    s.score[seat] += 1;
    logEvent(s, { type: 'end', w: seat });
  }
  return { state: s };
}

/* The bot sees only its own shots: it finishes a ship it has hit, else fires where a big ship fits best. */
export function auto(state, seat, rng) {
  if (state.phase === 'place') return { type: 'place', ships: randomFleet(rng) };
  const seen = state.shots[1 - seat];
  const hits = [];
  for (let i = 0; i < 100; i += 1) if (seen[i] === 'x') hits.push(i);
  const open = (r, c) => r >= 0 && r < SIZE && c >= 0 && c < SIZE && seen[r * SIZE + c] === '.';
  if (hits.length) {
    const r = Math.floor(hits[0] / SIZE);
    const c = hits[0] % SIZE;
    const e = hits[hits.length - 1];
    const er = Math.floor(e / SIZE);
    const ec = e % SIZE;
    const ends = [];
    if (hits.length === 1 || er === r) ends.push([r, c - 1], [er, ec + 1]);
    if (hits.length === 1 || ec === c) ends.push([r - 1, c], [er + 1, ec]);
    const free = ends.filter(([a, b]) => open(a, b));
    if (free.length) {
      const [a, b] = free[randInt(free.length, rng)];
      return { type: 'fire', cell: a * SIZE + b };
    }
  }
  const left = state.fleet[1 - seat].filter((x) => !x.sunk).map((x) => x.cells.length);
  const big = Math.max(...left);
  const weight = new Array(100).fill(0);
  for (let i = 0; i < 100; i += 1) {
    if (seen[i] === '.') weight[i] += 0.01;
    for (const down of [false, true]) {
      const cells = shipCells(Math.floor(i / SIZE), i % SIZE, big, down);
      if (cells && cells.every((x) => seen[x] === '.')) for (const x of cells) weight[x] += 1;
    }
  }
  let best = -1;
  let bestV = 0;
  for (let i = 0; i < 100; i += 1) {
    const v = weight[i] > 0 ? weight[i] + rng() * 2.5 : 0;
    if (v > bestV) {
      bestV = v;
      best = i;
    }
  }
  return { type: 'fire', cell: best };
}

export function outcome(state) {
  return state.w === null ? null : { winners: [state.w], draw: false };
}

export const rematch = (state) => round(1 - state.first, state.score.slice(), state.round + 1);

/*
 * What `seat` may see: their own fleet; of the other only the sunk ships (all of it once the game is
 * over) and `left`, the lengths still afloat. `turn`: who the viewer is waiting for.
 */
export function view(state, seat) {
  const v = clone(state);
  v.ready = state.fleet.map((f) => !!f);
  v.left = state.fleet.map((f) => (f ? f.filter((x) => !x.sunk).map((x) => x.cells.length) : FLEET.slice()));
  v.fleet = state.fleet.map((f, i) => (f && i !== seat && state.phase !== 'over' ? f.filter((x) => x.sunk) : f));
  const w = waiting(state);
  v.turn = w.includes(seat) ? seat : (w.length ? w[0] : -1);
  return v;
}
