/*
 * Dominoes (the draw game, double-six set) for 2 to 4 seats. Pure.
 *
 * Seven tiles each for two players, six for three, five for four; the rest is the stock. Match an
 * open end of the line with a tile. A player who can't draws until a tile fits (all at once here);
 * with an empty stock they pass. The hand ends when someone plays their last tile, or when nobody can
 * play (the lowest count wins it; a tie gives nobody points). The winner scores the pips left in the
 * other hands; the first to TARGET points wins the game. The highest double opens the first hand, the
 * winner of a hand opens the next.
 *
 * A tile is a two-digit string, low pip first ('06'). `line` holds the tiles as they lie, left to
 * right ('60' is the same tile turned round).
 * state: hands [seat] tiles or null, stock, line, mid (the index in `line` of the tile that opened it), ends [left, right] or null, turn (-1 when over),
 * active, passes (in a row), score [4], hand (number), w winner seat or null, log / seq.
 * actions: { type: 'play', tile, end: 'l' | 'r' }   { type: 'draw' }
 */
import { clone, logEvent, shuffle } from './util.js';

export const SEATS = 4;
export const MIN_SEATS = 2;
export const TURN_SEC = 40;
export const LEAVER_BECOMES_BOT = true;
export const TARGET = 50;

const DEAL = { 2: 7, 3: 6, 4: 5 };
export const pips = (tile) => Number(tile[0]) + Number(tile[1]);
export const handPips = (hand) => hand.reduce((n, t) => n + pips(t), 0);
const allTiles = () => {
  const out = [];
  for (let a = 0; a <= 6; a += 1) for (let b = a; b <= 6; b += 1) out.push(`${a}${b}`);
  return out;
};

/* The ends ('l', 'r') a tile fits; an empty line takes any tile on the right. */
export function fits(state, tile) {
  if (!state.ends) return ['r'];
  const out = [];
  if (tile.includes(String(state.ends[0]))) out.push('l');
  if (tile.includes(String(state.ends[1]))) out.push('r');
  return out;
}

export const playable = (state, seat) => state.hands[seat].filter((x) => fits(state, x).length > 0);

function deal(s, starter, rng) {
  const deck = shuffle(allTiles(), rng);
  const n = DEAL[s.active.length];
  s.hands = [null, null, null, null];
  for (const seat of s.active) s.hands[seat] = deck.splice(0, n).sort();
  s.stock = deck;
  s.line = [];
  s.mid = 0;
  s.ends = null;
  s.passes = 0;
  s.hand += 1;
  if (starter >= 0) {
    s.turn = starter;
  } else {
    /* the highest double, else the heaviest tile */
    let best = -1;
    for (const seat of s.active) {
      for (const x of s.hands[seat]) {
        const v = x[0] === x[1] ? 100 + pips(x) : pips(x);
        if (v > best) {
          best = v;
          s.turn = seat;
        }
      }
    }
  }
  logEvent(s, { type: 'deal', seat: s.turn, hand: s.hand });
}

export function create(opts = {}, rng = Math.random) {
  const given = Array.isArray(opts.seats) ? opts.seats.filter((x) => Number.isInteger(x) && x >= 0 && x < SEATS) : [];
  const active = given.length >= MIN_SEATS ? given.slice().sort((a, b) => a - b) : [0, 1, 2, 3];
  const s = { hands: [], stock: [], line: [], ends: null, turn: active[0], active, passes: 0, score: [0, 0, 0, 0], target: TARGET, hand: 0, w: null, log: [], seq: 0 };
  deal(s, -1, rng);
  return s;
}

export const turn = (state) => state.turn;
const after = (s, seat) => s.active[(s.active.indexOf(seat) + 1) % s.active.length];

/* Scores a finished hand (winner -1: a tied block) and deals the next one, or ends the game. */
function endHand(s, winner, blocked, rng) {
  const left = s.hands.map((h) => (h ? handPips(h) : 0));
  const points = winner < 0 ? 0 : left.reduce((n, x, i) => (i === winner ? n : n + x), 0);
  if (winner >= 0) s.score[winner] += points;
  logEvent(s, { type: 'hand', seat: winner, points, blocked, hands: s.hands, line: s.line.slice() });
  if (winner >= 0 && s.score[winner] >= s.target) {
    s.w = winner;
    s.turn = -1;
    logEvent(s, { type: 'end', w: winner });
    return;
  }
  deal(s, winner, rng);
}

export function act(state, seat, action, rng = Math.random) {
  if (state.w !== null) return { error: 'GAME_OVER' };
  if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
  if (!action) return { error: 'BAD_ACTION' };
  if (action.type === 'draw') {
    if (playable(state, seat).length) return { error: 'CAN_PLAY' };
    const s = clone(state);
    let drawn = 0;
    while (s.stock.length && !playable(s, seat).length) {
      s.hands[seat].push(s.stock.pop());
      drawn += 1;
    }
    const canPlay = playable(s, seat).length > 0;
    logEvent(s, { type: 'draw', seat, count: drawn, pass: !canPlay });
    if (canPlay) return { state: s };
    s.passes += 1;
    if (s.passes >= s.active.length) {
      const low = Math.min(...s.active.map((x) => handPips(s.hands[x])));
      const best = s.active.filter((x) => handPips(s.hands[x]) === low);
      endHand(s, best.length === 1 ? best[0] : -1, true, rng);
    } else {
      s.turn = after(s, seat);
    }
    return { state: s };
  }
  if (action.type !== 'play' || typeof action.tile !== 'string') return { error: 'BAD_ACTION' };
  if (!state.hands[seat].includes(action.tile)) return { error: 'NOT_YOUR_TILE' };
  const ends = fits(state, action.tile);
  if (!ends.length || (action.end !== undefined && !ends.includes(action.end))) return { error: 'DOES_NOT_FIT' };
  const end = action.end || ends[0];
  const s = clone(state);
  const tile = action.tile;
  s.hands[seat] = s.hands[seat].filter((x) => x !== tile);
  const turned = tile[1] + tile[0];
  if (!s.ends) {
    s.line = [tile];
    s.ends = [Number(tile[0]), Number(tile[1])];
  } else if (end === 'l') {
    const lay = Number(tile[1]) === s.ends[0] ? tile : turned;
    s.line.unshift(lay);
    s.mid += 1;
    s.ends[0] = Number(lay[0]);
  } else {
    const lay = Number(tile[0]) === s.ends[1] ? tile : turned;
    s.line.push(lay);
    s.ends[1] = Number(lay[1]);
  }
  s.passes = 0;
  logEvent(s, { type: 'play', seat, tile, end });
  if (!s.hands[seat].length) endHand(s, seat, false, rng);
  else s.turn = after(s, seat);
  return { state: s };
}

/* The bot: its heaviest tile that fits, doubles first, keeping variety for later. */
export function auto(state, seat, rng) {
  const options = playable(state, seat);
  if (!options.length) return { type: 'draw' };
  let best = null;
  let bestV = -Infinity;
  for (const tile of options) {
    const rest = state.hands[seat].filter((x) => x !== tile);
    for (const end of fits(state, tile)) {
      const open = state.ends ? (end === 'l' ? state.ends[0] : state.ends[1]) : Number(tile[0]);
      const next = String(Number(tile[0]) === open ? tile[1] : tile[0]);
      const v = pips(tile) + (tile[0] === tile[1] ? 5 : 0) + rest.filter((x) => x.includes(next)).length * 2 + rng();
      if (v > bestV) {
        bestV = v;
        best = { type: 'play', tile, end };
      }
    }
  }
  return best;
}

export function outcome(state) {
  return state.w === null ? null : { winners: [state.w], draw: false };
}

export const rematch = (state, rng = Math.random) => create({ seats: state.active }, rng);

/* What `seat` may see: their own tiles, and how many the others and the stock hold. */
export function view(state, seat) {
  const v = clone(state);
  v.counts = state.hands.map((h) => (h ? h.length : 0));
  v.hands = state.hands.map((h, i) => (i === seat ? h : null));
  v.stock = state.stock.length;
  return v;
}
