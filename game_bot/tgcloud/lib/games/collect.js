/*
 * Card games about making sets and counting: Gin Rummy, Pasur, Cribbage and Truco. Pure; see cards.js.
 *
 * Gin Rummy (2): ten cards; draw, then discard. With 10 or less left outside your sets and runs you may knock;
 *   the other lays off on yours, and the difference is yours (25 more for gin, 25 to the other if they have as
 *   little as you). First to 60.
 * Pasur (2–4), the Persian fishing game: a number card takes cards from the table that make eleven with it, a
 *   king a king, a queen a queen, a jack everything except kings and queens. Clearing the table is a "sur", 5
 *   points. Counted: most clubs 7, ten of diamonds 3, two of clubs 2, every ace and jack 1. First to 31.
 * Cribbage (2): six cards, two of them into the dealer's crib; count to 31 together, then count the hands:
 *   fifteens, pairs, runs, flushes, his nobs. First to 61.
 * Truco (2), the Argentine one: 40 Spanish cards, three each, best of three tricks. A hand is worth one point;
 *   truco, retruco and vale cuatro raise it to 2, 3, 4, and envido bets on the best pair of a suit. The other
 *   accepts, raises or gives up. First to 15.
 */
import { anySeat, byRank, hideHands, leaders, newDeck, nextSeat, perSeat, rankOf, rules, seatsOf, suitOf, without } from './cards.js';
import { clone, logEvent, shuffle } from './util.js';

const TWO = [0, 1];
const low1 = (c) => (rankOf(c) === 14 ? 1 : rankOf(c)); /* ace low */
export const pip = (c) => Math.min(10, low1(c));
const sum = (cards) => cards.reduce((n, c) => n + pip(c), 0);

/* ---------- Gin Rummy ---------- */

/* Every set and run in these cards. */
function allMelds(cards) {
  const out = [];
  for (let r = 1; r <= 13; r += 1) {
    const g = cards.filter((c) => low1(c) === r);
    if (g.length >= 3) out.push(g);
    if (g.length === 4) for (const x of g) out.push(without(g, [x]));
  }
  for (const s of ['S', 'H', 'D', 'C']) {
    const c = cards.filter((x) => suitOf(x) === s).sort((a, b) => low1(a) - low1(b));
    for (let i = 0; i < c.length; i += 1) {
      for (let j = i + 1; j < c.length && low1(c[j]) === low1(c[j - 1]) + 1; j += 1) if (j - i >= 2) out.push(c.slice(i, j + 1));
    }
  }
  return out;
}
/* The melds that leave the least outside: { melds, rest, dead }. */
export function bestMelds(cards) {
  const all = allMelds(cards);
  let best = { melds: [], rest: cards, dead: sum(cards) };
  const go = (from, melds, rest) => {
    const dead = sum(rest);
    if (dead < best.dead) best = { melds, rest, dead };
    for (let i = from; i < all.length; i += 1) if (all[i].every((c) => rest.includes(c))) go(i + 1, melds.concat([all[i]]), without(rest, all[i]));
  };
  go(0, [], cards);
  return best;
}
/* Lays `rest` off on the knocker's melds; gives what can't go. */
function layOff(rest, melds) {
  const m = melds.map((x) => x.slice());
  let left = rest.slice();
  for (let again = true; again;) {
    again = false;
    for (const c of left) {
      const at = m.find((g) => (low1(g[0]) === low1(g[1]) ? low1(c) === low1(g[0]) : suitOf(c) === suitOf(g[0]) && (low1(c) === low1(g[0]) - 1 || low1(c) === low1(g[g.length - 1]) + 1)));
      if (!at) continue;
      at.push(c);
      if (low1(at[0]) !== low1(at[1])) at.sort((a, b) => low1(a) - low1(b));
      left = without(left, [c]);
      again = true;
      break;
    }
  }
  return left;
}
function ginDeal(s, rng) {
  const d = newDeck(rng);
  s.hands = [d.splice(0, 10), d.splice(0, 10)];
  s.pile = [d.pop()];
  s.stock = d;
  s.phase = 'draw';
  s.took = null;
  s.turn = s.lead;
  logEvent(s, { type: 'deal', hand: s.hand });
}
function ginNext(s, rng) {
  if (Math.max(...s.pts) >= gin.TARGET) {
    s.w = leaders(s.pts, TWO);
    s.turn = -1;
    s.phase = 'over';
    return;
  }
  s.hand += 1;
  s.lead = 1 - s.lead;
  ginDeal(s, rng);
}

export const gin = rules({
  SEATS: 2,
  LEAVER_BECOMES_BOT: false,
  TURN_SEC: 45,
  TARGET: 60,
  create(opts, rng = Math.random) {
    const s = { active: TWO, pts: [0, 0], hand: 1, lead: anySeat(TWO, rng), w: null, log: [], seq: 0 };
    ginDeal(s, rng);
    return s;
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    const s = clone(state);
    const hand = s.hands[seat];
    if (s.phase === 'draw') {
      if (!a || a.type !== 'draw') return { error: 'BAD_ACTION' };
      const pile = a.from === 'pile';
      const c = pile ? s.pile.pop() : s.stock.pop();
      hand.push(c);
      s.took = pile ? c : null;
      s.phase = 'discard';
      logEvent(s, { type: 'draw', seat, from: pile ? 'pile' : 'stock', card: pile ? c : null });
      return { state: s };
    }
    if (!a || !['discard', 'knock'].includes(a.type) || !hand.includes(a.card)) return { error: 'NOT_YOUR_CARD' };
    if (a.card === s.took) return { error: 'JUST_TAKEN' };
    s.hands[seat] = without(hand, [a.card]);
    s.pile.push(a.card);
    s.took = null;
    if (a.type === 'knock') {
      const mine = bestMelds(s.hands[seat]);
      if (mine.dead > 10) return { error: 'CANT_KNOCK' };
      const theirs = bestMelds(s.hands[1 - seat]);
      const left = mine.dead === 0 ? theirs.rest : layOff(theirs.rest, mine.melds);
      const dead = sum(left);
      const w = mine.dead < dead || mine.dead === 0 ? seat : 1 - seat;
      const add = mine.dead === 0 ? 25 + dead : w === seat ? dead - mine.dead : 25 + mine.dead - dead;
      s.pts[w] += add;
      logEvent(s, { type: 'hand', seat, w, add, gin: mine.dead === 0, undercut: w !== seat, melds: [mine.melds, theirs.melds], rest: [mine.rest, left], card: a.card });
      ginNext(s, rng);
      return { state: s };
    }
    logEvent(s, { type: 'discard', seat, card: a.card });
    if (s.stock.length <= 2) {
      logEvent(s, { type: 'void' });
      ginNext(s, rng);
      return { state: s };
    }
    s.phase = 'draw';
    s.turn = 1 - seat;
    return { state: s };
  },
  auto(s, seat) {
    const hand = s.hands[seat];
    const dead = (cards) => {
      const b = bestMelds(cards);
      /* half-made sets are worth keeping: count them a little */
      let near = 0;
      for (let i = 0; i < b.rest.length; i += 1) for (let j = i + 1; j < b.rest.length; j += 1) if (low1(b.rest[i]) === low1(b.rest[j]) || (suitOf(b.rest[i]) === suitOf(b.rest[j]) && Math.abs(low1(b.rest[i]) - low1(b.rest[j])) <= 2)) near += 1;
      return b.dead - near * 1.6;
    };
    if (s.phase === 'draw') {
      const top = s.pile[s.pile.length - 1];
      const now = bestMelds(hand);
      const withTop = bestMelds(hand.concat([top]));
      return { type: 'draw', from: withTop.melds.flat().includes(top) && withTop.melds.flat().length > now.melds.flat().length ? 'pile' : 'stock' };
    }
    const options = hand.filter((c) => c !== s.took).map((c) => ({ c, v: dead(without(hand, [c])) })).sort((a, b) => a.v - b.v || low1(b.c) - low1(a.c));
    const card = options[0].c;
    const left = bestMelds(without(hand, [card])).dead;
    if (left <= (s.stock.length > 20 ? 10 : 6)) return { type: 'knock', card };
    return { type: 'discard', card };
  },
  view(state, seat) {
    const v = hideHands(clone(state), seat);
    v.stock = state.stock.length;
    v.pile = state.pile.slice(-2);
    if (state.turn !== seat) v.took = null;
    return v;
  },
});

/* ---------- Pasur ---------- */

const face = (c) => rankOf(c) > 10 && rankOf(c) < 14;
/* The sets of table cards that `card` may take (each an array); empty: it is laid on the table. */
export function takes(table, card) {
  const r = rankOf(card);
  if (r === 11) {
    const all = table.filter((c) => rankOf(c) !== 12 && rankOf(c) !== 13);
    return all.length ? [all] : [];
  }
  if (r === 12 || r === 13) return table.filter((c) => rankOf(c) === r).map((c) => [c]);
  const nums = table.filter((c) => !face(c));
  const need = 11 - low1(card);
  const out = [];
  const go = (i, got, left) => {
    if (left === 0) out.push(got);
    if (left <= 0) return;
    for (let j = i; j < nums.length; j += 1) go(j + 1, got.concat([nums[j]]), left - low1(nums[j]));
  };
  go(0, [], need);
  return out;
}
const pasurWorth = (cards) => cards.reduce((n, c) => n + (suitOf(c) === 'C' ? 1.1 : 0) + (rankOf(c) === 14 || rankOf(c) === 11 ? 1 : 0) + (c === 'D10' ? 3 : 0) + (c === 'C2' ? 2 : 0) + 0.1, 0);

function pasurDeal(s, rng) {
  let d;
  let table;
  do {
    d = newDeck(rng);
    table = d.slice(0, 4);
  } while (table.some((c) => rankOf(c) === 11));
  s.table = table;
  s.stock = d.slice(4);
  s.won = perSeat(4, s.active, () => []);
  s.surs = perSeat(4, s.active, () => 0);
  s.lastTake = null;
  s.hands = perSeat(4, s.active, () => s.stock.splice(0, 4));
  s.turn = s.lead;
  logEvent(s, { type: 'deal', hand: s.hand });
}
/* What each player's pile is worth: { clubs, add } per seat. */
export function pasurCount(won, surs, active) {
  const clubs = won.map((w) => (w ? w.filter((c) => suitOf(c) === 'C').length : 0));
  const most = Math.max(...active.map((x) => clubs[x]));
  const one = active.filter((x) => clubs[x] === most).length === 1;
  return won.map((w, i) => {
    if (!w) return null;
    let n = surs[i] * 5 + (one && clubs[i] === most ? 7 : 0);
    for (const c of w) n += (rankOf(c) === 14 || rankOf(c) === 11 ? 1 : 0) + (c === 'D10' ? 3 : 0) + (c === 'C2' ? 2 : 0);
    return n;
  });
}

export const pasur = rules({
  SEATS: 4,
  MIN_SEATS: 2,
  TURN_SEC: 40,
  TARGET: 31,
  create(opts, rng = Math.random) {
    let active = seatsOf(opts, 4, 2);
    if (active.length > 4) active = active.slice(0, 4);
    const s = { active, pts: perSeat(4, active, () => 0), hand: 1, lead: anySeat(active, rng), w: null, log: [], seq: 0 };
    pasurDeal(s, rng);
    return s;
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a || a.type !== 'play' || !state.hands[seat].includes(a.card)) return { error: 'NOT_YOUR_CARD' };
    const options = takes(state.table, a.card);
    const want = Array.isArray(a.take) ? a.take : [];
    const take = options.find((o) => o.length === want.length && o.every((c) => want.includes(c)));
    if (options.length && !take) return { error: 'CHOOSE_CARDS' };
    const s = clone(state);
    s.hands[seat] = without(s.hands[seat], [a.card]);
    if (take) {
      s.table = without(s.table, take);
      s.won[seat].push(a.card, ...take);
      s.lastTake = seat;
      const lastPlay = !s.stock.length && s.active.every((x) => !s.hands[x].length);
      const sur = !s.table.length && rankOf(a.card) !== 11 && !lastPlay;
      if (sur) s.surs[seat] += 1;
      logEvent(s, { type: 'take', seat, card: a.card, take, sur });
    } else {
      s.table.push(a.card);
      logEvent(s, { type: 'lay', seat, card: a.card });
    }
    s.turn = nextSeat(s.active, seat);
    if (s.active.some((x) => s.hands[x].length)) return { state: s };
    if (s.stock.length >= s.active.length * 4) {
      for (const x of s.active) s.hands[x] = s.stock.splice(0, 4);
      logEvent(s, { type: 'more' });
      return { state: s };
    }
    if (s.lastTake !== null) s.won[s.lastTake].push(...s.table);
    s.table = [];
    const add = pasurCount(s.won, s.surs, s.active);
    for (const x of s.active) s.pts[x] += add[x];
    logEvent(s, { type: 'hand', add, clubs: s.won.map((w) => (w ? w.filter((c) => suitOf(c) === 'C').length : null)), surs: s.surs });
    const top = leaders(s.pts, s.active);
    if (s.pts[top[0]] >= pasur.TARGET && top.length === 1) {
      s.w = top;
      s.turn = -1;
      return { state: s };
    }
    s.hand += 1;
    s.lead = nextSeat(s.active, s.lead);
    pasurDeal(s, rng);
    return { state: s };
  },
  auto(s, seat) {
    let best = null;
    for (const card of s.hands[seat]) {
      const options = takes(s.table, card);
      const list = options.length ? options : [[]];
      for (const take of list) {
        const rest = take.length ? without(s.table, take) : s.table.concat([card]);
        let v = take.length ? pasurWorth(take.concat([card])) + 0.5 : -pasurWorth([card]) * 1.5;
        if (take.length && !rest.length && rankOf(card) !== 11) v += 5;
        if (rankOf(card) === 11 && take.length) v += take.length * 0.3 - 1.5;
        /* a table worth eleven or less is a gift: the next player may clear it */
        const nums = rest.filter((c) => !face(c));
        if (rest.length && rest.length === nums.length && nums.reduce((n, c) => n + low1(c), 0) <= 10) v -= 2;
        if (!best || v > best.v) best = { v, card, take };
      }
    }
    return { type: 'play', card: best.card, take: best.take };
  },
  view(state, seat) {
    const v = hideHands(clone(state), seat);
    v.stock = state.stock.length;
    v.won = state.won.map((w) => (w ? w.length : null));
    v.clubs = state.won.map((w) => (w ? w.filter((c) => suitOf(c) === 'C').length : null));
    return v;
  },
});

/* ---------- Cribbage ---------- */

const runLength = (cards) => {
  const r = cards.map(low1).sort((a, b) => a - b);
  return r.length >= 3 && r.every((x, i) => i === 0 || x === r[i - 1] + 1) ? r.length : 0;
};
/* The points of four cards and the starter: a list of { type, p }. */
export function cribCount(four, starter, crib = false) {
  const c = four.concat([starter]);
  const out = [];
  let fifteen = 0;
  let pairs = 0;
  let run = 0;
  let runs = 0;
  for (let m = 1; m < 32; m += 1) {
    const sub = c.filter((_, i) => m & (1 << i));
    if (sum(sub) === 15) fifteen += 2;
    if (sub.length === 2 && low1(sub[0]) === low1(sub[1])) pairs += 2;
    const n = runLength(sub);
    if (n > run) {
      run = n;
      runs = 1;
    } else if (n && n === run) runs += 1;
  }
  if (fifteen) out.push({ type: '15', p: fifteen });
  if (pairs) out.push({ type: 'pair', p: pairs });
  if (run) out.push({ type: 'run', p: run * runs });
  const flush = four.every((x) => suitOf(x) === suitOf(four[0]));
  if (flush && suitOf(starter) === suitOf(four[0])) out.push({ type: 'flush', p: 5 });
  else if (flush && !crib) out.push({ type: 'flush', p: 4 });
  if (four.some((x) => rankOf(x) === 11 && suitOf(x) === suitOf(starter))) out.push({ type: 'nobs', p: 1 });
  return out;
}
const total = (list) => list.reduce((n, x) => n + x.p, 0);
/* Points for the card just played in the count to 31. */
export function pegPoints(line, count) {
  let p = 0;
  if (count === 15 || count === 31) p += 2;
  let same = 1;
  while (same < line.length && low1(line[line.length - 1 - same]) === low1(line[line.length - 1])) same += 1;
  if (same > 1) p += same * (same - 1);
  else for (let n = line.length; n >= 3; n -= 1) if (runLength(line.slice(-n))) { p += n; break; }
  return p;
}
function cribDeal(s, rng) {
  const d = newDeck(rng);
  s.hands = [d.splice(0, 6).sort(byRank), d.splice(0, 6).sort(byRank)];
  s.kept = [null, null];
  s.crib = [];
  s.next = d.pop();
  s.starter = null;
  s.line = [];
  s.said = [false, false];
  s.lastSeat = null;
  s.phase = 'crib';
  s.turn = -1;
  logEvent(s, { type: 'deal', hand: s.hand, dealer: s.dealer });
}
/* Adds points; true if that ends the game. */
function peg(s, seat, p, why) {
  if (p > 0) {
    s.pts[seat] = Math.min(crib.TARGET, s.pts[seat] + p);
    logEvent(s, { type: 'peg', seat, p, why });
  }
  if (s.pts[seat] < crib.TARGET) return false;
  s.w = [seat];
  s.turn = -1;
  s.phase = 'over';
  return true;
}
const lineSum = (s) => sum(s.line.map((x) => x.card));
const canPeg = (s, seat) => s.hands[seat].some((c) => pip(c) + lineSum(s) <= 31);

/* After a card or a "go": who plays next, a fresh count, or the show. */
function cribStep(s, seat, rng) {
  const other = 1 - seat;
  const count = lineSum(s);
  if (count < 31) {
    if (canPeg(s, other)) {
      s.turn = other;
      return;
    }
    if (canPeg(s, seat)) {
      if (s.hands[other].length && !s.said[other]) {
        s.said[other] = true;
        logEvent(s, { type: 'go', seat: other });
      }
      s.turn = seat;
      return;
    }
    if (peg(s, s.lastSeat, 1, 'last')) return;
  }
  s.line = [];
  s.said = [false, false];
  const lead = 1 - s.lastSeat;
  if (s.hands[0].length || s.hands[1].length) {
    s.turn = s.hands[lead].length ? lead : 1 - lead;
    logEvent(s, { type: 'fresh' });
    return;
  }
  /* the show: the other player first, then the dealer, then the crib */
  const pone = 1 - s.dealer;
  const show = [{ seat: pone, cards: s.kept[pone] }, { seat: s.dealer, cards: s.kept[s.dealer] }, { seat: s.dealer, cards: s.crib, crib: true }];
  for (const x of show) {
    const list = cribCount(x.cards, s.starter, !!x.crib);
    logEvent(s, { type: 'show', seat: x.seat, cards: x.cards, starter: s.starter, crib: !!x.crib, list, p: total(list) });
    if (peg(s, x.seat, total(list), 'show')) return;
  }
  s.hand += 1;
  s.dealer = 1 - s.dealer;
  cribDeal(s, rng);
}

export const crib = rules({
  SEATS: 2,
  LEAVER_BECOMES_BOT: false,
  TURN_SEC: 45,
  TARGET: 61,
  LOOSE: true,
  create(opts, rng = Math.random) {
    const s = { active: TWO, pts: [0, 0], hand: 1, dealer: anySeat(TWO, rng), w: null, log: [], seq: 0 };
    cribDeal(s, rng);
    return s;
  },
  waiting: (s) => (s.w ? [] : s.phase === 'crib' ? TWO.filter((i) => !s.kept[i]) : [s.turn]),
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    const s = clone(state);
    if (s.phase === 'crib') {
      const cards = a && a.type === 'crib' && Array.isArray(a.cards) ? [...new Set(a.cards)] : [];
      if (s.kept[seat]) return { error: 'ALREADY_PASSED' };
      if (cards.length !== 2 || !cards.every((c) => s.hands[seat].includes(c))) return { error: 'BAD_ACTION' };
      s.hands[seat] = without(s.hands[seat], cards);
      s.kept[seat] = s.hands[seat].slice();
      s.crib.push(...cards);
      if (s.crib.length < 4) return { state: s };
      s.starter = s.next;
      s.phase = 'play';
      s.turn = 1 - s.dealer;
      logEvent(s, { type: 'starter', card: s.starter });
      if (rankOf(s.starter) === 11) peg(s, s.dealer, 2, 'heels');
      return { state: s };
    }
    if (seat !== s.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a || a.type !== 'play' || !s.hands[seat].includes(a.card)) return { error: 'NOT_YOUR_CARD' };
    if (pip(a.card) + lineSum(s) > 31) return { error: 'OVER_31' };
    s.hands[seat] = without(s.hands[seat], [a.card]);
    s.line.push({ seat, card: a.card });
    s.lastSeat = seat;
    const count = lineSum(s);
    logEvent(s, { type: 'play', seat, card: a.card, count });
    if (peg(s, seat, pegPoints(s.line.map((x) => x.card), count), count === 15 ? '15' : count === 31 ? '31' : 'match')) return { state: s };
    cribStep(s, seat, rng);
    return { state: s };
  },
  auto(s, seat) {
    const hand = s.hands[seat];
    if (s.phase === 'crib') {
      let best = null;
      for (let i = 0; i < 6; i += 1) {
        for (let j = i + 1; j < 6; j += 1) {
          const away = [hand[i], hand[j]];
          const keep = without(hand, away);
          const gift = (low1(away[0]) === low1(away[1]) ? 2 : 0) + (sum(away) === 15 ? 2 : 0) + away.filter((c) => low1(c) === 5).length * 1.5;
          /* the hand alone: counted with a starter that fits nothing much */
          const v = total(cribCount(keep, 'X0')) + (s.dealer === seat ? gift : -gift);
          if (!best || v > best.v) best = { v, away };
        }
      }
      return { type: 'crib', cards: best.away };
    }
    const count = lineSum(s);
    const line = s.line.map((x) => x.card);
    const can = hand.filter((c) => pip(c) + count <= 31);
    const v = (c) => {
      const to = count + pip(c);
      return pegPoints(line.concat([c]), to) * 3 - (to === 5 || to === 21 ? 2 : 0) + (to === 11 || to < 5 ? 1 : 0) + pip(c) / 20;
    };
    return { type: 'play', card: can.sort((a, b) => v(b) - v(a))[0] };
  },
  view(state, seat) {
    const v = hideHands(clone(state), seat);
    v.kept = state.kept.map((k, i) => (i === seat ? k : !!k));
    v.crib = state.crib.length;
    v.count = lineSum(state);
    delete v.next;
    return v;
  },
});

/* ---------- Truco ---------- */

/* Spanish cards: E swords, B clubs, O coins, C cups; 1–7, 10 page, 11 knight, 12 king. */
const SPANISH = ['E', 'B', 'O', 'C'];
export function strength(card) {
  const top = { E1: 14, B1: 13, E7: 12, O7: 11 }[card];
  if (top) return top;
  return { 3: 10, 2: 9, 1: 8, 12: 7, 11: 6, 10: 5, 7: 4, 6: 3, 5: 2, 4: 1 }[rankOf(card)];
}
export function envidoOf(cards) {
  const v = (c) => (rankOf(c) >= 10 ? 0 : rankOf(c));
  let best = 0;
  for (let i = 0; i < cards.length; i += 1) {
    best = Math.max(best, v(cards[i]));
    for (let j = i + 1; j < cards.length; j += 1) if (suitOf(cards[i]) === suitOf(cards[j])) best = Math.max(best, 20 + v(cards[i]) + v(cards[j]));
  }
  return best;
}
function trucoDeal(s, rng) {
  const d = shuffle(SPANISH.flatMap((x) => [1, 2, 3, 4, 5, 6, 7, 10, 11, 12].map((r) => `${x}${r}`)), rng);
  s.hands = [d.slice(0, 3), d.slice(3, 6)];
  s.dealt = clone(s.hands);
  s.board = [[], []]; /* the cards each has played, trick by trick */
  s.won = []; /* winner of each trick; -1 a tie */
  s.stake = 1;
  s.raiser = null; /* who raised last: only the other may raise again */
  s.envido = null; /* null: still possible; number: settled */
  s.ask = null; /* a call waiting for an answer: { type, by, stake } */
  s.turn = s.mano;
  s.play = s.mano;
  logEvent(s, { type: 'deal', hand: s.hand, mano: s.mano });
}
function trucoWin(s, seat, p, rng, why) {
  s.pts[seat] += p;
  logEvent(s, { type: 'hand', w: seat, p, why });
  if (s.pts[seat] >= truco.TARGET) {
    s.w = [seat];
    s.turn = -1;
    return;
  }
  s.hand += 1;
  s.mano = 1 - s.mano;
  trucoDeal(s, rng);
}
/* The winner of the hand after these tricks, or null: ties go to the first trick's winner, then to mano. */
export function trucoWinner(won, mano) {
  const wins = [won.filter((x) => x === 0).length, won.filter((x) => x === 1).length];
  if (wins[0] === 2 || wins[1] === 2) return wins[0] === 2 ? 0 : 1;
  if (won.length >= 2 && won.includes(-1)) {
    const first = won.find((x) => x >= 0);
    if (first !== undefined) return first;
  }
  if (won.length === 3) return won.find((x) => x >= 0) ?? mano;
  return null;
}
const canEnvido = (s, seat) => s.envido === null && !s.won.length && !s.board[seat].length && s.stake === 1;
const canRaise = (s, seat) => s.stake < 4 && s.raiser !== seat;

export const truco = rules({
  SEATS: 2,
  LEAVER_BECOMES_BOT: false,
  TURN_SEC: 40,
  TARGET: 15,
  canEnvido,
  canRaise,
  create(opts, rng = Math.random) {
    const s = { active: TWO, pts: [0, 0], hand: 1, mano: anySeat(TWO, rng), w: null, log: [], seq: 0 };
    trucoDeal(s, rng);
    return s;
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a) return { error: 'BAD_ACTION' };
    const s = clone(state);
    const other = 1 - seat;
    if (s.ask) {
      const { type, by, stake } = s.ask;
      if (a.type === 'raise') {
        if (type === 'envido' && stake < 7) {
          s.ask = { type, by: seat, stake: stake === 2 ? 5 : 7, no: stake };
          logEvent(s, { type: 'call', seat, what: stake === 2 ? 'real' : 'falta' });
          s.turn = other;
          return { state: s };
        }
        if (type === 'truco' && stake < 4) {
          s.stake = stake;
          s.ask = { type, by: seat, stake: stake + 1 };
          logEvent(s, { type: 'call', seat, what: stake + 1 === 3 ? 'retruco' : 'vale4' });
          s.turn = other;
          return { state: s };
        }
        return { error: 'BAD_ACTION' };
      }
      if (a.type !== 'yes' && a.type !== 'no') return { error: 'ANSWER_FIRST' };
      const yes = a.type === 'yes';
      logEvent(s, { type: yes ? 'yes' : 'no', seat });
      const no = s.ask.no || 1;
      s.ask = null;
      s.turn = s.play;
      if (type === 'envido') {
        const e = s.dealt.map(envidoOf);
        const w = yes ? (e[0] === e[1] ? s.mano : e[0] > e[1] ? 0 : 1) : by;
        const p = yes ? stake : no;
        s.envido = p;
        s.pts[w] += p;
        logEvent(s, { type: 'envido', w, p, e: yes ? e : null });
        if (s.pts[w] >= truco.TARGET) {
          s.w = [w];
          s.turn = -1;
        }
        return { state: s };
      }
      if (!yes) {
        trucoWin(s, by, s.stake, rng, 'no');
        return { state: s };
      }
      s.stake = stake;
      s.raiser = by;
      return { state: s };
    }
    if (a.type === 'envido') {
      if (!canEnvido(s, seat)) return { error: 'TOO_LATE' };
      s.ask = { type: 'envido', by: seat, stake: 2 };
      logEvent(s, { type: 'call', seat, what: 'envido' });
      s.turn = other;
      return { state: s };
    }
    if (a.type === 'truco') {
      if (!canRaise(s, seat)) return { error: 'BAD_ACTION' };
      s.ask = { type: 'truco', by: seat, stake: s.stake + 1 };
      if (s.envido === null) s.envido = 0;
      logEvent(s, { type: 'call', seat, what: ['truco', 'retruco', 'vale4'][s.stake - 1] });
      s.turn = other;
      return { state: s };
    }
    if (a.type === 'fold') {
      logEvent(s, { type: 'no', seat });
      trucoWin(s, other, s.stake, rng, 'fold');
      return { state: s };
    }
    if (a.type !== 'play' || !s.hands[seat].includes(a.card)) return { error: 'NOT_YOUR_CARD' };
    s.hands[seat] = without(s.hands[seat], [a.card]);
    s.board[seat].push(a.card);
    logEvent(s, { type: 'play', seat, card: a.card });
    const k = s.won.length;
    if (s.board[0].length > k && s.board[1].length > k) {
      const d = strength(s.board[0][k]) - strength(s.board[1][k]);
      const w = d === 0 ? -1 : d > 0 ? 0 : 1;
      s.won.push(w);
      logEvent(s, { type: 'trick', seat: w });
      const winner = trucoWinner(s.won, s.mano);
      if (winner !== null) {
        trucoWin(s, winner, s.stake, rng, 'cards');
        return { state: s };
      }
      s.play = w >= 0 ? w : s.mano;
    } else s.play = other;
    s.turn = s.play;
    return { state: s };
  },
  auto(s, seat, rng) {
    const mine = s.hands[seat];
    const power = mine.map(strength).sort((a, b) => b - a);
    const ahead = s.won.filter((x) => x === seat).length - s.won.filter((x) => x === 1 - seat).length;
    const q = (power[0] || 0) + (power[1] || 0) * 0.6 + ahead * 6;
    const bluffing = rng() < 0.08;
    if (s.ask) {
      if (s.ask.type === 'envido') {
        const e = envidoOf(s.dealt[seat]);
        if (e >= 30 && s.ask.stake < 7) return { type: 'raise' };
        return { type: e >= 24 + (s.ask.stake > 2 ? 3 : 0) || bluffing ? 'yes' : 'no' };
      }
      if (q >= 20 && s.ask.stake < 4) return { type: 'raise' };
      return { type: q >= 11 + s.ask.stake || bluffing ? 'yes' : 'no' };
    }
    if (canEnvido(s, seat) && (envidoOf(s.dealt[seat]) >= 27 || bluffing)) return { type: 'envido' };
    if (canRaise(s, seat) && (q >= 17 || (bluffing && s.stake === 1)) && rng() < 0.7) return { type: 'truco' };
    const k = s.won.length;
    const theirs = s.board[1 - seat][k];
    const asc = mine.slice().sort((a, b) => strength(a) - strength(b));
    if (!theirs) return { type: 'play', card: k === 0 ? asc[Math.min(1, asc.length - 1)] : asc[asc.length - 1] };
    const win = asc.find((c) => strength(c) > strength(theirs)) || (ahead > 0 ? asc.find((c) => strength(c) === strength(theirs)) : null);
    return { type: 'play', card: win || asc[0] };
  },
  view(state, seat) {
    const v = hideHands(clone(state), seat);
    v.dealt = null;
    v.mine = seat >= 0 ? envidoOf(state.dealt[seat]) : 0;
    return v;
  },
});
