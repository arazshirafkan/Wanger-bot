// Simple players of the solo games in tgcloud/lib/games/solitaire.js, for the unit and the browser tests.
import { B, cluster, covered, flight, H, hopTick, ledgeX, SOLO } from '../tgcloud/lib/games/solitaire.js';

const best = (list, worth) => list.reduce((b, x) => { const w = worth(x); return !b || w > b.w ? { x, w } : b; }, null).x;
/* choose[game](g, rng) → a move that is allowed */
export const choose = {
  tiles(g, rng) {
    const free = g.tiles.map((_, i) => i).filter((i) => g.tiles[i].on && !covered(g, i));
    const held = (f) => g.tray.filter((x) => x === f).length;
    const open = (f) => free.filter((i) => g.tiles[i].f === f).length;
    const i = best(free, (x) => { const { f } = g.tiles[x]; return held(f) * 10 + Math.min(3, open(f)) * 4 + (held(f) + open(f) >= 3 ? 20 : 0) + rng(); });
    if (g.tray.length >= 6 && held(g.tiles[i].f) < 2) { if (g.mix) return -2; if (g.back && g.last.length) return -1; }
    return i;
  },
  bubble(g, rng) {
    const touching = (f) => {
      const seen = new Set();
      const go = (r, c) => {
        if (seen.has(r * 20 + c)) return;
        seen.add(r * 20 + c);
        const o = (r + g.shift) % 2;
        for (const [p, q] of [[r, c - 1], [r, c + 1], [r - 1, c - 1 + o], [r - 1, c + o], [r + 1, c - 1 + o], [r + 1, c + o]]) if (p >= 0 && p < B.ROWS && q >= 0 && q < B.COLS && g.board[p][q] === g.now) go(p, q);
      };
      go(f.r, f.c);
      return seen.size;
    };
    return best(Array.from({ length: 27 }, (_, i) => 24 + i * 12), (a) => { const f = flight(g, a); if (!f) return -1e9; const k = touching(f); return (k >= 3 ? 100 : 0) + k * 6 - f.r + rng() * 3; });
  },
  burst: (g, rng) => best(g.board.map((_, i) => i).filter((i) => cluster(g, i).length), (i) => (g.board[i] === 9 ? 1 : cluster(g, i).length) + rng()),
  dungeon: (g) => best([g.at - 1, g.at + 1, g.at - 3, g.at + 3].filter((m) => m >= 0 && m < 9 && Math.abs((m % 3) - (g.at % 3)) + Math.abs(Math.floor(m / 3) - Math.floor(g.at / 3)) === 1), (m) => {
    const c = g.cards[m];
    const hurt = c.k === 'foe' ? Math.max(0, c.v - g.sword) : 0;
    if (hurt >= g.hp) return -999;
    return { gold: c.v + 3, chest: 8, potion: g.hp < g.max - c.v ? 9 : 1, sword: c.v > g.sword ? 6 : 1, foe: c.v - hurt * 3 }[c.k];
  }),
};

/* Plays a game to its end (or for `most` moves; hop: ticks): { g, moves }. */
export function playSolo(id, seed, rng, most = 1200) {
  const g = SOLO[id].start(seed);
  const moves = [];
  if (id !== 'hop') {
    while (!g.over && moves.length < most) { const m = choose[id](g, rng); if (SOLO[id].play(g, m) === null) throw new Error(`${id}: ${m} is not allowed`); moves.push(m); }
    return { g, moves };
  }
  for (let last = 0; !g.over && g.tick < most; hopTick(g)) {
    if (g.tick - last < 6) continue;
    /* towards the highest ledge the ball can still land on */
    const peak = g.v > 0 ? g.y + (g.v * g.v) / (2 * H.FALL) : g.y;
    const l = best([null, ...g.ledges.filter((x) => !x.gone && x.y <= peak - 150 && (g.v >= 0 || x.y < g.y))], (x) => (x ? x.y : -1e9));
    const to = Math.max(0, Math.min(H.STEPS, (l ? Math.round(ledgeX(l, g.tick + 12) / 50) : 100) + Math.round((rng() - 0.5) * 30)));
    moves.push([g.tick - last, to]);
    g.to = Math.floor((to * H.W) / H.STEPS);
    last = g.tick;
  }
  return { g, moves };
}
