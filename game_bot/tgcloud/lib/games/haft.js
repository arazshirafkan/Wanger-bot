/*
 * Haft Khabis ("the wicked seven"), the Persian shedding card game, for 2 to 4 seats. Pure.
 *
 * Seven cards each (five with three or four players). Play a card that matches the top card's suit or
 * rank; the first to get rid of all cards wins. Special cards:
 *   7   the next player draws two — or answers with another 7, which passes on two more
 *   8   play again
 *   10  the direction turns round (no effect with two players)
 *   J   fits on anything and names the suit to follow
 *   A   the next player is skipped
 * Someone who can't (or won't) play draws a card, and may play that very card or keep it.
 *
 * Cards are suit + rank ('S7', 'H14' = ace of hearts), as in hokm.js.
 * state: hands [seat] cards or null, stock, pile (played cards, the top one last), suit (to follow),
 * penalty (cards owed by the player to move), turn (-1 when over), dir (1 / -1), drew (the card just
 * drawn, or null), active, w winner seat or null, log / seq.
 * actions: { type: 'play', card, suit? (with a J) }   { type: 'draw' }   { type: 'keep' }
 */
import { clone, logEvent, shuffle } from './util.js';

export const SEATS = 4;
export const MIN_SEATS = 2;
export const TURN_SEC = 40;
export const LEAVER_BECOMES_BOT = true;
export const SUITS = ['S', 'H', 'D', 'C'];
const ACE = 14;
const JACK = 11;

export const suitOf = (card) => card[0];
export const rankOf = (card) => Number(card.slice(1));
const deck = () => SUITS.flatMap((s) => Array.from({ length: 13 }, (_, i) => `${s}${i + 2}`));
export const topCard = (state) => state.pile[state.pile.length - 1];

/* Whether `card` may be played now (by the player to move). */
export function canPlay(state, card) {
  if (state.penalty > 0) return rankOf(card) === 7;
  if (state.drew && card !== state.drew) return false;
  if (rankOf(card) === JACK) return true;
  return suitOf(card) === state.suit || rankOf(card) === rankOf(topCard(state));
}

export const legalCards = (state, seat) => (state.hands[seat] || []).filter((c) => canPlay(state, c));

export function create(opts = {}, rng = Math.random) {
  const given = Array.isArray(opts.seats) ? opts.seats.filter((x) => Number.isInteger(x) && x >= 0 && x < SEATS) : [];
  const active = given.length >= MIN_SEATS ? given.slice().sort((a, b) => a - b) : [0, 1, 2, 3];
  const cards = shuffle(deck(), rng);
  const hands = [null, null, null, null];
  for (const seat of active) hands[seat] = cards.splice(0, active.length === 2 ? 7 : 5);
  /* the first card on the pile is a plain one */
  const i = cards.findIndex((c) => ![7, 8, 10, JACK, ACE].includes(rankOf(c)));
  const [first] = cards.splice(i, 1);
  const s = {
    hands, stock: cards, pile: [first], suit: suitOf(first), penalty: 0, turn: active[Math.floor(rng() * active.length)], dir: 1,
    drew: null, active, w: null, log: [], seq: 0,
  };
  logEvent(s, { type: 'start', seat: s.turn });
  return s;
}

export const turn = (state) => state.turn;

function step(s, n) {
  const k = s.active.length;
  const i = s.active.indexOf(s.turn);
  s.turn = s.active[(((i + s.dir * n) % k) + k) % k];
  s.drew = null;
}

/* Takes `n` cards from the stock (turning the pile over when it runs out). */
function take(s, seat, n, rng) {
  const got = [];
  for (let i = 0; i < n; i += 1) {
    if (!s.stock.length && s.pile.length > 1) {
      const top = s.pile.pop();
      s.stock = shuffle(s.pile, rng);
      s.pile = [top];
    }
    if (!s.stock.length) break;
    const c = s.stock.pop();
    s.hands[seat].push(c);
    got.push(c);
  }
  return got;
}

export function act(state, seat, action, rng = Math.random) {
  if (state.w !== null) return { error: 'GAME_OVER' };
  if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
  if (!action) return { error: 'BAD_ACTION' };
  if (action.type === 'draw') {
    if (state.drew) return { error: 'ALREADY_DREW' };
    const s = clone(state);
    if (s.penalty > 0) {
      const got = take(s, seat, s.penalty, rng);
      logEvent(s, { type: 'draw', seat, count: got.length, penalty: true });
      s.penalty = 0;
      step(s, 1);
      return { state: s };
    }
    const [card] = take(s, seat, 1, rng);
    logEvent(s, { type: 'draw', seat, count: card ? 1 : 0, penalty: false });
    if (card && canPlay(s, card)) s.drew = card;
    else step(s, 1);
    return { state: s };
  }
  if (action.type === 'keep') {
    if (!state.drew) return { error: 'DRAW_FIRST' };
    const s = clone(state);
    logEvent(s, { type: 'keep', seat });
    step(s, 1);
    return { state: s };
  }
  if (action.type !== 'play' || typeof action.card !== 'string') return { error: 'BAD_ACTION' };
  if (!state.hands[seat].includes(action.card)) return { error: 'NOT_YOUR_CARD' };
  if (!canPlay(state, action.card)) return { error: 'DOES_NOT_FIT' };
  const rank = rankOf(action.card);
  if (rank === JACK && !SUITS.includes(action.suit)) return { error: 'CHOOSE_SUIT' };
  const s = clone(state);
  s.hands[seat] = s.hands[seat].filter((c) => c !== action.card);
  s.pile.push(action.card);
  s.suit = rank === JACK ? action.suit : suitOf(action.card);
  logEvent(s, { type: 'play', seat, card: action.card, suit: s.suit });
  if (!s.hands[seat].length) {
    s.w = seat;
    s.turn = -1;
    s.drew = null;
    logEvent(s, { type: 'end', w: seat });
    return { state: s };
  }
  if (rank === 7) s.penalty += 2;
  if (rank === 10 && s.active.length > 2) s.dir = -s.dir;
  if (rank === 8) s.drew = null;
  else step(s, rank === ACE ? 2 : 1);
  return { state: s };
}

/* The bot: keeps jacks for later, uses the special cards when someone is about to win. */
export function auto(state, seat, rng) {
  const hand = state.hands[seat];
  const options = legalCards(state, seat);
  if (!options.length) return state.drew ? { type: 'keep' } : { type: 'draw' };
  const danger = state.active.some((x) => x !== seat && state.hands[x].length <= 2);
  let best = null;
  let bestV = -Infinity;
  for (const c of options) {
    const r = rankOf(c);
    let v = hand.filter((x) => suitOf(x) === suitOf(c)).length + rng();
    if (r === JACK) v -= 6;
    if (r === 8) v += 2;
    if (r === 7 || r === ACE) v += danger ? 8 : -1;
    if (v > bestV) {
      bestV = v;
      best = c;
    }
  }
  if (rankOf(best) !== JACK) return { type: 'play', card: best };
  const rest = hand.filter((x) => x !== best);
  const suit = SUITS.slice().sort((a, b) => rest.filter((x) => suitOf(x) === b).length - rest.filter((x) => suitOf(x) === a).length)[0];
  return { type: 'play', card: best, suit };
}

export function outcome(state) {
  return state.w === null ? null : { winners: [state.w], draw: false };
}

export const rematch = (state, rng = Math.random) => create({ seats: state.active }, rng);

/* What `seat` may see: their own cards, the top of the pile, and how many the others hold. */
export function view(state, seat) {
  const v = clone(state);
  v.counts = state.hands.map((h) => (h ? h.length : 0));
  v.hands = state.hands.map((h, i) => (i === seat ? h : null));
  v.stock = state.stock.length;
  v.pile = state.pile.slice(-3);
  if (state.turn !== seat) v.drew = null;
  return v;
}
