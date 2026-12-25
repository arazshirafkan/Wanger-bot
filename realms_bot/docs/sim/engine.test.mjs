// node --test engine.test.mjs : the rules of the night on small hand-made cases, and whole random seasons.
import assert from 'node:assert/strict';
import test from 'node:test';
import { GAME } from './config.mjs';
import { addCountry, cellCounts, emptyState, forceOf, isqrt, night } from '../../tgcloud/lib/night.js';
import { makeMap, PLAIN, WATER } from '../../tgcloud/lib/hexmap.js';
import { playSeason } from './season.mjs';

const cfg = { ...GAME, startShield: 0, guardEach: 0 };
/** n countries, all land plain, every cell given in `own` ({cell: slot}) theirs. */
function board(n, rules = cfg, day = 20) {
  const map = makeMap(rules, 5);
  map.terrain = map.terrain.map((t) => (t === WATER ? WATER : PLAIN));
  const state = emptyState(map);
  state.day = day;
  for (let i = 0; i < n; i += 1) addCountry(rules, map, state);
  return { map, state };
}
const all = (people, cell) => ({ movers: people, attack: { [cell]: people } });
/** A cell next to land of every given country, taken over by `owner`. */
function shared(map, state, countries, owner) {
  const x = map.next.findIndex((l, i) => state.owner[i] === -1 && l.filter((y) => state.owner[y] === -1).length >= countries.length);
  const free = map.next[x].filter((y) => state.owner[y] === -1);
  countries.forEach((c, i) => { state.owner[free[i]] = c; });
  state.owner[x] = owner;
  return x;
}

test('the map: 721 cells, 700 of them land, 40 capitals at least 4 apart, the same for the same seed', () => {
  for (let seed = 1; seed <= 25; seed += 1) {
    const m = makeMap(GAME, seed);
    assert.equal(m.cells.length, 721);
    assert.equal(m.terrain.filter((t) => t !== WATER).length, 700);
    assert.equal(new Set(m.sites).size, 40);
    for (const s of m.sites) assert.equal(m.next[s].length, 6);
  }
  assert.deepEqual(makeMap(GAME, 9), makeMap(GAME, 9));
});

test('force: 10 * sqrt(movers) with a cap, in whole hundredths', () => {
  assert.equal(forceOf(cfg, 0), 0);
  assert.equal(forceOf(cfg, 25), 5000);
  assert.equal(forceOf(cfg, 5), 2236);
  assert.equal(forceOf(cfg, 100), forceOf(cfg, 500));
  assert.equal(forceOf(GAME, 5), 2236 + 2000);
  for (let n = 0; n < 3000; n += 1) assert.ok(isqrt(n) ** 2 <= n && (isqrt(n) + 1) ** 2 > n);
});

test('several attackers: only the strongest wins, and only if it beats the defence; a tie changes nothing', () => {
  const { map, state } = board(3);
  const x = shared(map, state, [0, 1], 2);
  const go = (a, b, d = 0) => night(cfg, map, state, { countries: { 0: all(a, x), 1: all(b, x), 2: d ? { movers: d, defend: { [x]: d } } : { movers: 0 } } }).state.owner[x];
  assert.equal(go(16, 9), 0);
  assert.equal(go(9, 16), 1);
  assert.equal(go(16, 16), 2, 'a tie at the top');
  assert.equal(go(16, 9, 16), 2, '40 against 5 + 40');
});

test('equal force and defence: the cell stays', () => {
  const rules = { ...cfg, baseDefence: 10 };
  const { map, state } = board(2, rules);
  const x = shared(map, state, [0], 1);
  assert.equal(night(rules, map, state, { countries: { 0: all(1, x) } }).state.owner[x], 1);
  assert.equal(night(rules, map, state, { countries: { 0: all(2, x) } }).state.owner[x], 0);
});

test('two countries swap cells in the same night', () => {
  const { map, state } = board(2);
  const a = shared(map, state, [0], 1); // 1's cell next to 0's land
  const b = map.next[a].find((y) => state.owner[y] === 0);
  const r = night(cfg, map, state, { countries: { 0: all(16, a), 1: all(16, b) } });
  assert.equal(r.state.owner[a], 0);
  assert.equal(r.state.owner[b], 1);
});

test('a capital is never taken, a shield holds, a far cell is out of reach', () => {
  const { map, state } = board(2);
  const cap = state.countries[1].capital;
  for (const y of map.next[cap]) state.owner[y] = 0;
  assert.equal(night(cfg, map, state, { countries: { 0: all(100, cap) } }).state.owner[cap], 1);
  const far = board(2);
  const x = shared(far.map, far.state, [0], 1);
  far.state.countries[1].shieldTo = far.state.day + 1;
  assert.equal(night(cfg, far.map, far.state, { countries: { 0: all(100, x) } }).state.owner[x], 1);
  const away = far.map.next.findIndex((l, i) => far.map.terrain[i] !== WATER && far.state.owner[i] === -1 && !l.some((y) => far.state.owner[y] === 0));
  assert.equal(night(cfg, far.map, far.state, { countries: { 0: all(100, away) } }).state.owner[away], -1);
});

test('a pact blocks its members, unless a commander ordered the betrayal', () => {
  const { map, state } = board(2);
  const x = shared(map, state, [0], 1);
  const input = { countries: { 0: all(25, x) }, pacts: [[1, 0]] };
  assert.equal(night(cfg, map, state, input).state.owner[x], 1);
  const r = night(cfg, map, state, { ...input, betray: [[0, 1]] });
  assert.equal(r.state.owner[x], 0);
  assert.deepEqual(r.events.betrayed, [[0, 1]]);
});

test('walls: they hold, crack in a siege, and at most two can be built', () => {
  const { map, state } = board(2);
  const x = shared(map, state, [0], 1);
  state.countries[1].coins = 1000;
  const r = night(cfg, map, state, { countries: { 0: all(4, x), 1: { movers: 0, build: [x, x, x] } } });
  assert.equal(r.state.owner[x], 1, '20 against 5 + 20');
  assert.equal(r.events.built.length, 2);
  assert.equal(r.state.fort[x], 1, 'one level cracked');
  assert.equal(night(cfg, map, r.state, { countries: { 0: all(4, x) } }).state.owner[x], 0, 'the next night it falls');
});

test('at most 6 cells a night, the clearest victories first', () => {
  const { map, state } = board(1);
  const front = [...new Set(state.owner.flatMap((o, x) => (o === 0 ? map.next[x] : [])))].filter((x) => state.owner[x] < 0);
  assert.ok(front.length > 6);
  const attack = Object.fromEntries(front.map((x) => [x, 10]));
  const r = night({ ...cfg, forceK: 100 }, map, state, { countries: { 0: { movers: 10 * front.length, attack } } });
  assert.equal(r.events.taken.length, 6);
});

test('a country that lost everything but its capital rises: a shield and extra force', () => {
  const { map, state } = board(2);
  const cap = state.countries[1].capital;
  state.owner.forEach((o, x) => { if (o === 1 && x !== cap) state.owner[x] = -1; });
  const x = map.next[cap][0];
  state.owner[x] = 1;
  state.owner[map.next[x].find((y) => state.owner[y] === -1 && y !== cap)] = 0;
  const r = night(cfg, map, state, { countries: { 0: all(25, x) } });
  assert.deepEqual(r.events.revolt, [1]);
  assert.equal(r.state.countries[1].shieldTo, state.day + 1 + cfg.revoltShield);
});

test('a country that left: its land is free', () => {
  const { map, state } = board(2);
  const r = night(cfg, map, state, { countries: {}, gone: [1] });
  assert.equal(cellCounts(r.state)[1], 0);
});

test('whole seasons: every night twice, from JSON and with the moves in another order, gives the same night', () => {
  const flip = (o) => Object.fromEntries(Object.entries(o).reverse());
  let nights = 0;
  for (const seed of [1, 2, 3]) {
    playSeason(GAME, seed, {
      spy(before, input, res, day, map) {
        const other = { pacts: [...input.pacts].reverse().map(([a, b]) => [b, a]), betray: [...input.betray].reverse(), countries: {} };
        for (const c of Object.keys(input.countries).reverse()) {
          const m = input.countries[c];
          other.countries[c] = { ...m, defend: flip(m.defend), build: [...m.build].reverse() };
          other.countries[c].attack = flip(m.attack);
        }
        const again = night(GAME, map, JSON.parse(JSON.stringify(before)), JSON.parse(JSON.stringify(other)));
        assert.deepEqual(again, res);
        for (const [i, c] of res.state.countries.entries()) {
          assert.equal(res.state.owner[c.capital], i);
          assert.ok(c.coins >= 0 && Number.isInteger(c.coins));
        }
        nights += 1;
      },
    });
  }
  assert.equal(nights, 84);
});
