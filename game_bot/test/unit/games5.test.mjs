// The word, board and strategy games: the rules that are easy to get wrong. (That every game can be played
// through by its bots, with every number of players, is in games4.test.mjs.)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as boards from '../../tgcloud/lib/games/boards.js';
import { COUNTRIES, DRAWN } from '../../tgcloud/lib/games/content.js';
import * as sheet from '../../tgcloud/lib/games/draw.js';
import * as town from '../../tgcloud/lib/games/estate.js';
import * as party from '../../tgcloud/lib/games/party.js';
import * as secret from '../../tgcloud/lib/games/secret.js';
import * as solo from '../../tgcloud/lib/games/solitaire.js';
import { seeded } from '../../tgcloud/lib/games/util.js';
import * as war from '../../tgcloud/lib/games/war.js';
import * as words from '../../tgcloud/lib/games/wordplay.js';
import { playSolo } from '../solo-bots.mjs';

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

/* ---------- party games ---------- */

test('bingo: only called numbers, lines count, three win', () => {
  const g = party.bingo;
  let s = g.create(two, seeded(1));
  const card = s.cards[0];
  assert.equal(g.act(s, 0, { type: 'mark', n: s.order.find((x) => card.includes(x) && x !== s.order[0]) }).error, 'NOT_CALLED');
  assert.equal(party.linesOf([0, 1, 2, 3, 4]), 1);
  assert.equal(party.linesOf([10, 11, 13, 14]), 1, 'the star in the middle is free');
  s = { ...s, called: 60, marks: s.marks.map((m, i) => (i === 0 ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13] : m)) };
  s = g.act(s, 0, { type: 'mark', n: card[14] }).state;
  assert.deepEqual(s.w, [0]);
  /* six seconds on, the second number is out and nobody else marks for a person */
  const later = g.tick(g.create(two, seeded(2)), 3.5, seeded(1));
  assert.deepEqual([later.called, later.marks[0].length], [2, 0]);
});

test('quiz: every kind has one right answer; the quick get more', () => {
  for (const kind of ['flag', 'capital', 'area', 'sum', 'next', 'fact']) {
    for (let seed = 1; seed < 60; seed += 1) {
      const q = party.question(kind, [], seeded(seed));
      assert.equal(new Set(q.options).size, q.options.length, `${kind}: different answers`);
      assert.equal(q.options.length, kind === 'fact' ? 2 : 4, kind);
      assert.ok(q.right >= 0 && q.right < q.options.length);
      if (kind === 'sum') assert.equal(q.options[q.right], new Function(`return ${q.text.replace('×', '*').replace('−', '-')}`)());
      if (kind === 'area') assert.equal(Math.max(...q.options.map((c) => COUNTRIES[c].area)), COUNTRIES[q.options[q.right]].area);
    }
  }
  const g = party.trivia;
  let s = g.create({ seats: [0, 1, 2] }, seeded(3));
  s = g.act(s, 2, { type: 'answer', i: s.q.right }).state;
  assert.equal(g.view(s, 0).picks[2], -1, 'only that somebody answered is seen');
  s = g.act(s, 0, { type: 'answer', i: s.q.right }).state;
  s = g.act(s, 1, { type: 'answer', i: (s.q.right + 1) % s.q.options.length }).state;
  assert.deepEqual([s.phase, s.pts.slice(0, 3)], ['show', [13, 0, 15]]);
});

test('quiz: a bot answers when its moment has come', () => {
  const g = party.trivia;
  let s = g.act(g.create(two, seeded(1)), 1, { type: 'auto' }, seeded(5)).state;
  assert.equal(g.tick(s, 1), null);
  s = g.tick(s, 14);
  assert.notEqual(s.picks[1], null);
  assert.deepEqual(g.waiting(s), [0]);
});

test('fill the gap: the judge chooses blind; the late ones get a card played', () => {
  const g = party.blanks;
  let s = g.create({ seats: [0, 1, 2, 3] }, seeded(1));
  const others = s.active.filter((i) => i !== s.judge);
  assert.equal(g.act(s, s.judge, { type: 'fill', card: s.hands[s.judge][0] }).error, 'NOT_NOW');
  s = g.act(s, others[0], { type: 'fill', card: s.hands[others[0]][2] }).state;
  s = g.expire(s, seeded(1));
  assert.deepEqual([s.phase, s.table.length], ['judge', 3]);
  assert.deepEqual(g.view(s, s.judge).picks.filter((p) => p >= 0 && p !== null), [], 'nobody knows whose card it is');
  const best = s.picks[others[1]];
  s = g.act(s, s.judge, { type: 'best', card: best }).state;
  assert.equal(s.pts[others[1]], 1);
  const old = s.judge;
  s = g.expire(s, seeded(1));
  assert.ok(s.phase === 'fill' && s.judge !== old && s.hands.every((h) => !h || h.length === 6));
});

test('lost island: shares, what was left behind, and the second danger', () => {
  const g = party.island;
  const s = { ...g.create({ seats: [0, 1, 2] }, seeded(1)), in: [0, 1, 2], bag: 4, left: 5, path: [17, 'snake'], picks: [null, null, null, null, null, null], deck: ['snake', 9, 3] };
  let r = g.act(g.act(s, 0, { type: 'home' }).state, 1, { type: 'go' }).state;
  assert.equal(g.view(r, 1).picks[0], -1, 'the choice is secret');
  r = g.act(r, 2, { type: 'go' }, seeded(1)).state;
  assert.equal(r.pts[0], 9);
  assert.deepEqual([r.walk, r.gone, r.pts[1], r.in], [2, ['snake'], 0, [0, 1, 2]], 'the others lost it, the next walk begins');
  const two2 = g.act(g.act(g.act(s, 0, { type: 'home' }).state, 1, { type: 'home' }).state, 2, { type: 'home' }, seeded(1)).state;
  assert.deepEqual(two2.pts.slice(0, 3), [5, 5, 5]);
});

test('draw and guess: spelling, points, no word in the chat, ink runs out', () => {
  const g = sheet.draw;
  let s = { ...g.create({ seats: [0, 1, 2] }, seeded(1)), order: [0, 1, 2], drawer: 0 };
  assert.equal(g.act(s, 1, { type: 'choose', id: s.words[0] }).error, 'BAD_ACTION');
  s = g.act(s, 0, { type: 'choose', id: s.words[0] }).state;
  s = { ...s, word: DRAWN.findIndex((w) => w[0].startsWith('cup')) };
  assert.ok(sheet.right(s.word, 'The CUP') && sheet.right(s.word, 'mug') && sheet.right(s.word, 'Кружка') && sheet.right(s.word, 'فنجان'));
  assert.ok(sheet.right(DRAWN.findIndex((w) => w[1] === 'cœur'), 'Coeur') && sheet.right(DRAWN.findIndex((w) => w[1] === 'étoile'), 'une etoile'));
  s = g.act(s, 0, { type: 'stroke', c: 1, w: 1, p: 'AAz_' }).state;
  assert.equal(g.act(s, 1, { type: 'stroke', c: 1, w: 1, p: 'AAz_' }).error, 'NOT_NOW');
  assert.equal(g.act(s, 0, { type: 'stroke', c: 1, w: 1, p: 'A<' }).error, 'BAD_ACTION');
  assert.equal(g.act({ ...s, lines: Array.from({ length: 45 }, () => ({ c: 0, w: 0, p: 'A'.repeat(240) })) }, 0, { type: 'stroke', c: 1, w: 1, p: 'AAz_' }).error, 'NO_MORE_INK');
  assert.ok(!g.chatOk(s, 0, 'hi') && !g.chatOk(s, 1, 'it is a cup!') && g.chatOk(s, 1, 'nice'));
  s = g.act(s, 2, { type: 'guess', text: 'plate' }).state;
  assert.equal(s.log.at(-1).text, 'plate');
  s = g.act(s, 2, { type: 'guess', text: ' cup ' }).state;
  s = g.act(s, 1, { type: 'guess', text: 'tasse' }).state;
  assert.deepEqual([s.phase, s.pts.slice(0, 3)], ['show', [6, 8, 10]]);
  assert.ok(!JSON.stringify(s.log).includes('cup'), 'a right guess is not told');
});

test('wolf: guarding saves, a tie spares, the seer sees, the dead are silent', () => {
  const g = secret.wolf;
  const base = { ...g.create({ seats: [0, 1, 2, 3, 4] }, seeded(1)), roles: ['wolf', 'seer', 'healer', 'villager', 'villager', null, null, null] };
  const go = (s, list) => list.reduce((x, [i, a]) => { const r = g.act(x, i, a, seeded(1)); assert.ok(!r.error, r.error); return r.state; }, s);
  const night = (prey, guard) => [[0, { type: 'pick', seat: prey }], [1, { type: 'pick', seat: 0 }], [2, { type: 'pick', seat: guard }], [3, { type: 'pick', seat: 0 }], [4, { type: 'pick', seat: 0 }]];
  let s = go(base, night(3, 3));
  assert.deepEqual([s.alive[3], s.phase, s.seen[1]], [1, 'day', [[0, 1]]]);
  s = go(base, night(3, 2));
  assert.equal(s.alive[3], 0);
  assert.ok(!g.chatOk(s, 3) && g.chatOk(s, 4) && !g.chatOk(base, 4));
  assert.deepEqual(g.view(s, 4).roles.slice(0, 5), ['?', '?', '?', 'villager', 'villager']);
  assert.equal(g.act(s, 3, { type: 'ready' }).error, 'YOU_ARE_OUT');
  s = go(s, [0, 1, 2, 4].map((i) => [i, { type: 'ready' }]));
  const tie = go(s, [[0, { type: 'vote', seat: 1 }], [1, { type: 'vote', seat: 0 }], [2, { type: 'vote', seat: -1 }], [4, { type: 'vote', seat: -1 }]]);
  assert.deepEqual([tie.phase, tie.day, tie.alive.slice(0, 5)], ['night', 2, [1, 1, 1, 0, 1]]);
  assert.equal(g.act(tie, 2, { type: 'pick', seat: 2 }).error, 'NOT_TWICE');
  const out = go(s, [[0, { type: 'vote', seat: 1 }], [1, { type: 'vote', seat: 0 }], [2, { type: 'vote', seat: 0 }], [4, { type: 'vote', seat: 0 }]]);
  assert.deepEqual(out.w, [1, 2, 3, 4], 'the whole village wins, the dead too');
});

test('council: votes, spoiled works, five refusals; the loyal can only help', () => {
  const g = secret.council;
  const base = { ...g.create({ seats: [0, 1, 2, 3, 4] }, seeded(1)), spies: [1, 1, 0, 0, 0, null, null, null], leader: 0 };
  const all = (s, yes) => s.active.reduce((x, i) => g.act(x, i, { type: 'vote', yes: yes(i) }).state, s);
  assert.equal(g.act(base, 0, { type: 'team', seats: [0, 0] }).error, 'BAD_TEAM');
  let s = g.act(base, 0, { type: 'team', seats: [0, 2] }).state;
  assert.deepEqual(g.view(s, 2).spies.slice(0, 5), [-1, -1, 0, -1, -1]);
  assert.deepEqual(g.view(s, 1).spies.slice(0, 5), [1, 1, 0, 0, 0]);
  const refused = all(s, (i) => i < 2);
  assert.deepEqual([refused.refused, refused.phase, refused.leader], [1, 'team', 1]);
  s = all(s, (i) => i < 3);
  assert.equal(g.act(s, 2, { type: 'work', ok: false }).error, 'LOYAL_HELP');
  s = g.act(g.act(s, 0, { type: 'work', ok: false }).state, 2, { type: 'work', ok: true }).state;
  assert.deepEqual(s.works, [{ team: [0, 2], bad: 1, failed: true }]);
  let r = base;
  for (let k = 0; k < 5; k += 1) r = all(g.act(r, r.leader, { type: 'team', seats: [2, 3] }).state, () => false);
  assert.deepEqual(r.w, [0, 1]);
  assert.equal(secret.spoilers({ active: Array(7), works: Array(3) }), 2);
});

/* ---------- solo games ---------- */

test('solo games: the server gets the same score from the moves; changed or endless lists are refused', () => {
  for (const id of Object.keys(solo.SOLO)) {
    let differs = 0;
    for (let seed = 1; seed <= 6; seed += 1) {
      const { g, moves } = playSolo(id, seed, seeded(seed), id === 'hop' ? 7200 : 400);
      const r = solo.replay(id, seed, moves);
      if (id !== 'hop' || g.over) assert.equal(r.score, g.score, `${id} ${seed}`);
      assert.ok(g.score > 0 && r.ms > 1000, id);
      const other = solo.replay(id, seed + 1000, moves);
      if (other.error || other.score !== g.score) differs += 1;
      if (g.over && id !== 'hop') assert.equal(solo.replay(id, seed, moves.concat([moves[0]])).error, 'ILLEGAL_MOVE');
    }
    assert.equal(differs, 6, `${id}: another seed is another game`);
    for (const bad of [null, 'x', [null], [{}], ['5'], [1.5], [99999], [[1]], Array(9000).fill(0)]) assert.ok(solo.replay(id, 5, bad).error, `${id}: ${JSON.stringify(bad)?.slice(0, 20)}`);
  }
});

test('three alike: covered tiles stay, three go, seven end it, undo and mix run out', () => {
  const { play, start } = solo.SOLO.tiles;
  const g = start(3);
  const count = {};
  for (const x of g.tiles) count[x.f] = (count[x.f] || 0) + 1;
  assert.ok(Object.values(count).every((c) => c % 3 === 0));
  const under = g.tiles.findIndex((_, i) => solo.covered(g, i));
  assert.equal(play(g, under), null);
  const free = g.tiles.findIndex((_, i) => !solo.covered(g, i));
  play(g, free);
  assert.deepEqual([play(g, -1).type, g.tray.length, g.tiles[free].on, g.back], ['back', 0, 1, 2]);
  assert.equal(play(g, -1), null, 'nothing left to take back');
  g.tray = [1, 1, 2, 3, 4, 5];
  g.tiles = [{ x: 0, y: 0, z: 0, f: 1, on: 1 }, { x: 4, y: 0, z: 0, f: 6, on: 1 }, { x: 8, y: 0, z: 0, f: 7, on: 1 }, { x: 8, y: 4, z: 0, f: 8, on: 1 }, { x: 0, y: 4, z: 0, f: 9, on: 1 }];
  assert.equal(play(g, 0).gone, true);
  assert.deepEqual(g.tray, [2, 3, 4, 5]);
  play(g, 1); play(g, 2); play(g, 3);
  assert.equal(g.over, true);
});

test('bubbles: three pop, what hangs falls, the walls turn a shot, misses bring rows', () => {
  const { play, start } = solo.SOLO.bubble;
  const g = start(1);
  const empty = () => Array.from({ length: 13 }, () => Array(10).fill(0));
  Object.assign(g, { shift: 0, board: empty(), now: 1, next: 2, miss: 0 });
  [4, 5].forEach((c) => { g.board[0][c] = 1; });
  g.board[0][0] = 3;
  g.board[1][5] = 4; /* hangs on the pair */
  const e = play(g, 195);
  assert.deepEqual([e.pop.length, e.fall.length, g.score], [3, 1, 50]);
  assert.ok(e.rows >= 4, 'the field is filled up again');
  assert.equal(solo.flight(g, 60).path.length > 2, true, 'a flat shot meets the wall');
  assert.equal(play(g, 5), null);
  const rows = g.rows;
  for (let i = 0; i < 40 && g.rows === rows; i += 1) { g.now = 100 + i; play(g, 100 + i * 3); }
  assert.ok(g.rows > rows, 'misses bring a new row');
});

test('burst: pairs and more, bombs from six, columns close', () => {
  const { play, start } = solo.SOLO.burst;
  const g = start(1);
  g.board = Array(80).fill(0);
  const at = (x, y) => y * 8 + x;
  [[0, 9, 1], [0, 8, 1], [0, 7, 2], [2, 9, 3], [3, 9, 4], [3, 8, 4]].forEach(([x, y, v]) => { g.board[at(x, y)] = v; });
  assert.equal(play(g, at(2, 9)), null, 'one alone stays');
  play(g, at(0, 8));
  assert.equal(g.score, 10);
  assert.deepEqual([g.board[at(0, 9)], g.board[at(1, 9)], g.board[at(2, 9)]], [2, 3, 4], 'fallen, and the empty column has closed');
  g.board = Array(80).fill(0).map((_, i) => (i >= 72 ? 5 : i === 64 ? 1 : 0));
  assert.equal(play(g, 75).bomb, true);
  assert.ok(g.board.includes(9));
});

test('dungeon: the sword first, then the wizard; the card behind follows', () => {
  const { play, start } = solo.SOLO.dungeon;
  const g = start(1);
  g.cards[5] = { k: 'foe', v: 5, f: 2, id: 50 };
  g.cards[3] = { k: 'gold', v: 4, id: 51 };
  g.sword = 3;
  assert.equal(play(g, 0), null, 'not across a corner');
  const e = play(g, 5);
  assert.deepEqual([e.hurt, g.hp, g.sword, g.score, g.at, g.cards[4].id, e.slid], [2, 8, 0, 5, 5, 51, 3]);
  g.cards[2] = { k: 'foe', v: 20, f: 4, id: 60 };
  play(g, 2);
  assert.deepEqual([g.hp, g.over], [0, true]);
});
