/*
 * Yacht, the traditional five-dice game, for 2 to 4 seats. The dice are the server's. Pure.
 *
 * A turn is up to three rolls, keeping any dice in between; then the roll must be entered in one of
 * the twelve boxes, each used once: ones … sixes (the sum of that number), full house (the sum of all
 * dice), four of a kind (the sum of the four), little straight 1-5 and big straight 2-6 (30 each),
 * choice (the sum) and yacht, five alike (50). After twelve turns each the highest total wins.
 *
 * state: active, turn (-1 when over), dice [5] or null before the first roll, rolls used this turn,
 * sheet [seat] { box: points } or null, w [winner seats] or null, log / seq.
 * actions: { type: 'roll', keep: [five booleans] }   { type: 'score', box }
 */
import { clone, logEvent, randInt } from './util.js';

export const SEATS = 4;
export const MIN_SEATS = 2;
export const TURN_SEC = 45;
export const LEAVER_BECOMES_BOT = true;
export const ROLLS = 3;
export const BOXES = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'full', 'four', 'little', 'big', 'choice', 'yacht'];

const sum = (a) => a.reduce((n, x) => n + x, 0);

/* What `dice` are worth in `box`. */
export function points(dice, box) {
  const count = [0, 0, 0, 0, 0, 0, 0];
  for (const d of dice) count[d] += 1;
  if (box[0] === 'n') return count[Number(box[1])] * Number(box[1]);
  if (box === 'choice') return sum(dice);
  if (box === 'yacht') return count.includes(5) ? 50 : 0;
  if (box === 'full') return count.includes(3) && count.includes(2) ? sum(dice) : 0;
  if (box === 'four') {
    const f = count.findIndex((n) => n >= 4);
    return f > 0 ? f * 4 : 0;
  }
  const sorted = dice.slice().sort().join('');
  if (box === 'little') return sorted === '12345' ? 30 : 0;
  if (box === 'big') return sorted === '23456' ? 30 : 0;
  return 0;
}

export const total = (sheet) => sum(Object.values(sheet || {}));

export function create(opts = {}, rng = Math.random) {
  const given = Array.isArray(opts.seats) ? opts.seats.filter((x) => Number.isInteger(x) && x >= 0 && x < SEATS) : [];
  const active = given.length >= MIN_SEATS ? given.slice().sort((a, b) => a - b) : [0, 1, 2, 3];
  const sheet = [null, null, null, null];
  for (const s of active) sheet[s] = {};
  const s = { active, turn: active[randInt(active.length, rng)], dice: null, rolls: 0, sheet, w: null, log: [], seq: 0 };
  logEvent(s, { type: 'start', seat: s.turn });
  return s;
}

export const turn = (state) => state.turn;

export function act(state, seat, action, rng = Math.random) {
  if (state.w !== null) return { error: 'GAME_OVER' };
  if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
  if (!action) return { error: 'BAD_ACTION' };
  if (action.type === 'roll') {
    if (state.rolls >= ROLLS) return { error: 'NO_ROLLS_LEFT' };
    const keep = Array.isArray(action.keep) && action.keep.length === 5 && state.dice ? action.keep.map((x) => x === true) : [false, false, false, false, false];
    if (keep.every(Boolean)) return { error: 'BAD_ACTION' };
    const s = clone(state);
    s.dice = keep.map((k, i) => (k ? s.dice[i] : 1 + randInt(6, rng)));
    s.rolls += 1;
    logEvent(s, { type: 'roll', seat, dice: s.dice.slice(), keep, roll: s.rolls });
    return { state: s };
  }
  if (action.type !== 'score' || !BOXES.includes(action.box)) return { error: 'BAD_ACTION' };
  if (!state.dice) return { error: 'ROLL_FIRST' };
  if (state.sheet[seat][action.box] !== undefined) return { error: 'BOX_USED' };
  const s = clone(state);
  const p = points(s.dice, action.box);
  s.sheet[seat][action.box] = p;
  logEvent(s, { type: 'score', seat, box: action.box, points: p, dice: s.dice.slice() });
  s.dice = null;
  s.rolls = 0;
  s.turn = s.active[(s.active.indexOf(seat) + 1) % s.active.length];
  if (s.active.every((x) => Object.keys(s.sheet[x]).length === BOXES.length)) {
    const top = Math.max(...s.active.map((x) => total(s.sheet[x])));
    s.w = s.active.filter((x) => total(s.sheet[x]) === top);
    s.turn = -1;
    logEvent(s, { type: 'end', w: s.w });
  }
  return { state: s };
}

/* ---------- the bot ---------- */

const PAR = { n1: 2, n2: 5, n3: 8, n4: 11, n5: 14, n6: 17, full: 13, four: 12, little: 9, big: 9, choice: 21, yacht: 8 };

function bestBox(dice, sheet) {
  let best = null;
  let bestV = -Infinity;
  for (const box of BOXES) {
    if (sheet[box] !== undefined) continue;
    const v = points(dice, box) - PAR[box];
    if (v > bestV) {
      bestV = v;
      best = box;
    }
  }
  return { box: best, value: bestV };
}

/* Keeps what looks most promising: a straight in the making, else the most common number. */
function keepFor(dice, sheet) {
  const free = (b) => sheet[b] === undefined;
  const distinct = Array.from(new Set(dice)).sort();
  for (const [box, need] of [['big', [2, 3, 4, 5, 6]], ['little', [1, 2, 3, 4, 5]]]) {
    const have = distinct.filter((d) => need.includes(d));
    if (free(box) && have.length >= 4) {
      const used = new Set();
      return dice.map((d) => have.includes(d) && !used.has(d) && !!used.add(d));
    }
  }
  const count = (d) => dice.filter((x) => x === d).length;
  let face = 0;
  let bestV = -1;
  for (const d of distinct) {
    const v = count(d) * 10 + (free(`n${d}`) ? 4 : 0) + d / 10;
    if (v > bestV) {
      bestV = v;
      face = d;
    }
  }
  return dice.map((d) => d === face);
}

export function auto(state, seat) {
  const sheet = state.sheet[seat];
  if (!state.dice) return { type: 'roll', keep: [] };
  const b = bestBox(state.dice, sheet);
  if (state.rolls >= ROLLS || b.value >= 12) return { type: 'score', box: b.box };
  const keep = keepFor(state.dice, sheet);
  return keep.every(Boolean) ? { type: 'score', box: b.box } : { type: 'roll', keep };
}

export function outcome(state) {
  if (state.w === null) return null;
  return state.w.length === state.active.length ? { winners: [], draw: true } : { winners: state.w, draw: false };
}

export const rematch = (state, rng = Math.random) => create({ seats: state.active }, rng);
export const view = (state) => state;
