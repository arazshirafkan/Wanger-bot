// What the players see of a country and the map, as Telegram HTML.
import { esc } from './core/text.js';
import { cellName, FOREST, MINE, MOUNTAIN, WATER } from './hexmap.js';
import { cellCounts } from './night.js';
import { COLORS, EMBLEMS, endOf, GAME } from './rules.js';

export const flag = (k) => EMBLEMS[Number(k.emblem) % EMBLEMS.length];
export const color = (k) => COLORS[Number(k.color) % COLORS.length];
/** "🦁 <b>Name</b>", safe in HTML. */
export const title = (k) => (k ? `${flag(k)} <b>${esc(k.name)}</b>` : '❔');
/** The same for buttons and alerts (no HTML there). */
export const plainTitle = (k) => (k ? `${flag(k)} ${k.name}` : '❔');

export const LAND = { [WATER]: '🌊', [FOREST]: '🌲', [MOUNTAIN]: '⛰', [MINE]: '💎' };
export const landIcon = (terrain) => LAND[terrain] || '🌾';
export const cell = (world, x) => cellName(GAME, world.map, x);
/** "⛰ H12", with the owner's emblem if someone has it. */
export function place(world, countries, x) {
  const o = world.state.owner[x];
  return `${landIcon(world.map.terrain[x])} ${cell(world, x)}${o >= 0 && countries[o] ? ` ${flag(countries[o])}` : ''}`;
}

/** Hours and minutes until the day ends: { h, m }. */
export function left(day, now) {
  const s = Math.max(0, endOf(day) - now);
  return { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) };
}

/** Rows of emoji around a country's capital: its own cells in its colour, others by emblem, free land by terrain. */
export function mapRows(world, countries, slot, R = 4) {
  const { cells, terrain } = world.map;
  const cap = world.state.countries[slot].capital;
  const col = (c) => c.q + (c.r - (c.r & 1)) / 2;
  const at = new Map(cells.map((c, i) => [`${col(c)},${c.r}`, i]));
  const mid = cells[cap];
  const rows = [];
  for (let r = mid.r - R; r <= mid.r + R; r += 1) {
    let line = r & 1 ? '\u2002' : '';
    let any = false;
    for (let k = col(mid) - R; k <= col(mid) + R; k += 1) {
      const x = at.get(`${k},${r}`);
      if (x === undefined) { line += '▪️'; continue; }
      any = true;
      const o = world.state.owner[x];
      if (o === slot) line += x === cap ? '🏰' : color(countries[slot] || {});
      else if (o >= 0) line += countries[o] ? flag(countries[o]) : '❔';
      else line += landIcon(terrain[x]);
    }
    if (any) rows.push(`\u200E${line}`); // left to right in every language
  }
  return rows.join('\n');
}

/** Slots by number of cells, the biggest first: [[slot, cells]]. */
export const ranking = (state) => cellCounts(state).map((c, s) => [s, c]).filter(([s]) => !state.countries[s].gone).sort((a, b) => b[1] - a[1] || a[0] - b[0]);

/** Countries that touch a country's land, by slot. */
export function neighbours(world, slot) {
  const out = new Set();
  world.state.owner.forEach((o, x) => { if (o === slot) for (const y of world.map.next[x]) if (world.state.owner[y] >= 0 && world.state.owner[y] !== slot) out.add(world.state.owner[y]); });
  return [...out].sort((a, b) => a - b);
}
