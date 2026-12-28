// The newer games: every one is played by its own bots with every number of players, and on the way each state
// is checked (moves out of turn are refused, nothing hidden leaks into a player's view, the state stays small);
// then the rules that are easy to get wrong, one by one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as aim from '../../tgcloud/lib/games/aim.js';
import * as collect from '../../tgcloud/lib/games/collect.js';
import * as lanes from '../../tgcloud/lib/games/lanes.js';
import { run } from '../../tgcloud/lib/games/physics.js';
import { poker, rate } from '../../tgcloud/lib/games/poker.js';
import * as table from '../../tgcloud/lib/games/pool.js';
import * as shed from '../../tgcloud/lib/games/shed.js';
import * as battle from '../../tgcloud/lib/games/tanks.js';
import * as tricks from '../../tgcloud/lib/games/tricks.js';
import { seeded } from '../../tgcloud/lib/games/util.js';
import { GAME_SEATS, ROOM_GAMES } from '../../tgcloud/lib/config.js';
import { MODS } from '../../tgcloud/lib/rooms.js';

const OLD = 16;
/* games where others may act too (calling a bluff, writing an answer …) */
const ANYTIME = ['bluff', 'bingo', 'trivia', 'draw'];
const NEW = ROOM_GAMES.slice(OLD);

/* What no other player may see: per game, the strings that must not be in seat's view. */
const cardsOf = (s, seat) => {
  const open = JSON.stringify(s.log) + JSON.stringify([s.low, (s.passed || [])[seat]]) + JSON.stringify(s.board || '') + JSON.stringify(s.table || '');
  const rest = [].concat(...(s.hands || []).filter((h, i) => h && i !== seat), s.next || [], Array.isArray(s.stock) ? s.stock : [], Array.isArray(s.pond) ? s.pond : [], Array.isArray(s.deck) ? s.deck : [], s.phase === 'floor' || !Array.isArray(s.floor) ? [] : s.floor);
  return rest.filter((c) => typeof c === 'string' && !open.includes(`"${c}"`) && !(s.hands[seat] || []).includes(c) && !(s.pile || []).includes(c));
};
export const SECRETS = {};
SECRETS.letters = (s, seat) => [`"racks":[${seat === 0 ? '' : JSON.stringify(s.racks[0])}`].filter((x) => x.length > 10).map((text) => ({ text }));
SECRETS.wolf = (s, seat) => (s.roles[seat] === 'wolf' || s.active.some((i) => s.roles[i] === 'wolf' && !s.alive[i]) || s.w ? [] : [{ text: '"wolf"' }]);
SECRETS.blanks = (s, seat) => s.active.filter((i) => i !== seat).map((i) => ({ text: `[${s.hands[i].join()}]` }));
SECRETS.trivia = (s) => (s.phase === 'ask' ? [{ text: '"right":' }].filter(() => !s.log.some((e) => e.right !== undefined)) : []);
SECRETS.draw = (s, seat) => (s.phase === 'draw' && seat !== s.drawer && !s.got.includes(seat) ? [{ text: `"word":${s.word},` }] : []).concat(seat === s.drawer ? [] : [{ text: '"words"' }]);
for (const g of ['hearts', 'spades', 'shelem', 'big2', 'bluff', 'maid', 'fish', 'gin', 'pasur', 'crib', 'truco', 'poker']) SECRETS[g] = cardsOf;

function playOut(id, seats, seed, check) {
  const g = MODS[id];
  const rng = seeded(seed);
  let s = g.create({ seats: Array.from({ length: seats }, (_, i) => i), lang: ['en', 'fr', 'ru', 'fa'][seed % 4] }, rng);
  let n = 0;
  /* the clock, as the engine keeps it: seconds since it was last set */
  let [sec, key] = [0, g.clock?.(s)];
  for (; !g.outcome(s); n += 1) {
    if (g.clock && g.clock(s) !== key) [sec, key] = [0, g.clock(s)];
    assert.ok(n < 20000, `${id}: the game ends`);
    const open = g.waiting ? g.waiting(s) : [g.turn(s)];
    if (g.tick && !open.length && sec <= (g.turnSec?.(s) || g.TURN_SEC)) {
      sec += 1.5;
      const later = g.tick(s, sec, rng);
      if (later) s = later;
      continue;
    }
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

/* ---------- on the table, on the lane, with the hand ---------- */

test('physics: the same shot always ends the same, and the screen can show it again from the log', () => {
  const s = table.pool.create({}, seeded(3));
  const r = table.pool.act(s, s.turn, { type: 'shot', a: 0.01, p: 0.9 }, seeded(5)).state;
  const e = r.log.find((l) => l.type === 'shot');
  const again = () => run(table.POOL, e.from.map(([id, x, y]) => ({ id, x, y, r: table.POOL.r, m: 1, ...(id === e.ball ? { vx: e.v[0], vy: e.v[1] } : {}) })));
  const [a, b] = [again(), again()];
  assert.deepEqual(a.balls.map((q) => [q.id, q.x, q.y]), b.balls.map((q) => [q.id, q.x, q.y]));
  for (const [id, x, y] of r.balls) {
    if (id === 0 && r.hand) continue;
    const q = a.balls.find((z) => z.id === id);
    assert.ok(q && Math.abs(q.x - x) < 0.3 && Math.abs(q.y - y) < 0.3, `ball ${id} is where the screen shows it`);
  }
});

test('pool: the eight decides, a scratch gives the ball in hand', () => {
  const base = table.pool.create({}, seeded(1));
  /* only the eight and one stripe are left; seat 0 has solids and none left; the eight hangs over a corner */
  const s = { ...base, breaking: false, hand: false, turn: 0, group: ['low', 'high'], left: [0, 1], balls: [[0, 30, 30], [8, 5, 5], [9, 90, 25]] };
  const r = table.pool.act(s, 0, { type: 'shot', a: Math.PI * 1.25, p: 0.35 }, () => 0.5);
  assert.ok(!r.error);
  const end = r.state.log.filter((l) => l.type === 'end').pop();
  assert.ok(end.down.includes(8));
  assert.deepEqual(r.state.w, [end.foul ? 1 : 0]);
  /* too early: the same shot with a solid still on the table loses */
  const early = table.pool.act({ ...s, left: [1, 1], balls: s.balls.concat([[3, 150, 80]]) }, 0, { type: 'shot', a: Math.PI * 1.25, p: 0.35 }, () => 0.5).state;
  assert.deepEqual(early.w, [1]);
});

test('discs: rings from five to one, nothing outside', () => {
  const { cx, cy } = table.SLIDE;
  assert.deepEqual([0, 8, 15, 22].map((d) => table.discPoints(cx + d, cy)), [5, 3, 2, 1]);
  assert.equal(table.discPoints(cx, cy + 60), 0);
});

test('bowling: strikes and spares count the next balls', () => {
  const total = (r) => lanes.bowlingScore(r)[1];
  assert.equal(total([10, 3, 4]), 24);
  assert.equal(total([5, 5, 3, 4]), 20);
  assert.equal(total([10, 10, 10, 10, 10, 10, 10]), 150);
  assert.equal(total([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 0);
});

test('golf: every hole can be finished, seven strokes at most', () => {
  for (let seed = 1; seed < 6; seed += 1) {
    const { s } = playOut('golf', 4, seed);
    for (const e of s.log.filter((l) => l.type === 'holed')) assert.ok(s.active.every((x) => e.card[x] >= 1 && e.card[x] <= 7));
  }
});

test('darts: where a dart lands, and going below zero', () => {
  const { dartAt, darts } = aim;
  assert.deepEqual([dartAt(0, 0).p, dartAt(0, -0.595).p, dartAt(0, -0.965).p, dartAt(0, -0.8).p, dartAt(0, 0.8).p, dartAt(0.8, 0).p, dartAt(0, 1.1).p], [50, 60, 40, 20, 3, 6, 0]);
  const s = { ...darts.create({ seats: [0, 1] }, seeded(1)), turn: 0, pts: [30, 301, null, null], start: 30 };
  const over = darts.act(s, 0, { type: 'throw', x: 0, y: 0 }, () => 0.5).state;
  assert.deepEqual([over.pts[0], over.turn], [30, 1]);
  const out = darts.act({ ...s, pts: [40, 301, null, null] }, 0, { type: 'throw', x: 0, y: -0.965 }, () => 0.5).state;
  assert.deepEqual([out.pts[0], out.w], [0, [0]]);
});

test('penalties: the choice of one is hidden from the other', () => {
  const g = aim.penalty;
  const s = g.create({}, seeded(2));
  const a = g.act(s, s.shooter, { type: 'throw', x: 0.6, y: 0.7 }, seeded(1)).state;
  const v = JSON.stringify(g.view(a, 1 - s.shooter));
  assert.ok(!v.includes('0.6') && !v.includes('0.7'));
  assert.equal(g.act(a, s.shooter, { type: 'throw', x: 0, y: 0 }).error, 'ALREADY_CHOSEN');
});

test('tanks: a hole is dug, the nearest are hurt the most', () => {
  const flat = Array(81).fill(30);
  const dug = battle.dig(flat, 80, 30, 10);
  assert.equal(dug[40], 20);
  assert.equal(dug[30], 30);
  const s = { ...battle.tanks.create({ seats: [0, 1] }, seeded(1)), land: flat, turn: 0, wind: 0, x: [30, 90, null, null] };
  /* 45 degrees: the range of a shot is v² / g */
  const p = Math.sqrt(52 * battle.FIELD.g) / battle.FIELD.max;
  const r = battle.tanks.act(s, 0, { type: 'fire', a: Math.PI / 4, p, w: 0 }).state;
  const e = r.log.find((l) => l.type === 'shot');
  assert.ok(Math.abs(e.hits[0].x - 90) < 8, `lands near the target (${e.hits[0].x})`);
  assert.ok(r.hp[1] < 100 && r.hp[0] === 100);
  assert.equal(battle.tanks.act({ ...s, ammo: [[99, 0, 0, 0], [99, 2, 2, 1], null, null] }, 0, { type: 'fire', a: 1, p: 0.5, w: 1 }).error, 'NO_AMMO');
});

test('arena: a shield stops the shot, a charged one hurts twice, nobody passes through', () => {
  const g = battle.arena;
  const base = { ...g.create({ seats: [0, 1] }, seeded(1)), pos: [0, 3, null, null], heart: null };
  const both = (s, a, b) => g.act(g.act(s, 0, { type: 'plan', ...a }).state, 1, { type: 'plan', ...b }).state;
  assert.deepEqual(both(base, { to: 0, do: 'shoot', dir: 1 }, { to: 3, do: 'charge' }).hp.slice(0, 2), [3, 2]);
  assert.deepEqual(both(base, { to: 0, do: 'shoot', dir: 1 }, { to: 3, do: 'shield' }).hp.slice(0, 2), [3, 3]);
  assert.deepEqual(both({ ...base, power: [1, 0, null, null] }, { to: 0, do: 'shoot', dir: 1 }, { to: 3, do: 'charge' }).hp.slice(0, 2), [3, 1]);
  assert.deepEqual(both({ ...base, pos: [0, 1, null, null] }, { to: 1, do: 'charge' }, { to: 0, do: 'charge' }).pos.slice(0, 2), [0, 1]);
  const one = g.act(base, 0, { type: 'plan', to: 0, do: 'shoot', dir: 1 }).state;
  assert.deepEqual(g.view(one, 1).pick.slice(0, 2), [true, null]);
  assert.deepEqual(g.view(one, -1).pick.slice(0, 2), [true, false]);
});
