/*
 * Two word games in the language of the room (en, fr, ru, fa). Pure; the words come from lib/words/.
 *
 * Letters (2 to 4): eleven by eleven squares, seven letters in the hand. Lay a word that touches the others;
 *   every word it makes counts, with the double and triple squares under the new letters. All seven at once: 30
 *   more. When the bag is empty and somebody has no letters left, the letters still held are taken off.
 * Word hunt (2 to 6): sixteen letters for everybody; join neighbours (corners too) into words of three letters
 *   or more, for eighty seconds. A word nobody else found counts twice. Two rounds.
 */
import * as en from '../words/en.js';
import * as fa from '../words/fa.js';
import * as fr from '../words/fr.js';
import * as pen from '../words/play_en.js';
import * as pfa from '../words/play_fa.js';
import * as pfr from '../words/play_fr.js';
import * as pru from '../words/play_ru.js';
import * as ru from '../words/ru.js';
import { anySeat, leaders, nextSeat, perSeat, rules, seatsOf } from './cards.js';
import { clone, logEvent, randInt, shuffle } from './util.js';

const DATA = { en: [en, pen], fr: [fr, pfr], ru: [ru, pru], fa: [fa, pfa] };
const CACHE = {};
/* { list, set, mask (which letters a word has), bag, value } of a language, made once. */
export function dictionary(lang) {
  const l = DATA[lang] ? lang : 'en';
  if (CACHE[l]) return CACHE[l];
  const [five, play] = DATA[l];
  /* the rare five-letter words are allowed, but the bots know only the usual ones */
  const list = play.PLAY.split(' ').concat(five.ANSWERS.split(' '));
  const set = new Set(list.concat(five.GUESSES.split(' ')));
  const bag = play.BAG.split(' ').map((x) => ({ c: x[0], count: Number(x[1]), value: Number(x[2]) }));
  const bit = {};
  bag.forEach((b, i) => { bit[b.c] = i; });
  const mask = list.map((w) => { let m = 0; for (const c of w) m |= bit[c] === undefined ? 0 : 1 << (bit[c] % 31); return m; });
  CACHE[l] = { list, set, mask, bit, bag, value: Object.fromEntries(bag.map((b) => [b.c, b.value])) };
  return CACHE[l];
}
const langOf = (opts) => (DATA[opts?.lang] ? opts.lang : 'en');
const maskOf = (d, chars) => { let m = 0; for (const c of chars) m |= 1 << (d.bit[c] % 31); return m; };

/* ---------- letters ---------- */

export const N = 11;
const MID = 60;
const HAND = 7;
const at = (x, y) => y * N + x;
/* 3 and 2 multiply the word, t and d the letter */
function bonusAt(x, y) {
  const [a, b] = [Math.abs(x - 5), Math.abs(y - 5)].sort((p, q) => q - p);
  const k = `${a}${b}`;
  if (k === '55') return '3';
  if (['00', '44', '33', '50'].includes(k)) return '2';
  if (['22', '51'].includes(k)) return 't';
  if (['41', '30', '53'].includes(k)) return 'd';
  return '.';
}
export const BONUS = Array.from({ length: N * N }, (_, i) => bonusAt(i % N, Math.floor(i / N))).join('');

/* The word through a cell in one direction (step 1 or N), as a list of cells. */
function run(board, cell, step) {
  const [x, y] = [cell % N, Math.floor(cell / N)];
  const pos = step === 1 ? x : y;
  let a = 0;
  let b = 0;
  while (pos - a - 1 >= 0 && board[cell - (a + 1) * step] !== '.') a += 1;
  while (pos + b + 1 < N && board[cell + (b + 1) * step] !== '.') b += 1;
  return Array.from({ length: a + b + 1 }, (_, i) => cell + (i - a) * step);
}
/* Checks a move [[cell, letter], …]: { error } or { words, points }. */
export function lay(board, tiles, d) {
  const cells = tiles.map((t) => t[0]).sort((a, b) => a - b);
  if (!cells.length || new Set(cells).size !== cells.length || cells.some((c) => !(c >= 0 && c < N * N) || board[c] !== '.')) return { error: 'BAD_ACTION' };
  const next = board.slice();
  for (const [c, l] of tiles) next[c] = l;
  const rows = new Set(cells.map((c) => Math.floor(c / N)));
  const cols = new Set(cells.map((c) => c % N));
  if (rows.size > 1 && cols.size > 1) return { error: 'ONE_LINE_ONLY' };
  let step = rows.size === 1 ? 1 : N;
  if (cells.length === 1 && run(next, cells[0], 1).length === 1) step = N;
  const main = run(next, cells[0], step);
  if (cells.some((c) => !main.includes(c))) return { error: 'NO_GAPS' };
  const first = board.every((c) => c === '.');
  if (first ? !cells.includes(MID) : false) return { error: 'START_IN_THE_MIDDLE' };
  if (first && cells.length < 2) return { error: 'TOO_SHORT' };
  const others = cells.map((c) => run(next, c, step === 1 ? N : 1)).filter((r) => r.length > 1);
  if (!first && main.length === cells.length && !others.length) return { error: 'MUST_TOUCH' };
  const all = (main.length > 1 ? [main] : []).concat(others);
  let points = 0;
  const words = [];
  for (const r of all) {
    const w = r.map((c) => next[c]).join('');
    if (!d.set.has(w)) return { error: 'NOT_A_WORD', word: w };
    let sum = 0;
    let times = 1;
    for (const c of r) {
      const b = board[c] === '.' ? BONUS[c] : '.';
      sum += d.value[next[c]] * (b === 't' ? 3 : b === 'd' ? 2 : 1);
      if (b === '3') times *= 3;
      if (b === '2') times *= 2;
    }
    points += sum * times;
    words.push(w);
  }
  return { words, points: points + (cells.length === HAND ? 30 : 0), board: next };
}
/* The best moves a bot sees: [{ tiles, points }], best first. */
export function layings(board, rack, d, rng, limit = 700) {
  const first = board.every((c) => c === '.');
  const have = {};
  for (const c of rack) have[c] = (have[c] || 0) + 1;
  const rackMask = maskOf(d, rack);
  const boardMask = maskOf(d, board.filter((c) => c !== '.'));
  const spots = [];
  board.forEach((c, i) => { if (c !== '.') spots.push(i); });
  const words = [];
  const from = randInt(d.list.length, rng);
  for (let k = 0; k < d.list.length && words.length < limit; k += 1) {
    const i = (from + k) % d.list.length;
    const extra = d.mask[i] & ~rackMask;
    if (extra & (extra - 1) || extra & ~boardMask || (first && extra)) continue;
    const w = Array.from(d.list[i]);
    const need = { ...have };
    let miss = '';
    let ok = true;
    for (const c of w) {
      if (need[c] > 0) need[c] -= 1;
      else if (!miss && !first) miss = c;
      else { ok = false; break; }
    }
    if (ok) words.push([w, miss]);
  }
  const out = [];
  for (const [w, miss] of words) {
    if (first) {
      const off = randInt(w.length, rng);
      const tiles = w.map((c, i) => [MID - off + i, c]);
      const r = lay(board, tiles, d);
      if (!r.error) out.push({ tiles, points: r.points });
      continue;
    }
    for (let i = 0; i < w.length; i += 1) {
      if (miss && w[i] !== miss) continue;
      for (const s of spots) {
        if (board[s] !== w[i]) continue;
        for (const step of [1, N]) {
          const pos = step === 1 ? s % N : Math.floor(s / N);
          if (pos - i < 0 || pos - i + w.length > N) continue;
          const tiles = [];
          let ok = true;
          for (let j = 0; j < w.length; j += 1) {
            const c = s + (j - i) * step;
            if (board[c] === '.') tiles.push([c, w[j]]);
            else if (board[c] !== w[j]) { ok = false; break; }
          }
          if (!ok || !tiles.length) continue;
          const left = { ...have };
          if (tiles.some(([, c]) => { left[c] = (left[c] || 0) - 1; return left[c] < 0; })) continue;
          const r = lay(board, tiles, d);
          if (!r.error) out.push({ tiles, points: r.points });
        }
      }
    }
  }
  return out.sort((a, b) => b.points - a.points);
}

export const letters = rules({
  SEATS: 4,
  MIN_SEATS: 2,
  TURN_SEC: 120,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 4, 2);
    const lang = langOf(opts);
    const bag = shuffle(dictionary(lang).bag.flatMap((b) => Array(b.count).fill(b.c)), rng);
    /* shorter games with fewer players */
    bag.length = Math.min(bag.length, 26 + active.length * 13);
    const s = { active, lang, board: '.'.repeat(N * N), racks: perSeat(4, active, () => bag.splice(0, HAND)), bag, pts: perSeat(4, active, () => 0), passes: 0, last: [], turn: anySeat(active, rng), w: null, log: [], seq: 0 };
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    const s = clone(state);
    const rack = s.racks[seat];
    const take = (list) => list.every((c) => { const i = rack.indexOf(c); if (i < 0) return false; rack.splice(i, 1); return true; });
    if (a?.type === 'play' && Array.isArray(a.tiles) && a.tiles.length <= HAND && a.tiles.every((t) => Array.isArray(t) && Number.isInteger(t[0]) && typeof t[1] === 'string')) {
      if (!take(a.tiles.map((t) => t[1]))) return { error: 'BAD_ACTION' };
      const r = lay(Array.from(s.board), a.tiles, dictionary(s.lang));
      if (r.error) return { error: r.error };
      s.board = r.board.join('');
      s.pts[seat] += r.points;
      s.passes = 0;
      s.last = a.tiles.map((t) => t[0]);
      rack.push(...s.bag.splice(0, HAND - rack.length));
      logEvent(s, { type: 'word', seat, words: r.words, p: r.points, cells: s.last });
      if (!rack.length) return { state: finish(s, seat) };
    } else if (a?.type === 'swap' && Array.isArray(a.letters) && a.letters.length > 0 && a.letters.length <= HAND) {
      if (s.bag.length < a.letters.length) return { error: 'BAG_IS_EMPTY' };
      if (!take(a.letters)) return { error: 'BAD_ACTION' };
      rack.push(...s.bag.splice(0, a.letters.length));
      s.bag = shuffle(s.bag.concat(a.letters), rng);
      s.passes += 1;
      logEvent(s, { type: 'swap', seat, count: a.letters.length });
    } else if (a?.type === 'pass') {
      s.passes += 1;
      logEvent(s, { type: 'pass', seat });
    } else return { error: 'BAD_ACTION' };
    s.log = s.log.slice(-16);
    if (s.passes >= s.active.length * 2) return { state: finish(s, -1) };
    s.turn = nextSeat(s.active, seat);
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    const found = layings(Array.from(s.board), s.racks[seat], dictionary(s.lang), rng, 260);
    if (found.length) return { type: 'play', tiles: found[Math.min(found.length - 1, randInt(1 + Math.ceil(found.length * 0.12), rng))].tiles };
    if (s.bag.length >= 4) return { type: 'swap', letters: shuffle(s.racks[seat], rng).slice(0, 4) };
    return { type: 'pass' };
  },
  view(state, seat) {
    const s = clone(state);
    s.held = state.racks.map((r) => (r ? r.length : null));
    s.racks = state.racks.map((r, i) => (i === seat || state.w ? r : null));
    s.bag = state.bag.length;
    s.bonus = BONUS;
    s.value = dictionary(s.lang).value;
    return s;
  },
});
function finish(s, out) {
  const d = dictionary(s.lang);
  const left = perSeat(4, s.active, (i) => s.racks[i].reduce((a, c) => a + d.value[c], 0));
  for (const i of s.active) s.pts[i] = Math.max(0, s.pts[i] - left[i]);
  if (out >= 0) s.pts[out] += left.reduce((a, b) => a + (b || 0), 0);
  logEvent(s, { type: 'end', left, seat: out });
  s.w = leaders(s.pts, s.active);
  s.turn = -1;
  return s;
}

/* ---------- word hunt ---------- */

export const G = 4;
const ROUNDS = 2;
export const worth = (n) => [0, 0, 0, 1, 2, 4, 6, 9, 12][Math.min(8, n)];
const near = Array.from({ length: G * G }, (_, i) => {
  const out = [];
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
    const [x, y] = [(i % G) + dx, Math.floor(i / G) + dy];
    if ((dx || dy) && x >= 0 && y >= 0 && x < G && y < G) out.push(y * G + x);
  }
  return out;
});
/* A path of cells that spells the word, or null. */
export function trace(grid, word) {
  const w = Array.from(word);
  const go = (path) => {
    if (path.length === w.length) return path;
    for (const c of path.length ? near[path[path.length - 1]] : grid.map((_, i) => i)) {
      if (grid[c] !== w[path.length] || path.includes(c)) continue;
      const r = go(path.concat([c]));
      if (r) return r;
    }
    return null;
  };
  return go([]);
}
export function wordsIn(grid, lang) {
  const d = dictionary(lang);
  const m = maskOf(d, grid);
  const out = [];
  d.list.forEach((w, i) => { if (!(d.mask[i] & ~m) && Array.from(w).length >= 3 && trace(grid, w)) out.push(w); });
  return out;
}
/* Sixteen letters with a long word hidden in them; the best of a few tries. */
function newGrid(lang, rng) {
  const d = dictionary(lang);
  const pool = d.bag.filter((b) => b.value < 8).flatMap((b) => Array(b.count).fill(b.c));
  let best = null;
  for (let k = 0; k < 7; k += 1) {
    let word = '';
    for (let i = 0; i < 60 && !(Array.from(word).length >= 6); i += 1) word = d.list[randInt(Math.min(6000, d.list.length), rng)];
    const grid = Array(G * G).fill('');
    let path = [];
    for (let i = 0; i < 40 && path.length < Array.from(word).length; i += 1) {
      path = [randInt(G * G, rng)];
      while (path.length < Array.from(word).length) {
        const free = near[path[path.length - 1]].filter((c) => !path.includes(c));
        if (!free.length) break;
        path.push(free[randInt(free.length, rng)]);
      }
    }
    Array.from(word).forEach((c, i) => { if (path[i] !== undefined) grid[path[i]] = c; });
    for (let i = 0; i < grid.length; i += 1) if (!grid[i]) grid[i] = pool[randInt(pool.length, rng)];
    const n = wordsIn(grid, lang).length;
    if (!best || n > best.n) best = { grid, n };
    if (n >= 60) break;
  }
  return best;
}

export const wordhunt = rules({
  SEATS: 6,
  MIN_SEATS: 2,
  TURN_SEC: 80,
  LOOSE: true,
  ROUNDS,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 6, 2);
    const s = { active, lang: langOf(opts), round: 1, phase: 'hunt', pts: perSeat(6, active, () => 0), w: null, turn: -1, log: [], seq: 0 };
    start(s, rng);
    return s;
  },
  clock: (s) => `${s.round}${s.phase}`,
  turnSec: (s) => (s.phase === 'hunt' ? 80 : 20),
  waiting: (s) => (s.w ? [] : s.active.filter((i) => !s.done[i])),
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (state.done[seat]) return { error: 'ALREADY_CHOSEN' };
    const s = clone(state);
    if (a?.type === 'done') s.done[seat] = 1;
    else if (s.phase === 'hunt' && a?.type === 'word' && Array.isArray(a.path) && a.path.length <= 16) {
      const p = a.path;
      if (!p.every((c, i) => s.grid[c] !== undefined && p.indexOf(c) === i && (!i || near[p[i - 1]].includes(c)))) return { error: 'BAD_ACTION' };
      if (p.length < 3) return { error: 'TOO_SHORT' };
      const w = p.map((c) => s.grid[c]).join('');
      if (s.found[seat].includes(w)) return { error: 'FOUND_ALREADY' };
      if (!dictionary(s.lang).set.has(w)) return { error: 'NOT_A_WORD' };
      s.found[seat].push(w);
    } else if (s.phase === 'hunt' && a?.type === 'batch' && Array.isArray(a.words) && a.words.length <= 60) {
      if (!a.words.every((w, i) => typeof w === 'string' && a.words.indexOf(w) === i && Array.from(w).length >= 3 && dictionary(s.lang).set.has(w) && trace(s.grid, w))) return { error: 'BAD_ACTION' };
      s.found[seat] = a.words.slice();
      s.done[seat] = 1;
    } else return { error: 'BAD_ACTION' };
    if (!wordhunt.waiting(s).length) advance(s, rng);
    return { state: s };
  },
  expire(state, rng = Math.random) {
    if (state.w) return null;
    const s = clone(state);
    advance(s, rng);
    return s;
  },
  auto(s, seat, rng = Math.random) {
    if (s.phase !== 'hunt') return { type: 'done' };
    const all = wordsIn(s.grid, s.lang).slice(0, 90); /* the most usual ones first */
    const skill = 0.16 + rng() * 0.16;
    return { type: 'batch', words: all.filter((w) => rng() < skill * (Array.from(w).length > 5 ? 0.5 : 1)).slice(0, 24) };
  },
  view(state, seat) {
    const s = clone(state);
    if (s.phase === 'hunt') s.found = state.found.map((f, i) => (i === seat || !f ? f : []));
    return s;
  },
});
function start(s, rng) {
  const g = newGrid(s.lang, rng);
  Object.assign(s, { phase: 'hunt', grid: g.grid, total: g.n, found: perSeat(6, s.active, () => []), done: perSeat(6, s.active, () => 0) });
  logEvent(s, { type: 'hunt', round: s.round });
}
function advance(s, rng) {
  if (s.phase === 'hunt') {
    const count = {};
    for (const i of s.active) for (const w of s.found[i]) count[w] = (count[w] || 0) + 1;
    const add = perSeat(6, s.active, (i) => s.found[i].reduce((a, w) => a + worth(Array.from(w).length) * (count[w] === 1 ? 2 : 1), 0));
    for (const i of s.active) s.pts[i] += add[i];
    const missed = wordsIn(s.grid, s.lang).filter((w) => !count[w]).sort((a, b) => b.length - a.length).slice(0, 5);
    logEvent(s, { type: 'score', round: s.round, add });
    s.log = s.log.slice(-6);
    if (s.round >= ROUNDS) {
      s.w = leaders(s.pts, s.active);
      s.phase = 'end';
      s.missed = missed;
      return;
    }
    Object.assign(s, { phase: 'show', missed, done: perSeat(6, s.active, () => 0) });
    return;
  }
  s.round += 1;
  start(s, rng);
}
