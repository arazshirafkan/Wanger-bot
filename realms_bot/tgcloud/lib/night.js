// The night: a pure function of (rules, map, yesterday's state, the day's summed-up moves). No clock, no
// randomness, integers only, and every loop runs in cell or country order, so the order in which the moves
// arrived can't matter and a night can be computed again at any time with the same result. Pure: no sdk.
import { distance, MINE, TERRAIN, WATER } from './hexmap.js';

/** floor(sqrt(n)) for integers. */
export function isqrt(n) {
  let x = Math.floor(Math.sqrt(n));
  while (x * x > n) x -= 1;
  while ((x + 1) * (x + 1) <= n) x += 1;
  return x;
}

/** A country's whole force in hundredths: k * sqrt(movers), plus a little for each of the first few movers. */
export function forceOf(cfg, movers) {
  return Math.min(movers, cfg.guardMovers) * cfg.guardEach * 100 + isqrt(Math.min(movers, cfg.moversCap) * cfg.forceK * cfg.forceK * 10000);
}

export function emptyState(map) {
  return { day: 0, owner: new Array(map.cells.length).fill(-1), fort: new Array(map.cells.length).fill(0), countries: [] };
}

/** A new country on the given site (default: the first free one): the capital and two cells next to it. */
export function addCountry(cfg, map, state, { late = false, site, id = 0 } = {}) {
  const slot = state.countries.length;
  const used = new Set(state.countries.map((c) => c.site));
  const at = site === undefined ? map.sites.findIndex((_, i) => !used.has(i)) : site;
  if (at < 0 || at >= map.sites.length || used.has(at)) return -1;
  const capital = map.sites[at];
  state.owner[capital] = slot;
  for (const x of map.next[capital].filter((i) => state.owner[i] < 0).slice(0, 2)) state.owner[x] = slot;
  state.countries.push({
    id, // the country's row (r_countries.id)
    site: at,
    capital,
    coins: cfg.startCoins + (late ? cfg.lateCoins : 0),
    shieldTo: state.day + cfg.startShield, // no attacks on it while day < shieldTo
    newTo: state.day + cfg.startShield, // while new it may only take free land
    revoltTo: 0,
    revoltNext: 0,
    gone: false,
    held: 0, // attacks beaten off
    peace: 0, // days with a pact
    betrayed: 0, // pacts broken
    traitorTo: 0, // everyone sees the badge while day < traitorTo
    people: 0, // moves in all
    days: 0,
    hist: [], // cells at the end of the last scoreDays days
  });
  return slot;
}

export function cellCounts(state) {
  const n = state.countries.map(() => 0);
  for (const o of state.owner) if (o >= 0) n[o] += 1;
  return n;
}

/** Free land kept for a country that may still join. */
const reserved = (cfg, map, state, x) => state.day <= cfg.lateJoinDay && map.site[x] >= 0 && !state.countries.some((c) => c.site === map.site[x]);

export const pactKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** Why country c can't attack cell x today, or null. `pacts` is a Set of pactKey(); `betray` of "c>other". */
export function attackProblem(cfg, map, state, c, x, pacts = new Set(), betray = new Set()) {
  if (!(x >= 0 && x < state.owner.length) || map.terrain[x] === WATER) return 'cell';
  const o = state.owner[x];
  if (o === c) return 'own';
  if (!map.next[x].some((y) => state.owner[y] === c)) return 'far';
  if (o < 0) return reserved(cfg, map, state, x) ? 'reserved' : null;
  if (state.countries[o].capital === x) return 'capital';
  if (state.day < state.countries[o].shieldTo) return 'shield';
  if (state.day < state.countries[c].newTo) return 'new';
  if (pacts.has(pactKey(c, o)) && !betray.has(`${c}>${o}`)) return 'pact';
  return null;
}

/** The defence of a cell without defenders: { soft (base + terrain), walls (fort) }, in hundredths. */
export function standing(cfg, map, state, x, counts, fort = state.fort[x]) {
  const o = state.owner[x];
  let base = cfg.baseDefence * 100;
  if (o >= 0 && counts[o] > cfg.wideFrom) base = Math.max(cfg.wideFloor, base - (counts[o] - cfg.wideFrom) * cfg.widePerCell);
  const home = o >= 0 ? cfg.homeland[distance(map.cells[x], map.cells[state.countries[o].capital]) - 1] || 0 : 0;
  return { soft: home * 100 + base + cfg.terrainDefence[TERRAIN[map.terrain[x]]] * 100, walls: fort * cfg.fortDefence * 100 };
}

/**
 * One night. `input` = { countries: { [slot]: { movers, attack: {cell: people}, defend: {cell: people}, work,
 * scout: {cell: people}, build: [cells] } }, pacts: [[a, b]], betray: [[from, to]], gone: [slots],
 * join: [{ id, site, late }] }.
 * Gives { state, events }; the given state is not changed.
 */
export function night(cfg, map, before, input) {
  const s = { day: before.day, owner: [...before.owner], fort: [...before.fort], countries: before.countries.map((c) => ({ ...c, hist: [...c.hist] })) };
  const ev = { taken: [], held: [], cracked: [], built: [], revolt: [], betrayed: [], gone: [], joined: [] };
  const counts = cellCounts(before);
  const pacts = new Set((input.pacts || []).map(([a, b]) => pactKey(a, b)));
  const betray = new Set((input.betray || []).map(([a, b]) => `${a}>${b}`));
  const slots = s.countries.map((_, i) => i);
  const of = (c) => (input.countries && input.countries[c]) || { movers: 0 };
  const cellsOf = (o) => Object.keys(o || {}).map(Number).sort((a, b) => a - b);

  // 1. walls ordered today stand tonight
  for (const c of slots) {
    for (const x of [...(of(c).build || [])].sort((a, b) => a - b)) {
      if (s.owner[x] !== c || s.fort[x] >= cfg.fortMax || s.countries[c].coins < cfg.fortCost) continue;
      s.countries[c].coins -= cfg.fortCost;
      s.fort[x] += 1;
      ev.built.push([c, x, s.fort[x]]);
    }
  }

  // 2. every force is worked out from the same picture: the map as it was all day
  const attacks = new Map(); // cell -> [[force, country]]
  const defenders = new Map();
  for (const c of slots) {
    const m = of(c);
    if (!m.movers || s.countries[c].gone) continue;
    let force = forceOf(cfg, m.movers);
    if (before.day < s.countries[c].revoltTo) force += cfg.revoltForce * 100;
    for (const x of cellsOf(m.attack)) {
      if (attackProblem(cfg, map, before, c, x, pacts, betray)) continue;
      const f = Math.floor((force * m.attack[x]) / m.movers);
      if (f > 0) attacks.set(x, [...(attacks.get(x) || []), [f, c]]);
    }
    for (const x of cellsOf(m.defend)) if (before.owner[x] === c) defenders.set(x, Math.floor((force * m.defend[x]) / m.movers));
  }

  // 3. every attacked cell on its own: the strongest attacker wins if it is alone at the top and beats the defence
  const wins = s.countries.map(() => []);
  for (const x of [...attacks.keys()].sort((a, b) => a - b)) {
    const list = attacks.get(x).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    const { soft, walls } = standing(cfg, map, before, x, counts, s.fort[x]);
    const defence = soft + walls + (defenders.get(x) || 0);
    const [top, who] = list[0];
    const tie = list.length > 1 && list[1][0] === top;
    if (!tie && top > defence) wins[who].push([top - defence, x]);
    else {
      if (before.owner[x] >= 0) ev.held.push([x, before.owner[x], who, top, defence]);
      if (cfg.siege && s.fort[x] > 0 && top > defence - walls) { s.fort[x] -= 1; ev.cracked.push([x, who]); }
    }
  }
  for (const b of [...betray].sort()) {
    const [from, to] = b.split('>').map(Number);
    if (!pacts.has(pactKey(from, to)) || s.countries[from].gone) continue;
    ev.betrayed.push([from, to]);
    s.countries[from].traitorTo = before.day + 1 + cfg.traitorDays;
  }

  // 4. at most maxCaptures cells a night, the clearest victories first; the others stay as they were
  for (const c of slots) {
    wins[c].sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (const [margin, x] of wins[c].slice(0, cfg.maxCaptures)) {
      ev.taken.push([x, before.owner[x], c, margin]);
      s.owner[x] = c;
      s.fort[x] = Math.max(0, s.fort[x] - 1);
    }
  }

  // 5. countries that left for good: their land is free
  for (const c of [...(input.gone || [])].sort((a, b) => a - b)) {
    if (s.countries[c].gone) continue;
    s.countries[c].gone = true;
    s.owner.forEach((o, x) => { if (o === c) { s.owner[x] = -1; s.fort[x] = 0; } });
    ev.gone.push(c);
  }

  // 6. coins, upkeep, uprisings
  const after = cellCounts(s);
  const mines = s.countries.map(() => 0);
  const walls = s.countries.map(() => 0);
  s.owner.forEach((o, x) => { if (o >= 0) { if (map.terrain[x] === MINE) mines[o] += 1; walls[o] += s.fort[x]; } });
  for (const c of slots) {
    const k = s.countries[c];
    if (k.gone) continue;
    const m = of(c);
    const worked = !m.work ? 0 : cfg.workSqrt
      ? Math.floor((forceOf(cfg, m.movers) * m.work * cfg.workCoins) / (m.movers * 4 * 100)) // half of the force they would have had
      : m.work * cfg.workCoins;
    k.coins += worked + after[c] * cfg.cellCoins + mines[c] * cfg.mineCoins;
    if (cfg.fortUpkeep) {
      let due = walls[c] * cfg.fortUpkeep;
      for (let x = s.owner.length - 1; x >= 0 && due > k.coins; x -= 1) { // can't pay: walls fall, one level at a time
        while (s.owner[x] === c && s.fort[x] > 0 && due > k.coins) { s.fort[x] -= 1; due -= cfg.fortUpkeep; }
      }
      k.coins -= due;
    }
    if (cfg.coinsCap) k.coins = Math.min(k.coins, cfg.coinsCap);
    if (after[c] === 1 && counts[c] > 1 && before.day >= k.revoltNext) {
      k.shieldTo = before.day + 1 + cfg.revoltShield;
      k.revoltTo = before.day + 1 + cfg.revoltShield;
      k.revoltNext = before.day + 1 + cfg.revoltEvery;
      ev.revolt.push(c);
    }
  }
  // 7. what the season's titles are counted from
  for (const c of slots) {
    const k = s.countries[c];
    if (k.gone) continue;
    k.held += ev.held.filter((h) => h[1] === c).length;
    if ([...pacts].some((p) => p.split('-').map(Number).includes(c))) k.peace += 1;
    k.betrayed += ev.betrayed.filter(([a]) => a === c).length;
    k.people += of(c).movers || 0;
    k.days += 1;
    k.hist = [...k.hist, after[c]].slice(-cfg.scoreDays);
  }
  s.day = before.day + 1;

  // 8. countries that join: on the map from tomorrow, with a full shield
  for (const j of input.join || []) {
    const slot = addCountry(cfg, map, s, j);
    if (slot >= 0) ev.joined.push(slot);
  }
  return { state: s, events: ev };
}

/** The season's score of a country: the mean number of cells over the last scoreDays days. */
export const scoreOf = (cfg, country) => (country.gone ? 0 : country.hist.reduce((s, x) => s + x, 0) / cfg.scoreDays);

/** What a cell's defence was in a night: the state at the start of that day and the night's input. In hundredths. */
export function defenceOf(cfg, map, before, input, x) {
  const { soft, walls } = standing(cfg, map, before, x, cellCounts(before));
  const o = before.owner[x];
  const m = o >= 0 && input && input.countries && input.countries[o];
  if (!m || !m.movers || !m.defend || !m.defend[x]) return soft + walls;
  const force = forceOf(cfg, m.movers) + (before.day < before.countries[o].revoltTo ? cfg.revoltForce * 100 : 0);
  return soft + walls + Math.floor((force * m.defend[x]) / m.movers);
}
