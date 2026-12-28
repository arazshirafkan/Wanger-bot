/*
 * Three games of war and wits. Pure.
 *
 * Realms (2 to 4): a new map of twenty regions every time, in five lands. On a turn: place your new troops,
 *   attack neighbours as often as you like (three dice against two, the defender wins ties), then move troops
 *   once. A whole land gives three more troops a turn. Last realm standing, or the most regions after ten
 *   rounds.
 * Legions (2): eight figures each on seven by eight squares: a leader, guards, archers, riders and a healer.
 *   Two different figures a turn, each may step and then strike. Woods soften a blow. Take the leader.
 * Gem duel (2): swap two neighbouring gems to line up three or more. Every gem hurts the other player and
 *   charges your spirit of its colour; four in a row give another move; a charged spirit helps when you like.
 */
import { leaders, nextSeat, perSeat, rules, seatsOf } from './cards.js';
import { clone, logEvent, randInt, shuffle } from './util.js';

/* ---------- realms ---------- */

export const MAP = { w: 11, h: 11 };
const HEX = MAP.w * MAP.h;
const REGIONS = 20;
const LANDS = 5;
const LAST_ROUND = 10;
/* the six neighbours of a hexagon; odd rows are half a step to the right */
export const hexNear = (i) => {
  const x = i % MAP.w;
  const y = Math.floor(i / MAP.w);
  const d = y % 2 ? [[1, 0], [-1, 0], [0, -1], [1, -1], [0, 1], [1, 1]] : [[1, 0], [-1, 0], [-1, -1], [0, -1], [-1, 1], [0, 1]];
  return d.map(([a, b]) => [x + a, y + b]).filter(([a, b]) => a >= 0 && b >= 0 && a < MAP.w && b < MAP.h).map(([a, b]) => b * MAP.w + a);
};
const LETTER = 'ABCDEFGHIJKLMNOPQRST';
/* Grows regions from seeds; what is left is sea. */
function drawMap(rng) {
  for (;;) {
    const at = Array(HEX).fill(-1);
    const start = randInt(HEX, rng);
    let edge = [start];
    const size = Array(REGIONS).fill(0);
    for (let r = 0; r < REGIONS && edge.length; r += 1) {
      /* the next region starts next to the land that is there, so that everything hangs together */
      let grow = [edge[randInt(edge.length, rng)]];
      const goal = 4 + randInt(3, rng);
      while (grow.length && size[r] < goal) {
        const c = grow.splice(randInt(grow.length, rng), 1)[0];
        if (at[c] !== -1) continue;
        at[c] = r;
        size[r] += 1;
        grow.push(...hexNear(c).filter((n) => at[n] === -1));
      }
      edge = [];
      at.forEach((v, i) => { if (v === -1 && hexNear(i).some((n) => at[n] >= 0)) edge.push(i); });
    }
    if (size.some((n) => n < 3)) continue;
    const near = Array.from({ length: REGIONS }, () => new Set());
    at.forEach((v, i) => { if (v >= 0) for (const n of hexNear(i)) if (at[n] >= 0 && at[n] !== v) near[v].add(at[n]); });
    if (near.some((n) => n.size < 2)) continue;
    /* lands: four regions that hang together */
    const land = Array(REGIONS).fill(-1);
    let ok = true;
    for (let l = 0; l < LANDS && ok; l += 1) {
      const from = land.map((v, i) => i).filter((i) => land[i] === -1).sort((a, b) => [...near[a]].filter((n) => land[n] === -1).length - [...near[b]].filter((n) => land[n] === -1).length)[0];
      const mine = [from];
      land[from] = l;
      while (mine.length < REGIONS / LANDS) {
        const next = mine.flatMap((r) => [...near[r]]).filter((r) => land[r] === -1);
        if (!next.length) { ok = false; break; }
        const pick = next.sort((a, b) => [...near[a]].filter((n) => land[n] === -1).length - [...near[b]].filter((n) => land[n] === -1).length)[0];
        land[pick] = l;
        mine.push(pick);
      }
    }
    if (ok) return { map: at.map((v) => (v < 0 ? '.' : LETTER[v])).join(''), land };
  }
}
/* neighbours of every region, from the map */
export function borders(map) {
  const out = Array.from({ length: REGIONS }, () => new Set());
  Array.from(map).forEach((c, i) => { if (c !== '.') for (const n of hexNear(i)) if (map[n] !== '.' && map[n] !== c) out[LETTER.indexOf(c)].add(LETTER.indexOf(map[n])); });
  return out.map((s) => [...s].sort((a, b) => a - b));
}
const held = (s, seat) => s.owner.filter((o) => o === seat).length;
export function income(s, seat) {
  let n = Math.max(3, Math.floor(held(s, seat) / 3));
  for (let l = 0; l < LANDS; l += 1) if (s.land.every((x, i) => x !== l || s.owner[i] === seat)) n += 3;
  return n;
}
const int = (x, a, b) => Number.isInteger(x) && x >= a && x <= b;

export const realm = rules({
  SEATS: 4,
  MIN_SEATS: 2,
  TURN_SEC: 60,
  LAST_ROUND,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 4, 2);
    const { map, land } = drawMap(rng);
    const s = { active, map, land, owner: Array(REGIONS).fill(-1), men: Array(REGIONS).fill(1), pts: perSeat(4, active, () => 0), round: 1, w: null, log: [], seq: 0 };
    const order = shuffle(Array.from({ length: REGIONS }, (_, i) => i), rng);
    order.forEach((r, i) => { s.owner[r] = active[i % active.length]; });
    for (const i of active) {
      const mine = order.filter((r) => s.owner[r] === i);
      for (let k = 0; k < 9; k += 1) s.men[mine[randInt(mine.length, rng)]] += 1;
    }
    s.first = active[randInt(active.length, rng)];
    begin(s, s.first);
    return s;
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    const s = clone(state);
    const mine = (r) => int(r, 0, REGIONS - 1) && s.owner[r] === seat;
    const joined = (x, y) => borders(s.map)[x].includes(y);
    if (a?.type === 'place' && s.phase === 'place') {
      if (!mine(a.at) || !int(a.n, 1, s.fresh)) return { error: 'BAD_ACTION' };
      s.men[a.at] += a.n;
      s.fresh -= a.n;
      logEvent(s, { type: 'place', seat, at: a.at, count: a.n });
      if (!s.fresh) s.phase = 'fight';
    } else if (a?.type === 'attack' && s.phase === 'fight') {
      if (!mine(a.from) || !int(a.to, 0, REGIONS - 1) || s.owner[a.to] === seat || !joined(a.from, a.to)) return { error: 'BAD_ACTION' };
      if (s.men[a.from] < 2) return { error: 'TOO_FEW_TROOPS' };
      const other = s.owner[a.to];
      const lost = [0, 0];
      let dice = [];
      do {
        const roll = (n) => Array.from({ length: n }, () => 1 + randInt(6, rng)).sort((p, q) => q - p);
        dice = [roll(Math.min(3, s.men[a.from] - 1)), roll(Math.min(2, s.men[a.to]))];
        for (let i = 0; i < Math.min(dice[0].length, dice[1].length); i += 1) {
          if (dice[0][i] > dice[1][i]) { s.men[a.to] -= 1; lost[1] += 1; } else { s.men[a.from] -= 1; lost[0] += 1; }
        }
      } while (a.all && s.men[a.to] > 0 && s.men[a.from] > 1);
      const won = s.men[a.to] === 0;
      if (won) {
        s.owner[a.to] = seat;
        s.men[a.to] = s.men[a.from] - 1;
        s.men[a.from] = 1;
      }
      logEvent(s, { type: 'attack', seat, from: a.from, to: a.to, dice, lost, won, all: !!a.all });
      if (won && !held(s, other)) logEvent(s, { type: 'gone', seat: other, by: seat });
      if (s.owner.every((o) => o === seat)) return { state: finish(s, [seat]) };
    } else if (a?.type === 'move' && s.phase === 'fight') {
      if (!mine(a.from) || !mine(a.to) || a.from === a.to || !int(a.n, 1, s.men[a.from] - 1)) return { error: 'BAD_ACTION' };
      /* through one's own regions */
      const near = borders(s.map);
      const reach = [a.from];
      for (let k = 0; k < reach.length; k += 1) for (const n of near[reach[k]]) if (s.owner[n] === seat && !reach.includes(n)) reach.push(n);
      if (!reach.includes(a.to)) return { error: 'NO_WAY_THERE' };
      s.men[a.from] -= a.n;
      s.men[a.to] += a.n;
      logEvent(s, { type: 'move', seat, from: a.from, to: a.to, count: a.n });
      return { state: pass(s, seat) };
    } else if (a?.type === 'end' && s.phase === 'fight') return { state: pass(s, seat) };
    else return { error: 'BAD_ACTION' };
    count(s);
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    const near = borders(s.map);
    const foes = (r) => near[r].filter((n) => s.owner[n] !== seat);
    const mine = s.owner.map((o, i) => i).filter((i) => s.owner[i] === seat);
    const wants = (r) => { const l = s.land[r]; const own = s.land.filter((x, i) => x === l && s.owner[i] === seat).length; return own / 4; };
    if (s.phase === 'place') {
      const edge = mine.filter((r) => foes(r).length);
      const v = (r) => { const f = foes(r).sort((a, b) => s.men[a] - s.men[b])[0]; return s.men[r] - s.men[f] + wants(f) * 5 + rng() * 3; };
      const at = edge.sort((a, b) => v(b) - v(a))[0];
      return { type: 'place', at, n: s.fresh > 5 ? Math.ceil(s.fresh / 2) : s.fresh };
    }
    let best = null;
    for (const from of mine) for (const to of foes(from)) {
      const d = s.men[from] - s.men[to];
      if (s.men[from] < 3 || d < 1) continue;
      const v = d + wants(to) * 4 + rng();
      if (!best || v > best.v) best = { v, from, to, d };
    }
    if (best && (best.d >= 2 || rng() < 0.3)) return { type: 'attack', from: best.from, to: best.to, all: true };
    const idle = mine.filter((r) => !foes(r).length && s.men[r] > 1).sort((a, b) => s.men[b] - s.men[a])[0];
    if (idle !== undefined) {
      const reach = [idle];
      for (let k = 0; k < reach.length; k += 1) for (const n of near[reach[k]]) if (s.owner[n] === seat && !reach.includes(n)) reach.push(n);
      const to = reach.find((r) => foes(r).length);
      if (to !== undefined) return { type: 'move', from: idle, to, n: s.men[idle] - 1 };
    }
    return { type: 'end' };
  },
  view: (s) => clone(s),
});
const count = (s) => { for (const i of s.active) s.pts[i] = held(s, i); };
function begin(s, seat) {
  s.turn = seat;
  s.phase = 'place';
  s.fresh = income(s, seat);
  count(s);
  logEvent(s, { type: 'turn', seat, count: s.fresh });
}
function pass(s, seat) {
  const next = nextSeat(s.active, seat, 1, (i) => held(s, i) > 0);
  /* a round is over when the turn comes back to, or passes, the one who started */
  const order = (i) => (s.active.indexOf(i) - s.active.indexOf(s.first) + s.active.length) % s.active.length;
  if (order(next) <= order(seat)) s.round += 1;
  if (s.round > LAST_ROUND) {
    count(s);
    const top = leaders(s.pts, s.active);
    const men = s.pts.map((_, i) => s.men.reduce((a, m, r) => a + (s.owner[r] === i ? m : 0), 0));
    return finish(s, leaders(men, top));
  }
  begin(s, next);
  return s;
}
function finish(s, w) {
  count(s);
  s.w = w;
  s.turn = -1;
  return s;
}

/* ---------- legions ---------- */

export const FIELD = { w: 7, h: 8 };
/* health, strength, steps, reach */
export const KIND = {
  leader: { hp: 9, hit: 3, go: 2, reach: 1 },
  guard: { hp: 8, hit: 3, go: 2, reach: 1 },
  archer: { hp: 5, hit: 3, go: 2, reach: 3 },
  rider: { hp: 6, hit: 4, go: 4, reach: 1 },
  healer: { hp: 5, hit: 1, go: 3, reach: 2 },
};
const LINE = [['rider', 0, 7], ['archer', 1, 7], ['healer', 2, 7], ['leader', 3, 7], ['archer', 5, 7], ['rider', 6, 7], ['guard', 2, 6], ['guard', 4, 6]];
const xy = (c) => [c % FIELD.w, Math.floor(c / FIELD.w)];
export const far = (a, b) => { const [p, q] = [xy(a), xy(b)]; return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]); };
/* where a figure can step: round rocks and others, its own square included */
export function stepsOf(s, u) {
  const me = s.units[u];
  const dist = { [me.at]: 0 };
  const list = [me.at];
  for (let k = 0; k < list.length; k += 1) {
    const [x, y] = xy(list[k]);
    if (dist[list[k]] >= KIND[me.k].go) continue;
    for (const [a, b] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      const c = b * FIELD.w + a;
      if (a < 0 || b < 0 || a >= FIELD.w || b >= FIELD.h || dist[c] !== undefined || s.ground[c] === 'r' || s.units.some((q) => q.hp > 0 && q.at === c)) continue;
      dist[c] = dist[list[k]] + 1;
      list.push(c);
    }
  }
  return list;
}
/* who can be struck (or healed) from a square */
export const marks = (s, u, from) => s.units.map((q, i) => i).filter((i) => {
  const [me, q] = [s.units[u], s.units[i]];
  if (i === u || q.hp <= 0 || far(from, q.at) > KIND[me.k].reach) return false;
  return me.k === 'healer' && q.seat === me.seat ? q.hp < KIND[q.k].hp : q.seat !== me.seat;
});
export const blow = (s, u, i) => Math.max(1, KIND[s.units[u].k].hit - (s.ground[s.units[i].at] === 'w' ? 1 : 0));

export const legion = rules({
  SEATS: 2,
  TURN_SEC: 60,
  create(_opts, rng = Math.random) {
    const ground = Array(FIELD.w * FIELD.h).fill('.');
    /* the same for both sides */
    for (const c of ['w', 'w', 'r', 'w']) {
      const i = FIELD.w * 2 + randInt(FIELD.w * 2, rng);
      ground[i] = c;
      ground[ground.length - 1 - i] = c;
    }
    const units = [0, 1].flatMap((seat) => LINE.map(([k, x, y]) => ({ seat, k, hp: KIND[k].hp, at: seat ? (FIELD.h - 1 - y) * FIELD.w + FIELD.w - 1 - x : y * FIELD.w + x })));
    const s = { active: [0, 1], ground: ground.join(''), units, used: [], turns: 0, turn: randInt(2, rng), w: null, log: [], seq: 0 };
    /* who starts has one figure in the first turn */
    s.used = [-1];
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  act(state, seat, a) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    const s = clone(state);
    if (a?.type === 'go') {
      const me = s.units[a.u];
      if (!me || me.seat !== seat || me.hp <= 0) return { error: 'BAD_ACTION' };
      if (s.used.includes(a.u)) return { error: 'ALREADY_USED' };
      if (!stepsOf(s, a.u).includes(a.to)) return { error: 'BAD_ACTION' };
      const hit = a.hit === undefined || a.hit === null ? -1 : a.hit;
      if (hit !== -1 && !marks(s, a.u, a.to).includes(hit)) return { error: 'TOO_FAR' };
      if (hit === -1 && a.to === me.at) return { error: 'BAD_ACTION' };
      const e = { type: 'go', seat, u: a.u, from: me.at, to: a.to, hit, n1: 0, back: 0 };
      me.at = a.to;
      if (hit !== -1) {
        const q = s.units[hit];
        if (q.seat === seat) { e.n1 = -Math.min(4, KIND[q.k].hp - q.hp); q.hp -= e.n1; } else {
          e.n1 = Math.min(q.hp, blow(s, a.u, hit));
          q.hp -= e.n1;
          /* a figure that lives strikes back, one weaker */
          if (q.hp > 0 && far(q.at, me.at) <= KIND[q.k].reach && q.k !== 'healer') {
            e.back = Math.min(me.hp, Math.max(1, blow(s, hit, a.u) - 1));
            me.hp -= e.back;
          }
        }
      }
      logEvent(s, e);
      s.used.push(a.u);
    } else if (a?.type === 'end') s.used = [0, 0];
    else return { error: 'BAD_ACTION' };
    s.log = s.log.slice(-10);
    const alive = [0, 1].filter((i) => s.units.some((u) => u.seat === i && u.k === 'leader' && u.hp > 0));
    if (alive.length < 2) {
      s.w = alive.length ? alive : [1 - seat];
      s.turn = -1;
      return { state: s };
    }
    const own = s.units.filter((u) => u.seat === seat && u.hp > 0).length;
    if (s.used.length >= Math.min(2, own)) {
      s.turns += 1;
      s.used = [];
      s.turn = 1 - seat;
      if (s.turns >= 60) {
        s.w = leaders([0, 1].map((i) => s.units.reduce((n, u) => n + (u.seat === i ? u.hp : 0), 0)), [0, 1]);
        s.turn = -1;
      }
    }
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    const boss = s.units.findIndex((u) => u.seat !== seat && u.k === 'leader');
    const mine = s.units.findIndex((u) => u.seat === seat && u.k === 'leader');
    let best = null;
    s.units.forEach((u, i) => {
      if (u.seat !== seat || u.hp <= 0 || s.used.includes(i)) return;
      for (const to of stepsOf(s, i)) {
        const t = { ...s, units: s.units.map((q, k) => (k === i ? { ...q, at: to } : q)) };
        const danger = t.units.reduce((n, q, k) => n + (q.seat !== seat && q.hp > 0 && far(q.at, to) <= KIND[q.k].go * 0.8 + KIND[q.k].reach ? blow(t, k, i) : 0), 0);
        const near = far(to, s.units[boss].at);
        const base = (i === mine ? near * 0.2 : -near * (u.k === 'healer' ? 0.2 : 0.55)) - danger * (i === mine ? 1.3 : danger >= u.hp ? 0.7 : 0.25) + (s.ground[to] === 'w' ? 0.6 : 0) + rng();
        if (to !== u.at && (!best || base > best.v)) best = { v: base, a: { type: 'go', u: i, to } };
        for (const h of marks(t, i, to)) {
          const q = s.units[h];
          let v = base + 1;
          if (q.seat === seat) v += Math.min(4, KIND[q.k].hp - q.hp) * 1.1;
          else {
            const n = blow(t, i, h);
            v += n * 1.4 + (n >= q.hp ? 5 : 0) + (h === boss ? 3 + (n >= q.hp ? 100 : 0) : 0) - (n < q.hp && far(q.at, to) <= KIND[q.k].reach ? 1.2 : 0);
          }
          if (!best || v > best.v) best = { v, a: { type: 'go', u: i, to, hit: h } };
        }
      }
    });
    return best ? best.a : { type: 'end' };
  },
  view: (s) => clone(s),
});

/* ---------- gem duel ---------- */

export const S = 7;
const COLOURS = 'abcde';
/* a red, b blue, c green, d yellow, e purple: what each spirit does when it is charged */
export const SPIRITS = {
  ember: { c: 'a', need: 9 },
  flint: { c: 'a', need: 8 },
  tide: { c: 'b', need: 8 },
  frost: { c: 'b', need: 8 },
  moss: { c: 'c', need: 8 },
  thorn: { c: 'c', need: 9 },
  spark: { c: 'd', need: 9 },
  sunny: { c: 'd', need: 7 },
  dusk: { c: 'e', need: 7 },
  echo: { c: 'e', need: 8 },
};
const HP = 60;
/* cells in rows or columns of three and more, and the longest */
function lines(b) {
  const out = new Set();
  let top = 0;
  for (let i = 0; i < S * S; i += 1) {
    for (const [step, room] of [[1, S - (i % S)], [S, S - Math.floor(i / S)]]) {
      let n = 1;
      while (n < room && b[i + n * step] === b[i]) n += 1;
      if (n < 3) continue;
      top = Math.max(top, n);
      for (let k = 0; k < n; k += 1) out.add(i + k * step);
    }
  }
  return { cells: [...out].sort((x, y) => x - y), top };
}
const swapped = (b, x, y) => { const c = b.slice(); [c[x], c[y]] = [c[y], c[x]]; return c; };
export function swaps(b) {
  const out = [];
  for (let i = 0; i < S * S; i += 1) for (const j of [i % S < S - 1 ? i + 1 : -1, i + S < S * S ? i + S : -1]) if (j >= 0 && b[i] !== b[j] && lines(swapped(b, i, j)).top) out.push([i, j]);
  return out;
}
const gem = (rng) => COLOURS[randInt(5, rng)];
function freshGems(rng) {
  for (;;) {
    const b = Array.from({ length: S * S }, () => gem(rng));
    for (let k = 0; k < 40 && lines(b).top; k += 1) for (const c of lines(b).cells) b[c] = gem(rng);
    if (!lines(b).top && swaps(b).length > 2) return b;
  }
}
/* Clears, lets fall and fills until nothing is in line: the steps, and how many of each colour went. */
function settleGems(b, rng) {
  const steps = [];
  const got = {};
  let top = 0;
  for (let k = 0; k < 12; k += 1) {
    const l = lines(b);
    if (!l.top) break;
    top = Math.max(top, l.top);
    for (const c of l.cells) { got[b[c]] = (got[b[c]] || 0) + 1; b[c] = ''; }
    for (let x = 0; x < S; x += 1) {
      const col = [];
      for (let y = S - 1; y >= 0; y -= 1) if (b[y * S + x]) col.push(b[y * S + x]);
      for (let y = S - 1; y >= 0; y -= 1) b[y * S + x] = col[S - 1 - y] || gem(rng);
    }
    steps.push({ gone: l.cells, board: b.join('') });
  }
  return { steps, got, top };
}
/* An attack: the shield takes it first. */
function hurt(s, seat, n) {
  const off = Math.min(s.shield[seat], n);
  s.shield[seat] -= off;
  s.pts[seat] = Math.max(0, s.pts[seat] - (n - off));
  return n - off;
}
const heal = (s, seat, n) => { const v = Math.min(HP - s.pts[seat], n); s.pts[seat] += v; return v; };

export const gems = rules({
  SEATS: 2,
  TURN_SEC: 45,
  HP,
  create(_opts, rng = Math.random) {
    const team = () => shuffle(Array.from(COLOURS), rng).slice(0, 3).map((c) => { const l = Object.keys(SPIRITS).filter((k) => SPIRITS[k].c === c); return { id: l[randInt(l.length, rng)], charge: 0 }; });
    const s = { active: [0, 1], board: freshGems(rng).join(''), teams: [team(), team()], pts: [HP, HP], shield: [0, 0], poison: [0, 0], turns: 0, turn: randInt(2, rng), w: null, log: [], seq: 0 };
    logEvent(s, { type: 'start', seat: s.turn });
    return s;
  },
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (seat !== state.turn) return { error: 'NOT_YOUR_TURN' };
    const s = clone(state);
    const foe = 1 - seat;
    const charge = (got) => { for (const p of s.teams[seat]) p.charge = Math.min(SPIRITS[p.id].need, p.charge + (got[SPIRITS[p.id].c] || 0)); };
    let again = false;
    if (a?.type === 'swap' && int(a.a, 0, S * S - 1) && int(a.b, 0, S * S - 1)) {
      const d = Math.abs(a.a - a.b);
      if (!(d === S || (d === 1 && Math.floor(a.a / S) === Math.floor(a.b / S)))) return { error: 'BAD_ACTION' };
      const b = swapped(Array.from(s.board), a.a, a.b);
      if (!lines(b).top) return { error: 'NO_LINE' };
      const { steps, got, top } = settleGems(b, rng);
      charge(got);
      const own = s.teams[seat].map((p) => SPIRITS[p.id].c);
      const n = Object.keys(got).reduce((x, c) => x + got[c] * (own.includes(c) ? 1 : 0.5), 0) + (steps.length - 1);
      const dmg = hurt(s, foe, Math.ceil(n));
      s.board = b.join('');
      again = top >= 4;
      logEvent(s, { type: 'swap', seat, a: a.a, b: a.b, steps, dmg, again });
    } else if (a?.type === 'spirit') {
      const p = s.teams[seat][a.i];
      if (!p) return { error: 'BAD_ACTION' };
      if (p.charge < SPIRITS[p.id].need) return { error: 'NOT_CHARGED' };
      p.charge = 0;
      const e = { type: 'spirit', seat, id: p.id, dmg: 0, heal: 0 };
      const b = Array.from(s.board);
      if (p.id === 'ember') e.dmg = hurt(s, foe, 10);
      if (p.id === 'flint') e.dmg = hurt(s, foe, b.filter((c) => c === 'a').length);
      if (p.id === 'tide') e.heal = heal(s, seat, 10);
      if (p.id === 'frost') for (const q of s.teams[foe]) q.charge = Math.max(0, q.charge - 5);
      if (p.id === 'moss') s.shield[seat] = Math.min(20, s.shield[seat] + 10);
      if (p.id === 'thorn') { e.dmg = hurt(s, foe, 6); e.heal = heal(s, seat, 4); }
      if (p.id === 'spark') { e.dmg = hurt(s, foe, 5); s.extra = 1; }
      if (p.id === 'sunny') for (const q of s.teams[seat]) if (q !== p) q.charge = Math.min(SPIRITS[q.id].need, q.charge + 5);
      if (p.id === 'echo') s.poison[foe] = 3;
      if (p.id === 'dusk') {
        for (const c of shuffle(b.map((_, i) => i).filter((i) => b[i] !== 'e'), rng).slice(0, 8)) b[c] = 'e';
        const first = b.join('');
        const { steps, got } = settleGems(b, rng);
        charge({ ...got, e: 0 });
        e.steps = [{ gone: [], board: first }].concat(steps);
        e.dmg = hurt(s, foe, Math.ceil(Object.values(got).reduce((x, y) => x + y, 0) / 2));
        s.board = b.join('');
      }
      logEvent(s, e);
      again = true;
    } else return { error: 'BAD_ACTION' };
    const over = () => {
      if (s.pts[0] > 0 && s.pts[1] > 0) return false;
      s.w = leaders(s.pts, s.active);
      s.turn = -1;
      return true;
    };
    s.log = s.log.slice(-8);
    if (over()) return { state: s };
    if (!swaps(Array.from(s.board)).length) {
      s.board = freshGems(rng).join('');
      logEvent(s, { type: 'mix', board: s.board });
    }
    if (again) return { state: s };
    if (s.extra) { s.extra = 0; return { state: s }; }
    s.turns += 1;
    s.turn = foe;
    if (s.poison[foe]) {
      s.poison[foe] -= 1;
      logEvent(s, { type: 'poison', seat: foe, dmg: hurt(s, foe, 3) });
      if (over()) return { state: s };
    }
    if (s.turns >= 80) { s.w = leaders(s.pts, s.active); s.turn = -1; }
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    const i = s.teams[seat].findIndex((p) => p.charge >= SPIRITS[p.id].need && !(p.id === 'tide' && s.pts[seat] > HP - 8));
    if (i >= 0 && rng() < 0.85) return { type: 'spirit', i };
    const b = Array.from(s.board);
    const own = s.teams[seat].map((p) => SPIRITS[p.id].c);
    let best = null;
    for (const [x, y] of swaps(b)) {
      const c = swapped(b, x, y);
      const l = lines(c);
      const v = l.cells.reduce((n, k) => n + (own.includes(c[k]) ? 1.6 : 0.6), 0) + (l.top >= 4 ? 4 : 0) + rng() * 2.4;
      if (!best || v > best.v) best = { v, x, y };
    }
    return { type: 'swap', a: best.x, b: best.y };
  },
  view: (s) => clone(s),
});
