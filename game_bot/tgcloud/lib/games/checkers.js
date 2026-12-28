/*
 * Checkers (English draughts) for two seats, on the 32 dark squares of an 8×8 board. Pure.
 *
 * Men move one square diagonally forward, kings also backward. A capture jumps over a neighbouring
 * enemy piece to the empty square behind it, and capturing is compulsory (any capture may be chosen).
 * After a jump the same piece goes on jumping while it can: the turn stays and `chain` holds its
 * square. A man reaching the far row becomes a king and its turn ends. A player who can't move loses;
 * 40 moves each without a capture or a man moving is a draw.
 *
 * Squares are 0..63 (row * 8 + column); seat 0 starts at the bottom (rows 5-7) and moves up.
 * state: b 64 chars (. empty, a / A man / king of seat 0, b / B of seat 1), turn (-1 when over),
 * first, chain (square or -1), quiet (half-moves without progress), last { from, to } or null,
 * w winner seat, 'draw' or null, score [wins0, wins1, draws], round, log / seq.
 * action: { type: 'move', from, to }
 */
import { clone, logEvent } from './util.js';

export const SEATS = 2;
export const TURN_SEC = 60;
export const QUIET_LIMIT = 80;
const MAN = ['a', 'b'];
const KING = ['A', 'B'];
const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

export const ownerOf = (p) => (p === 'a' || p === 'A' ? 0 : p === 'b' || p === 'B' ? 1 : -1);
export const isKing = (p) => p === 'A' || p === 'B';
const inside = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;

function movesFrom(b, sq) {
  const p = b[sq];
  const seat = ownerOf(p);
  const r = Math.floor(sq / 8);
  const c = sq % 8;
  const steps = [];
  const jumps = [];
  for (const [dr, dc] of DIRS) {
    if (!isKing(p) && dr !== (seat === 0 ? -1 : 1)) continue;
    const r1 = r + dr;
    const c1 = c + dc;
    if (!inside(r1, c1)) continue;
    const near = r1 * 8 + c1;
    if (b[near] === '.') steps.push({ from: sq, to: near, over: -1 });
    else if (ownerOf(b[near]) === 1 - seat && inside(r1 + dr, c1 + dc)) {
      const far = (r1 + dr) * 8 + c1 + dc;
      if (b[far] === '.') jumps.push({ from: sq, to: far, over: near });
    }
  }
  return { steps, jumps };
}

/* Every legal move of `seat`: [{ from, to, over }] (over: the captured square, -1 for a plain move). */
export function legalMoves(b, seat, chain = -1) {
  if (chain >= 0) return movesFrom(b, chain).jumps;
  const steps = [];
  const jumps = [];
  for (let i = 0; i < 64; i += 1) {
    if (ownerOf(b[i]) !== seat) continue;
    const m = movesFrom(b, i);
    steps.push(...m.steps);
    jumps.push(...m.jumps);
  }
  return jumps.length ? jumps : steps;
}

/* Plays a legal move on a board array; gives { crowned } (the piece became a king). */
function put(b, m) {
  const p = b[m.from];
  const seat = ownerOf(p);
  const row = Math.floor(m.to / 8);
  const crowned = !isKing(p) && row === (seat === 0 ? 0 : 7);
  b[m.from] = '.';
  if (m.over >= 0) b[m.over] = '.';
  b[m.to] = crowned ? KING[seat] : p;
  return { crowned };
}

export function startBoard() {
  let b = '';
  for (let i = 0; i < 64; i += 1) {
    const r = Math.floor(i / 8);
    const dark = (r + (i % 8)) % 2 === 1;
    b += dark && r < 3 ? MAN[1] : dark && r > 4 ? MAN[0] : '.';
  }
  return b;
}

function round(first, score, n) {
  return { b: startBoard(), turn: first, first, chain: -1, quiet: 0, last: null, w: null, score, round: n, log: [], seq: 0 };
}

export const create = () => round(0, [0, 0, 0], 1);
export const turn = (state) => state.turn;

function over(s, w) {
  s.w = w;
  s.turn = -1;
  s.chain = -1;
  s.score[w === 'draw' ? 2 : w] += 1;
  logEvent(s, { type: 'end', w });
}

export function act(state, seat, action) {
  if (state.w !== null) return { error: 'GAME_OVER' };
  if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
  if (!action || action.type !== 'move') return { error: 'BAD_ACTION' };
  const m = legalMoves(state.b, seat, state.chain).find((x) => x.from === action.from && x.to === action.to);
  if (!m) return { error: 'ILLEGAL_MOVE' };
  const s = clone(state);
  const b = Array.from(s.b);
  const man = !isKing(b[m.from]);
  const { crowned } = put(b, m);
  s.b = b.join('');
  s.last = { from: m.from, to: m.to };
  s.quiet = man || m.over >= 0 ? 0 : s.quiet + 1;
  logEvent(s, { type: 'move', seat, from: m.from, to: m.to, over: m.over, crowned });
  if (m.over >= 0 && !crowned && legalMoves(s.b, seat, m.to).length) {
    s.chain = m.to;
    return { state: s };
  }
  s.chain = -1;
  s.turn = 1 - seat;
  if (!legalMoves(s.b, s.turn).length) over(s, seat);
  else if (s.quiet >= QUIET_LIMIT) over(s, 'draw');
  return { state: s };
}

/* ---------- the bot: a short look-ahead on material and advancement ---------- */

function evaluate(b, seat) {
  let v = 0;
  for (let i = 0; i < 64; i += 1) {
    const o = ownerOf(b[i]);
    if (o < 0) continue;
    const r = Math.floor(i / 8);
    const c = i % 8;
    let x = isKing(b[i]) ? 17 : 10 + (o === 0 ? 7 - r : r) * 0.3;
    if (c > 1 && c < 6) x += 0.3;
    v += o === seat ? x : -x;
  }
  return v;
}

function search(b, seat, chain, depth, alpha, beta) {
  const moves = legalMoves(b, seat, chain);
  if (!moves.length) return -1000 - depth;
  if (depth <= 0 && moves[0].over < 0) return evaluate(b, seat);
  let best = -Infinity;
  for (const m of moves) {
    const nb = b.slice();
    const { crowned } = put(nb, m);
    const more = m.over >= 0 && !crowned && legalMoves(nb, seat, m.to).length > 0;
    const v = more ? search(nb, seat, m.to, depth, alpha, beta) : -search(nb, 1 - seat, -1, depth - 1, -beta, -alpha);
    if (v > best) best = v;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

export function auto(state, seat, rng) {
  const b = Array.from(state.b);
  let best = null;
  let bestV = -Infinity;
  for (const m of legalMoves(b, seat, state.chain)) {
    const nb = b.slice();
    const { crowned } = put(nb, m);
    const more = m.over >= 0 && !crowned && legalMoves(nb, seat, m.to).length > 0;
    const v = (more ? search(nb, seat, m.to, 3, -Infinity, Infinity) : -search(nb, 1 - seat, -1, 3, -Infinity, Infinity)) + rng() * 0.8;
    if (v > bestV) {
      bestV = v;
      best = m;
    }
  }
  return { type: 'move', from: best.from, to: best.to };
}

export function outcome(state) {
  if (state.w === null) return null;
  return state.w === 'draw' ? { winners: [], draw: true } : { winners: [state.w], draw: false };
}

export const rematch = (state) => round(1 - state.first, state.score.slice(), state.round + 1);
export const view = (state) => state;
