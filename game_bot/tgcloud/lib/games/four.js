/*
 * Four in a row for two seats on a 7×6 standing grid. Pure.
 *
 * A disc dropped into a column falls to its lowest free cell; four of one's own in a line (across,
 * down or diagonal) win, a full grid is a draw. "Rematch" lets the other player begin.
 *
 * Cells are 0..41 (row * 7 + column), row 0 on top.
 * state: b 42 chars (. 0 1), turn (-1 when over), first, last cell or -1, line the winning cells or
 * null, w winner seat, 'draw' or null, score [wins0, wins1, draws], round, log / seq.
 * action: { type: 'drop', col: 0-6 }
 */
import { clone, logEvent } from './util.js';

export const SEATS = 2;
export const TURN_SEC = 45;
export const COLS = 7;
export const ROWS = 6;

/* All 69 lines of four cells. */
export const LINES = (() => {
  const out = [];
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
        const r3 = r + dr * 3;
        const c3 = c + dc * 3;
        if (r3 >= ROWS || c3 < 0 || c3 >= COLS) continue;
        out.push([0, 1, 2, 3].map((k) => (r + dr * k) * COLS + c + dc * k));
      }
    }
  }
  return out;
})();

/* The cell a disc dropped into `col` lands on, or -1 when the column is full. */
export function landing(b, col) {
  for (let r = ROWS - 1; r >= 0; r -= 1) if (b[r * COLS + col] === '.') return r * COLS + col;
  return -1;
}

export function winLine(b, cell) {
  return LINES.find((l) => l.includes(cell) && l.every((x) => b[x] === b[cell])) || null;
}

function round(first, score, n) {
  return { b: '.'.repeat(COLS * ROWS), turn: first, first, last: -1, line: null, w: null, score, round: n, log: [], seq: 0 };
}

export const create = () => round(0, [0, 0, 0], 1);
export const turn = (state) => state.turn;

export function act(state, seat, action) {
  if (state.w !== null) return { error: 'GAME_OVER' };
  if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
  if (!action || action.type !== 'drop' || !Number.isInteger(action.col) || action.col < 0 || action.col >= COLS) return { error: 'BAD_ACTION' };
  const cell = landing(state.b, action.col);
  if (cell < 0) return { error: 'COLUMN_FULL' };
  const s = clone(state);
  s.b = s.b.slice(0, cell) + String(seat) + s.b.slice(cell + 1);
  s.last = cell;
  logEvent(s, { type: 'drop', seat, cell });
  s.line = winLine(s.b, cell);
  if (s.line) s.w = seat;
  else if (!s.b.includes('.')) s.w = 'draw';
  if (s.w !== null) {
    s.turn = -1;
    s.score[s.w === 'draw' ? 2 : seat] += 1;
    logEvent(s, { type: 'end', w: s.w });
  } else {
    s.turn = 1 - seat;
  }
  return { state: s };
}

/* ---------- the bot: a five-move look-ahead, centre columns first ---------- */

const ORDER = [3, 2, 4, 1, 5, 0, 6];
const WEIGHT = [0, 1, 6, 28];

function evaluate(b, seat) {
  const me = String(seat);
  let v = 0;
  for (const l of LINES) {
    let mine = 0;
    let theirs = 0;
    for (const x of l) {
      if (b[x] === me) mine += 1;
      else if (b[x] !== '.') theirs += 1;
    }
    if (mine && !theirs) v += WEIGHT[mine];
    else if (theirs && !mine) v -= WEIGHT[theirs];
  }
  return v;
}

function search(b, seat, depth, alpha, beta) {
  let best = -Infinity;
  for (const col of ORDER) {
    const cell = landing(b, col);
    if (cell < 0) continue;
    b[cell] = String(seat);
    const v = winLine(b, cell) ? 10000 + depth : depth <= 0 ? evaluate(b, seat) : -search(b, 1 - seat, depth - 1, -beta, -alpha);
    b[cell] = '.';
    if (v > best) best = v;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best === -Infinity ? 0 : best;
}

export function auto(state, seat, rng) {
  const b = Array.from(state.b);
  let bestCol = -1;
  let bestV = -Infinity;
  for (const col of ORDER) {
    const cell = landing(b, col);
    if (cell < 0) continue;
    b[cell] = String(seat);
    const v = (winLine(b, cell) ? 20000 : -search(b, 1 - seat, 3, -Infinity, Infinity)) + rng() * 3;
    b[cell] = '.';
    if (v > bestV) {
      bestV = v;
      bestCol = col;
    }
  }
  return { type: 'drop', col: bestCol };
}

export function outcome(state) {
  if (state.w === null) return null;
  return state.w === 'draw' ? { winners: [], draw: true } : { winners: [state.w], draw: false };
}

export const rematch = (state) => round(1 - state.first, state.score.slice(), state.round + 1);
export const view = (state) => state;
