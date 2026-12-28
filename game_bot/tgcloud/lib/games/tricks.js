/*
 * Trick-taking games for four: Hearts, Spades and Shelem. Pure; see cards.js for the shared parts and hokm.js
 * for the older sibling. Each deals a new hand by itself until somebody reaches the target.
 *
 * Hearts: every heart is a point, the queen of spades thirteen, and points are bad. Three cards are passed
 *   on before each hand (left, right, across, not at all). Taking all 26 gives them to everyone else. The
 *   two of clubs leads; hearts can't be led until one has been thrown. When someone has 50, the fewest wins.
 * Spades: partners sit opposite. Everyone bids how many tricks they will take; spades are trump. A made bid
 *   scores ten a trick and one for each extra trick (ten extras cost 100), a missed one costs ten a trick;
 *   bidding nothing is +100 or -100. First pair to 250.
 * Shelem: the Persian game of partners. Bids go from 100 to 165 by fives; the highest bidder takes the four
 *   cards of the table, puts four away, and leads: that card's suit is trump. A trick is 5 points, aces and
 *   tens 10, fives 5: 165 in all. The bidder's pair scores what it made if it reached the bid and loses the
 *   bid otherwise; the other pair keeps what it took. All 165 count double. First pair to 500.
 */
import { byRank, follow, hideHands, leaders, newDeck, nextSeat, rankOf, rules, seatsOf, suitOf, winning, without } from './cards.js';
import { clone, logEvent } from './util.js';

const ALL = [0, 1, 2, 3];
const partner = (s) => (s + 2) % 4;
const high = (cards) => cards.slice().sort(byRank).reverse();
const low = (cards) => cards.slice().sort(byRank);
const count = (hand, s) => hand.filter((c) => suitOf(c) === s).length;

/* Cards that would win the trick as it stands. */
const beating = (cards, trick, trump) => cards.filter((c) => winning(trick.concat([{ seat: -1, card: c }]), trump).seat === -1);

/* ---------- Hearts ---------- */

const PASS = [1, 3, 2, 0]; /* how many seats further the passed cards go, hand after hand */
export const heartPoints = (c) => (suitOf(c) === 'H' ? 1 : c === 'S12' ? 13 : 0);

function heartsDeal(s, rng) {
  const d = newDeck(rng);
  s.hands = ALL.map((i) => d.slice(i * 13, i * 13 + 13));
  s.got = [0, 0, 0, 0];
  s.trick = [];
  s.broken = false;
  s.first = true;
  s.passed = [null, null, null, null];
  s.dir = PASS[(s.hand - 1) % 4];
  logEvent(s, { type: 'deal', hand: s.hand });
  if (s.dir) {
    s.phase = 'pass';
    s.turn = -1;
  } else heartsStart(s);
}
function heartsStart(s) {
  s.phase = 'play';
  s.turn = s.hands.findIndex((h) => h.includes('C2'));
}

function heartsLegal(s, seat) {
  const hand = s.hands[seat];
  if (s.first && !s.trick.length) return ['C2'];
  if (!s.trick.length) {
    const other = hand.filter((c) => suitOf(c) !== 'H');
    return s.broken || !other.length ? hand.slice() : other;
  }
  const can = follow(hand, s.trick);
  if (!s.first) return can;
  const clean = can.filter((c) => !heartPoints(c));
  return clean.length ? clean : can;
}

export const hearts = rules({
  SEATS: 4,
  TURN_SEC: 40,
  TARGET: 50,
  LOOSE: true,
  legal: heartsLegal,
  create(opts, rng = Math.random) {
    const s = { active: ALL, pts: [0, 0, 0, 0], hand: 1, w: null, log: [], seq: 0 };
    heartsDeal(s, rng);
    return s;
  },
  waiting: (s) => (s.w ? [] : s.phase === 'pass' ? ALL.filter((i) => !s.passed[i]) : [s.turn]),
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (state.phase === 'pass') {
      const cards = a && a.type === 'pass' && Array.isArray(a.cards) ? [...new Set(a.cards)] : [];
      if (state.passed[seat]) return { error: 'ALREADY_PASSED' };
      if (cards.length !== 3 || !cards.every((c) => state.hands[seat].includes(c))) return { error: 'BAD_ACTION' };
      const s = clone(state);
      s.passed[seat] = cards;
      if (s.passed.every(Boolean)) {
        for (const i of ALL) s.hands[i] = without(s.hands[i], s.passed[i]);
        for (const i of ALL) s.hands[(i + s.dir) % 4].push(...s.passed[i]);
        logEvent(s, { type: 'passed', dir: s.dir });
        heartsStart(s);
      }
      return { state: s };
    }
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a || a.type !== 'play' || !state.hands[seat].includes(a.card)) return { error: 'NOT_YOUR_CARD' };
    if (!heartsLegal(state, seat).includes(a.card)) return { error: follow(state.hands[seat], state.trick).includes(a.card) ? 'HEARTS_CLOSED' : 'MUST_FOLLOW_SUIT' };
    const s = clone(state);
    s.hands[seat] = without(s.hands[seat], [a.card]);
    s.trick.push({ seat, card: a.card });
    if (suitOf(a.card) === 'H') s.broken = true;
    logEvent(s, { type: 'play', seat, card: a.card });
    s.turn = (seat + 1) % 4;
    if (s.trick.length < 4) return { state: s };
    const w = winning(s.trick).seat;
    const p = s.trick.reduce((n, x) => n + heartPoints(x.card), 0);
    s.got[w] += p;
    s.trick = [];
    s.first = false;
    s.turn = w;
    logEvent(s, { type: 'trick', seat: w, p });
    if (s.hands[w].length) return { state: s };
    const moon = s.got.indexOf(26);
    const add = moon >= 0 ? ALL.map((i) => (i === moon ? 0 : 26)) : s.got.slice();
    s.pts = s.pts.map((x, i) => x + add[i]);
    logEvent(s, { type: 'hand', add, moon });
    if (Math.max(...s.pts) >= hearts.TARGET) {
      s.w = leaders(s.pts, ALL, true);
      s.turn = -1;
      s.phase = 'over';
      return { state: s };
    }
    s.hand += 1;
    heartsDeal(s, rng);
    return { state: s };
  },
  auto(s, seat) {
    const hand = s.hands[seat];
    if (s.phase === 'pass') {
      const danger = (c) => (c === 'S12' ? 60 : suitOf(c) === 'S' && rankOf(c) > 12 ? 40 : rankOf(c) + (suitOf(c) === 'H' ? 6 : 0)) - count(hand, suitOf(c)) * (suitOf(c) === 'S' ? 6 : 1);
      return { type: 'pass', cards: hand.slice().sort((a, b) => danger(b) - danger(a)).slice(0, 3) };
    }
    const legal = heartsLegal(s, seat);
    const play = (card) => ({ type: 'play', card });
    if (!s.trick.length) return play(low(legal.filter((c) => c !== 'S12').length ? legal.filter((c) => c !== 'S12') : legal)[0]);
    const led = suitOf(s.trick[0].card);
    if (suitOf(legal[0]) !== led) {
      if (legal.includes('S12')) return play('S12');
      const h = high(legal.filter((c) => suitOf(c) === 'H'));
      return play(h[0] || high(legal)[0]);
    }
    const top = rankOf(winning(s.trick).card);
    const under = high(legal.filter((c) => rankOf(c) < top));
    if (under.length) return play(under.includes('S12') ? 'S12' : under[0]);
    const pts = s.trick.reduce((n, x) => n + heartPoints(x.card), 0);
    const safe = legal.filter((c) => c !== 'S12');
    const from = safe.length ? safe : legal;
    return play(s.trick.length === 3 && !pts ? high(from)[0] : low(from)[0]);
  },
  view(state, seat) {
    const v = hideHands(clone(state), seat);
    v.passed = state.passed.map((p, i) => (i === seat ? p : !!p));
    return v;
  },
});

/* ---------- Spades ---------- */

function spadesDeal(s, rng) {
  const d = newDeck(rng);
  s.hands = ALL.map((i) => d.slice(i * 13, i * 13 + 13));
  s.bids = [null, null, null, null];
  s.tricks = [0, 0, 0, 0];
  s.trick = [];
  s.broken = false;
  s.phase = 'bid';
  s.turn = s.lead;
  logEvent(s, { type: 'deal', hand: s.hand });
}
function spadesLegal(s, seat) {
  const hand = s.hands[seat];
  if (s.trick.length) return follow(hand, s.trick);
  const other = hand.filter((c) => suitOf(c) !== 'S');
  return s.broken || !other.length ? hand.slice() : other;
}
/* What one pair makes of a hand: { add, bags }. */
export function spadesScore(bids, tricks, team, bags) {
  let add = 0;
  let need = 0;
  let took = 0;
  for (const i of [team, team + 2]) {
    if (bids[i] === 0) add += tricks[i] === 0 ? 100 : -100;
    else need += bids[i];
    took += tricks[i];
  }
  if (need > 0) {
    if (took < need) return { add: add - need * 10, bags };
    add += need * 10;
  }
  const extra = took - need;
  add += extra;
  let b = bags + extra;
  if (b >= 10) {
    b -= 10;
    add -= 100;
  }
  return { add, bags: b };
}

export const spades = rules({
  SEATS: 4,
  TURN_SEC: 40,
  TARGET: 250,
  legal: spadesLegal,
  create(opts, rng = Math.random) {
    const s = { active: ALL, score: [0, 0], bags: [0, 0], hand: 1, lead: Math.floor(rng() * 4), w: null, log: [], seq: 0 };
    spadesDeal(s, rng);
    return s;
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (state.phase === 'bid') {
      if (!a || a.type !== 'bid' || !Number.isInteger(a.bid) || a.bid < 0 || a.bid > 13) return { error: 'BAD_ACTION' };
      const s = clone(state);
      s.bids[seat] = a.bid;
      logEvent(s, { type: 'bid', seat, bid: a.bid });
      s.turn = (seat + 1) % 4;
      if (s.bids.every((b) => b !== null)) s.phase = 'play';
      return { state: s };
    }
    if (!a || a.type !== 'play' || !state.hands[seat].includes(a.card)) return { error: 'NOT_YOUR_CARD' };
    if (!spadesLegal(state, seat).includes(a.card)) return { error: state.trick.length ? 'MUST_FOLLOW_SUIT' : 'SPADES_CLOSED' };
    const s = clone(state);
    s.hands[seat] = without(s.hands[seat], [a.card]);
    s.trick.push({ seat, card: a.card });
    if (suitOf(a.card) === 'S') s.broken = true;
    logEvent(s, { type: 'play', seat, card: a.card });
    s.turn = (seat + 1) % 4;
    if (s.trick.length < 4) return { state: s };
    const w = winning(s.trick, 'S').seat;
    s.tricks[w] += 1;
    s.trick = [];
    s.turn = w;
    logEvent(s, { type: 'trick', seat: w });
    if (s.hands[w].length) return { state: s };
    const add = [0, 1].map((t) => {
      const r = spadesScore(s.bids, s.tricks, t, s.bags[t]);
      s.bags[t] = r.bags;
      s.score[t] += r.add;
      return r.add;
    });
    logEvent(s, { type: 'hand', add });
    const top = Math.max(...s.score);
    if ((top >= spades.TARGET || Math.min(...s.score) <= -spades.TARGET) && s.score[0] !== s.score[1]) {
      s.w = s.score[0] > s.score[1] ? [0, 2] : [1, 3];
      s.turn = -1;
      s.phase = 'over';
      return { state: s };
    }
    s.hand += 1;
    s.lead = (s.lead + 1) % 4;
    spadesDeal(s, rng);
    return { state: s };
  },
  auto(s, seat) {
    const hand = s.hands[seat];
    if (s.phase === 'bid') {
      let n = 0;
      for (const x of ['H', 'D', 'C']) {
        const c = hand.filter((y) => suitOf(y) === x);
        const has = (r) => c.some((y) => rankOf(y) === r);
        if (has(14)) n += 0.9;
        if (has(13) && c.length > 1) n += 0.7;
        if (has(12) && c.length > 2) n += 0.3;
        if (c.length < 2) n += 0.5 * Math.min(2, count(hand, 'S'));
      }
      const sp = high(hand.filter((c) => suitOf(c) === 'S'));
      sp.forEach((c, i) => { n += rankOf(c) >= 12 ? 0.9 : i >= 3 ? 0.8 : 0.25; });
      return { type: 'bid', bid: Math.max(1, Math.min(13, Math.round(n - 0.3))) };
    }
    const legal = spadesLegal(s, seat);
    const play = (card) => ({ type: 'play', card });
    const nil = s.bids[seat] === 0;
    if (!s.trick.length) return play(nil ? low(legal)[0] : (high(legal).find((c) => rankOf(c) === 14) || low(legal)[0]));
    const wins = beating(legal, s.trick, 'S');
    const lose = without(legal, wins);
    if (nil) return play(lose.length ? high(lose)[0] : low(wins)[0]);
    const mate = winning(s.trick, 'S').seat === partner(seat) && s.bids[partner(seat)] !== 0;
    const pair = s.bids[seat] + (s.bids[partner(seat)] || 0);
    const enough = s.tricks[seat] + s.tricks[partner(seat)] >= pair;
    if (wins.length && !(mate && s.trick.length > 1) && !enough) return play(low(wins)[0]);
    return play(lose.length ? low(lose)[0] : low(wins)[0]);
  },
  view: (state, seat) => hideHands(clone(state), seat),
});

/* ---------- Shelem ---------- */

export const cardPoints = (c) => (rankOf(c) === 14 || rankOf(c) === 10 ? 10 : rankOf(c) === 5 ? 5 : 0);
const worth = (cards) => 5 + cards.reduce((n, c) => n + cardPoints(c), 0);
export const BID_MIN = 100;
export const BID_MAX = 165;

function shelemDeal(s, rng) {
  const d = newDeck(rng);
  s.hands = ALL.map((i) => d.slice(i * 12, i * 12 + 12));
  s.floor = d.slice(48);
  s.phase = 'bid';
  s.bid = 0;
  s.bidder = -1;
  s.out = [];
  s.bids = [null, null, null, null];
  s.trump = null;
  s.trick = [];
  s.took = [0, 0];
  s.turn = s.lead;
  logEvent(s, { type: 'deal', hand: s.hand });
}
function takeFloor(s) {
  s.phase = 'floor';
  s.turn = s.bidder;
  s.hands[s.bidder].push(...s.floor);
  logEvent(s, { type: 'taker', seat: s.bidder, bid: s.bid });
}
/* A hand's rough value in points, and the suit to call. */
function shelemValue(hand) {
  let best = { v: 0, suit: 'S' };
  for (const t of ['S', 'H', 'D', 'C']) {
    const n = count(hand, t);
    let v = 62 + n * 7;
    for (const c of hand) {
      const r = rankOf(c);
      if (r === 14) v += 11;
      else if (r === 13) v += suitOf(c) === t ? 9 : 4;
      else if (suitOf(c) === t && r >= 11) v += 3;
    }
    if (v > best.v) best = { v, suit: t };
  }
  return best;
}

export const shelem = rules({
  SEATS: 4,
  TURN_SEC: 45,
  TARGET: 500,
  legal: (s, seat) => follow(s.hands[seat], s.trick),
  create(opts, rng = Math.random) {
    const s = { active: ALL, score: [0, 0], hand: 1, lead: Math.floor(rng() * 4), w: null, log: [], seq: 0 };
    shelemDeal(s, rng);
    return s;
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a) return { error: 'BAD_ACTION' };
    const s = clone(state);
    if (s.phase === 'bid') {
      if (a.type === 'pass') {
        s.out.push(seat);
        s.bids[seat] = 0;
        logEvent(s, { type: 'pass', seat });
      } else {
        const ok = a.type === 'bid' && Number.isInteger(a.bid) && a.bid % 5 === 0 && a.bid >= BID_MIN && a.bid <= BID_MAX && a.bid > s.bid;
        if (!ok) return { error: 'BAD_BID' };
        s.bid = a.bid;
        s.bidder = seat;
        s.bids[seat] = a.bid;
        logEvent(s, { type: 'bid', seat, bid: a.bid });
      }
      const still = ALL.filter((i) => !s.out.includes(i));
      if (s.bid === BID_MAX || (still.length === 1 && s.bidder >= 0)) takeFloor(s);
      else if (!still.length) {
        /* nobody wanted it: whoever spoke first plays for the least */
        s.bidder = s.lead;
        s.bid = BID_MIN;
        s.bids[s.lead] = BID_MIN;
        takeFloor(s);
      } else s.turn = nextSeat(ALL, seat, 1, (i) => still.includes(i));
      return { state: s };
    }
    if (s.phase === 'floor') {
      const cards = a.type === 'bury' && Array.isArray(a.cards) ? [...new Set(a.cards)] : [];
      if (cards.length !== 4 || !cards.every((c) => s.hands[seat].includes(c))) return { error: 'BAD_ACTION' };
      s.hands[seat] = without(s.hands[seat], cards);
      s.took[seat % 2] += worth(cards);
      s.floor = [];
      s.phase = 'play';
      logEvent(s, { type: 'bury', seat });
      return { state: s };
    }
    if (a.type !== 'play' || !s.hands[seat].includes(a.card)) return { error: 'NOT_YOUR_CARD' };
    if (!follow(s.hands[seat], s.trick).includes(a.card)) return { error: 'MUST_FOLLOW_SUIT' };
    s.hands[seat] = without(s.hands[seat], [a.card]);
    s.trick.push({ seat, card: a.card });
    logEvent(s, { type: 'play', seat, card: a.card });
    if (!s.trump) {
      s.trump = suitOf(a.card);
      logEvent(s, { type: 'trump', suit: s.trump });
    }
    s.turn = (seat + 1) % 4;
    if (s.trick.length < 4) return { state: s };
    const w = winning(s.trick, s.trump).seat;
    const p = worth(s.trick.map((x) => x.card));
    s.took[w % 2] += p;
    s.trick = [];
    s.turn = w;
    logEvent(s, { type: 'trick', seat: w, p });
    if (s.hands[w].length) return { state: s };
    const t = s.bidder % 2;
    const add = [0, 0];
    const all = s.took[t] === BID_MAX;
    add[t] = s.took[t] >= s.bid ? s.took[t] * (all ? 2 : 1) : -s.bid * (s.bid === BID_MAX ? 2 : 1);
    add[1 - t] = s.took[1 - t];
    s.score = s.score.map((x, i) => x + add[i]);
    logEvent(s, { type: 'hand', add, team: t, bid: s.bid, took: s.took.slice(), all });
    if (Math.max(...s.score) >= shelem.TARGET || Math.min(...s.score) <= -shelem.TARGET) {
      /* both over at once: the bidders' pair goes first */
      const win = s.score[0] === s.score[1] ? t : s.score[t] >= shelem.TARGET ? t : s.score[0] > s.score[1] ? 0 : 1;
      s.w = [win, win + 2];
      s.turn = -1;
      s.phase = 'over';
      return { state: s };
    }
    s.hand += 1;
    s.lead = (s.lead + 1) % 4;
    shelemDeal(s, rng);
    return { state: s };
  },
  auto(s, seat) {
    const hand = s.hands[seat];
    if (s.phase === 'bid') {
      const { v } = shelemValue(hand);
      const next = Math.max(BID_MIN, s.bid + 5);
      const mate = s.bidder === partner(seat);
      return next <= Math.min(150, v - (mate ? 14 : 0)) ? { type: 'bid', bid: next } : { type: 'pass' };
    }
    if (s.phase === 'floor') {
      const { suit } = shelemValue(hand);
      const keep = (c) => (suitOf(c) === suit ? 60 : 0) + (rankOf(c) === 14 ? 50 : rankOf(c) === 13 ? 22 : 0) - cardPoints(c) * 1.5 - (count(hand, suitOf(c)) < 3 ? 8 : 0) + rankOf(c) / 3;
      return { type: 'bury', cards: hand.slice().sort((a, b) => keep(a) - keep(b)).slice(0, 4) };
    }
    const play = (card) => ({ type: 'play', card });
    if (!s.trump) {
      const { suit } = shelemValue(hand);
      return play(high(hand.filter((c) => suitOf(c) === suit))[0] || high(hand)[0]);
    }
    const legal = follow(hand, s.trick);
    if (!s.trick.length) {
      const ace = legal.find((c) => rankOf(c) === 14);
      return play(ace || low(legal.filter((c) => !cardPoints(c)).length ? legal.filter((c) => !cardPoints(c)) : legal)[0]);
    }
    const wins = beating(legal, s.trick, s.trump);
    const lose = without(legal, wins);
    const cheap = (cards) => cards.slice().sort((a, b) => cardPoints(a) - cardPoints(b) || (suitOf(a) === s.trump) - (suitOf(b) === s.trump) || rankOf(a) - rankOf(b));
    const fat = (cards) => cards.slice().sort((a, b) => cardPoints(b) - cardPoints(a) || rankOf(a) - rankOf(b));
    const mate = winning(s.trick, s.trump).seat === partner(seat);
    if (mate && (s.trick.length === 3 || rankOf(winning(s.trick, s.trump).card) >= 13)) return play(fat(lose.length ? lose : legal)[0]);
    if (wins.length) return play(s.trick.length === 3 ? fat(wins)[0] : high(wins)[0]);
    return play(cheap(lose)[0]);
  },
  view(state, seat) {
    const v = hideHands(clone(state), seat);
    v.floor = state.floor.length;
    return v;
  },
});
