// Unit tests for the rules of checkers, four in a row, mancala, sea battle, dominoes, Haft Khabis,
// yacht and mine duel (tgcloud/lib/games/): known positions, then full bot-vs-bot games with
// invariants checked after every move. Run: npm run test:unit
import assert from 'node:assert/strict';
import test from 'node:test';
import * as checkers from '../../tgcloud/lib/games/checkers.js';
import * as domino from '../../tgcloud/lib/games/domino.js';
import * as four from '../../tgcloud/lib/games/four.js';
import * as haft from '../../tgcloud/lib/games/haft.js';
import * as mancala from '../../tgcloud/lib/games/mancala.js';
import * as mines from '../../tgcloud/lib/games/mines.js';
import * as sea from '../../tgcloud/lib/games/sea.js';
import { seeded } from '../../tgcloud/lib/games/util.js';
import * as yacht from '../../tgcloud/lib/games/yacht.js';

const ok = (r, what = '') => {
  assert.equal(r.error, undefined, `${what} ${r.error}`);
  return r.state;
};
const board = (rows) => rows.join('');

/** Plays bots against each other to the end; check(state) runs after every action. */
function simulate(mod, opts, rng, check = () => {}, cap = 6000) {
  let s = mod.create(opts, rng);
  check(s);
  for (let i = 0; i < cap; i += 1) {
    if (mod.outcome(s)) return s;
    const seat = mod.turn(s);
    assert.ok(seat >= 0, 'someone is to move');
    s = ok(mod.act(s, seat, mod.auto(s, seat, rng), rng), 'the bot');
    check(s);
  }
  throw new Error('the game did not end');
}

// ---------- checkers ----------

test('checkers: seven opening moves, compulsory capture, multiple jumps, crowning ends the turn', () => {
  const s = checkers.create();
  assert.equal(checkers.legalMoves(s.b, 0).length, 7);
  assert.equal(checkers.legalMoves(s.b, 1).length, 7);
  /* a double jump: 0's man on d2 (51) takes on 42 and 26 */
  const jump = { ...checkers.create(), b: board(['........', '........', '........', '..b.....', '........', '..b.....', '...a....', '........']) };
  let t = jump;
  assert.deepEqual(checkers.legalMoves(t.b, 0), [{ from: 51, to: 33, over: 42 }], 'the capture is compulsory');
  t = ok(checkers.act(t, 0, { type: 'move', from: 51, to: 33 }));
  assert.equal(t.turn, 0, 'the same piece goes on');
  assert.equal(t.chain, 33);
  assert.equal(checkers.act(t, 1, { type: 'move', from: 26, to: 35 }).error, 'NOT_YOUR_TURN');
  t = ok(checkers.act(t, 0, { type: 'move', from: 33, to: 19 }));
  assert.equal(t.w, 0, 'no pieces left: the game is won');
  /* crowning by a jump ends the turn, even though a king could go on jumping */
  let k = { ...checkers.create(), b: board(['........', '..b.b...', '.a......', '........', '........', '........', 'b.......', '........']) };
  k = ok(checkers.act(k, 0, { type: 'move', from: 17, to: 3 }));
  assert.equal(k.b[3], 'A');
  assert.equal(k.turn, 1);
  /* men don't move back, kings do */
  assert.equal(checkers.legalMoves(board(['........', '........', '........', '..a.....', '........', '........', '........', '........']), 0).length, 2);
  assert.equal(checkers.legalMoves(board(['........', '........', '........', '..A.....', '........', '........', '........', '........']), 0).length, 4);
});

test('checkers: a blocked player loses; 40 quiet moves each are a draw', () => {
  /* seat 1's only man is stuck in front of two of seat 0's */
  let s = { ...checkers.create(), b: board(['........', '........', '........', '........', '........', 'b.......', '.a......', '..a....a']) };
  s = ok(checkers.act(s, 0, { type: 'move', from: 63, to: 54 }));
  assert.equal(s.w, 0);
  let d = { ...checkers.create(), quiet: checkers.QUIET_LIMIT - 1, b: board(['........', '....B...', '........', '........', '........', '........', '.A......', '........']) };
  d = ok(checkers.act(d, 0, { type: 'move', from: 49, to: 56 }));
  assert.deepEqual(checkers.outcome(d), { winners: [], draw: true });
});

test('checkers: 15 bot games end, pieces only disappear', () => {
  const rng = seeded(21);
  for (let g = 0; g < 15; g += 1) {
    let left = 24;
    simulate(checkers, {}, rng, (s) => {
      const n = s.b.replace(/\./g, '').length;
      assert.ok(n <= left && n >= left - 1);
      left = n;
    });
  }
});

// ---------- four in a row ----------

test('four in a row: discs fall, lines win, full columns and boards', () => {
  assert.equal(four.LINES.length, 69);
  let s = four.create();
  for (const col of [3, 0, 3, 0, 3, 0]) s = ok(four.act(s, s.turn, { type: 'drop', col }));
  assert.equal(s.b[five(5, 3)], '0');
  s = ok(four.act(s, 0, { type: 'drop', col: 3 }));
  assert.equal(s.w, 0);
  assert.deepEqual(s.line, [five(2, 3), five(3, 3), five(4, 3), five(5, 3)]);
  assert.equal(four.act(s, 1, { type: 'drop', col: 1 }).error, 'GAME_OVER');
  let f = four.create();
  for (let i = 0; i < 6; i += 1) f = ok(four.act(f, f.turn, { type: 'drop', col: 6 }));
  assert.equal(four.act(f, f.turn, { type: 'drop', col: 6 }).error, 'COLUMN_FULL');
  assert.equal(four.rematch(s).turn, 1, 'the other player begins the rematch');
});
function five(r, c) {
  return r * 7 + c;
}

test('four in a row: the bot wins when it can and blocks when it must', () => {
  const rng = seeded(5);
  let s = four.create();
  for (const col of [3, 0, 3, 0, 3]) s = ok(four.act(s, s.turn, { type: 'drop', col }));
  assert.equal(four.auto(s, 1, rng).col, 3, 'blocks');
  s = ok(four.act(s, 1, { type: 'drop', col: 0 }));
  assert.equal(four.auto(s, 0, rng).col, 3, 'wins');
  for (let g = 0; g < 30; g += 1) simulate(four, {}, rng, () => {}, 43);
});

// ---------- mancala ----------

test('mancala: sowing, an extra turn, a capture, the opponent\'s store is skipped', () => {
  let s = mancala.create();
  s = ok(mancala.act(s, 0, { type: 'sow', pit: 2 }));
  assert.deepEqual(s.pits, [4, 4, 0, 5, 5, 5, 1, 4, 4, 4, 4, 4, 4, 0]);
  assert.equal(s.turn, 0, 'the last stone in the store: again');
  assert.equal(mancala.act(s, 0, { type: 'sow', pit: 2 }).error, 'ILLEGAL_MOVE');
  assert.equal(mancala.act(s, 0, { type: 'sow', pit: 8 }).error, 'ILLEGAL_MOVE');
  /* capture: one stone from pit 0 into the empty pit 1, opposite 11 */
  const c = ok(mancala.act({ ...mancala.create(), pits: [1, 0, 3, 0, 0, 0, 5, 1, 1, 1, 1, 6, 1, 7] }, 0, { type: 'sow', pit: 0 }));
  assert.equal(c.pits[6], 12);
  assert.equal(c.pits[1] + c.pits[11], 0);
  /* eight stones from pit 5 pass seat 1's store without dropping one there */
  const long = ok(mancala.act({ ...mancala.create(), pits: [1, 0, 0, 0, 0, 8, 0, 1, 1, 1, 1, 1, 1, 9] }, 0, { type: 'sow', pit: 5 }));
  assert.equal(long.pits[13], 9);
});

test('mancala: 48 stones always, the rest goes to its owner at the end', () => {
  const rng = seeded(3);
  for (let g = 0; g < 60; g += 1) {
    const s = simulate(mancala, {}, rng, (x) => assert.equal(x.pits.reduce((a, b) => a + b, 0), 48));
    assert.equal(s.pits[6] + s.pits[13], 48);
    assert.equal(s.w, s.pits[6] === s.pits[13] ? 'draw' : s.pits[6] > s.pits[13] ? 0 : 1);
  }
});

// ---------- sea battle ----------

test('sea battle: fleets are checked, placing is simultaneous, the enemy fleet stays hidden', () => {
  const rng = seeded(9);
  const fleet = sea.randomFleet(rng);
  assert.ok(sea.validFleet(fleet));
  assert.ok(!sea.validFleet(fleet.slice(1)), 'a ship is missing');
  assert.ok(!sea.validFleet(fleet.map((x, i) => (i === 9 ? fleet[8] : x))), 'two ships on one cell');
  const touching = [[0, 1, 2, 3], [10, 11, 12], [30, 31, 32], [50, 51], [53, 54], [56, 57], [70], [72], [74], [76]];
  assert.ok(!sea.validFleet(touching), 'ships may not touch');
  assert.ok(!sea.validFleet([[8, 9, 10, 11], [30, 31, 32], [34, 35, 36], [50, 51], [53, 54], [56, 57], [70], [72], [74], [76]]), 'no wrapping round the edge');
  assert.ok(!sea.validFleet('x') && !sea.validFleet([null]));

  let s = sea.create({}, rng);
  assert.deepEqual(sea.waiting(s), [0, 1]);
  s = ok(sea.act(s, 1, { type: 'place', ships: fleet }));
  assert.equal(sea.act(s, 1, { type: 'place', ships: fleet }).error, 'ALREADY_PLACED');
  assert.equal(sea.act(s, 0, { type: 'place', ships: touching }).error, 'BAD_FLEET');
  assert.equal(sea.view(s, 0).fleet[1].length, 0, 'the other fleet is not sent');
  assert.deepEqual(sea.view(s, 0).ready, [false, true]);
  assert.equal(sea.view(s, 1).turn, 0);
  s = ok(sea.act(s, 0, { type: 'place', ships: fleet }));
  assert.equal(s.phase, 'fire');
  const me = s.turn;
  const single = fleet[9][0];
  s = ok(sea.act(s, me, { type: 'fire', cell: single }));
  assert.equal(s.turn, me, 'a hit fires again');
  assert.equal(s.shots[1 - me][single], '#');
  for (const x of sea.around([single])) assert.equal(s.shots[1 - me][x], 'o');
  assert.equal(sea.act(s, me, { type: 'fire', cell: single }).error, 'CELL_TAKEN');
  assert.equal(sea.view(s, me).fleet[1 - me].length, 1, 'sunk ships are shown');
  assert.equal(sea.view(s, -1).fleet[0].length + sea.view(s, -1).fleet[1].length, 1, 'spectators see no fleet');
  assert.ok(!JSON.stringify(s.log).includes(JSON.stringify(fleet[0])), 'the log gives nothing away');
});

test('sea battle: 60 bot games end with one fleet sunk', () => {
  const rng = seeded(14);
  let shots = 0;
  for (let g = 0; g < 60; g += 1) {
    const s = simulate(sea, {}, rng);
    assert.ok(s.fleet[1 - s.w].every((x) => x.sunk));
    assert.ok(s.fleet[s.w].some((x) => !x.sunk));
    shots += s.seq;
  }
  assert.ok(shots / 60 < 160, `the bot aims (${shots / 60} actions a game)`);
});

// ---------- dominoes ----------

test('dominoes: tiles match the ends, drawing only when stuck, hidden hands', () => {
  const rng = seeded(2);
  const s = domino.create({ seats: [0, 2] }, rng);
  assert.deepEqual(s.hands.map((h) => (h ? h.length : 0)), [7, 0, 7, 0]);
  assert.equal(s.stock.length, 14);
  const t = { ...s, turn: 0, hands: [['12', '33', '56'], null, ['01', '66'], null], stock: ['04', '35'], line: ['24'], ends: [2, 4] };
  assert.equal(domino.act(t, 0, { type: 'draw' }).error, 'CAN_PLAY');
  assert.equal(domino.act(t, 0, { type: 'play', tile: '33' }).error, 'DOES_NOT_FIT');
  assert.equal(domino.act(t, 0, { type: 'play', tile: '66' }).error, 'NOT_YOUR_TILE');
  assert.equal(domino.act(t, 0, { type: 'play', tile: '12', end: 'r' }).error, 'DOES_NOT_FIT');
  const p = ok(domino.act(t, 0, { type: 'play', tile: '12' }));
  assert.deepEqual(p.line, ['12', '24']);
  assert.deepEqual(p.ends, [1, 4]);
  assert.equal(p.turn, 2, 'empty seats are skipped');
  /* seat 2 plays 01 on the left (turned to lie 0-1) */
  assert.deepEqual(ok(domino.act(p, 2, { type: 'play', tile: '01' })).line, ['01', '12', '24']);
  /* stuck: takes tiles until one fits */
  const stuck = { ...t, hands: [['33', '56'], null, ['01', '66'], null] };
  const d = ok(domino.act(stuck, 0, { type: 'draw' }));
  assert.deepEqual(d.hands[0], ['33', '56', '35', '04']);
  assert.equal(d.turn, 0);
  const v = domino.view(d, 2);
  assert.equal(v.hands[0], null);
  assert.deepEqual(v.counts, [4, 0, 2, 0]);
  assert.equal(v.stock, 0);
});

test('dominoes: going out scores the others\' pips; a block goes to the lowest count', () => {
  const rng = seeded(2);
  const base = { ...domino.create({ seats: [0, 1] }, rng), line: ['24'], ends: [2, 4], score: [0, 0, 0, 0] };
  const out = ok(domino.act({ ...base, turn: 0, hands: [['12'], ['56', '66'], null, null] }, 0, { type: 'play', tile: '12' }, rng));
  assert.equal(out.score[0], 23);
  assert.equal(out.hand, 2, 'a new hand is dealt');
  assert.equal(out.turn, 0, 'the winner opens it');
  const block = { ...base, turn: 0, passes: 1, stock: [], hands: [['11'], ['56'], null, null] };
  assert.equal(ok(domino.act(block, 0, { type: 'draw' }, rng)).score[0], 11);
  const end = ok(domino.act({ ...base, turn: 0, score: [30, 0, 0, 0], hands: [['12'], ['56', '66'], null, null] }, 0, { type: 'play', tile: '12' }, rng));
  assert.deepEqual(domino.outcome(end), { winners: [0], draw: false });
});

test('dominoes: 28 different tiles at all times over 60 bot games with 2 to 4 players', () => {
  const rng = seeded(17);
  for (let g = 0; g < 60; g += 1) {
    const seats = [[0, 1], [0, 1, 3], [0, 1, 2, 3]][g % 3];
    simulate(domino, { seats }, rng, (s) => {
      const all = s.hands.flat().filter(Boolean).concat(s.stock, s.line.map((x) => Array.from(x).sort().join('')));
      if (s.w === null) assert.equal(new Set(all).size, 28);
      for (let i = 1; i < s.line.length; i += 1) assert.equal(s.line[i - 1][1], s.line[i][0], 'neighbours match');
    });
  }
});

// ---------- Haft Khabis ----------

test('Haft Khabis: matching, sevens add up, 8 plays again, ace skips, 10 reverses, jack names the suit', () => {
  const rng = seeded(1);
  const base = { ...haft.create({ seats: [0, 1, 2] }, rng), pile: ['S5'], suit: 'S', turn: 0, dir: 1, penalty: 0, drew: null, stock: ['C2', 'C3', 'C4', 'C5', 'C6'] };
  const S = (h0, h1 = ['D2', 'D3'], h2 = ['D4', 'D6']) => ({ ...base, hands: [h0, h1, h2, null] });
  assert.equal(haft.act(S(['H9', 'S2']), 0, { type: 'play', card: 'H9' }).error, 'DOES_NOT_FIT');
  assert.equal(haft.act(S(['H9', 'S2']), 0, { type: 'play', card: 'S3' }).error, 'NOT_YOUR_CARD');
  assert.equal(ok(haft.act(S(['H5', 'S2']), 0, { type: 'play', card: 'H5' })).suit, 'H');
  /* sevens */
  let s = ok(haft.act(S(['S7', 'S2'], ['H7', 'D2']), 0, { type: 'play', card: 'S7' }));
  assert.equal(s.penalty, 2);
  assert.equal(haft.act(s, 1, { type: 'play', card: 'D2' }).error, 'DOES_NOT_FIT', 'only a seven answers a seven');
  s = ok(haft.act(s, 1, { type: 'play', card: 'H7' }));
  assert.equal(s.penalty, 4);
  s = ok(haft.act(s, 2, { type: 'draw' }));
  assert.equal(s.hands[2].length, 6);
  assert.equal(s.penalty, 0);
  assert.equal(s.turn, 0, 'who draws the penalty misses the turn');
  /* the others */
  assert.equal(ok(haft.act(S(['S8', 'S2']), 0, { type: 'play', card: 'S8' })).turn, 0);
  assert.equal(ok(haft.act(S(['S14', 'S2']), 0, { type: 'play', card: 'S14' })).turn, 2);
  assert.equal(ok(haft.act(S(['S10', 'S2']), 0, { type: 'play', card: 'S10' })).turn, 2);
  assert.equal(haft.act(S(['H11', 'S2']), 0, { type: 'play', card: 'H11' }).error, 'CHOOSE_SUIT');
  assert.equal(ok(haft.act(S(['H11', 'S2']), 0, { type: 'play', card: 'H11', suit: 'D' })).suit, 'D');
  /* draw one: play that card or keep it */
  const drawn = ok(haft.act({ ...S(['H9', 'H2']), stock: ['C2', 'S9'] }, 0, { type: 'draw' }));
  assert.equal(drawn.drew, 'S9');
  assert.equal(haft.act(drawn, 0, { type: 'draw' }).error, 'ALREADY_DREW');
  assert.equal(haft.view(drawn, 1).drew, null);
  assert.equal(ok(haft.act(drawn, 0, { type: 'keep' })).turn, 1);
  assert.equal(ok(haft.act({ ...S(['H9', 'H2']), stock: ['C2'] }, 0, { type: 'draw' })).turn, 1, 'a card that does not fit passes');
  /* the last card */
  assert.equal(ok(haft.act(S(['S2']), 0, { type: 'play', card: 'S2' })).w, 0);
});

test('Haft Khabis: 52 different cards at all times over 90 bot games', () => {
  const rng = seeded(6);
  for (let g = 0; g < 90; g += 1) {
    simulate(haft, { seats: [[0, 1], [0, 1, 2], [0, 1, 2, 3]][g % 3] }, rng, (s) => {
      const all = s.hands.flat().filter(Boolean).concat(s.stock, s.pile);
      assert.equal(all.length, 52);
      assert.equal(new Set(all).size, 52);
    });
  }
});

// ---------- yacht ----------

test('yacht: what the boxes are worth', () => {
  const p = (dice, box) => yacht.points(dice, box);
  assert.equal(p([3, 3, 3, 5, 1], 'n3'), 9);
  assert.equal(p([2, 2, 5, 5, 5], 'full'), 19);
  assert.equal(p([5, 5, 5, 5, 5], 'full'), 0);
  assert.equal(p([4, 4, 4, 4, 1], 'four'), 16);
  assert.equal(p([4, 4, 4, 4, 4], 'four'), 16);
  assert.equal(p([4, 4, 4, 2, 1], 'four'), 0);
  assert.equal(p([5, 3, 1, 2, 4], 'little'), 30);
  assert.equal(p([5, 3, 6, 2, 4], 'little'), 0);
  assert.equal(p([5, 3, 6, 2, 4], 'big'), 30);
  assert.equal(p([6, 6, 6, 6, 6], 'yacht'), 50);
  assert.equal(p([1, 2, 3, 4, 6], 'choice'), 16);
});

test('yacht: three rolls, kept dice stay, a box is used once; 40 bot games', () => {
  const rng = seeded(12);
  let s = yacht.create({ seats: [0, 1] }, rng);
  const me = s.turn;
  assert.equal(yacht.act(s, me, { type: 'score', box: 'choice' }).error, 'ROLL_FIRST');
  s = ok(yacht.act(s, me, { type: 'roll' }, rng));
  const kept = s.dice.slice(0, 2);
  s = ok(yacht.act(s, me, { type: 'roll', keep: [true, true, false, false, false] }, rng));
  assert.deepEqual(s.dice.slice(0, 2), kept);
  s = ok(yacht.act(s, me, { type: 'roll' }, rng));
  assert.equal(yacht.act(s, me, { type: 'roll' }, rng).error, 'NO_ROLLS_LEFT');
  s = ok(yacht.act(s, me, { type: 'score', box: 'choice' }));
  assert.equal(s.turn, 1 - me);
  let sum = 0;
  let players = 0;
  for (let g = 0; g < 40; g += 1) {
    const e = simulate(yacht, { seats: [[0, 1], [0, 2, 3], [0, 1, 2, 3]][g % 3] }, rng);
    for (const x of e.active) {
      assert.equal(Object.keys(e.sheet[x]).length, 12);
      sum += yacht.total(e.sheet[x]);
      players += 1;
    }
    const top = Math.max(...e.active.map((x) => yacht.total(e.sheet[x])));
    assert.ok(e.w.every((x) => yacht.total(e.sheet[x]) === top));
  }
  assert.ok(sum / players > 95, `the bot plays sensibly (average ${sum / players})`);
});

// ---------- mine duel ----------

test('mine duel: a mine scores and plays on, a number passes, a zero opens its surroundings, mines stay secret', () => {
  const rng = seeded(4);
  const s = mines.create({}, rng);
  assert.equal(s.mines.replace(/0/g, '').length, mines.MINES);
  assert.equal(mines.view(s, 0).mines, undefined);
  const me = s.turn;
  const hit = ok(mines.act(s, me, { type: 'open', cell: s.mines.indexOf('1') }));
  assert.equal(hit.turn, me);
  assert.equal(hit.count[me], 1);
  const field = { ...s, turn: 0, mines: `${'0'.repeat(90)}1${'0'.repeat(9)}` };
  const z = ok(mines.act(field, 0, { type: 'open', cell: 0 }));
  assert.equal(z.turn, 1);
  assert.equal(z.open[0], '0');
  assert.equal(z.open[80], '1');
  assert.equal(z.open[90], '.', 'the mine itself stays closed');
  assert.equal(mines.act(z, 1, { type: 'open', cell: 0 }).error, 'CELL_TAKEN');
});

test('mine duel: 60 bot games; the bot never looks at the mines', () => {
  const rng = seeded(31);
  for (let g = 0; g < 60; g += 1) {
    const s = simulate(mines, {}, rng);
    assert.equal(s.count[s.w], mines.NEED);
  }
  const s = mines.create({}, seeded(1));
  assert.deepEqual(mines.auto(s, 0, seeded(7)), mines.auto({ ...s, mines: 'x'.repeat(100) }, 0, seeded(7)));
});
