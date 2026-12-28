/*
 * Mancala (the Kalah rules, six pits a side, four stones each) for two seats. Pure.
 *
 * Pick up one of your pits and sow its stones one by one counter-clockwise, into your own store but
 * never the opponent's. The last stone in your store gives another turn; the last stone in an empty
 * pit of yours captures it and everything in the pit opposite. When one side is empty the other
 * player keeps the stones on theirs, and the fuller store wins.
 *
 * pits: 14 numbers: 0-5 seat 0's pits, 6 their store, 7-12 seat 1's pits, 13 their store.
 * state: pits, turn (-1 when over), first, last pit played or -1, w winner seat, 'draw' or null,
 * score [wins0, wins1, draws], round, log / seq. action: { type: 'sow', pit }
 */
import { clone, logEvent } from './util.js';

export const SEATS = 2;
export const TURN_SEC = 45;
export const STORE = [6, 13];
export const STONES = 4;

export const pitsOf = (seat) => [0, 1, 2, 3, 4, 5].map((i) => i + seat * 7);
export const opposite = (pit) => 12 - pit;
export const legalPits = (pits, seat) => pitsOf(seat).filter((p) => pits[p] > 0);

/* Sows `pit` on `pits` (changed in place): { path, captured, from, again }. */
function sow(pits, seat, pit) {
  const path = [];
  let left = pits[pit];
  pits[pit] = 0;
  let at = pit;
  while (left > 0) {
    at = (at + 1) % 14;
    if (at === STORE[1 - seat]) continue;
    pits[at] += 1;
    path.push(at);
    left -= 1;
  }
  let captured = 0;
  if (pitsOf(seat).includes(at) && pits[at] === 1 && pits[opposite(at)] > 0) {
    captured = pits[opposite(at)] + 1;
    pits[opposite(at)] = 0;
    pits[at] = 0;
    pits[STORE[seat]] += captured;
  }
  return { path, captured, end: at, again: at === STORE[seat] };
}

/* When a side is empty, the rest goes to its owner's store. True when the game is over. */
function sweep(pits) {
  const empty = [0, 1].some((s) => legalPits(pits, s).length === 0);
  if (!empty) return false;
  for (const s of [0, 1]) {
    for (const p of pitsOf(s)) {
      pits[STORE[s]] += pits[p];
      pits[p] = 0;
    }
  }
  return true;
}

function round(first, score, n) {
  const pits = Array.from({ length: 14 }, (_, i) => (STORE.includes(i) ? 0 : STONES));
  return { pits, turn: first, first, last: -1, w: null, score, round: n, log: [], seq: 0 };
}

export const create = () => round(0, [0, 0, 0], 1);
export const turn = (state) => state.turn;

export function act(state, seat, action) {
  if (state.w !== null) return { error: 'GAME_OVER' };
  if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
  if (!action || action.type !== 'sow' || !Number.isInteger(action.pit)) return { error: 'BAD_ACTION' };
  if (!legalPits(state.pits, seat).includes(action.pit)) return { error: 'ILLEGAL_MOVE' };
  const s = clone(state);
  const before = s.pits.slice();
  const r = sow(s.pits, seat, action.pit);
  s.last = action.pit;
  logEvent(s, { type: 'sow', seat, pit: action.pit, before, path: r.path, captured: r.captured, end: r.end, again: r.again });
  if (sweep(s.pits)) {
    const [a, b] = [s.pits[STORE[0]], s.pits[STORE[1]]];
    s.w = a === b ? 'draw' : a > b ? 0 : 1;
    s.turn = -1;
    s.score[s.w === 'draw' ? 2 : s.w] += 1;
    logEvent(s, { type: 'end', w: s.w });
  } else if (!r.again) {
    s.turn = 1 - seat;
  }
  /* the replay data of old moves isn't needed: keep the log small */
  s.log = s.log.slice(-6);
  return { state: s };
}

function search(pits, seat, depth, alpha, beta) {
  const diff = pits[STORE[seat]] - pits[STORE[1 - seat]];
  if (depth <= 0) return diff;
  let best = -Infinity;
  for (const p of legalPits(pits, seat)) {
    const np = pits.slice();
    const r = sow(np, seat, p);
    let v;
    if (sweep(np)) v = (np[STORE[seat]] - np[STORE[1 - seat]]) * 2;
    else if (r.again) v = search(np, seat, depth - 1, alpha, beta);
    else v = -search(np, 1 - seat, depth - 1, -beta, -alpha);
    if (v > best) best = v;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

export function auto(state, seat, rng) {
  let best = -1;
  let bestV = -Infinity;
  for (const p of legalPits(state.pits, seat)) {
    const np = state.pits.slice();
    const r = sow(np, seat, p);
    let v;
    if (sweep(np)) v = (np[STORE[seat]] - np[STORE[1 - seat]]) * 2;
    else v = r.again ? search(np, seat, 4, -Infinity, Infinity) : -search(np, 1 - seat, 4, -Infinity, Infinity);
    v += rng() * 1.5;
    if (v > bestV) {
      bestV = v;
      best = p;
    }
  }
  return { type: 'sow', pit: best };
}

export function outcome(state) {
  if (state.w === null) return null;
  return state.w === 'draw' ? { winners: [], draw: true } : { winners: [state.w], draw: false };
}

export const rematch = (state) => round(1 - state.first, state.score.slice(), state.round + 1);
export const view = (state) => state;
