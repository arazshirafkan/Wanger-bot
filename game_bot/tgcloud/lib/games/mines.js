/*
 * Mine duel: a minefield shared by two seats, where the mines are the prize. Pure.
 *
 * Players take turns opening a cell of a 10×10 field that hides MINES (21) mines. A mine is claimed by
 * whoever opens it and gives another turn; any other cell shows how many mines touch it (a 0 opens its
 * surroundings) and passes the turn. The first to claim more than half of the mines wins.
 *
 * state: mines 100 chars (0 / 1, never sent to the players), open 100 chars (. closed, 0-8 a number,
 * a / b a mine claimed by seat 0 / 1), count [mines0, mines1], turn (-1 when over), first, last cell or
 * -1, w winner seat or null, score [wins0, wins1], round, log / seq. action: { type: 'open', cell }
 */
import { clone, logEvent, randInt, shuffle } from './util.js';

export const SEATS = 2;
export const TURN_SEC = 45;
export const SIZE = 10;
export const MINES = 21;
export const NEED = Math.floor(MINES / 2) + 1;

export function around(cell) {
  const r = Math.floor(cell / SIZE);
  const c = cell % SIZE;
  const out = [];
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      if ((dr || dc) && r + dr >= 0 && r + dr < SIZE && c + dc >= 0 && c + dc < SIZE) out.push((r + dr) * SIZE + c + dc);
    }
  }
  return out;
}

function round(first, score, n, rng) {
  const cells = shuffle(Array.from({ length: SIZE * SIZE }, (_, i) => i), rng).slice(0, MINES);
  const mines = Array.from({ length: SIZE * SIZE }, (_, i) => (cells.includes(i) ? '1' : '0')).join('');
  return { mines, open: '.'.repeat(SIZE * SIZE), count: [0, 0], turn: first, first, last: -1, w: null, score, round: n, log: [], seq: 0 };
}

export const create = (opts, rng = Math.random) => round(randInt(2, rng), [0, 0], 1, rng);
export const turn = (state) => state.turn;

export function act(state, seat, action) {
  if (state.w !== null) return { error: 'GAME_OVER' };
  if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
  if (!action || action.type !== 'open' || !Number.isInteger(action.cell) || action.cell < 0 || action.cell >= SIZE * SIZE) return { error: 'BAD_ACTION' };
  if (state.open[action.cell] !== '.') return { error: 'CELL_TAKEN' };
  const s = clone(state);
  const open = Array.from(s.open);
  s.last = action.cell;
  if (s.mines[action.cell] === '1') {
    open[action.cell] = seat === 0 ? 'a' : 'b';
    s.open = open.join('');
    s.count[seat] += 1;
    logEvent(s, { type: 'mine', seat, cell: action.cell });
    if (s.count[seat] >= NEED) {
      s.w = seat;
      s.turn = -1;
      s.score[seat] += 1;
      logEvent(s, { type: 'end', w: seat });
    }
    return { state: s };
  }
  const queue = [action.cell];
  while (queue.length) {
    const x = queue.pop();
    if (open[x] !== '.' || s.mines[x] === '1') continue;
    const near = around(x);
    const n = near.filter((y) => s.mines[y] === '1').length;
    open[x] = String(n);
    if (n === 0) queue.push(...near.filter((y) => open[y] === '.'));
  }
  s.open = open.join('');
  s.turn = 1 - seat;
  logEvent(s, { type: 'open', seat, cell: action.cell, n: Number(open[action.cell]) });
  return { state: s };
}

/*
 * The bot plays from what is open, never from `mines`: a cell that must be a mine, else the most
 * likely one next to a number. Now and then it overlooks a sure one, so it can be beaten.
 */
export function auto(state, seat, rng) {
  const chance = new Map();
  for (let i = 0; i < SIZE * SIZE; i += 1) {
    if (!/[0-8]/.test(state.open[i])) continue;
    const near = around(i);
    const closed = near.filter((y) => state.open[y] === '.');
    if (!closed.length) continue;
    const found = near.filter((y) => state.open[y] === 'a' || state.open[y] === 'b').length;
    const p = (Number(state.open[i]) - found) / closed.length;
    for (const y of closed) {
      const old = chance.get(y);
      if (p === 0 || old === 0) chance.set(y, 0);
      else chance.set(y, Math.max(old || 0, p));
    }
  }
  const left = MINES - state.count[0] - state.count[1];
  const closedAll = Array.from({ length: SIZE * SIZE }, (_, i) => i).filter((i) => state.open[i] === '.');
  const base = left / closedAll.length;
  let best = closedAll[0];
  let bestV = -Infinity;
  for (const i of closedAll) {
    let p = chance.has(i) ? chance.get(i) : base;
    if (p === 1 && rng() < 0.35) p = 0.4;
    const v = p + rng() * 0.05;
    if (v > bestV) {
      bestV = v;
      best = i;
    }
  }
  return { type: 'open', cell: best };
}

export function outcome(state) {
  return state.w === null ? null : { winners: [state.w], draw: false };
}

export const rematch = (state, rng = Math.random) => round(1 - state.first, state.score.slice(), state.round + 1, rng);

/* The players never get `mines`; when the game is over, the unclaimed ones are shown (*). */
export function view(state) {
  const v = clone(state);
  delete v.mines;
  if (state.w !== null) v.open = Array.from(state.open).map((c, i) => (c === '.' && state.mines[i] === '1' ? '*' : c)).join('');
  return v;
}
