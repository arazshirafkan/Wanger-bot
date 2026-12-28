// The word, board and strategy games: the rules that are easy to get wrong. (That every game can be played
// through by its bots, with every number of players, is in games4.test.mjs.)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as boards from '../../tgcloud/lib/games/boards.js';
import * as town from '../../tgcloud/lib/games/estate.js';
import { seeded } from '../../tgcloud/lib/games/util.js';
import * as war from '../../tgcloud/lib/games/war.js';
import * as words from '../../tgcloud/lib/games/wordplay.js';

const two = { seats: [0, 1] };

test('letters: words must touch, be real, and squares count once', () => {
  const d = words.dictionary('en');
  const empty = Array(121).fill('.');
  const row = (word, from) => Array.from(word).map((c, i) => [from + i, c]);
  assert.equal(words.lay(empty, row('house', 0), d).error, 'START_IN_THE_MIDDLE');
  assert.equal(words.lay(empty, row('hxqse', 58), d).error, 'NOT_A_WORD');
  const first = words.lay(empty, row('house', 58), d);
  assert.deepEqual(first.words, ['house']);
  const sum = Array.from('house').reduce((a, c, i) => a + d.value[c] * ({ t: 3, d: 2 }[words.BONUS[58 + i]] || 1), 0);
  assert.equal(first.points, sum * 2, 'the star doubles the word');
  /* one letter more: no bonus of the first word any more */
  const s = words.lay(first.board, [[63, 's']], d);
  assert.equal(s.error || s.words[0], 'houses');
  assert.equal(words.lay(first.board, row('cat', 0), d).error, 'MUST_TOUCH');
  assert.equal(words.lay(first.board, [[57, 'a'], [64, 'b']], d).error, 'NO_GAPS');
  assert.equal(words.lay(first.board, [[47, 'a'], [70, 'b']], d).error, 'ONE_LINE_ONLY');
});

test('letters: every language has a bag that makes words, and nobody sees another hand', () => {
  for (const lang of ['en', 'fr', 'ru', 'fa']) {
    const s = words.letters.create({ ...two, lang }, seeded(2));
    assert.equal(words.letters.auto(s, s.turn, seeded(1)).type, 'play', lang);
    const v = words.letters.view(s, 0);
    assert.equal(v.racks[1], null);
    assert.equal(typeof v.bag, 'number');
  }
});

test('word hunt: a word only you found counts twice, shared ones once', () => {
  const g = words.wordhunt;
  const base = { ...g.create({ ...two, lang: 'en' }, seeded(1)), grid: Array.from('catsoreniladmupe') };
  const has = words.wordsIn(base.grid, 'en');
  assert.ok(has.includes('cat') && has.includes('cats'));
  const add = (s, seat, w) => { const r = g.act(s, seat, { type: 'word', path: words.trace(s.grid, w) }, seeded(1)); assert.ok(!r.error, r.error); return r.state; };
  let s = add(add(add(base, 0, 'cat'), 1, 'cat'), 0, 'cats');
  assert.equal(g.act(s, 0, { type: 'word', path: [0, 1, 2] }).error, 'FOUND_ALREADY');
  assert.equal(g.act(s, 0, { type: 'word', path: [0, 2, 1] }).error, 'BAD_ACTION');
  assert.deepEqual(g.view(s, 1).found.slice(0, 2), [[], ['cat']]);
  s = g.expire(s, seeded(1));
  assert.deepEqual(s.pts.slice(0, 2), [1 + 2 * 2, 1]);
  assert.equal(s.phase, 'show');
  assert.equal(g.expire(s, seeded(1)).round, 2);
});

test('go: taking, no suicide, ko, and the count', () => {
  const g = boards.go;
  const at = (x, y) => y * 9 + x;
  const place = (black, white) => { const b = Array(81).fill('.'); black.forEach((c) => { b[at(...c)] = '0'; }); white.forEach((c) => { b[at(...c)] = '1'; }); return b.join(''); };
  const s = { ...g.create({}, seeded(1)), black: 0, turn: 0 };
  const take = g.act({ ...s, board: place([[0, 1]], [[0, 0]]) }, 0, { type: 'put', at: at(1, 0) }).state;
  assert.deepEqual([take.board[0], take.taken[0]], ['.', 1]);
  assert.equal(g.act({ ...s, board: place([], [[1, 0], [0, 1]]) }, 0, { type: 'put', at: at(0, 0) }).error, 'NO_LIBERTIES');
  /* the ko shape */
  const ko = g.act({ ...s, board: place([[3, 2], [2, 3], [3, 4]], [[4, 2], [5, 3], [4, 4], [3, 3]]) }, 0, { type: 'put', at: at(4, 3) }).state;
  assert.equal(ko.taken[0], 1);
  assert.equal(g.act(ko, 1, { type: 'put', at: at(3, 3) }).error, 'KO');
  /* a wall down the middle: black has 36 points, white 45 and 6.5 */
  const wall = place(Array.from({ length: 9 }, (_, y) => [3, y]), Array.from({ length: 9 }, (_, y) => [4, y]));
  const end = g.act(g.act({ ...s, board: wall }, 0, { type: 'pass' }).state, 1, { type: 'pass' }, seeded(1)).state;
  assert.deepEqual(end.pts, [36, 51.5]);
  assert.deepEqual(end.w, [1]);
});

test('corners: corner yes, edge no; the pieces are the 21 there are', () => {
  assert.equal(new Set(boards.PIECES.map((_, p) => [0, 1, 2, 3, 4, 5, 6, 7].map((o) => JSON.stringify(boards.shape(p, o))).sort()[0])).size, 21);
  assert.equal(boards.PIECES.reduce((a, p) => a + p.length, 0), 89);
  const s = { ...boards.polys.create(two, seeded(1)), turn: 0 };
  assert.equal(boards.fits(s, 0, 4, 0, 0, 0), 'START_ON_THE_MARK');
  const r = { ...boards.polys.act(s, 0, { type: 'lay', p: 5, o: 0, x: 4, y: 4 }).state, turn: 0 };
  assert.equal(boards.fits(r, 0, 0, 0, 6, 5), 'EDGES_TOUCH');
  assert.equal(boards.fits(r, 0, 0, 0, 6, 6), '');
  assert.equal(boards.fits(r, 0, 0, 0, 9, 9), 'TOUCH_A_CORNER');
  assert.equal(boards.fits(r, 0, 0, 0, 5, 5), 'NO_ROOM_THERE');
});

test('city trader: buying, building, rent, a pair, going broke', () => {
  const g = town.estate;
  const s = { ...g.create(two, seeded(1)), turn: 0, first: 0 };
  /* dice of three and one: rng gives (n - 1) / 6 */
  const dice = (...d) => { const l = d.map((x) => (x - 0.5) / 6); return () => (l.length ? l.shift() : 0.5); };
  let r = g.act(s, 0, { type: 'roll' }, dice(3, 1)).state;
  assert.deepEqual([r.at[0], r.offer.kind, r.offer.price], [4, 'buy', 100]);
  assert.equal(g.act(r, 0, { type: 'roll' }).error, 'BAD_ACTION');
  r = g.act(r, 0, { type: 'yes' }).state;
  assert.deepEqual([r.owner[4], r.cash[0], r.turn], [0, 600, 1]);
  const rent = town.rentOf(r, 4);
  const p = g.act(r, 1, { type: 'roll' }, dice(3, 1)).state;
  assert.deepEqual([p.cash[0], p.cash[1], p.offer.kind], [600 + rent, 700 - rent, 'take']);
  const pair = { ...r, owner: r.owner.map((o, i) => (i === 5 ? 0 : o)) };
  assert.ok(town.rentOf(pair, 4) > rent * 1.6);
  const broke = g.act({ ...pair, level: pair.level.map((l, i) => (i === 4 ? 3 : l)), cash: [600, 10, null, null] }, 1, { type: 'roll' }, dice(3, 1)).state;
  assert.deepEqual([broke.out[1], broke.w, broke.cash[0]], [1, [0], 610]);
});

test('realms: the map hangs together, lands are whole, a battle ends', () => {
  for (let seed = 1; seed < 15; seed += 1) {
    const s = war.realm.create({ seats: [0, 1, 2] }, seeded(seed));
    const near = war.borders(s.map);
    const seen = [0];
    for (let k = 0; k < seen.length; k += 1) for (const n of near[seen[k]]) if (!seen.includes(n)) seen.push(n);
    assert.equal(seen.length, 20);
    for (let l = 0; l < 5; l += 1) assert.equal(s.land.filter((x) => x === l).length, 4);
    const own = [0, 1, 2].map((i) => s.owner.filter((o) => o === i).length).sort();
    assert.deepEqual(own, [6, 7, 7]);
  }
  const s = { ...war.realm.create(two, seeded(3)), turn: 0, phase: 'fight', fresh: 0 };
  const near = war.borders(s.map);
  const from = s.owner.findIndex((o, i) => o === 0 && near[i].some((n) => s.owner[n] === 1));
  const to = near[from].find((n) => s.owner[n] === 1);
  const men = s.men.map((m, i) => (i === from ? 30 : i === to ? 1 : m));
  const r = war.realm.act({ ...s, men }, 0, { type: 'attack', from, to, all: true }, seeded(1)).state;
  assert.deepEqual([r.owner[to], r.men[from]], [0, 1]);
  assert.equal(war.realm.act({ ...s, men: men.map((m, i) => (i === from ? 1 : m)) }, 0, { type: 'attack', from, to }).error, 'TOO_FEW_TROOPS');
  assert.equal(war.realm.act(s, 1, { type: 'end' }).error, 'NOT_YOUR_TURN');
});

test('legions: both sides the same, woods soften, the leader ends it', () => {
  const s = { ...war.legion.create({}, seeded(1)), turn: 0, used: [] };
  assert.equal(s.ground, Array.from(s.ground).reverse().join(''));
  const [guard, foe] = [s.units.findIndex((u) => u.seat === 0 && u.k === 'guard'), s.units.findIndex((u) => u.seat === 1 && u.k === 'leader')];
  const near = { ...s, ground: '.'.repeat(56), units: s.units.map((u, i) => (i === guard ? { ...u, at: 24 } : i === foe ? { ...u, at: 25, hp: 3 } : u)) };
  assert.equal(war.blow(near, guard, foe), 3);
  assert.equal(war.blow({ ...near, ground: 'w'.repeat(56) }, guard, foe), 2);
  assert.deepEqual(war.legion.act(near, 0, { type: 'go', u: guard, to: 24, hit: foe }).state.w, [0]);
  const once = war.legion.act(near, 0, { type: 'go', u: guard, to: 23 }).state;
  assert.equal(war.legion.act(once, 0, { type: 'go', u: guard, to: 24 }).error, 'ALREADY_USED');
});

test('gem duel: only lines, four in a row plays again, spirits need their charge', () => {
  const g = war.gems;
  const s = { ...g.create({}, seeded(1)), turn: 0 };
  assert.ok(war.swaps(Array.from(s.board)).length > 0);
  const [a, b] = war.swaps(Array.from(s.board))[0];
  const r = g.act(s, 0, { type: 'swap', a, b }, seeded(2)).state;
  assert.ok(r.pts[1] < war.gems.HP);
  assert.equal(g.act(s, 0, { type: 'swap', a: 0, b: 2 }).error, 'BAD_ACTION');
  assert.equal(g.act(s, 0, { type: 'spirit', i: 0 }).error, 'NOT_CHARGED');
  const full = { ...s, teams: [[{ id: 'ember', charge: 9 }, { id: 'tide', charge: 0 }, { id: 'moss', charge: 0 }], s.teams[1]] };
  const e = g.act(full, 0, { type: 'spirit', i: 0 }, seeded(1)).state;
  assert.deepEqual([e.pts[1], e.turn, e.teams[0][0].charge], [50, 0, 0]);
});
