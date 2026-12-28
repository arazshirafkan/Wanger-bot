/*
 * Two games of territory. Pure.
 *
 * Go (2, nine by nine): surround. Black starts, white gets 6.5 points; stones without liberties are taken; no
 *   suicide, and a position may not come back at once (ko). After two passes the board is counted: stones,
 *   and empty points that only one colour reaches. Stones that can't live are found by playing the position to
 *   the end many times.
 * Corners (2 to 4): each has 21 pieces of one to five squares. The first goes to your own corner; every next
 *   piece must touch one of yours at a corner and may never touch one along an edge. Who can't go on, stops.
 *   Every square laid is a point, all pieces laid 15 more. 14 squares wide for two, 20 for more.
 */
import { leaders, nextSeat, perSeat, rules, seatsOf } from './cards.js';
import { clone, logEvent, randInt, shuffle } from './util.js';

/* ---------- go ---------- */

export const W = 9;
const CELLS = W * W;
const NEAR = Array.from({ length: CELLS }, (_, i) => {
  const x = i % W;
  const y = Math.floor(i / W);
  return [x > 0 && i - 1, x < W - 1 && i + 1, y > 0 && i - W, y < W - 1 && i + W].filter((c) => c !== false);
});
const KOMI = 6.5;

/* The group of a stone and whether it has a liberty (stops at the first one when `quick`). */
function group(b, at, quick) {
  const c = b[at];
  const seen = [at];
  const libs = new Set();
  for (let k = 0; k < seen.length; k += 1) {
    for (const n of NEAR[seen[k]]) {
      if (b[n] === -1) { libs.add(n); if (quick) return { libs }; } else if (b[n] === c && !seen.includes(n)) seen.push(n);
    }
  }
  return { stones: seen, libs };
}
/* Puts a stone on the board (an array of -1, 0, 1): how many it takes, or -1 when it isn't allowed. */
function put(b, at, c) {
  b[at] = c;
  let taken = 0;
  let last = -1;
  for (const n of NEAR[at]) {
    if (b[n] !== 1 - c) continue;
    const g = group(b, n, true);
    if (g.libs.size) continue;
    for (const s of group(b, n).stones) { b[s] = -1; taken += 1; last = s; }
  }
  if (!taken && !group(b, at, true).libs.size) { b[at] = -1; return { taken: -1, last }; }
  return { taken, last };
}
const parse = (s) => Array.from(s, (c) => (c === '.' ? -1 : Number(c)));
const text = (b) => b.map((c) => (c < 0 ? '.' : c)).join('');
/* An eye of one's own: never fill it. */
const eye = (b, at, c) => NEAR[at].every((n) => b[n] === c) && [-W - 1, -W + 1, W - 1, W + 1].filter((d) => { const x = (at % W) + (Math.abs(d) === W + 1 ? Math.sign(d) : -Math.sign(d)); return x >= 0 && x < W && b[at + d] === 1 - c; }).length < 2;

/* Who owns each point when only one colour reaches it: [black, white] points; owner per point. */
export function area(b) {
  const owner = b.slice();
  const seen = new Set();
  for (let i = 0; i < CELLS; i += 1) {
    if (b[i] !== -1 || seen.has(i)) continue;
    const region = [i];
    const touch = new Set();
    seen.add(i);
    for (let k = 0; k < region.length; k += 1) for (const n of NEAR[region[k]]) {
      if (b[n] === -1) { if (!seen.has(n)) { seen.add(n); region.push(n); } } else touch.add(b[n]);
    }
    const o = touch.size === 1 ? [...touch][0] : -1;
    for (const c of region) owner[c] = o;
  }
  return owner;
}
/* Plays at random to the end. */
function playout(b, c, rng) {
  let passes = 0;
  let ko = -1;
  for (let k = 0; k < 130 && passes < 2; k += 1) {
    const from = randInt(CELLS, rng);
    let moved = false;
    for (let j = 0; j < CELLS; j += 1) {
      const at = (from + j * 7) % CELLS;
      if (b[at] !== -1 || at === ko || eye(b, at, c)) continue;
      const r = put(b, at, c);
      if (r.taken < 0) continue;
      ko = r.taken === 1 ? r.last : -1;
      moved = true;
      break;
    }
    passes = moved ? 0 : passes + 1;
    c = 1 - c;
  }
  return area(b);
}
/* Takes away the stones that nearly always die when the position is played out. */
export function settle(b, rng, n = 50) {
  const own = Array(CELLS).fill(0);
  for (let k = 0; k < n; k += 1) playout(b.slice(), k % 2, rng).forEach((o, i) => { own[i] += o === b[i] ? 1 : 0; });
  const dead = [];
  const seen = new Set();
  for (let i = 0; i < CELLS; i += 1) {
    if (b[i] < 0 || seen.has(i)) continue;
    const { stones } = group(b, i);
    stones.forEach((s) => seen.add(s));
    if (stones.reduce((a, s) => a + own[s], 0) / stones.length < n * 0.3) dead.push(...stones);
  }
  return dead;
}

export const go = rules({
  SEATS: 2,
  TURN_SEC: 60,
  create(_opts, rng = Math.random) {
    const s = { active: [0, 1], black: randInt(2, rng), board: '.'.repeat(CELLS), prev: '', taken: [0, 0], passes: 0, moves: 0, last: -1, w: null, log: [], seq: 0 };
    s.turn = s.black;
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    const s = clone(state);
    if (a?.type === 'put' && Number.isInteger(a.at) && a.at >= 0 && a.at < CELLS) {
      const b = parse(s.board);
      if (b[a.at] !== -1) return { error: 'OCCUPIED' };
      const r = put(b, a.at, seat);
      if (r.taken < 0) return { error: 'NO_LIBERTIES' };
      if (text(b) === s.prev) return { error: 'KO' };
      s.prev = s.board;
      s.board = text(b);
      s.taken[seat] += r.taken;
      s.passes = 0;
      s.last = a.at;
      logEvent(s, { type: 'put', seat, at: a.at, taken: r.taken });
    } else if (a?.type === 'pass') {
      s.passes += 1;
      s.last = -1;
      s.prev = '';
      logEvent(s, { type: 'pass', seat });
    } else return { error: 'BAD_ACTION' };
    s.log = s.log.slice(-10);
    s.moves += 1;
    s.turn = 1 - seat;
    if (s.passes >= 2 || s.moves >= 200) {
      const b = parse(s.board);
      s.dead = settle(b, rng);
      for (const i of s.dead) b[i] = -1;
      const own = area(b);
      s.owner = text(own);
      s.pts = [0, 1].map((c) => own.filter((o) => o === c).length + (c === s.black ? 0 : KOMI));
      s.w = leaders(s.pts, s.active);
      s.turn = -1;
      logEvent(s, { type: 'end' });
    }
    return { state: s };
  },
  /* Tries the most promising points with random games. */
  auto(s, seat, rng = Math.random) {
    const b = parse(s.board);
    const list = [];
    const libs = {};
    const libsOf = (i) => (libs[i] === undefined ? (libs[i] = group(b, i).libs.size) : libs[i]);
    for (let at = 0; at < CELLS; at += 1) {
      if (b[at] !== -1 || eye(b, at, seat)) continue;
      const c = b.slice();
      const r = put(c, at, seat);
      if (r.taken < 0 || text(c) === s.prev) continue;
      const x = at % W;
      const y = Math.floor(at / W);
      const edge = Math.min(x, y, W - 1 - x, W - 1 - y);
      let v = rng() * 2 + [-2, 0.4, 2, 1.4, 1][edge] + r.taken * 4;
      for (const n of NEAR[at]) {
        if (b[n] === 1 - seat) v += libsOf(n) === 2 ? 3 : 1;
        if (b[n] === seat) v += libsOf(n) === 1 ? 6 : 0.4;
      }
      if (group(c, at).libs.size === 1) v -= 5;
      if (s.last >= 0 && Math.abs((s.last % W) - x) + Math.abs(Math.floor(s.last / W) - y) <= 2) v += 1.6;
      list.push({ at, v, c });
    }
    list.sort((p, q) => q.v - p.v);
    const score = (own) => own.reduce((a, o) => a + (o === seat ? 1 : o === 1 - seat ? -1 : 0), 0) + (seat === s.black ? -KOMI : KOMI);
    let best = null;
    for (const m of list.slice(0, 12)) {
      let sum = 0;
      for (let k = 0; k < 14; k += 1) { const d = score(playout(m.c.slice(), 1 - seat, rng)); sum += Math.sign(d) * 14 + d * 0.4; }
      const v = sum / 14 + m.v * 0.35;
      if (!best || v > best.v) best = { at: m.at, v };
    }
    if (!best) return { type: 'pass' };
    /* passing when nothing more can be won: the other has passed and the count is good, or only own ground is left */
    if (s.moves > 24) {
      const own = Array(CELLS).fill(0);
      for (let k = 0; k < 24; k += 1) playout(b.slice(), seat, rng).forEach((o, i) => { own[i] += o === seat ? 1 : o === 1 - seat ? -1 : 0; });
      const lead = own.reduce((a, o) => a + (o > 14 ? 1 : o < -14 ? -1 : 0), 0) + (seat === s.black ? -KOMI : KOMI);
      const open = own.filter((o, i) => b[i] === -1 && Math.abs(o) < 17).length;
      if (!open || (s.passes && lead > 2) || s.moves > 130) return { type: 'pass' };
      if (Math.abs(own[best.at]) >= 22) {
        const other = list.find((m) => Math.abs(own[m.at]) < 18);
        if (!other) return { type: 'pass' };
        return { type: 'put', at: other.at };
      }
    }
    return { type: 'put', at: best.at };
  },
  view: (s) => clone(s),
});

/* ---------- corners ---------- */

/* The 21 pieces, as rows of squares. */
export const PIECES = ['#', '##', '###', '#./##', '####', '##/##', '#../###', '.#./###', '.##/##.', '#####', '#.../####', '##./###', '.##/##./.#.', '..##/###.', '#.#/###', '#../###/#..', '#../#../###', '##./.##/..#', '.#./###/.#.', '.#../####', '##./.#./.##'].map((p) => p.split('/').flatMap((r, y) => Array.from(r).flatMap((c, x) => (c === '#' ? [[x, y]] : []))));
/* A piece turned `o` times (0 to 7: four turns, and four more of its mirror image), moved to the corner. */
export function shape(p, o) {
  const c = PIECES[p].map(([x, y]) => { let q = o >= 4 ? [-x, y] : [x, y]; for (let k = 0; k < o % 4; k += 1) q = [-q[1], q[0]]; return q; });
  const [mx, my] = [Math.min(...c.map((q) => q[0])), Math.min(...c.map((q) => q[1]))];
  return c.map(([x, y]) => [x - mx, y - my]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}
const TURNS = PIECES.map((_, p) => {
  const seen = new Set();
  return [0, 1, 2, 3, 4, 5, 6, 7].filter((o) => { const k = JSON.stringify(shape(p, o)); if (seen.has(k)) return false; seen.add(k); return true; });
});
export const sizeFor = (players) => (players === 2 ? 14 : 20);
/* where each player starts */
export const startOf = (s, seat) => {
  const i = s.active.indexOf(seat);
  const e = s.size - 1;
  return s.active.length === 2 ? [[4, 4], [9, 9]][i] : [[0, 0], [e, 0], [e, e], [0, e]][i];
};
const cell = (s, x, y) => (x < 0 || y < 0 || x >= s.size || y >= s.size ? '' : s.board[y * s.size + x]);
/* '' when the piece may go there, else why not */
export function fits(s, seat, p, o, x, y) {
  const me = String(seat);
  const squares = shape(p, o).map(([a, b]) => [a + x, b + y]);
  let corner = false;
  const [sx, sy] = startOf(s, seat);
  const first = s.hands[seat].length === PIECES.length;
  for (const [a, b] of squares) {
    if (cell(s, a, b) !== '.') return 'NO_ROOM_THERE';
    if (cell(s, a - 1, b) === me || cell(s, a + 1, b) === me || cell(s, a, b - 1) === me || cell(s, a, b + 1) === me) return 'EDGES_TOUCH';
    if (first ? a === sx && b === sy : cell(s, a - 1, b - 1) === me || cell(s, a + 1, b - 1) === me || cell(s, a - 1, b + 1) === me || cell(s, a + 1, b + 1) === me) corner = true;
  }
  return corner ? '' : first ? 'START_ON_THE_MARK' : 'TOUCH_A_CORNER';
}
/* The squares where a corner may be used: empty, touching a corner of the player's but no edge. */
export function anchors(s, seat) {
  if (s.hands[seat].length === PIECES.length) return [startOf(s, seat)];
  const me = String(seat);
  const out = [];
  for (let y = 0; y < s.size; y += 1) for (let x = 0; x < s.size; x += 1) {
    if (cell(s, x, y) !== '.' || cell(s, x - 1, y) === me || cell(s, x + 1, y) === me || cell(s, x, y - 1) === me || cell(s, x, y + 1) === me) continue;
    if (cell(s, x - 1, y - 1) === me || cell(s, x + 1, y - 1) === me || cell(s, x - 1, y + 1) === me || cell(s, x + 1, y + 1) === me) out.push([x, y]);
  }
  return out;
}
/* Ways to go on: every one, or the first `max`. */
export function placings(s, seat, max = 1e9, order = null) {
  const at = anchors(s, seat);
  const out = [];
  for (const p of order || s.hands[seat].slice().sort((a, b) => b - a)) {
    for (const o of TURNS[p]) {
      const sh = shape(p, o);
      for (const [ax, ay] of at) for (const [dx, dy] of sh) {
        if (fits(s, seat, p, o, ax - dx, ay - dy) === '') out.push({ p, o, x: ax - dx, y: ay - dy });
        if (out.length >= max) return out;
      }
    }
  }
  return out;
}

export const polys = rules({
  SEATS: 4,
  MIN_SEATS: 2,
  TURN_SEC: 75,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 4, 2);
    const size = sizeFor(active.length);
    const s = { active, size, board: '.'.repeat(size * size), hands: perSeat(4, active, () => PIECES.map((_, i) => i)), out: perSeat(4, active, () => 0), pts: perSeat(4, active, () => 0), last: [], turn: active[randInt(active.length, rng)], w: null, log: [], seq: 0 };
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  act(state, seat, a) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    if (!a || a.type !== 'lay' || !state.hands[seat].includes(a.p) || !(a.o >= 0 && a.o < 8) || !Number.isInteger(a.o) || !Number.isInteger(a.x) || !Number.isInteger(a.y)) return { error: 'BAD_ACTION' };
    const why = fits(state, seat, a.p, a.o, a.x, a.y);
    if (why) return { error: why };
    const s = clone(state);
    const b = Array.from(s.board);
    s.last = shape(a.p, a.o).map(([x, y]) => (y + a.y) * s.size + x + a.x);
    for (const c of s.last) b[c] = String(seat);
    s.board = b.join('');
    s.hands[seat] = s.hands[seat].filter((p) => p !== a.p);
    s.pts[seat] += s.last.length + (s.hands[seat].length ? 0 : 15);
    logEvent(s, { type: 'lay', seat, p: a.p, cells: s.last });
    s.log = s.log.slice(-10);
    /* the next one who can still lay something */
    s.turn = -1;
    for (let k = 1; k <= s.active.length; k += 1) {
      const x = nextSeat(s.active, seat, k);
      if (s.out[x]) continue;
      if (s.hands[x].length && placings(s, x, 1).length) { s.turn = x; break; }
      s.out[x] = 1;
      logEvent(s, { type: 'out', seat: x });
    }
    if (s.turn < 0) s.w = leaders(s.pts, s.active);
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    /* big pieces first; the way that opens the most corners and goes towards the middle */
    const hand = shuffle(s.hands[seat], rng).sort((a, b) => PIECES[b].length - PIECES[a].length);
    const ways = placings(s, seat, 160, hand);
    const mid = (s.size - 1) / 2;
    let best = null;
    for (const m of shuffle(ways, rng).slice(0, 26)) {
      const b = Array.from(s.board);
      const cells = shape(m.p, m.o).map(([x, y]) => [x + m.x, y + m.y]);
      for (const [x, y] of cells) b[y * s.size + x] = String(seat);
      const t = { ...s, board: b.join(''), hands: s.hands.map((h, i) => (i === seat ? h.filter((p) => p !== m.p) : h)) };
      const far = Math.min(...cells.map(([x, y]) => Math.abs(x - mid) + Math.abs(y - mid)));
      const v = PIECES[m.p].length * 3 + anchors(t, seat).length * 0.8 - far * 0.35 + rng();
      if (!best || v > best.v) best = { ...m, v };
    }
    return { type: 'lay', p: best.p, o: best.o, x: best.x, y: best.y };
  },
  view: (s) => clone(s),
});
