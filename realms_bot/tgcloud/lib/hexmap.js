// The fictional hex map: axial coordinates, cells numbered in one fixed order, everything from a seed. Pure.
export const WATER = 0;
export const PLAIN = 1;
export const FOREST = 2;
export const MOUNTAIN = 3;
export const MINE = 4;
export const TERRAIN = ['water', 'plain', 'forest', 'mountain', 'mine'];
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

/** mulberry32: a small deterministic generator (the same numbers on every machine). */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = (n) => Math.floor(next() * n);
  next.pick = (list) => list[next.int(list.length)];
  next.shuffle = (list) => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = next.int(i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  return next;
}

export const distance = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;

/** Every cell of a hexagon of radius R, row by row, and the cells around each. */
function grid(R) {
  const cells = [];
  const at = new Map();
  for (let r = -R; r <= R; r += 1) {
    for (let q = -R; q <= R; q += 1) {
      if (Math.abs(q + r) > R) continue;
      at.set((q + 64) * 256 + r + 64, cells.length);
      cells.push({ q, r });
    }
  }
  const around = cells.map((c) => DIRS.map(([dq, dr]) => at.get((c.q + dq + 64) * 256 + c.r + dr + 64)).filter((i) => i !== undefined));
  return { cells, around };
}

/** next[x]: land cells touching x; site[x]: the capital site whose home (the site and the land around it) x is in, or -1. */
function finish(cells, around, terrain, sites) {
  const next = around.map((list, i) => (terrain[i] === WATER ? [] : list.filter((x) => terrain[x] !== WATER)));
  const site = new Array(cells.length).fill(-1);
  sites.forEach((s, n) => { site[s] = n; for (const x of next[s]) if (site[x] < 0) site[x] = n; });
  return { cells, terrain, next, sites, site };
}

/** A map as short text for the database, and back. */
export const packMap = (map) => `${[...map.terrain].join('')}|${map.sites.join(',')}`;
export function unpackMap(cfg, text) {
  const [t, s] = String(text).split('|');
  const { cells, around } = grid(cfg.radius);
  return finish(cells, around, Uint8Array.from(t, Number), s.split(',').map(Number));
}

/** A cell's name for people: column letter(s) and row number, like H12. */
export function cellName(cfg, map, x) {
  const { q, r } = map.cells[x];
  const col = q + (r - (r & 1)) / 2 + cfg.radius;
  const letters = col < 26 ? String.fromCharCode(65 + col) : `A${String.fromCharCode(65 + col - 26)}`;
  return `${letters}${r + cfg.radius + 1}`;
}

export function makeMap(cfg, seed) {
  const rand = rng(seed);
  const { cells, around } = grid(cfg.radius);

  // capital sites: random, far enough from each other; try orders until enough fit
  let sites = [];
  const inner = cells.map((_, i) => i).filter((i) => around[i].length === 6);
  for (let attempt = 0; attempt < 400 && sites.length < cfg.sites; attempt += 1) {
    const got = [];
    // the next site is taken right next to an earlier one's gap, which packs well and still looks random
    const pool = new Set(inner);
    let cur = rand.pick(inner);
    while (cur !== undefined && got.length < cfg.sites) {
      got.push(cur);
      for (const i of [...pool]) if (distance(cells[i], cells[cur]) < cfg.siteGap) pool.delete(i);
      let best;
      let bestScore = Infinity;
      for (const i of pool) {
        let near = Infinity;
        for (const g of got) near = Math.min(near, distance(cells[i], cells[g]));
        const score = near + rand() * 1.5;
        if (score < bestScore) { bestScore = score; best = i; }
      }
      cur = best;
    }
    if (got.length > sites.length) sites = got;
  }
  if (sites.length < cfg.sites) throw new Error(`only ${sites.length} capital sites fit`);
  const home = new Int16Array(cells.length).fill(-1); // the site whose capital or first ring this cell is
  sites.forEach((s, k) => { home[s] = k; for (const n of around[s]) if (home[n] < 0) home[n] = k; });

  // water: only outside the homes, and never cutting the land in two
  const terrain = new Uint8Array(cells.length).fill(PLAIN);
  const connected = () => {
    const seen = new Uint8Array(cells.length);
    const stack = [sites[0]];
    seen[sites[0]] = 1;
    let n = 1;
    while (stack.length) for (const x of around[stack.pop()]) if (!seen[x] && terrain[x] !== WATER) { seen[x] = 1; n += 1; stack.push(x); }
    return n === terrain.reduce((s, t) => s + (t !== WATER ? 1 : 0), 0);
  };
  let left = cfg.water;
  for (const i of rand.shuffle(cells.map((_, k) => k).filter((k) => home[k] < 0))) {
    if (!left) break;
    terrain[i] = WATER;
    if (connected()) left -= 1;
    else terrain[i] = PLAIN;
  }
  const land = rand.shuffle(cells.map((_, i) => i).filter((i) => terrain[i] !== WATER && !sites.includes(i)));
  let k = 0;
  for (const [name, code] of [['forest', FOREST], ['mountain', MOUNTAIN], ['mine', MINE]]) {
    for (let n = Math.round((land.length * cfg.terrainShare[name]) / 100); n > 0; n -= 1) terrain[land[k++]] = code;
  }
  // sites from the middle outwards: a world with few countries still has neighbours
  const mid = { q: 0, r: 0 };
  sites.sort((a, b) => distance(cells[a], mid) - distance(cells[b], mid) || a - b);
  return finish(cells, around, terrain, sites);
}
