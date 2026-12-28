/*
 * Round things sliding on a table, seen from above: the one simulation behind pool, carrom, the glow discs,
 * bowling and mini golf. Pure and exactly repeatable: only + - * / and Math.sqrt are used on the way, which
 * give the same bits everywhere, so the Mini App replays a shot from its first positions and speeds and ends
 * up where the server did.
 *
 * world: { w, h, mu, drag, e, ew, pockets: [[x, y, r]], walls: [[x0, y0, x1, y1]], zones: [{ box, mu }], open }
 *   mu: speed lost per tick; drag: the share of the speed lost per tick; e / ew: how lively balls / walls are;
 *   pockets: a ball whose centre comes closer than r falls in; walls: solid boxes; zones: other ground (sand);
 *   open: no edges: whatever leaves the table is gone.
 * ball: { id, x, y, vx, vy, r, m }
 * A tick is a 60th of a second. sim.step() moves everything by one tick, fills sim.events and says whether
 * anything still moves: { t: 'hit', a, b, v } { t: 'wall', a, v } { t: 'in', a, p } { t: 'out', a }.
 */
export function createSim(world, balls) {
  const sim = { balls: balls.map((b) => ({ vx: 0, vy: 0, m: 1, ...b })), events: [], ticks: 0 };
  const { w, h, mu = 0.012, drag = 0.006, e = 0.94, ew = 0.72, pockets = [], walls = [], zones = [] } = world;

  const bounce = (b, nx, ny, depth) => {
    b.x += nx * depth;
    b.y += ny * depth;
    const v = b.vx * nx + b.vy * ny;
    if (v >= 0) return;
    b.vx -= (1 + ew) * v * nx;
    b.vy -= (1 + ew) * v * ny;
    sim.events.push({ t: 'wall', a: b.id, v: -v });
  };

  const sub = (k) => {
    const list = sim.balls;
    for (const b of list) {
      b.x += b.vx * k;
      b.y += b.vy * k;
    }
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j += 1) {
        const b = list[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const reach = a.r + b.r;
        const d2 = dx * dx + dy * dy;
        if (d2 >= reach * reach || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const ny = dy / d;
        const total = a.m + b.m;
        const over = reach - d;
        a.x -= nx * over * (b.m / total);
        a.y -= ny * over * (b.m / total);
        b.x += nx * over * (a.m / total);
        b.y += ny * over * (a.m / total);
        const v = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
        if (v <= 0) continue;
        const p = ((1 + e) * v) / total;
        a.vx -= p * b.m * nx;
        a.vy -= p * b.m * ny;
        b.vx += p * a.m * nx;
        b.vy += p * a.m * ny;
        sim.events.push({ t: 'hit', a: a.id, b: b.id, v });
      }
    }
    for (const b of list) {
      const p = pockets.findIndex(([x, y, r]) => (b.x - x) * (b.x - x) + (b.y - y) * (b.y - y) < r * r && !(world.lip && b.vx * b.vx + b.vy * b.vy > world.lip * world.lip));
      if (p >= 0) {
        b.gone = true;
        sim.events.push({ t: 'in', a: b.id, p });
        continue;
      }
      for (const [x0, y0, x1, y1] of walls) {
        const cx = b.x < x0 ? x0 : b.x > x1 ? x1 : b.x;
        const cy = b.y < y0 ? y0 : b.y > y1 ? y1 : b.y;
        const dx = b.x - cx;
        const dy = b.y - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 >= b.r * b.r) continue;
        if (d2 > 0) {
          const d = Math.sqrt(d2);
          bounce(b, dx / d, dy / d, b.r - d);
        } else {
          /* the centre is inside: out by the nearest side */
          const side = [[b.x - x0, -1, 0], [x1 - b.x, 1, 0], [b.y - y0, 0, -1], [y1 - b.y, 0, 1]].reduce((m, s) => (s[0] < m[0] ? s : m));
          bounce(b, side[1], side[2], side[0] + b.r);
        }
      }
      if (world.open) {
        if (b.x < -b.r || b.y < -b.r || b.x > w + b.r || b.y > h + b.r) {
          b.gone = true;
          sim.events.push({ t: 'out', a: b.id });
        }
        continue;
      }
      if (b.x < b.r) bounce(b, 1, 0, b.r - b.x);
      else if (b.x > w - b.r) bounce(b, -1, 0, b.x - (w - b.r));
      if (b.y < b.r) bounce(b, 0, 1, b.r - b.y);
      else if (b.y > h - b.r) bounce(b, 0, -1, b.y - (h - b.r));
    }
    if (list.some((b) => b.gone)) sim.balls = list.filter((b) => !b.gone);
  };

  sim.step = () => {
    let fast = 0;
    let small = 1e9;
    for (const b of sim.balls) {
      const v2 = b.vx * b.vx + b.vy * b.vy;
      if (v2 > fast) fast = v2;
      if (b.r < small) small = b.r;
    }
    if (fast === 0) return false;
    const n = Math.max(1, Math.min(60, Math.ceil(Math.sqrt(fast) / (small * 0.4))));
    for (let i = 0; i < n; i += 1) sub(1 / n);
    for (const b of sim.balls) {
      const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (v === 0) continue;
      const zone = zones.find((z) => b.x > z.box[0] && b.x < z.box[2] && b.y > z.box[1] && b.y < z.box[3]);
      const next = v * (1 - drag) - (zone ? zone.mu : mu);
      const k = next > 0 ? next / v : 0;
      b.vx *= k;
      b.vy *= k;
      if (b.curve) {
        /* a spinning ball: a steady push sideways */
        b.vx += b.curve * (v / (b.v0 || v));
      }
    }
    sim.ticks += 1;
    return sim.balls.some((b) => b.vx !== 0 || b.vy !== 0);
  };
  return sim;
}

/* Runs a shot to its end; gives the simulation (balls left, events, ticks). */
export function run(world, balls, max = 1500) {
  const sim = createSim(world, balls);
  while (sim.ticks < max && sim.step());
  return sim;
}
export const r2 = (x) => Math.round(x * 100) / 100;
