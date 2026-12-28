/*
 * What the card games share: the deck, seats, tricks. Pure. Cards are suit + rank ('S7', 'H14' = ace of hearts).
 * rules() fills in the parts of the rule-module interface that are the same in most games for several players.
 */
import { randInt, shuffle } from './util.js';

export const SUITS = ['S', 'H', 'D', 'C'];
export const suitOf = (card) => card[0];
export const rankOf = (card) => Number(card.slice(1));
export const deck = () => SUITS.flatMap((s) => Array.from({ length: 13 }, (_, i) => `${s}${i + 2}`));
export const newDeck = (rng) => shuffle(deck(), rng);
export const byRank = (a, b) => rankOf(a) - rankOf(b) || SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b));
export const without = (hand, cards) => hand.filter((c) => !cards.includes(c));

/* The seats that play: those the room gives, or all of them. */
export function seatsOf(opts, max, min = max) {
  const given = Array.isArray(opts && opts.seats) ? opts.seats.filter((x) => Number.isInteger(x) && x >= 0 && x < max) : [];
  return given.length >= min ? given.slice().sort((a, b) => a - b) : Array.from({ length: max }, (_, i) => i);
}
export const perSeat = (max, active, value) => Array.from({ length: max }, (_, i) => (active.includes(i) ? value(i) : null));

/* The seat `n` places after `seat` among `active`; `ok` skips seats (out of cards, folded). */
export function nextSeat(active, seat, n = 1, ok = null) {
  const k = active.length;
  let i = active.indexOf(seat);
  for (let left = Math.abs(n), guard = 0; left > 0 && guard < k * 4; guard += 1) {
    i = (((i + Math.sign(n)) % k) + k) % k;
    if (!ok || ok(active[i])) left -= 1;
  }
  return active[i];
}
export const anySeat = (active, rng) => active[randInt(active.length, rng)];

export function follow(hand, trick) {
  if (!trick.length) return hand.slice();
  const led = hand.filter((c) => suitOf(c) === suitOf(trick[0].card));
  return led.length ? led : hand.slice();
}
/* The play that wins a trick: the highest trump, else the highest card of the suit led. */
export function winning(trick, trump = '') {
  let best = trick[0];
  for (const p of trick.slice(1)) {
    const a = suitOf(p.card);
    const b = suitOf(best.card);
    if (a === b ? rankOf(p.card) > rankOf(best.card) : a === trump) best = p;
  }
  return best;
}

/* Everyone with the best total (`low`: the smallest is best). */
export function leaders(pts, active, low = false) {
  const best = active.map((s) => pts[s]).reduce((a, b) => (low ? Math.min(a, b) : Math.max(a, b)));
  return active.filter((s) => pts[s] === best);
}

/* The defaults of a game for several players; `w` in the state: the winners, once it is over. */
export function rules(g) {
  return {
    LEAVER_BECOMES_BOT: true,
    turn: (s) => s.turn,
    outcome: (s) => (s.w ? { winners: s.w, draw: s.w.length === s.active.length } : null),
    rematch: (s, rng = Math.random) => g.create({ seats: s.active, lang: s.lang }, rng),
    ...g,
  };
}

/* The part of every view: my own hand, and how many cards the others hold. */
export function hideHands(v, seat) {
  v.counts = v.hands.map((h) => (h ? h.length : 0));
  v.hands = v.hands.map((h, i) => (i === seat ? h : null));
  return v;
}
