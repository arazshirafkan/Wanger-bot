/*
 * Four games for a group. Pure; the texts are in content.js and only numbers of lines are kept here.
 *
 * Bingo (2 to 8): numbers are called one after another; tap them on your card. First to three lines wins.
 * Quiz (2 to 8): ten questions (flags, capitals, sizes, sums, rows of numbers, true or false), fifteen seconds
 *   each. A right answer is 10, and 5, 3 and 1 more for the three quickest.
 * Fill the gap (3 to 8): a sentence with a gap; everybody but the judge puts in a card; the judge takes the
 *   best one without knowing whose it is. First to four.
 * Lost island (2 to 6): five walks over the island. After every step each player secretly goes on or turns
 *   back. What is found is shared by those still walking; who turns back takes theirs home, and what lay on
 *   the way. When the same danger turns up twice, those still walking lose all they found on this walk.
 *
 * Bots in the games against the clock say { type: 'auto' } once; from then on tick() plays for them at the
 * moments they planned.
 */
import { leaders, perSeat, rules, seatsOf } from './cards.js';
import { ANSWERS, COUNTRIES, FACTS, PROMPTS } from './content.js';
import { clone, logEvent, randInt, shuffle } from './util.js';

const range = (n) => Array.from({ length: n }, (_, i) => i);

/* ---------- bingo ---------- */

const EVERY = 3.2; /* seconds between two numbers */
const TOP = 60;
const LINES = [0, 1, 2, 3, 4].flatMap((k) => [[0, 1, 2, 3, 4].map((i) => k * 5 + i), [0, 1, 2, 3, 4].map((i) => i * 5 + k)]).concat([[0, 6, 12, 18, 24], [4, 8, 12, 16, 20]]);
export const linesOf = (marks) => LINES.filter((l) => l.every((c) => c === 12 || marks.includes(c))).length;
const GOAL = 3;

export const bingo = rules({
  SEATS: 8,
  MIN_SEATS: 2,
  BOT_FILL: 4,
  TURN_SEC: 200,
  LOOSE: true,
  GOAL,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 8, 2);
    /* a card: each column from its own twelve numbers, the middle is free */
    const card = () => { const cols = range(5).map((k) => shuffle(range(12), rng).slice(0, 5).map((x) => k * 12 + x + 1).sort((a, b) => a - b)); return range(25).map((i) => (i === 12 ? 0 : cols[i % 5][Math.floor(i / 5)])); };
    const s = { active, order: shuffle(range(TOP), rng).map((x) => x + 1), called: 0, cards: perSeat(8, active, card), marks: perSeat(8, active, () => []), auto: perSeat(8, active, () => 0), pts: perSeat(8, active, () => 0), turn: -1, w: null, log: [], seq: 0 };
    logEvent(s, { type: 'start' });
    return s;
  },
  clock: () => 'play',
  waiting: (s) => (s.w ? [] : s.active.filter((i) => !s.auto[i])),
  act(state, seat, a) {
    if (state.w) return { error: 'GAME_OVER' };
    const s = clone(state);
    if (a?.type === 'auto') s.auto[seat] = 1;
    else if (a?.type === 'mark') {
      const c = s.cards[seat].indexOf(a.n);
      if (c < 0 || c === 12) return { error: 'BAD_ACTION' };
      if (!s.order.slice(0, s.called).includes(a.n)) return { error: 'NOT_CALLED' };
      if (s.marks[seat].includes(c)) return { error: 'ALREADY_CHOSEN' };
      mark(s, seat, c);
      settle(s);
    } else return { error: 'BAD_ACTION' };
    return { state: s };
  },
  tick(state, sec, rng = Math.random) {
    const n = Math.min(TOP, Math.floor(sec / EVERY) + 1);
    if (state.w || n <= state.called) return null;
    const s = clone(state);
    s.called = n;
    /* the bots are one number behind, and now and then they miss one for a while */
    for (const i of s.active) if (s.auto[i]) for (const x of s.order.slice(0, n - 1)) { const c = s.cards[i].indexOf(x); if (c >= 0 && !s.marks[i].includes(c) && rng() < 0.55) mark(s, i, c); }
    settle(s);
    return s;
  },
  expire(state) {
    if (state.w) return null;
    const s = clone(state);
    s.w = leaders(s.active.map((i) => s.pts[i]).length ? s.pts : [], s.active);
    return s;
  },
  auto: () => ({ type: 'auto' }),
  view(state, seat) {
    const s = clone(state);
    s.order = state.order.slice(0, state.called);
    s.cards = state.cards.map((c, i) => (i === seat || state.w ? c : null));
    s.marks = state.marks.map((m, i) => (i === seat || state.w || !m ? m : m.length));
    return s;
  },
});
function mark(s, seat, c) {
  s.marks[seat].push(c);
  const n = linesOf(s.marks[seat]);
  if (n > s.pts[seat]) logEvent(s, { type: 'line', seat, lines: n });
  s.pts[seat] = n;
  s.log = s.log.slice(-12);
}
function settle(s) {
  const won = s.active.filter((i) => s.pts[i] >= GOAL);
  if (won.length) s.w = leaders(s.pts, won);
}

/* ---------- quiz ---------- */

/* the facts of content.js that are true */
const TRUE = 'TTFFTTFTTFTFTFTFTFFTTFTTFTTFTTFTTTFTTFTT';
const ROUND = ['flag', 'fact', 'capital', 'sum', 'flag', 'area', 'fact', 'next', 'capital', 'fact'];
const four = (right, wrong, rng) => { const l = shuffle([...new Set(wrong.filter((x) => x !== right))], rng).slice(0, 3); return shuffle(l.concat([right]), rng); };
/* { kind, …what is shown, options, right (the index; hidden until it is shown) } */
export function question(kind, used, rng) {
  if (kind === 'fact') {
    const i = shuffle(range(FACTS.length).filter((x) => !used.includes(`fact${x}`)), rng)[0];
    return { kind, i, options: [1, 0], right: TRUE[i] === 'T' ? 0 : 1, key: `fact${i}` };
  }
  if (kind === 'sum') {
    const [a, b, c] = [3 + randInt(17, rng), 3 + randInt(9, rng), 1 + randInt(30, rng)];
    const plus = rng() < 0.5;
    const v = plus ? a * b + c : a * b - c;
    const options = four(v, [v + 10, v - 10, v + a, v - b, v + 2, v - 1, v + b], rng);
    return { kind, text: `${a} × ${b} ${plus ? '+' : '−'} ${c}`, options, right: options.indexOf(v), key: `sum${v}` };
  }
  if (kind === 'next') {
    const a = 1 + randInt(9, rng);
    const b = 2 + randInt(6, rng);
    const make = [(k) => a + b * k, (k) => a * 2 ** k, (k) => (a + k) ** 2, (k) => a + (k * (k + 1)) / 2 * (b % 3 + 1), (k) => 100 + a - b * k][randInt(5, rng)];
    const row = range(6).map(make);
    const v = row[5];
    const d = Math.abs(row[5] - row[4]) || 3;
    const options = four(v, [v + 1, v - 1, v + d, v - d - 1, v + 2, v + b, v - 2], rng);
    return { kind, row: row.slice(0, 5), options, right: options.indexOf(v), key: `next${row.join()}` };
  }
  const free = range(COUNTRIES.length).filter((x) => !used.includes(`${kind}${x}`));
  if (kind === 'area') {
    const l = shuffle(free, rng);
    /* clearly different sizes */
    const options = [];
    for (const x of l) if (options.length < 4 && options.every((y) => { const r = COUNTRIES[x].area / COUNTRIES[y].area; return r > 1.35 || r < 0.74; })) options.push(x);
    const right = options.reduce((m, x, k) => (COUNTRIES[x].area > COUNTRIES[options[m]].area ? k : m), 0);
    return { kind, options, right, key: `area${options[right]}` };
  }
  const c = shuffle(free, rng)[0];
  const options = four(c, range(COUNTRIES.length), rng);
  return { kind, ...(kind === 'flag' ? { flag: COUNTRIES[c].flag } : { c }), options, right: options.indexOf(c), key: `${kind}${c}` };
}
const BONUS = [5, 3, 1];

export const trivia = rules({
  SEATS: 8,
  MIN_SEATS: 2,
  BOT_FILL: 4,
  TURN_SEC: 15,
  LOOSE: true,
  QUESTIONS: ROUND.length,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 8, 2);
    const s = { active, i: -1, used: [], auto: perSeat(8, active, () => 0), pts: perSeat(8, active, () => 0), turn: -1, w: null, log: [], seq: 0 };
    ask(s, rng);
    return s;
  },
  clock: (s) => `${s.i}${s.phase}`,
  turnSec: (s) => (s.phase === 'ask' ? 15 : 4),
  waiting: (s) => (s.w || s.phase !== 'ask' ? [] : s.active.filter((i) => s.picks[i] === null && !s.auto[i])),
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    const s = clone(state);
    if (a?.type === 'auto') {
      s.auto[seat] = 1;
      if (s.phase === 'ask' && s.picks[seat] === null) s.plan[seat] = planned(s, rng);
      return { state: s };
    }
    if (s.phase !== 'ask') return { error: 'NOT_NOW' };
    if (a?.type !== 'answer' || !Number.isInteger(a.i) || a.i < 0 || a.i >= s.q.options.length) return { error: 'BAD_ACTION' };
    if (s.picks[seat] !== null) return { error: 'ALREADY_CHOSEN' };
    answer(s, seat, a.i);
    return { state: s };
  },
  tick(state, sec, rng = Math.random) {
    if (state.w || state.phase !== 'ask') return null;
    const due = state.active.filter((i) => state.auto[i] && state.picks[i] === null && state.plan[i] && state.plan[i].at <= sec);
    if (!due.length) return null;
    const s = clone(state);
    for (const i of due.sort((x, y) => s.plan[x].at - s.plan[y].at)) if (s.phase === 'ask') answer(s, i, s.plan[i].pick, rng);
    return s;
  },
  expire(state, rng = Math.random) {
    if (state.w) return null;
    const s = clone(state);
    if (s.phase === 'ask') reveal(s);
    else ask(s, rng);
    return s;
  },
  auto: () => ({ type: 'auto' }),
  view(state, seat) {
    const s = clone(state);
    delete s.plan;
    delete s.used;
    if (s.q) delete s.q.key;
    if (s.phase === 'ask') {
      delete s.q.right;
      s.order = [];
      s.picks = state.picks.map((p, i) => (i === seat ? p : p === null ? null : -1));
    }
    return s;
  },
});
const planned = (s, rng) => ({ at: 2.5 + rng() * 9, pick: rng() < 0.62 ? s.q.right : randInt(s.q.options.length, rng) });
function ask(s, rng) {
  s.i += 1;
  if (s.i >= ROUND.length) {
    s.w = leaders(s.pts, s.active);
    s.phase = 'end';
    return;
  }
  s.q = question(ROUND[s.i], s.used, rng);
  s.used.push(s.q.key);
  s.phase = 'ask';
  s.picks = perSeat(8, s.active, () => null);
  s.order = [];
  s.plan = perSeat(8, s.active, (i) => (s.auto[i] ? planned(s, rng) : null));
  logEvent(s, { type: 'ask', i: s.i });
  s.log = s.log.slice(-4);
}
function answer(s, seat, i) {
  s.picks[seat] = i;
  s.order.push(seat);
  if (s.active.every((x) => s.picks[x] !== null)) reveal(s);
}
function reveal(s) {
  let k = 0;
  const add = perSeat(8, s.active, () => 0);
  for (const i of s.order) if (s.picks[i] === s.q.right) { add[i] = 10 + (BONUS[k] || 0); k += 1; }
  for (const i of s.active) s.pts[i] += add[i];
  s.add = add;
  s.phase = 'show';
  logEvent(s, { type: 'show', right: s.q.right });
}

/* ---------- fill the gap ---------- */

const NEED = 4;
const HAND = 6;

export const blanks = rules({
  SEATS: 8,
  MIN_SEATS: 3,
  BOT_FILL: 5,
  TURN_SEC: 50,
  LOOSE: true,
  NEED,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 8, 3);
    const deck = shuffle(range(ANSWERS.length), rng);
    const s = { active, prompts: shuffle(range(PROMPTS.length), rng), deck, hands: perSeat(8, active, () => deck.splice(0, HAND)), round: 0, judge: active[randInt(active.length, rng)], pts: perSeat(8, active, () => 0), turn: -1, w: null, log: [], seq: 0 };
    open(s);
    return s;
  },
  clock: (s) => `${s.round}${s.phase}`,
  turnSec: (s) => ({ fill: 50, judge: 45, show: 7 }[s.phase] || 50),
  waiting(s) {
    if (s.w) return [];
    if (s.phase === 'judge') return [s.judge];
    return s.phase === 'fill' ? s.active.filter((i) => i !== s.judge && s.picks[i] === null) : [];
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (!blanks.waiting(state).includes(seat)) return { error: 'NOT_NOW' };
    const s = clone(state);
    if (s.phase === 'fill') {
      if (a?.type !== 'fill' || !s.hands[seat].includes(a.card)) return { error: 'BAD_ACTION' };
      s.picks[seat] = a.card;
      s.hands[seat] = s.hands[seat].filter((c) => c !== a.card).concat(s.deck.splice(0, 1));
      if (!s.deck.length) s.deck = shuffle(range(ANSWERS.length).filter((c) => !s.hands.some((h) => h && h.includes(c)) && !s.picks.includes(c)), rng);
      if (!blanks.waiting(s).length) toJudge(s, rng);
      return { state: s };
    }
    if (a?.type !== 'best' || !s.table.includes(a.card)) return { error: 'BAD_ACTION' };
    choose(s, a.card);
    return { state: s };
  },
  expire(state, rng = Math.random) {
    if (state.w) return null;
    const s = clone(state);
    if (s.phase === 'show') { s.judge = s.active[(s.active.indexOf(s.judge) + 1) % s.active.length]; s.round += 1; open(s); return s; }
    /* who is late plays the first card of the hand; a judge who is late takes any card */
    if (s.phase === 'fill') {
      for (const i of blanks.waiting(s)) { s.picks[i] = s.hands[i].shift(); s.hands[i].push(...s.deck.splice(0, 1)); }
      toJudge(s, rng);
    } else choose(s, s.table[randInt(s.table.length, rng)]);
    return s;
  },
  auto(s, seat, rng = Math.random) {
    if (s.phase === 'judge') return { type: 'best', card: s.table[randInt(s.table.length, rng)] };
    return { type: 'fill', card: s.hands[seat][randInt(s.hands[seat].length, rng)] };
  },
  view(state, seat) {
    const s = clone(state);
    s.hands = state.hands.map((h, i) => (i === seat ? h : null));
    delete s.deck;
    delete s.prompts;
    s.prompt = state.prompts[state.round % state.prompts.length];
    if (s.phase !== 'show' && !s.w) s.picks = state.picks.map((p, i) => (i === seat || p === null ? p : -1));
    return s;
  },
});
function open(s) {
  s.phase = 'fill';
  s.picks = perSeat(8, s.active, () => null);
  s.table = [];
  s.best = null;
  logEvent(s, { type: 'prompt', judge: s.judge });
  s.log = s.log.slice(-6);
}
function toJudge(s, rng) {
  s.phase = 'judge';
  s.table = shuffle(s.picks.filter((p) => p !== null), rng);
}
function choose(s, card) {
  const seat = s.picks.indexOf(card);
  s.pts[seat] += 1;
  s.best = card;
  s.phase = 'show';
  logEvent(s, { type: 'best', seat, card });
  if (s.pts[seat] >= NEED) s.w = [seat];
}

/* ---------- lost island ---------- */

const FINDS = [1, 2, 3, 4, 5, 5, 7, 7, 9, 11, 11, 13, 14, 15, 17];
export const DANGERS = ['snake', 'storm', 'sand', 'crab', 'smoke'];
const WALKS = 5;

export const island = rules({
  SEATS: 6,
  MIN_SEATS: 2,
  BOT_FILL: 4,
  TURN_SEC: 20,
  LOOSE: true,
  WALKS,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 6, 2);
    const s = { active, walk: 0, gone: [], pts: perSeat(6, active, () => 0), turn: -1, w: null, log: [], seq: 0 };
    setOff(s, rng);
    return s;
  },
  clock: (s) => `${s.walk}-${s.path.length}`,
  waiting: (s) => (s.w ? [] : s.in.filter((i) => s.picks[i] === null)),
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (!state.in.includes(seat)) return { error: 'NOT_NOW' };
    if (state.picks[seat] !== null) return { error: 'ALREADY_CHOSEN' };
    if (a?.type !== 'go' && a?.type !== 'home') return { error: 'BAD_ACTION' };
    const s = clone(state);
    s.picks[seat] = a.type === 'go' ? 1 : 0;
    if (!island.waiting(s).length) step(s, rng);
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    /* the chance that the next card ends the walk */
    const seen = s.path.filter((c) => typeof c === 'string');
    const deadly = seen.reduce((n, d) => n + 2 - s.gone.filter((g) => g === d).length, 0);
    const risk = deadly / Math.max(1, s.deck.length);
    const mine = s.bag + s.left / 2;
    const gain = 7 / s.in.length + s.left / s.in.length;
    return { type: risk * mine > (1 - risk) * gain * (0.7 + rng() * 0.9) ? 'home' : 'go' };
  },
  view(state, seat) {
    const s = clone(state);
    s.deck = state.deck.length;
    s.picks = state.picks.map((p, i) => (i === seat || p === null ? p : -1));
    return s;
  },
});
function setOff(s, rng) {
  s.walk += 1;
  /* a danger that ended a walk is taken out once */
  const dangers = DANGERS.flatMap((d) => Array(3 - s.gone.filter((g) => g === d).length).fill(d));
  s.deck = shuffle(FINDS.concat(dangers), rng);
  s.path = [];
  s.in = s.active.slice();
  s.bag = 0; /* what each one still walking has found */
  s.left = 0; /* what lies on the way */
  logEvent(s, { type: 'walk', walk: s.walk });
  turnCard(s, rng);
}
function turnCard(s, rng) {
  const c = s.deck.shift();
  s.path.push(c);
  s.picks = perSeat(6, s.active, () => null);
  if (typeof c === 'number') {
    const each = Math.floor(c / s.in.length);
    s.bag += each;
    s.left += c - each * s.in.length;
    logEvent(s, { type: 'find', c, each });
  } else if (s.path.filter((x) => x === c).length > 1) {
    logEvent(s, { type: 'lost', c, seats: s.in, bag: s.bag, path: s.path });
    s.gone.push(c);
    s.in = [];
    over(s, rng);
  } else logEvent(s, { type: 'danger', c });
}
function step(s, rng) {
  const home = s.in.filter((i) => s.picks[i] === 0);
  if (home.length) {
    const extra = Math.floor(s.left / home.length);
    s.left -= extra * home.length;
    for (const i of home) s.pts[i] += s.bag + extra;
    s.in = s.in.filter((i) => !home.includes(i));
    logEvent(s, { type: 'home', seats: home, count: s.bag + extra });
  }
  if (!s.in.length) over(s, rng);
  else turnCard(s, rng);
  s.log = s.log.slice(-12);
}
function over(s, rng) {
  if (s.walk >= WALKS) {
    s.w = leaders(s.pts, s.active);
    return;
  }
  setOff(s, rng);
}
