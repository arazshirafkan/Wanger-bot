// The newer games: every one is played by its own bots with every number of players, and on the way each state
// is checked (moves out of turn are refused, nothing hidden leaks into a player's view, the state stays small);
// then the rules that are easy to get wrong, one by one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as collect from '../../tgcloud/lib/games/collect.js';
import { poker, rate } from '../../tgcloud/lib/games/poker.js';
import * as shed from '../../tgcloud/lib/games/shed.js';
import * as tricks from '../../tgcloud/lib/games/tricks.js';
import { seeded } from '../../tgcloud/lib/games/util.js';
import { GAME_SEATS, ROOM_GAMES } from '../../tgcloud/lib/config.js';
import { MODS } from '../../tgcloud/lib/rooms.js';

const OLD = 16;
/* games where others may act too (calling a bluff, writing an answer …) */
const ANYTIME = ['bluff'];
const NEW = ROOM_GAMES.slice(OLD);

/* What no other player may see: per game, the strings that must not be in seat's view. */
const cardsOf = (s, seat) => {
  const open = JSON.stringify(s.log) + JSON.stringify([s.low, (s.passed || [])[seat]]) + JSON.stringify(s.board || '') + JSON.stringify(s.table || '');
  const rest = [].concat(...(s.hands || []).filter((h, i) => h && i !== seat), s.next || [], Array.isArray(s.stock) ? s.stock : [], Array.isArray(s.pond) ? s.pond : [], Array.isArray(s.deck) ? s.deck : [], s.phase === 'floor' || !Array.isArray(s.floor) ? [] : s.floor);
  return rest.filter((c) => typeof c === 'string' && !open.includes(`"${c}"`) && !(s.hands[seat] || []).includes(c) && !(s.pile || []).includes(c));
};
export const SECRETS = {};
for (const g of ['hearts', 'spades', 'shelem', 'big2', 'bluff', 'maid', 'fish', 'gin', 'pasur', 'crib', 'truco', 'poker']) SECRETS[g] = cardsOf;

function playOut(id, seats, seed, check) {
  const g = MODS[id];
  const rng = seeded(seed);
  let s = g.create({ seats: Array.from({ length: seats }, (_, i) => i), lang: ['en', 'fr', 'ru', 'fa'][seed % 4] }, rng);
  let n = 0;
  for (; !g.outcome(s); n += 1) {
    assert.ok(n < 20000, `${id}: the game ends`);
    const open = g.waiting ? g.waiting(s) : [g.turn(s)];
    if (g.expire && (!open.length || rng() < 0.01)) {
      const e = g.expire(s, rng);
      if (e) { s = e; continue; }
    }
    assert.ok(open.length, `${id}: somebody can move`);
    const seat = open[Math.floor(rng() * open.length)];
    check?.(g, s, seat, rng);
    const before = JSON.stringify(s);
    const r = g.act(s, seat, g.auto(s, seat, rng), rng);
    assert.ok(!r.error, `${id}: the bot's move is allowed (${r.error})`);
    assert.equal(JSON.stringify(s), before, `${id}: act() doesn't change the state it was given`);
    s = r.state;
  }
  const o = g.outcome(s);
  assert.ok(o.winners.length >= 1 && o.winners.every((w) => s.active.includes(w)), `${id}: winners are players`);
  return { s, n, rng };
}

for (const id of NEW) {
  test(`${id}: bots play it through with every number of players`, () => {
    const g = MODS[id];
    const [min, max] = GAME_SEATS[id];
    assert.equal(g.SEATS, max);
    assert.equal(g.MIN_SEATS || g.SEATS, min);
    let biggest = 0;
    for (let seats = min; seats <= max; seats += 1) {
      for (let seed = 1; seed <= 3; seed += 1) {
        const { s, rng } = playOut(id, seats, seed * 31 + seats, (mod, st, seat, r) => {
          biggest = Math.max(biggest, JSON.stringify(st).length);
          if (r() > 0.25) return;
          const other = st.active.find((x) => x !== seat && !(mod.waiting ? mod.waiting(st) : [mod.turn(st)]).includes(x));
          if (other !== undefined && !ANYTIME.includes(id)) assert.ok(mod.act(st, other, mod.auto(st, seat, r), r).error, `${id}: a move out of turn is refused`);
          assert.ok(mod.act(st, seat, null, r).error && mod.act(st, seat, { type: 'nonsense' }, r).error, `${id}: nonsense is refused`);
          for (const x of [...st.active, -1]) {
            const v = JSON.stringify(mod.view(st, x));
            for (const c of SECRETS[id]?.(st, x) || []) assert.ok(!v.includes(typeof c === 'string' ? `"${c}"` : c.text), `${id}: ${JSON.stringify(c)} is hidden from seat ${x}`);
          }
        });
        const again = g.rematch(s, rng);
        assert.equal(g.outcome(again), null, `${id}: a rematch is a fresh game`);
        assert.deepEqual(again.active, s.active);
      }
    }
    assert.ok(biggest < 16000, `${id}: the state is small (${biggest})`);
  });
}

/* ---------- card games ---------- */

test('hearts: the queen of spades is 13, all 26 go to the others, follow suit', () => {
  const g = tricks.hearts;
  const s = g.create({}, seeded(4));
  Object.assign(s, { phase: 'play', first: false, turn: 0, dir: 0, got: [25, 0, 0, 0], pts: [0, 10, 0, 0], hands: [['S14'], ['S2'], ['S3'], ['H5']], trick: [] });
  let r = g.act(s, 0, { type: 'play', card: 'S14' }).state;
  r = g.act(r, 1, { type: 'play', card: 'S2' }).state;
  r = g.act(r, 2, { type: 'play', card: 'S3' }).state;
  r = g.act(r, 3, { type: 'play', card: 'H5' }).state;
  assert.deepEqual(r.pts, [0, 36, 26, 26]);
  const f = { ...s, hands: [['S14', 'H2'], ['H3', 'S4'], ['S3'], ['H5']], trick: [{ seat: 0, card: 'S14' }], turn: 1 };
  assert.equal(g.act(f, 1, { type: 'play', card: 'H3' }).error, 'MUST_FOLLOW_SUIT');
  assert.equal(g.act({ ...s, hands: [['H2', 'C4'], ['H3'], ['S3'], ['H5']], broken: false }, 0, { type: 'play', card: 'H2' }).error, 'HEARTS_CLOSED');
});

test('spades: bids, extra tricks, nothing bid', () => {
  assert.deepEqual(tricks.spadesScore([3, 0, 4, 0], [4, 0, 4, 5], 0, 0), { add: 71, bags: 1 });
  assert.deepEqual(tricks.spadesScore([3, 0, 4, 0], [2, 0, 4, 7], 0, 0), { add: -70, bags: 0 });
  assert.deepEqual(tricks.spadesScore([0, 0, 4, 0], [0, 0, 5, 8], 0, 9), { add: 100 + 41 - 100, bags: 0 });
  assert.equal(tricks.spadesScore([0, 0, 4, 0], [1, 0, 3, 9], 0, 0).add, -60);
});

test('shelem: the hand is worth 165, a missed bid is lost', () => {
  const s = tricks.shelem;
  for (let seed = 1; seed < 12; seed += 1) {
    const rng = seeded(seed);
    let x = s.create({}, rng);
    let hand = 0;
    while (!hand) {
      const r = s.act(x, x.turn, s.auto(x, x.turn), rng).state;
      const e = r.log.find((l) => l.type === 'hand');
      if (e) {
        hand = 1;
        assert.equal(e.took[0] + e.took[1], 165);
        const t = e.team;
        assert.equal(e.add[t], e.took[t] >= e.bid ? e.took[t] * (e.all ? 2 : 1) : -e.bid);
        assert.equal(e.add[1 - t], e.took[1 - t]);
      }
      x = r;
    }
  }
});

test('big two: what beats what', () => {
  const { combo, beats } = shed;
  const k = (s) => combo(s.split(' '));
  assert.ok(beats(k('D2'), k('S14')) && beats(k('S2'), k('H2')) && !beats(k('D3'), k('C3')));
  assert.ok(beats(k('D9 S9'), k('C9 H9')) && !beats(k('D9 S9'), k('D3')));
  const order = ['D3 C4 D5 H6 S7', 'D3 D5 D7 D9 D12', 'S4 H4 C4 D3 S3', 'S4 H4 C4 D4 S3', 'D3 D4 D5 D6 D7'].map(k);
  order.forEach((x, i) => { if (i) assert.ok(beats(x, order[i - 1])); });
  assert.equal(combo(['D3', 'C4']), null);
  assert.equal(combo(['S11', 'S12', 'S13', 'H14', 'S2']), null, 'a two never ends a straight');
});

test('bluff: whoever was wrong takes the pile', () => {
  const g = shed.bluff;
  const s = { ...g.create({ seats: [0, 1, 2] }, seeded(3)), turn: 0, due: 7, pile: [], last: null, hands: [['S7', 'H8'], ['C3', 'C4'], ['D9'], null, null, null] };
  const lie = g.act(s, 0, { type: 'play', cards: ['H8'] }).state;
  assert.deepEqual(g.act(lie, 2, { type: 'call' }).state.hands[0], ['S7', 'H8']);
  const truth = g.act(s, 0, { type: 'play', cards: ['S7'] }).state;
  const r = g.act(truth, 2, { type: 'call' }).state;
  assert.deepEqual([r.hands[2], r.turn], [['S7', 'D9'], 0]);
  assert.equal(g.act(truth, 0, { type: 'call' }).error, 'NOTHING_TO_CALL');
});

test('gin: melds, laying off, knocking only with ten or less', () => {
  const b = collect.bestMelds('S3 S4 S5 H5 D5 C5 S6 H13 D13 C13'.split(' '));
  assert.equal(b.dead, 0);
  assert.equal(collect.bestMelds('S3 S4 S5 H5 D5 C9 S12 H13 D13 C2'.split(' ')).dead, 3 + 4 + 9 + 10 + 10 + 10 + 2, 'the three fives leave less than the run');
  const g = collect.gin;
  const s = g.create({}, seeded(2));
  Object.assign(s, { phase: 'discard', turn: 0, took: null, pts: [0, 0], hands: ['S3 S4 S5 H5 D5 C5 S7 S8 S9 H2 D13'.split(' '), 'S6 H9 H10 H11 D2 D3 D4 C13 C12 H7'.split(' ')] });
  const r = g.act(s, 0, { type: 'knock', card: 'D13' }).state;
  const e = r.log.find((x) => x.type === 'hand');
  assert.deepEqual(e.rest[1].slice().sort(), ['C12', 'C13', 'H7'], 'the six goes onto the run of spades');
  assert.equal(e.add, 27 - 2);
  assert.equal(g.act({ ...s, hands: [['S2', 'S4', 'S6', 'H8', 'D10', 'C12', 'S9', 'H11', 'D13', 'C3', 'C7'], s.hands[1]] }, 0, { type: 'knock', card: 'D13' }).error, 'CANT_KNOCK');
});

test('pasur: elevens, kings, jacks and the count', () => {
  const { takes, pasurCount } = collect;
  assert.deepEqual(takes(['S4', 'H3', 'D7'], 'C4'), [['S4', 'H3'], ['D7']]);
  assert.deepEqual(takes(['S13', 'H13', 'D7'], 'C13'), [['S13'], ['H13']]);
  assert.deepEqual(takes(['S13', 'H11', 'D7', 'C14'], 'C11'), [['H11', 'D7', 'C14']]);
  assert.deepEqual(takes(['S13', 'D10'], 'C14'), [['D10']], 'an ace is one');
  assert.deepEqual(pasurCount([['C2', 'C3', 'S14'], ['D10', 'H11', 'C5'], null, null], [1, 0, null, null], [0, 1]), [5 + 7 + 2 + 1, 3 + 1, null, null]);
});

test('cribbage: counting hands and the play', () => {
  const total = (four, up, crib) => collect.cribCount(four.split(' '), up, crib).reduce((n, x) => n + x.p, 0);
  assert.equal(total('H5 S5 C5 D11', 'D5'), 29, 'the perfect hand');
  assert.equal(total('H7 S8 C8 D9', 'D2'), 12 + 0, 'a double run: 8 and two fifteens');
  assert.equal(total('H2 H4 H6 H8', 'S12'), 4);
  assert.equal(total('H2 H4 H6 H8', 'S12', true), 0, 'four of a suit don\'t count in the crib');
  assert.equal(collect.pegPoints(['H5', 'S6', 'C4'], 15), 5, 'fifteen and a run of three');
  assert.equal(collect.pegPoints(['H9', 'S9', 'C9'], 27), 6);
});

test('truco: the order of the cards, envido, and who wins a hand with ties', () => {
  const { strength, envidoOf, trucoWinner } = collect;
  const order = ['E1', 'B1', 'E7', 'O7', 'C3', 'C2', 'O1', 'C12', 'C11', 'C10', 'B7', 'C6', 'C5', 'C4'];
  order.forEach((c, i) => { if (i) assert.ok(strength(c) < strength(order[i - 1]), c); });
  assert.equal(envidoOf(['O7', 'O6', 'E1']), 33);
  assert.equal(envidoOf(['O12', 'O11', 'E4']), 20);
  assert.equal(envidoOf(['O12', 'C5', 'E4']), 5);
  assert.equal(trucoWinner([-1, 1], 0), 1);
  assert.equal(trucoWinner([0, -1], 1), 0);
  assert.equal(trucoWinner([-1, -1, -1], 1), 1);
  assert.equal(trucoWinner([0, 1], 0), null);
});

test('poker: hand values, side pots, chips are never made or lost', () => {
  const v = (s) => rate(s.split(' '));
  assert.ok(v('S14 H14 D5 C5 S9 H2 D3').v > v('S13 H13 D5 C5 S14 H2 D3').v);
  assert.equal(v('S14 S2 S3 S4 S5 H9 D9').kind, 8, 'the ace is also a one');
  assert.ok(v('S14 H14 D13 C9 S7').v > v('S14 D14 D12 C9 S7').v, 'the kicker decides');
  let s = poker.create({ seats: [0, 1, 2] }, seeded(5));
  /* one short stack: it can win only what it paid for */
  s = { ...s, chips: [0, 400, 400, null, null, null], bets: [0, 0, 0, null, null, null], put: [100, 300, 300, null, null, null], acted: [true, true, false, null, null, null], folded: [false, false, false, null, null, null], phase: 'river', top: 0, turn: 2,
    board: ['S14', 'H13', 'D9', 'C4', 'S2'], deck: ['S14', 'H13', 'D9', 'C4', 'S2'], hands: [['H14', 'D14'], ['H9', 'S9'], ['D3', 'C7'], null, null, null], hand: 15 };
  const r = poker.act(s, 2, { type: 'call' }).state;
  assert.deepEqual(r.chips.slice(0, 3), [300, 800, 400]);
  assert.deepEqual(poker.outcome(r).winners, [1]);
});
