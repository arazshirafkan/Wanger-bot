/*
 * Draw and guess (2 to 8). Pure. Everyone draws in turn: choose one of three words, then 75 seconds to draw it
 * while the others write what they see. A right guess is worth 10, 8, 7, 6 … by who was first, and 3 to the
 * one who draws. After a while the first letter is shown. Guesses in any of the four languages count.
 *
 * A line is { c: colour, w: width, p: points } with two characters a point on a grid of 64 by 64 (A–Z a–z 0–9
 * - _), so that a whole picture stays small. Bots draw a few pictures they know, line by line (tick).
 */
import { leaders, perSeat, rules, seatsOf } from './cards.js';
import { DRAWN } from './content.js';
import { clone, logEvent, randInt, shuffle } from './util.js';

export const GRID = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export const COLOURS = ['#1b1b24', '#e5383b', '#f59f00', '#ffd43b', '#2f9e44', '#1c7ed6', '#9c36b5', '#8d5a34', '#f783ac', '#ffffff'];
export const WIDTHS = [1, 2.2, 5];
const INK = 9000;
const GUESSED = [10, 8, 7, 6, 5, 4, 3];
const enc = (pts) => pts.map(([x, y]) => GRID[Math.max(0, Math.min(63, Math.round(x)))] + GRID[Math.max(0, Math.min(63, Math.round(y)))]).join('');
export const dec = (p) => Array.from({ length: Math.floor(p.length / 2) }, (_, i) => [GRID.indexOf(p[i * 2]), GRID.indexOf(p[i * 2 + 1])]);

/* The pictures the bots can draw, for the first words of DRAWN. */
const round = (x, y, r, a = 0, b = 360, sy = 1) => Array.from({ length: 19 }, (_, i) => { const q = ((a + ((b - a) * i) / 18) * Math.PI) / 180; return [x + Math.cos(q) * r, y + Math.sin(q) * r * sy]; });
const L = (c, w, ...pts) => ({ c, w, p: enc(pts.length === 1 && Array.isArray(pts[0][0]) ? pts[0] : pts) });
const DOODLES = [
  [L(3, 1, round(32, 32, 11)), ...Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; return L(2, 1, [32 + Math.cos(a) * 15, 32 + Math.sin(a) * 15], [32 + Math.cos(a) * 23, 32 + Math.sin(a) * 23]); })],
  [L(0, 1, [16, 30], [16, 54], [48, 54], [48, 30]), L(1, 1, [11, 32], [32, 12], [53, 32]), L(7, 1, [28, 54], [28, 41], [36, 41], [36, 54]), L(5, 1, [20, 36], [26, 36], [26, 42], [20, 42], [20, 36])],
  [L(7, 2, [32, 58], [32, 36]), L(4, 1, round(32, 24, 14)), L(4, 1, round(22, 31, 8)), L(4, 1, round(42, 31, 8))],
  [L(3, 1, round(32, 22, 5)), ...[0, 72, 144, 216, 288].map((a) => L(8, 1, round(32 + Math.cos((a * Math.PI) / 180) * 10, 22 + Math.sin((a * Math.PI) / 180) * 10, 5))), L(4, 1, [32, 37], [33, 48], [32, 60]), L(4, 1, [33, 50], [42, 44], [44, 48], [33, 53])],
  [L(5, 1, round(28, 32, 17, 0, 360, 0.6)), L(5, 1, [44, 32], [57, 21], [57, 43], [44, 32]), L(0, 1, round(18, 29, 1.6)), L(5, 1, [26, 23], [32, 15], [37, 23])],
  [L(3, 1, [32, 8], [39, 25], [57, 26], [43, 37], [48, 55], [32, 45], [16, 55], [21, 37], [7, 26], [25, 25], [32, 8])],
  [L(1, 1, [32, 54], [14, 36], [10, 24], [15, 14], [25, 13], [32, 22], [39, 13], [49, 14], [54, 24], [50, 36], [32, 54])],
  [L(7, 1, [8, 42], [16, 54], [48, 54], [56, 42], [8, 42]), L(0, 1, [32, 42], [32, 8]), L(1, 1, [32, 10], [50, 36], [32, 36]), L(5, 1, [4, 58], [12, 55], [20, 58], [28, 55], [36, 58], [44, 55], [52, 58], [60, 55])],
  [L(5, 1, round(32, 46, 13)), L(5, 1, round(32, 26, 9)), L(0, 1, round(29, 24, 1)), L(0, 1, round(35, 24, 1)), L(2, 1, [32, 27], [39, 29], [32, 29]), L(0, 1, [24, 17], [40, 17]), L(0, 1, [27, 17], [27, 8], [37, 8], [37, 17]), L(7, 1, [20, 42], [8, 34])],
  [L(6, 1, round(32, 30, 22, 180, 360)), L(6, 1, [10, 30], [17, 26], [25, 30], [32, 26], [39, 30], [47, 26], [54, 30]), L(0, 1, [32, 26], [32, 54], [36, 58], [41, 54])],
  [L(7, 1, [22, 6], [22, 60]), L(7, 1, [42, 6], [42, 60]), ...[12, 21, 30, 39, 48, 56].map((y) => L(7, 1, [22, y], [42, y]))],
  [L(0, 1, [14, 24], [17, 50], [41, 50], [44, 24], [14, 24]), L(0, 1, [43, 29], [53, 29], [53, 41], [42, 43]), L(5, 0, [23, 18], [26, 13], [23, 8]), L(5, 0, [33, 18], [36, 13], [33, 8])],
  [L(3, 1, round(32, 32, 20, 60, 300)), L(3, 1, [42, 15], [32, 22], [28, 32], [32, 42], [42, 49])],
  [L(1, 1, round(32, 24, 15, 0, 360, 1.15)), L(1, 1, [32, 41], [29, 45], [35, 45], [32, 41]), L(0, 0, [32, 45], [28, 51], [35, 56], [31, 62])],
  [L(2, 1, round(18, 32, 9)), L(2, 1, [27, 32], [56, 32], [56, 41]), L(2, 1, [48, 32], [48, 39]), L(2, 1, round(18, 32, 3))],
  [L(0, 1, [4, 54], [24, 16], [38, 42]), L(0, 1, [32, 32], [42, 20], [60, 54], [4, 54]), L(5, 1, [19, 26], [24, 30], [29, 26])],
];
const COUNT = 0.55; /* a bot's line every so many seconds … */
const PACE = 4; /* … times this */

/* Letters only, the same however they are written. */
export function plain(text) {
  return String(text || '').toLowerCase().replace(/^(the|an|a|le|la|les|un|une|des) /, '').replace(/^l['’]/, '')
    .replace(/œ/g, 'oe').replace(/ё/g, 'е').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/آ/g, 'ا').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}
const names = (id) => DRAWN[id].flatMap((x) => x.split('/').map(plain));
export const right = (id, text) => names(id).includes(plain(text));

export const draw = rules({
  SEATS: 8,
  MIN_SEATS: 2,
  BOT_FILL: 4,
  TURN_SEC: 75,
  LOOSE: true,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 8, 2);
    /* with two or three players everybody draws twice */
    const once = shuffle(active, rng);
    const s = { active, order: active.length < 4 ? once.concat(once) : once, i: -1, used: [], auto: perSeat(8, active, () => 0), pts: perSeat(8, active, () => 0), turn: -1, w: null, log: [], seq: 0 };
    next(s, rng);
    return s;
  },
  clock: (s) => `${s.i}${s.phase}`,
  turnSec: (s) => ({ pick: 15, draw: 75, show: 6 }[s.phase] || 6),
  waiting(s) {
    if (s.w || s.phase === 'show') return [];
    return s.phase === 'pick' ? [s.drawer] : s.active.filter((i) => i !== s.drawer && !s.got.includes(i) && !s.auto[i]);
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    const s = clone(state);
    const mine = seat === s.drawer;
    if (a?.type === 'auto') {
      s.auto[seat] = 1;
      if (s.phase === 'draw' && !mine) s.plan[seat] = 20 + rng() * 45;
    } else if (s.phase === 'pick' && mine && (a?.type === 'choose' || a?.type === 'doodle')) {
      if (a.type === 'choose' && !s.words.includes(a.id)) return { error: 'BAD_ACTION' };
      if (a.type === 'doodle') s.word = shuffle(DOODLES.map((_, i) => i), rng).sort((x, y) => s.used.includes(x) - s.used.includes(y))[0];
      else s.word = a.id;
      begin(s, rng, a.type === 'doodle');
    } else if (s.phase === 'draw' && mine && a?.type === 'stroke') {
      if (!(Number.isInteger(a.c) && COLOURS[a.c]) || !(Number.isInteger(a.w) && WIDTHS[a.w]) || typeof a.p !== 'string' || a.p.length < 2 || a.p.length > 240 || a.p.length % 2 || !/^[A-Za-z0-9_-]+$/.test(a.p)) return { error: 'BAD_ACTION' };
      if (s.lines.reduce((n, l) => n + l.p.length + 8, 0) + a.p.length > INK) return { error: 'NO_MORE_INK' };
      s.lines.push({ c: a.c, w: a.w, p: a.p });
    } else if (s.phase === 'draw' && mine && a?.type === 'undo') s.lines.pop();
    else if (s.phase === 'draw' && mine && a?.type === 'clear') s.lines = [];
    else if (s.phase === 'draw' && !mine && a?.type === 'guess' && typeof a.text === 'string') {
      if (s.got.includes(seat)) return { error: 'ALREADY_CHOSEN' };
      const text = Array.from(a.text.replace(/\s+/g, ' ').trim()).slice(0, 30).join('');
      if (!plain(text)) return { error: 'BAD_ACTION' };
      if (right(s.word, text)) guessed(s, seat);
      else logEvent(s, { type: 'guess', seat, text });
    } else return { error: a?.type === 'guess' || a?.type === 'stroke' ? 'NOT_NOW' : 'BAD_ACTION' };
    s.log = s.log.slice(-24);
    return { state: s };
  },
  tick(state, sec, rng = Math.random) {
    if (state.w || state.phase !== 'draw') return null;
    const done = state.sketch ? Math.min(DOODLES[state.word].length, Math.floor(sec / (COUNT * PACE)) + 1) : 0;
    const more = state.sketch && done > state.lines.length;
    const due = state.active.filter((i) => state.auto[i] && i !== state.drawer && !state.got.includes(i) && state.plan[i] !== null && state.plan[i] <= sec);
    const hint = sec > 42 && !state.hint;
    if (!more && !due.length && !hint) return null;
    const s = clone(state);
    if (more) s.lines = DOODLES[s.word].slice(0, done);
    if (hint) s.hint = 1;
    for (const i of due) {
      if (s.phase !== 'draw') break;
      /* an empty sheet can't be guessed; and now and then a bot sees something else */
      if (!s.lines.length || rng() < 0.35) {
        s.plan[i] = sec + 8 + rng() * 14;
        if (s.lines.length) logEvent(s, { type: 'guess', seat: i, id: randInt(DRAWN.length, rng) });
      } else guessed(s, i);
    }
    s.log = s.log.slice(-24);
    return s;
  },
  expire(state, rng = Math.random) {
    if (state.w) return null;
    const s = clone(state);
    if (s.phase === 'pick') { s.word = s.words[0]; begin(s, rng, false); } else if (s.phase === 'draw') show(s);
    else next(s, rng);
    return s;
  },
  auto: (s, seat) => (s.phase === 'pick' && seat === s.drawer ? { type: 'doodle' } : { type: 'auto' }),
  /* the one who draws says nothing, and nobody gives the word away */
  chatOk: (s, seat, text) => s.phase !== 'draw' || (seat !== s.drawer && !names(s.word).some((w) => w.length > 1 && plain(text).includes(w))),
  view(state, seat) {
    const s = clone(state);
    delete s.plan;
    delete s.used;
    delete s.sketch;
    const knows = seat === s.drawer || (s.phase === 'draw' && s.got.includes(seat)) || s.phase === 'show' || !!s.w;
    if (seat !== s.drawer) delete s.words;
    if (!knows) {
      /* only how long it is, per language, and later the first letter */
      s.shape = s.phase === 'draw' ? DRAWN[s.word].map((x) => Array.from(x.split('/')[0].trim()).map((c, i) => (c === ' ' ? ' ' : i === 0 && s.hint ? c : '_')).join('')) : null;
      s.word = -1;
    }
    return s;
  },
});
function next(s, rng) {
  s.i += 1;
  if (s.i >= s.order.length) {
    s.w = leaders(s.pts, s.active);
    s.phase = 'end';
    return;
  }
  Object.assign(s, { phase: 'pick', drawer: s.order[s.i], word: -1, got: [], lines: [], hint: 0, sketch: false, plan: perSeat(8, s.active, () => null) });
  s.words = shuffle(DRAWN.map((_, i) => i).filter((i) => !s.used.includes(i)), rng).slice(0, 3);
  logEvent(s, { type: 'pick', seat: s.drawer });
}
function begin(s, rng, sketch) {
  s.phase = 'draw';
  s.sketch = sketch;
  s.used.push(s.word);
  for (const i of s.active) if (s.auto[i] && i !== s.drawer) s.plan[i] = 14 + rng() * 48;
  logEvent(s, { type: 'draw', seat: s.drawer });
}
function guessed(s, seat) {
  const p = GUESSED[s.got.length] || 3;
  s.got.push(seat);
  s.pts[seat] += p;
  s.pts[s.drawer] += 3;
  logEvent(s, { type: 'right', seat, p });
  if (s.got.length >= s.active.length - 1) show(s);
}
function show(s) {
  s.phase = 'show';
  logEvent(s, { type: 'show', word: s.word, count: s.got.length });
}
