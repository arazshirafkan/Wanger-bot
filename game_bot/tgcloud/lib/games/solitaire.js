/*
 * Five solo games that, like Fusion, run in the Mini App from a seed the server handed out; the server then
 * replays the moves (replay()) and counts only the score it gets itself.
 * Each game: start(seed) → g { score, over, … }; play(g, move) → what happened (for the screen), or null if the
 * move isn't allowed. `g` is changed in place. Only whole numbers, so that every browser counts the same.
 *
 * tiles    Three alike: take open tiles from a pile into a tray for seven; three alike vanish. Endless levels.
 * bubble   Shoot bubbles; three or more of a colour burst and what hangs on them falls. Misses bring new rows.
 * burst    Tap two or more touching blocks of a colour; six or more leave a bomb. Reach the goal of each level.
 * hop      The ball jumps by itself; steer it from ledge to ledge. Moves are [ticks, where to] pairs.
 * dungeon  Nine cards: step onto a neighbour and meet what is there. A sword takes the blows before you do.
 */
import { randInt, seeded, shuffle } from './util.js';

const whole = (x) => Number.isInteger(x);

/* ---------- three alike ---------- */

export const TRAY = 7;
const FACES = 18;
function layOut(g) {
  const l = g.level;
  const kinds = Math.min(5 + l, FACES);
  const triples = Math.min(7 + l * 2, 30);
  const faces = shuffle(Array.from({ length: FACES }, (_, i) => i), g.rng).slice(0, kinds);
  const deck = shuffle(Array.from({ length: triples }, (_, i) => faces[i % kinds]).flatMap((f) => [f, f, f]), g.rng);
  /* layers in the middle of a 7 × 8 grid, every other one moved by half a tile; the field grows with the level */
  const wide = Math.min(7, 4 + Math.floor(triples / 6));
  const high = Math.min(8, wide + 1);
  const [ox, oy] = [7 - wide, 8 - high];
  g.tiles = [];
  for (let z = 0; deck.length; z += 1) {
    const half = z % 2;
    const spots = [];
    for (let y = 0; y < high - half; y += 1) for (let x = 0; x < wide - half; x += 1) spots.push([ox + x * 2 + half, oy + y * 2 + half]);
    const many = Math.min(deck.length, Math.max(5, Math.floor(spots.length * (0.62 - z * 0.06))));
    for (const [x, y] of shuffle(spots, g.rng).slice(0, many)) g.tiles.push({ x, y, z, f: deck.pop(), on: 1 });
  }
  g.tray = [];
  g.last = [];
}
export const covered = (g, i) => { const t = g.tiles[i]; return g.tiles.some((o) => o.on && o.z > t.z && Math.abs(o.x - t.x) < 2 && Math.abs(o.y - t.y) < 2); };
const tiles = {
  start(seed) {
    const g = { rng: seeded(seed), score: 0, over: false, level: 1, back: 3, mix: 2 };
    layOut(g);
    return g;
  },
  play(g, m) {
    if (m === -1) {
      if (!g.back || !g.last.length) return null;
      const i = g.last.pop();
      g.back -= 1;
      g.tray.splice(g.tray.lastIndexOf(g.tiles[i].f), 1);
      g.tiles[i].on = 1;
      return { type: 'back', i };
    }
    if (m === -2) {
      if (!g.mix) return null;
      g.mix -= 1;
      const on = g.tiles.filter((t) => t.on);
      const f = shuffle(on.map((t) => t.f), g.rng);
      on.forEach((t, k) => { t.f = f[k]; });
      return { type: 'mix' };
    }
    const t = whole(m) ? g.tiles[m] : null;
    if (!t || !t.on || covered(g, m)) return null;
    t.on = 0;
    const at = g.tray.lastIndexOf(t.f);
    g.tray.splice(at < 0 ? g.tray.length : at + 1, 0, t.f);
    g.last.push(m);
    const e = { type: 'take', i: m, f: t.f, gone: false, level: false };
    if (g.tray.filter((f) => f === t.f).length === 3) {
      g.tray = g.tray.filter((f) => f !== t.f);
      g.last = g.last.filter((i) => g.tiles[i].f !== t.f);
      g.score += 30;
      e.gone = true;
    }
    if (!g.tiles.some((x) => x.on)) {
      g.score += 100 * g.level;
      g.level += 1;
      g.back = Math.min(5, g.back + 1);
      g.mix = Math.min(3, g.mix + 1);
      layOut(g);
      e.level = true;
    } else if (g.tray.length >= TRAY) g.over = true;
    return e;
  },
};

/* ---------- bubbles ---------- */

export const B = { COLS: 10, ROWS: 13, R: 1000, STEP: 1732, W: 20000, X: 10000, Y: 1000 + 1732 * 13 };
const oddRow = (g, r) => (r + g.shift) % 2;
export const spotOf = (g, r, c) => [(2 * c + oddRow(g, r) + 1) * B.R, r * B.STEP + B.R];
const inRow = (g, r, c) => r >= 0 && r < B.ROWS && c >= 0 && c < B.COLS - oddRow(g, r);
const around = (g, r, c) => { const o = oddRow(g, r); return [[r, c - 1], [r, c + 1], [r - 1, c - 1 + o], [r - 1, c + o], [r + 1, c - 1 + o], [r + 1, c + o]].filter(([y, x]) => inRow(g, y, x)); };
const hues = (g) => Math.min(7, 4 + Math.floor(g.rows / 8));
function bubbleRow(g) {
  g.shift = 1 - g.shift;
  const r = [];
  /* neighbours are often alike, so that there is something to hit */
  for (let c = 0; c < B.COLS - g.shift; c += 1) r.push(c && g.rng() < 0.42 ? r[c - 1] : 1 + randInt(hues(g), g.rng));
  while (r.length < B.COLS) r.push(0);
  g.board.unshift(r);
  g.board.length = B.ROWS;
  g.rows += 1;
}
const nextHue = (g) => { const l = [...new Set(g.board.flat().filter(Boolean))].sort(); return l.length ? l[randInt(l.length, g.rng)] : 1 + randInt(4, g.rng); };
/* The way of a shot: { path: the points where it turns, r, c: where it stays }. `a`: half degrees, 20 to 340. */
export function flight(g, a) {
  const rad = (a * Math.PI) / 360;
  let sx = Math.round(Math.cos(rad) * 250);
  const sy = Math.round(Math.sin(rad) * 250);
  let [x, y] = [B.X, B.Y];
  const path = [[x, y]];
  const taken = [];
  for (let r = 0; r < B.ROWS; r += 1) for (let c = 0; c < B.COLS; c += 1) if (g.board[r][c]) taken.push(spotOf(g, r, c));
  for (let k = 0; k < 2000; k += 1) {
    x += sx;
    y -= sy;
    if (x < B.R || x > B.W - B.R) { x = x < B.R ? 2 * B.R - x : 2 * (B.W - B.R) - x; sx = -sx; path.push([x, y]); }
    if (y <= B.R || taken.some(([u, v]) => (u - x) ** 2 + (v - y) ** 2 < 3100000)) break;
  }
  let best = null;
  for (let r = 0; r < B.ROWS; r += 1) {
    for (let c = 0; c < B.COLS - oddRow(g, r); c += 1) {
      if (g.board[r][c] || (r && !around(g, r, c).some(([p, q]) => g.board[p][q]))) continue;
      const [u, v] = spotOf(g, r, c);
      const d = (u - x) ** 2 + (v - y) ** 2;
      if (!best || d < best.d) best = { d, r, c };
    }
  }
  if (!best) return null;
  path.push(spotOf(g, best.r, best.c));
  return { path, r: best.r, c: best.c };
}
const bubble = {
  start(seed) {
    const g = { rng: seeded(seed), score: 0, over: false, shift: 0, rows: 0, board: Array.from({ length: B.ROWS }, () => Array(B.COLS).fill(0)), miss: 0 };
    for (let i = 0; i < 6; i += 1) bubbleRow(g);
    g.now = nextHue(g);
    g.next = nextHue(g);
    return g;
  },
  play(g, m) {
    if (m === -1) { [g.now, g.next] = [g.next, g.now]; return { type: 'swap' }; }
    if (!whole(m) || m < 20 || m > 340) return null;
    const f = flight(g, m);
    if (!f) return null;
    const v = g.now;
    g.board[f.r][f.c] = v;
    const group = (from, ok) => { const seen = new Set(from.map(([r, c]) => r * 20 + c)); const todo = from.slice(); while (todo.length) { const [r, c] = todo.pop(); for (const [p, q] of around(g, r, c)) if (!seen.has(p * 20 + q) && ok(g.board[p][q])) { seen.add(p * 20 + q); todo.push([p, q]); } } return seen; };
    const e = { type: 'shot', path: f.path, at: [f.r, f.c], v, pop: [], fall: [], rows: 0 };
    const same = group([[f.r, f.c]], (x) => x === v);
    if (same.size >= 3) {
      e.pop = [...same].map((k) => [Math.floor(k / 20), k % 20]);
      for (const [r, c] of e.pop) g.board[r][c] = 0;
      const held = group(g.board[0].map((x, c) => (x ? [0, c] : null)).filter(Boolean), Boolean);
      for (let r = 0; r < B.ROWS; r += 1) for (let c = 0; c < B.COLS; c += 1) if (g.board[r][c] && !held.has(r * 20 + c)) { e.fall.push([r, c, g.board[r][c]]); g.board[r][c] = 0; }
      g.score += e.pop.length * 10 + e.fall.length * 20;
      g.miss = 0;
    } else {
      g.miss += 1;
      if (g.miss >= allowed(g)) { g.miss = 0; bubbleRow(g); e.rows = 1; }
    }
    /* never less than five rows to shoot at */
    while (g.board.filter((r) => r.some(Boolean)).length < 5) { bubbleRow(g); e.rows += 1; }
    if (g.board[B.ROWS - 1].some(Boolean)) g.over = true;
    g.now = g.next;
    g.next = nextHue(g);
    if (!g.board.flat().includes(g.now)) g.now = nextHue(g);
    return e;
  },
};
/* misses until a new row comes */
export const allowed = (g) => Math.max(1, 5 - Math.floor(g.rows / 10));

/* ---------- burst ---------- */

export const U = { W: 8, H: 10, BOMB: 9 };
const beside = (i) => [i % U.W ? i - 1 : -1, i % U.W < U.W - 1 ? i + 1 : -1, i - U.W, i + U.W].filter((j) => j >= 0 && j < U.W * U.H);
export function cluster(g, i) {
  const v = g.board[i];
  if (!v) return [];
  if (v === U.BOMB) { const [x, y] = [i % U.W, Math.floor(i / U.W)]; return g.board.map((_, j) => j).filter((j) => g.board[j] && Math.abs((j % U.W) - x) <= 1 && Math.abs(Math.floor(j / U.W) - y) <= 1); }
  const seen = new Set([i]);
  const todo = [i];
  while (todo.length) for (const j of beside(todo.pop())) if (!seen.has(j) && g.board[j] === v) { seen.add(j); todo.push(j); }
  return seen.size > 1 ? [...seen] : [];
}
const fill = (g) => { const k = Math.min(6, 3 + Math.floor((g.level + 1) / 2)); g.board = Array.from({ length: U.W * U.H }, () => 1 + randInt(k, g.rng)); g.goal += 700 + 60 * g.level; };
const burst = {
  start(seed) {
    const g = { rng: seeded(seed), score: 0, over: false, level: 1, goal: 0 };
    fill(g);
    return g;
  },
  play(g, m) {
    const gone = whole(m) && m >= 0 && m < U.W * U.H ? cluster(g, m) : [];
    if (!gone.length) return null;
    const was = g.board[m];
    const e = { type: 'pop', cells: gone, v: was, gain: was === U.BOMB ? gone.length * 15 : gone.length * (gone.length - 1) * 5, bomb: was !== U.BOMB && gone.length >= 6, from: null, level: false, left: 0 };
    g.score += e.gain;
    for (const j of gone) g.board[j] = 0;
    if (e.bomb) g.board[m] = U.BOMB;
    /* down, then empty columns close; `from[j]`: where the block that is now at j came from */
    const cols = [];
    for (let x = 0; x < U.W; x += 1) {
      const col = [];
      for (let y = U.H - 1; y >= 0; y -= 1) if (g.board[y * U.W + x]) col.push(y * U.W + x);
      if (col.length) cols.push(col);
    }
    const [board, from] = [Array(U.W * U.H).fill(0), Array(U.W * U.H).fill(-1)];
    cols.forEach((col, x) => col.forEach((j, k) => { const to = (U.H - 1 - k) * U.W + x; board[to] = g.board[j]; from[to] = j; }));
    g.board = board;
    e.from = from;
    if (!g.board.some((v, i) => v && cluster(g, i).length)) {
      e.left = g.board.filter(Boolean).length;
      e.extra = Math.max(0, 300 - e.left * 25);
      g.score += e.extra;
      if (g.score >= g.goal) { g.level += 1; fill(g); e.level = true; } else g.over = true;
    }
    return e;
  },
};

/* ---------- hop ---------- */

/* tenths of a unit; the field is 1000 units wide */
const LONGEST = 60 * 60 * 20; /* ticks: twenty minutes */
export const H = { W: 10000, BALL: 380, UP: 225, SPRING: 340, FALL: 7, SPEED: 260, VIEW: 15500, STEPS: 200 };
function ledges(g) {
  while (g.top < g.y + H.VIEW + 3000) {
    const i = g.made;
    const far = Math.min(3000, 1500 + i * 14);
    g.top += Math.floor(far * (0.72 + g.rng() * 0.28));
    const w = Math.max(1250, 2500 - i * 11);
    const r = g.rng();
    const kind = i < 5 ? 0 : r < Math.min(0.34, 0.1 + i * 0.004) ? 1 : r < Math.min(0.6, 0.2 + i * 0.005) ? 2 : 0;
    const x = w / 2 + g.rng() * (H.W - w);
    g.ledges.push({ i, x: Math.floor(x), y: g.top, w: Math.floor(w), kind, go: 25 + Math.min(45, Math.floor(i / 3)), at: randInt(400, g.rng), spring: kind === 0 && i > 6 && g.rng() < 0.09 ? 1 : 0, star: g.rng() < 0.3 ? 1 : 0 });
    g.made += 1;
  }
}
/* Where a ledge is at a tick: kind 1 goes to and fro. */
export function ledgeX(l, tick) {
  if (l.kind !== 1) return l.x;
  const span = H.W - l.w;
  const p = (l.x - l.w / 2 + (tick + l.at) * l.go) % (2 * span);
  return Math.floor(l.w / 2 + (p > span ? 2 * span - p : p));
}
/* One sixtieth of a second. */
export function hopTick(g) {
  if (g.over) return;
  g.tick += 1;
  g.hit = null;
  const d = g.to - g.x;
  g.x += Math.abs(d) <= H.SPEED ? d : Math.sign(d) * H.SPEED;
  const was = g.y;
  g.v -= H.FALL;
  g.y += g.v;
  if (g.v < 0) {
    for (const l of g.ledges) {
      if (l.gone || was < l.y || g.y > l.y || Math.abs(ledgeX(l, g.tick) - g.x) > l.w / 2 + H.BALL * 0.6) continue;
      g.y = l.y;
      g.v = l.spring ? H.SPRING : H.UP;
      if (l.kind === 2) l.gone = g.tick;
      if (l.star) { l.star = 0; g.stars += 1; }
      g.best = Math.max(g.best, l.i + 1);
      g.score = g.best * 10 + g.stars * 25;
      g.hit = l;
      break;
    }
  }
  if (g.y > g.cam) g.cam = g.y;
  if (g.ledges[0].y < g.cam - H.VIEW) g.ledges.shift();
  ledges(g);
  if (g.y < g.cam - 9500 || g.tick >= LONGEST) g.over = true;
}
const hop = {
  start(seed) {
    const g = { rng: seeded(seed), score: 0, over: false, tick: 0, x: 5000, y: 0, v: H.UP, to: 5000, cam: 0, best: 0, stars: 0, top: 0, made: 1, ledges: [{ i: 0, x: 5000, y: 0, w: 10000, kind: 0, go: 0, at: 0, spring: 0, star: 0 }], hit: null };
    ledges(g);
    return g;
  },
  /* [ticks since the last change, where to (0 to STEPS)] */
  play(g, m) {
    if (!Array.isArray(m) || !whole(m[0]) || !whole(m[1]) || m[0] < 0 || m[0] > 7200 || m[1] < 0 || m[1] > H.STEPS) return null;
    for (let i = 0; i < m[0]; i += 1) hopTick(g);
    g.to = Math.floor((m[1] * H.W) / H.STEPS);
    return {};
  },
};

/* ---------- dungeon ---------- */

export const FOES = ['rat', 'bat', 'slime', 'ghoul', 'ogre', 'dragon'];
function dealt(g) {
  const d = 1 + Math.floor(g.steps / 11);
  g.sinceBoss += 1;
  if (g.sinceBoss > 26) { g.sinceBoss = 0; return { k: 'foe', v: 5 + d * 2, f: 5 }; }
  const r = g.rng();
  if (r < 0.46) { const v = 1 + randInt(2 + d, g.rng); return { k: 'foe', v, f: Math.min(4, Math.floor(v / 2)) }; }
  if (r < 0.6) return { k: 'sword', v: 2 + randInt(3 + d, g.rng) };
  if (r < 0.72) return { k: 'potion', v: 2 + randInt(2 + Math.ceil(d / 2), g.rng) };
  if (r < 0.92) return { k: 'gold', v: 2 + randInt(3 + d, g.rng) };
  return { k: 'chest', v: 0 };
}
const dungeon = {
  start(seed) {
    const g = { rng: seeded(seed), score: 0, over: false, steps: 0, sinceBoss: 0, hp: 10, max: 10, sword: 0, at: 4, cards: [] };
    for (let i = 0; i < 9; i += 1) g.cards.push(i === 4 ? null : { ...dealt(g), id: i });
    g.id = 9;
    return g;
  },
  play(g, m) {
    if (!whole(m) || m < 0 || m > 8 || Math.abs((m % 3) - (g.at % 3)) + Math.abs(Math.floor(m / 3) - Math.floor(g.at / 3)) !== 1) return null;
    let c = g.cards[m];
    const e = { type: 'step', from: g.at, to: m, card: c, hurt: 0, gold: 0, heal: 0, got: 0, opened: null, up: false, slid: -1 };
    if (c.k === 'chest') {
      const r = g.rng();
      const d = 1 + Math.floor(g.steps / 11);
      c = r < 0.55 ? { k: 'gold', v: 6 + randInt(6 + d, g.rng) } : r < 0.75 ? { k: 'potion', v: 5 + d } : r < 0.88 ? { k: 'sword', v: 5 + d * 2 } : { k: 'trap', v: 2 + Math.floor(d / 2) };
      e.opened = c;
    }
    if (c.k === 'foe') {
      const block = Math.min(g.sword, c.v);
      g.sword -= block;
      e.hurt = c.v - block;
      e.gold = c.f === 5 ? c.v * 3 : c.v;
    } else if (c.k === 'trap') e.hurt = c.v;
    else if (c.k === 'sword') { if (c.v > g.sword) { g.sword = c.v; e.got = c.v; } else e.gold = Math.ceil(c.v / 2); } else if (c.k === 'potion') { e.heal = Math.min(c.v, g.max - g.hp); g.hp += e.heal; } else e.gold = c.v;
    g.hp -= e.hurt;
    g.score += e.gold;
    g.steps += 1;
    if (g.hp <= 0) { g.hp = 0; g.over = true; return e; }
    if (g.steps % 20 === 0) { g.max += 2; g.hp = Math.min(g.max, g.hp + 4); e.up = true; }
    /* the card behind slides after; a new one takes its place */
    const back = g.at - (m - g.at);
    const line = back >= 0 && back < 9 && (Math.floor(back / 3) === Math.floor(g.at / 3) || back % 3 === g.at % 3);
    g.cards[m] = null;
    if (line) { g.cards[g.at] = g.cards[back]; g.cards[back] = { ...dealt(g), id: g.id }; e.slid = back; } else g.cards[g.at] = { ...dealt(g), id: g.id };
    g.id += 1;
    g.at = m;
    return e;
  },
};

export const SOLO = { tiles, bubble, burst, hop, dungeon };
const MOST = { hop: 6000 };

/* Plays the submitted moves again: { score, moves, ms: how long it takes at least } or { error }. */
export function replay(id, seed, moves) {
  if (!Array.isArray(moves) || moves.length > (MOST[id] || 2500)) return { error: 'BAD_MOVES' };
  const g = SOLO[id].start(seed);
  for (const m of moves) {
    if (g.over || SOLO[id].play(g, m) === null) return { error: 'ILLEGAL_MOVE' };
  }
  if (id === 'hop') while (!g.over) hopTick(g);
  return { score: g.score, moves: moves.length, ms: id === 'hop' ? (g.tick * 1000) / 60 * 0.8 : moves.length * 120 };
}
