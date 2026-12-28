/*
 * Card games about getting rid of cards, or of the wrong card: Big Two, Bluff, Odd Queen, and Go Fish (which
 * collects instead). Pure; see cards.js for the shared parts.
 *
 * Big Two: thirteen cards each. Singles, pairs, triples and five-card hands (straight, flush, full house, four
 *   and one, straight flush) are beaten by a higher one of the same size. Two is the highest rank, then ace;
 *   suits D < C < H < S. The lowest card starts and must be in the first play. Whoever passes sits out until
 *   the round is over. The first without cards wins.
 * Bluff: everyone lays one to four cards face down and says they are the rank that is due (ace, two, three …).
 *   Anyone may call the bluff until the next player lays: whoever was wrong takes the pile. The first to be
 *   out of cards, once the next player lets it pass, wins (after thirty plays each: the one with the fewest).
 * Odd Queen (the old game of the queen left over): one queen is missing. Pairs go away; in turn everyone draws
 *   a hidden card from the next player. Whoever is left with the queen loses.
 * Go Fish: ask someone for a rank you hold. They hand over all they have and you go again; else you draw from
 *   the pond (a lucky catch of the rank you asked for also goes again). Four of a kind make a book; most win.
 */
import { anySeat, byRank, deck, hideHands, leaders, newDeck, nextSeat, perSeat, rankOf, rules, seatsOf, suitOf, without } from './cards.js';
import { clone, logEvent, randInt, shuffle } from './util.js';

const SEATS = 4;

/* ---------- Big Two ---------- */

const SUIT2 = { D: 0, C: 1, H: 2, S: 3 };
const rank2 = (c) => (rankOf(c) === 2 ? 15 : rankOf(c));
export const power = (c) => rank2(c) * 4 + SUIT2[suitOf(c)];
export const sort2 = (cards) => cards.slice().sort((a, b) => power(a) - power(b));

/* { size, kind, v } of a set of cards, or null if they aren't a play. kind orders the five-card hands. */
export function combo(cards) {
  const c = sort2(cards);
  const n = c.length;
  const ranks = c.map(rank2);
  const top = power(c[n - 1]);
  if (n === 0) return null;
  if (n <= 3) return ranks.every((r) => r === ranks[0]) ? { size: n, kind: 0, v: top } : null;
  if (n !== 5) return null;
  const flush = c.every((x) => suitOf(x) === suitOf(c[0]));
  const straight = ranks.every((r, i) => i === 0 || r === ranks[i - 1] + 1) && ranks[4] < 15;
  const groups = {};
  for (const r of ranks) groups[r] = (groups[r] || 0) + 1;
  const most = Math.max(...Object.values(groups));
  const main = Number(Object.keys(groups).find((r) => groups[r] === most));
  if (straight && flush) return { size: 5, kind: 5, v: top };
  if (most === 4) return { size: 5, kind: 4, v: main * 4 };
  if (most === 3 && Object.keys(groups).length === 2) return { size: 5, kind: 3, v: main * 4 };
  if (flush) return { size: 5, kind: 2, v: SUIT2[suitOf(c[0])] * 100 + top };
  if (straight) return { size: 5, kind: 1, v: top };
  return null;
}
export const beats = (a, b) => !b || (a.size === b.size && (a.kind > b.kind || (a.kind === b.kind && a.v > b.v)));

/* Every play a hand holds, by size (the five-card ones: a few of each kind, enough for a bot and for hints). */
export function plays(hand) {
  const c = sort2(hand);
  const by = {};
  for (const x of c) (by[rank2(x)] = by[rank2(x)] || []).push(x);
  const out = c.map((x) => [x]);
  const ranks = Object.keys(by).map(Number).sort((a, b) => a - b);
  for (const r of ranks) {
    const g = by[r];
    for (let i = 0; i < g.length; i += 1) for (let j = i + 1; j < g.length; j += 1) out.push([g[i], g[j]]);
    if (g.length >= 3) out.push(g.slice(0, 3));
    if (g.length === 4) {
      const kick = c.find((x) => rank2(x) !== r);
      if (kick) out.push([...g, kick]);
    }
  }
  for (const r of ranks) {
    if (by[r].length < 3) continue;
    for (const q of ranks) if (q !== r && by[q].length >= 2) out.push([...by[r].slice(0, 3), ...by[q].slice(0, 2)]);
  }
  for (const s of Object.keys(SUIT2)) {
    const f = c.filter((x) => suitOf(x) === s);
    for (let i = 0; i + 5 <= f.length; i += 1) out.push(f.slice(i, i + 5));
    if (f.length > 5) out.push([...f.slice(0, 4), f[f.length - 1]]);
  }
  for (const r of ranks) {
    if (r > 10) continue;
    const run = [0, 1, 2, 3, 4].map((i) => by[r + i]);
    if (!run.every(Boolean)) continue;
    out.push(run.map((g) => g[0]));
    out.push([...run.slice(0, 4).map((g) => g[0]), run[4][run[4].length - 1]]);
    for (const s of Object.keys(SUIT2)) {
      const same = run.map((g) => g.find((x) => suitOf(x) === s));
      if (same.every(Boolean)) out.push(same);
    }
  }
  return out;
}

export const big2 = rules({
  SEATS,
  MIN_SEATS: 2,
  TURN_SEC: 45,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, SEATS, 2);
    const d = newDeck(rng);
    const hands = perSeat(SEATS, active, () => sort2(d.splice(0, 13)));
    const low = sort2(active.flatMap((s) => hands[s]))[0];
    const s = { active, hands, low, table: null, passed: [], w: null, log: [], seq: 0 };
    s.turn = active.find((x) => hands[x].includes(low));
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  act(state, seat, a) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a) return { error: 'BAD_ACTION' };
    if (a.type === 'pass') {
      if (!state.table) return { error: 'YOU_LEAD' };
      const s = clone(state);
      s.passed.push(seat);
      logEvent(s, { type: 'pass', seat });
      s.turn = nextSeat(s.active, seat, 1, (x) => !s.passed.includes(x));
      if (s.turn === s.table.seat) {
        s.table = null;
        s.passed = [];
        logEvent(s, { type: 'clear', seat: s.turn });
      }
      return { state: s };
    }
    const cards = a.type === 'play' && Array.isArray(a.cards) ? [...new Set(a.cards)] : [];
    if (!cards.length || !cards.every((c) => state.hands[seat].includes(c))) return { error: 'NOT_YOUR_CARD' };
    const k = combo(cards);
    if (!k) return { error: 'NOT_A_PLAY' };
    if (state.low && !cards.includes(state.low)) return { error: 'LOWEST_FIRST' };
    if (state.table && !beats(k, state.table)) return { error: 'TOO_LOW' };
    const s = clone(state);
    s.low = null;
    s.hands[seat] = without(s.hands[seat], cards);
    s.table = { seat, cards: sort2(cards), ...k };
    logEvent(s, { type: 'play', seat, cards: s.table.cards });
    if (!s.hands[seat].length) {
      s.w = [seat];
      s.turn = -1;
      logEvent(s, { type: 'end', w: seat });
      return { state: s };
    }
    s.turn = nextSeat(s.active, seat, 1, (x) => !s.passed.includes(x));
    return { state: s };
  },
  auto(s, seat) {
    const hand = s.hands[seat];
    let list = plays(hand).map((c) => ({ c, k: combo(c) })).filter((x) => x.k);
    if (s.low) list = list.filter((x) => x.c.includes(s.low));
    if (s.table) list = list.filter((x) => beats(x.k, s.table));
    if (!list.length) return { type: 'pass' };
    const danger = s.active.some((x) => x !== seat && s.hands[x].length <= 3);
    /* many low cards at once are best; twos and aces are kept, unless someone is nearly out */
    const cost = (x) => x.c.reduce((n, c) => n + rank2(c) + (rank2(c) >= 14 && !danger ? 9 : 0), 0) / x.c.length - x.c.length * (s.table ? 0 : 4)
      + (x.c.length < 3 && hand.filter((c) => rank2(c) === rank2(x.c[0])).length > x.c.length ? 4 : 0) + x.k.kind;
    list.sort((a, b) => cost(a) - cost(b));
    if (danger && !s.table) list.sort((a, b) => b.c.length - a.c.length || b.k.v - a.k.v);
    const best = list[0];
    if (s.table && !danger && hand.length > 5 && best.c.some((c) => rank2(c) === 15) && best.c.length < 5) return { type: 'pass' };
    return { type: 'play', cards: best.c };
  },
  view: (state, seat) => hideHands(clone(state), seat),
});

/* ---------- Bluff ---------- */

const PLAYS_EACH = 30; /* after so many plays each, whoever holds the fewest cards wins */
const dueNext = (r) => (r === 14 ? 2 : r + 1);

export const bluff = rules({
  SEATS: 6,
  MIN_SEATS: 2,
  BOT_FILL: 4,
  TURN_SEC: 40,
  LOOSE: true,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 6, 2);
    let d = newDeck(rng);
    /* two players: half a deck, so that a call is a gamble */
    if (active.length === 2) d = d.slice(0, 30);
    const hands = perSeat(6, active, () => []);
    d.forEach((c, i) => hands[active[i % active.length]].push(c));
    for (const x of active) hands[x].sort(byRank);
    const s = { active, hands, pile: [], last: null, due: 14, plays: 0, turn: anySeat(active, rng), w: null, log: [], seq: 0 };
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  act(state, seat, a) {
    if (state.w) return { error: 'GAME_OVER' };
    if (!state.active.includes(seat) || !a) return { error: 'BAD_ACTION' };
    if (a.type === 'call') {
      if (!state.last || state.last.seat === seat) return { error: 'NOTHING_TO_CALL' };
      const s = clone(state);
      const { seat: by, cards, rank } = s.last;
      const honest = cards.every((c) => rankOf(c) === rank);
      const taker = honest ? seat : by;
      logEvent(s, { type: 'call', seat, by, honest, cards, taker, count: s.pile.length });
      s.hands[taker] = s.hands[taker].concat(s.pile).sort(byRank);
      s.pile = [];
      s.last = null;
      if (honest && !s.hands[by].length) return { state: bluffEnd(s, by) };
      s.turn = honest ? by : seat;
      return { state: s };
    }
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    const s = clone(state);
    if (s.last && !s.hands[s.last.seat].length) {
      /* nobody called the last cards of that player: letting them pass ends the game */
      if (a.type !== 'pass') return { error: 'BAD_ACTION' };
      return { state: bluffEnd(s, s.last.seat) };
    }
    const cards = a.type === 'play' && Array.isArray(a.cards) ? [...new Set(a.cards)] : [];
    if (!cards.length || cards.length > 4 || !cards.every((c) => s.hands[seat].includes(c))) return { error: 'NOT_YOUR_CARD' };
    s.hands[seat] = without(s.hands[seat], cards);
    s.pile.push(...cards);
    s.last = { seat, cards, rank: s.due };
    logEvent(s, { type: 'play', seat, count: cards.length, rank: s.due });
    s.due = dueNext(s.due);
    s.turn = nextSeat(s.active, seat);
    s.plays += 1;
    if (s.plays >= PLAYS_EACH * s.active.length) {
      const held = s.hands.map((h) => (h ? h.length : 0));
      const best = leaders(held, s.active, true);
      return { state: bluffEnd(s, best[0], best) };
    }
    return { state: s };
  },
  auto(s, seat, rng) {
    const hand = s.hands[seat];
    if (s.last && s.last.seat !== seat) {
      const { rank, cards, seat: by } = s.last;
      const mine = hand.filter((c) => rankOf(c) === rank).length;
      const sure = mine + cards.length > 4;
      const chance = !s.hands[by].length ? 0.85 : (cards.length - 1) * 0.16 + mine * 0.13 + (s.pile.length < 4 ? 0.05 : 0);
      if (sure || rng() < chance) return { type: 'call' };
      if (!s.hands[by].length) return { type: 'pass' };
    }
    const real = hand.filter((c) => rankOf(c) === s.due);
    if (real.length) return { type: 'play', cards: real.slice(0, 4) };
    /* a lie: cards whose turn comes latest */
    const wait = (c) => (rankOf(c) - s.due + 13) % 13;
    const n = hand.length > 6 && rng() < 0.3 ? 2 : 1;
    return { type: 'play', cards: hand.slice().sort((a, b) => wait(b) - wait(a)).slice(0, n) };
  },
  view(state, seat) {
    const v = hideHands(clone(state), seat);
    v.pile = state.pile.length;
    if (v.last) v.last = { seat: state.last.seat, rank: state.last.rank, count: state.last.cards.length };
    return v;
  },
});
function bluffEnd(s, w, all = [w]) {
  s.w = all;
  s.turn = -1;
  logEvent(s, { type: 'end', w });
  return s;
}

/* ---------- Odd Queen ---------- */

const pairsOut = (hand) => {
  const by = {};
  for (const c of hand) (by[rankOf(c)] = by[rankOf(c)] || []).push(c);
  const gone = [];
  for (const g of Object.values(by)) gone.push(...g.slice(0, g.length - (g.length % 2)));
  return { hand: without(hand, gone), gone };
};

export const maid = rules({
  SEATS: 6,
  MIN_SEATS: 2,
  BOT_FILL: 4,
  TURN_SEC: 25,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 6, 2);
    const d = shuffle(without(deck(), ['C12']), rng);
    const hands = perSeat(6, active, () => []);
    d.forEach((c, i) => hands[active[i % active.length]].push(c));
    const s = { active, hands, turn: anySeat(active, rng), w: null, loser: null, log: [], seq: 0 };
    for (const x of active) s.hands[x] = shuffle(pairsOut(s.hands[x]).hand, rng);
    logEvent(s, { type: 'start', seat: s.turn });
    maidTurn(s, s.turn);
    return s;
  },
  /* who the player to move draws from */
  target: (s) => nextSeat(s.active, s.turn, 1, (x) => s.hands[x].length > 0),
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    const from = maid.target(state);
    if (!a || a.type !== 'draw' || !Number.isInteger(a.i) || a.i < 0 || a.i >= state.hands[from].length) return { error: 'BAD_ACTION' };
    const s = clone(state);
    const [card] = s.hands[from].splice(a.i, 1);
    const { hand, gone } = pairsOut(s.hands[seat].concat([card]));
    s.hands[seat] = shuffle(hand, rng);
    logEvent(s, { type: 'draw', seat, from, i: a.i, pair: gone });
    if (gone.length) s.last = gone;
    for (const x of [from, seat]) if (!s.hands[x].length) logEvent(s, { type: 'safe', seat: x });
    maidTurn(s, nextSeat(s.active, seat));
    return { state: s };
  },
  auto: (s, seat, rng) => ({ type: 'draw', i: randInt(s.hands[maid.target(s)].length, rng) }),
  view(state, seat) {
    const v = hideHands(clone(state), seat);
    if (state.w) v.queen = state.active.flatMap((x) => state.hands[x])[0];
    return v;
  },
});
/* Moves the turn on to someone who still has cards; ends the game when only the queen is left. */
function maidTurn(s, seat) {
  const has = s.active.filter((x) => s.hands[x].length);
  if (has.length === 1) {
    s.loser = has[0];
    s.w = s.active.filter((x) => x !== has[0]);
    s.turn = -1;
    logEvent(s, { type: 'end', loser: has[0] });
    return;
  }
  s.turn = s.hands[seat].length ? seat : nextSeat(s.active, seat, 1, (x) => s.hands[x].length > 0);
}

/* ---------- Go Fish ---------- */

function books(s, seat) {
  for (let r = 2; r <= 14; r += 1) {
    const four = s.hands[seat].filter((c) => rankOf(c) === r);
    if (four.length < 4) continue;
    s.hands[seat] = without(s.hands[seat], four);
    s.pts[seat] += 1;
    s.books[seat].push(r);
    for (const x of s.active) s.known[x] = s.known[x].filter((k) => k !== r);
    logEvent(s, { type: 'book', seat, rank: r });
  }
}
function fishTurn(s, seat) {
  let x = seat;
  for (let i = 0; i < s.active.length; i += 1) {
    if (!s.hands[x].length && s.pond.length) {
      s.hands[x] = s.pond.splice(0, 5).sort(byRank);
      logEvent(s, { type: 'refill', seat: x, count: s.hands[x].length });
      books(s, x);
    }
    if (s.hands[x].length && s.active.some((y) => y !== x && (s.hands[y].length || s.pond.length))) {
      s.turn = x;
      return;
    }
    x = nextSeat(s.active, x);
  }
  s.turn = -1;
  s.w = leaders(s.pts, s.active);
  logEvent(s, { type: 'end' });
}

export const fish = rules({
  SEATS,
  MIN_SEATS: 2,
  TURN_SEC: 40,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, SEATS, 2);
    const pond = newDeck(rng);
    const hands = perSeat(SEATS, active, () => pond.splice(0, active.length < 4 ? 7 : 5).sort(byRank));
    const s = { active, hands, pond, pts: perSeat(SEATS, active, () => 0), books: perSeat(SEATS, active, () => []), known: perSeat(SEATS, active, () => []), turn: anySeat(active, rng), w: null, log: [], seq: 0 };
    logEvent(s, { type: 'start', seat: s.turn });
    for (const x of active) books(s, x);
    fishTurn(s, s.turn);
    return s;
  },
  act(state, seat, a) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a || a.type !== 'ask' || a.seat === seat || !state.active.includes(a.seat) || !Number.isInteger(a.rank)) return { error: 'BAD_ACTION' };
    if (!state.hands[seat].some((c) => rankOf(c) === a.rank)) return { error: 'NOT_YOUR_CARD' };
    const s = clone(state);
    const got = s.hands[a.seat].filter((c) => rankOf(c) === a.rank);
    if (!s.known[seat].includes(a.rank)) s.known[seat].push(a.rank);
    s.known[a.seat] = s.known[a.seat].filter((r) => r !== a.rank);
    logEvent(s, { type: 'ask', seat, to: a.seat, rank: a.rank, count: got.length });
    let again = got.length > 0;
    if (again) {
      s.hands[a.seat] = without(s.hands[a.seat], got);
      s.hands[seat] = s.hands[seat].concat(got).sort(byRank);
    } else if (s.pond.length) {
      const c = s.pond.shift();
      s.hands[seat] = s.hands[seat].concat([c]).sort(byRank);
      again = rankOf(c) === a.rank;
      logEvent(s, { type: 'fish', seat, lucky: again });
    }
    books(s, seat);
    fishTurn(s, again ? seat : nextSeat(s.active, seat));
    return { state: s };
  },
  auto(s, seat, rng) {
    const ranks = [...new Set(s.hands[seat].map(rankOf))];
    const others = s.active.filter((x) => x !== seat && s.hands[x].length);
    for (const x of others) {
      const r = ranks.find((k) => s.known[x].includes(k));
      if (r) return { type: 'ask', seat: x, rank: r };
    }
    const n = (r) => s.hands[seat].filter((c) => rankOf(c) === r).length + rng();
    const rank = ranks.sort((a, b) => n(b) - n(a))[rng() < 0.7 ? 0 : randInt(ranks.length, rng)];
    const to = others.length ? others[randInt(others.length, rng)] : s.active.find((x) => x !== seat);
    return { type: 'ask', seat: to, rank };
  },
  view(state, seat) {
    const v = hideHands(clone(state), seat);
    v.pond = state.pond.length;
    delete v.known;
    return v;
  },
});
