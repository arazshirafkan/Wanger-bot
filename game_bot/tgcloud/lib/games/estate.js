/*
 * City trader (2 to 4). Pure. Roll, walk round the town and buy the shops you stop at. Who stops at another's
 * shop pays; then you may buy it off them for double its worth, unless it is a tower already. Stopping at your
 * own shop lets you build it up, three times. Two shops of a colour take double. Money for every round; luck
 * cards, a tax, a traffic jam (one turn lost), and the town festival, where the taxes paid so far are won.
 * Who can't pay sells; who has nothing left is out. After fifteen rounds the richest wins.
 */
import { anySeat, leaders, nextSeat, perSeat, rules, seatsOf } from './cards.js';
import { clone, logEvent, randInt } from './util.js';

/* The town, clockwise from the start. Shops: colour group, price. */
export const TOWN = [
  { k: 'start' }, { k: 'shop', id: 'kiosk', g: 0, price: 60 }, { k: 'shop', id: 'flowers', g: 0, price: 70 }, { k: 'luck' }, { k: 'shop', id: 'bakery', g: 1, price: 100 }, { k: 'shop', id: 'cafe', g: 1, price: 110 },
  { k: 'jam' }, { k: 'shop', id: 'books', g: 2, price: 140 }, { k: 'shop', id: 'toys', g: 2, price: 150 }, { k: 'tax' }, { k: 'shop', id: 'barber', g: 3, price: 180 }, { k: 'shop', id: 'cinema', g: 3, price: 190 },
  { k: 'festival' }, { k: 'shop', id: 'gym', g: 4, price: 220 }, { k: 'shop', id: 'garage', g: 4, price: 230 }, { k: 'luck' }, { k: 'shop', id: 'diner', g: 5, price: 260 }, { k: 'shop', id: 'hotel', g: 5, price: 280 },
  { k: 'park' }, { k: 'shop', id: 'museum', g: 6, price: 300 }, { k: 'shop', id: 'stadium', g: 6, price: 320 }, { k: 'luck' }, { k: 'shop', id: 'airport', g: 7, price: 360 }, { k: 'shop', id: 'tower', g: 7, price: 400 },
];
const SHOPS = TOWN.map((t, i) => i).filter((i) => TOWN[i].k === 'shop');
const PAY = 150; /* for passing the start */
const ROUNDS = 15;
const TIMES = [0.14, 0.4, 0.8, 1.3];
export const LUCK = ['gift', 'fine', 'birthday', 'back', 'start', 'repair', 'prize', 'jam', 'sale', 'ahead'];
export const buildCost = (i) => Math.round((TOWN[i].price * 0.55) / 5) * 5;
export const worthOf = (s, i) => TOWN[i].price + s.level[i] * buildCost(i);
export function rentOf(s, i) {
  const pair = SHOPS.filter((j) => TOWN[j].g === TOWN[i].g);
  const both = pair.every((j) => s.owner[j] === s.owner[i]);
  return Math.round((TOWN[i].price * TIMES[s.level[i]] * (both ? 2 : 1)) / 5) * 5;
}
export const wealth = (s, seat) => s.cash[seat] + SHOPS.reduce((a, i) => a + (s.owner[i] === seat ? worthOf(s, i) : 0), 0);
const shopsOf = (s, seat) => SHOPS.filter((i) => s.owner[i] === seat);
const count = (s) => { for (const i of s.active) s.pts[i] = s.out[i] ? 0 : wealth(s, i); };

/* Takes money; sells the cheapest things at half price until there is enough. Gives what was paid. */
function take(s, seat, n) {
  const sold = [];
  while (s.cash[seat] < n) {
    const mine = shopsOf(s, seat).sort((a, b) => worthOf(s, a) - worthOf(s, b));
    if (!mine.length) break;
    s.cash[seat] += Math.round(worthOf(s, mine[0]) / 2);
    s.owner[mine[0]] = -1;
    s.level[mine[0]] = 0;
    sold.push(mine[0]);
  }
  if (sold.length) logEvent(s, { type: 'sold', seat, list: sold });
  const paid = Math.min(n, s.cash[seat]);
  s.cash[seat] -= paid;
  if (paid < n) {
    s.out[seat] = 1;
    logEvent(s, { type: 'broke', seat });
  }
  return paid;
}
function walk(s, seat, to, passes) {
  s.at[seat] = to;
  if (passes) {
    s.cash[seat] += PAY;
    logEvent(s, { type: 'pay', seat, count: PAY });
  }
}
/* What happens on the square one stands on. Sets s.offer when there is something to decide. */
function stop(s, seat, rng, deep = 0) {
  const i = s.at[seat];
  const t = TOWN[i];
  if (t.k === 'shop') {
    if (s.owner[i] === -1) {
      if (s.cash[seat] >= t.price) s.offer = { kind: 'buy', at: i, price: t.price };
    } else if (s.owner[i] === seat) {
      if (s.level[i] < 3 && s.cash[seat] >= buildCost(i)) s.offer = { kind: 'build', at: i, price: buildCost(i) };
    } else {
      const owner = s.owner[i];
      const n = rentOf(s, i);
      logEvent(s, { type: 'rent', seat, to: owner, at: i, count: n });
      s.cash[owner] += take(s, seat, n);
      const price = worthOf(s, i) * 2;
      if (!s.out[seat] && s.owner[i] === owner && s.level[i] < 3 && s.cash[seat] >= price) s.offer = { kind: 'take', at: i, price };
    }
  } else if (t.k === 'tax') {
    const n = Math.max(40, Math.round(s.cash[seat] / 100) * 10);
    logEvent(s, { type: 'tax', seat, count: n });
    s.pot += take(s, seat, n);
  } else if (t.k === 'festival') {
    logEvent(s, { type: 'festival', seat, count: s.pot });
    s.cash[seat] += s.pot;
    s.pot = 50;
  } else if (t.k === 'jam') {
    s.jam[seat] = 1;
    logEvent(s, { type: 'jam', seat });
  } else if (t.k === 'park') {
    s.cash[seat] += 50;
    logEvent(s, { type: 'park', seat, count: 50 });
  } else if (t.k === 'luck') {
    const id = LUCK[randInt(LUCK.length, rng)];
    logEvent(s, { type: 'luck', seat, id });
    if (id === 'gift') s.cash[seat] += 100;
    if (id === 'prize') s.cash[seat] += 60;
    if (id === 'sale') s.cash[seat] += 25 * shopsOf(s, seat).length;
    if (id === 'fine') s.pot += take(s, seat, 80);
    if (id === 'repair') s.pot += take(s, seat, 20 * shopsOf(s, seat).length);
    if (id === 'birthday') for (const o of s.active) if (o !== seat && !s.out[o]) s.cash[seat] += take(s, o, 30);
    if (id === 'jam') { s.at[seat] = 6; s.jam[seat] = 1; }
    if (id === 'start') walk(s, seat, 0, true);
    if ((id === 'back' || id === 'ahead') && deep < 2) {
      const to = (i + (id === 'back' ? -3 : 2) + TOWN.length) % TOWN.length;
      walk(s, seat, to, id === 'ahead' && to < i);
      logEvent(s, { type: 'walk', seat, to });
      stop(s, seat, rng, deep + 1);
    }
  }
}

export const estate = rules({
  SEATS: 4,
  MIN_SEATS: 2,
  TURN_SEC: 40,
  ROUNDS,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 4, 2);
    const s = {
      active, owner: TOWN.map(() => -1), level: TOWN.map(() => 0), at: perSeat(4, active, () => 0), cash: perSeat(4, active, () => 700), jam: perSeat(4, active, () => 0), out: perSeat(4, active, () => 0),
      pts: perSeat(4, active, () => 700), pot: 50, round: 1, offer: null, twice: 0, dice: null, first: anySeat(active, rng), w: null, log: [], seq: 0,
    };
    s.turn = s.first;
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    const s = clone(state);
    if (a?.type === 'roll' && !s.offer) {
      const d = [1 + randInt(6, rng), 1 + randInt(6, rng)];
      const to = (s.at[seat] + d[0] + d[1]) % TOWN.length;
      s.dice = d;
      logEvent(s, { type: 'roll', seat, d, from: s.at[seat], to });
      walk(s, seat, to, to < s.at[seat]);
      stop(s, seat, rng);
      s.twice = d[0] === d[1] && s.twice < 2 && !s.jam[seat] ? s.twice + 1 : 0;
    } else if (a?.type === 'yes' && s.offer) {
      const { kind, at, price } = s.offer;
      s.cash[seat] -= price;
      if (kind === 'take') s.cash[s.owner[at]] += price;
      if (kind === 'build') s.level[at] += 1;
      else s.owner[at] = seat;
      logEvent(s, { type: kind, seat, at, count: price, level: s.level[at] });
      s.offer = null;
    } else if (a?.type === 'no' && s.offer) s.offer = null;
    else return { error: 'BAD_ACTION' };
    count(s);
    const left = s.active.filter((i) => !s.out[i]);
    /* who is out gives everything back to the town */
    for (const i of s.active) if (s.out[i]) for (const j of shopsOf(s, i)) { s.owner[j] = -1; s.level[j] = 0; }
    if (left.length <= 1) return { state: finish(s) };
    if (s.offer || (s.twice && !s.out[seat])) return { state: s };
    s.twice = 0;
    for (let k = 0; k < 9; k += 1) {
      const next = nextSeat(s.active, s.turn, 1, (i) => !s.out[i]);
      const order = (i) => (s.active.indexOf(i) - s.active.indexOf(s.first) + s.active.length) % s.active.length;
      if (order(next) <= order(s.turn)) s.round += 1;
      s.turn = next;
      if (s.round > ROUNDS) return { state: finish(s) };
      if (!s.jam[next]) break;
      s.jam[next] = 0;
      logEvent(s, { type: 'wait', seat: next });
    }
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    if (!s.offer) return { type: 'roll' };
    const { kind, at, price } = s.offer;
    const left = s.cash[seat] - price;
    const pair = SHOPS.find((j) => j !== at && TOWN[j].g === TOWN[at].g);
    const good = s.owner[pair] === seat;
    if (kind === 'take') return { type: good && left > 150 && rng() < 0.7 ? 'yes' : 'no' };
    return { type: left > (kind === 'build' ? 120 : good ? 0 : 60) || rng() < 0.15 ? 'yes' : 'no' };
  },
  view: (s) => clone(s),
});
function finish(s) {
  count(s);
  s.w = leaders(s.pts, s.active.filter((i) => !s.out[i]).length ? s.active.filter((i) => !s.out[i]) : s.active);
  s.turn = -1;
  s.offer = null;
  return s;
}
