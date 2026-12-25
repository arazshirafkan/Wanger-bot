// A whole season with invented groups: who turns up, what a commander suggests, who listens. Only for the
// simulation (nothing here goes into the bot). The players know what real players would know: the map, and
// walls and defenders only where they scouted or fought.
import { MINE, MOUNTAIN, FOREST, makeMap, rng } from '../../tgcloud/lib/hexmap.js';
import { addCountry, attackProblem, cellCounts, emptyState, forceOf, night } from '../../tgcloud/lib/night.js';

/** 40 groups of 5-500 citizens. `turnout`: 'real' (big groups are lazier), 'equal' (60 % everywhere, hardest for small ones). */
export function makeGroups(rand, n, { turnout = 'real', late = 6, sizes = [5, 500], smallOutside = false } = {}) {
  const groups = [];
  for (let i = 0; i < n; i += 1) {
    const size = Math.round(sizes[0] * Math.pow(sizes[1] / sizes[0], n === 1 ? 0 : i / (n - 1))); // evenly on a log scale
    const base = turnout === 'equal' ? 0.6 : Math.min(0.85, 0.95 * Math.pow(size, -0.2));
    groups.push({
      size,
      turnout: Math.min(0.95, base * (0.8 + 0.4 * rand())),
      listen: 0.4 + 0.5 * rand(), // share that follows the commander
      attack: 0.5 + 0.3 * rand(),
      defend: 0.1 + 0.2 * rand(),
      loyal: rand(),
      fade: 0.985 + 0.012 * rand(), // people get bored
    });
  }
  const order = rand.shuffle(groups);
  const lateDays = Array.from({ length: late }, () => 2 + rand.int(13)).sort((a, b) => a - b);
  order.forEach((g, i) => { g.join = i < n - late ? 0 : lateDays[i - (n - late)]; });
  if (smallOutside) order.sort((a, b) => a.join - b.join || b.size - a.size); // sites go from the middle outwards
  return order;
}

/** Splits `people` over weighted options, whole people only. */
function split(people, options, into) {
  const total = options.reduce((s, o) => s + o.w, 0);
  let left = people;
  options.forEach((o, i) => {
    const k = i === options.length - 1 ? left : Math.min(left, Math.round((people * o.w) / total));
    if (k > 0) into(o, k);
    left -= k;
  });
}

function plan(cfg, map, state, c, g, ctx) {
  const { rand, counts, pacts, memory, hot, leader, gang } = ctx;
  const movers = Math.max(0, Math.min(g.size, Math.round(g.size * g.turnout * Math.pow(g.fade, state.day - g.join) * (0.85 + 0.3 * rand()))));
  const out = { movers, attack: {}, defend: {}, work: 0, scout: {}, build: [] };
  const me = state.countries[c];
  const mine = [];
  const front = new Set();
  state.owner.forEach((o, x) => { if (o === c) { mine.push(x); for (const y of map.next[x]) if (state.owner[y] !== c) front.add(y); } });
  const border = mine.filter((x) => x !== me.capital && map.next[x].some((y) => state.owner[y] >= 0 && state.owner[y] !== c));
  // coins into walls: where enemies touch most, mines first
  let coins = me.coins;
  const levels = mine.reduce((s, x) => s + state.fort[x], 0);
  for (const x of border.map((b) => [b, (map.terrain[b] === MINE ? 3 : 0) + (hot.get(b) || 0) * 2 + map.next[b].filter((y) => state.owner[y] >= 0 && state.owner[y] !== c).length + rand()]).sort((a, b) => b[1] - a[1]).map((b) => b[0])) {
    if (coins < cfg.fortCost) break;
    if (state.fort[x] >= cfg.fortMax) continue;
    if (cfg.fortUpkeep && (levels + out.build.length + 1) * cfg.fortUpkeep > counts[c] * 0.6) break;
    out.build.push(x);
    coins -= cfg.fortCost;
  }
  if (!movers) return out;
  const targets = [...front].filter((x) => !attackProblem(cfg, map, state, c, x, pacts));
  const force = forceOf(cfg, movers) + (state.day < me.revoltTo ? cfg.revoltForce * 100 : 0);
  const guess = (x) => { // what this country believes the cell's defence is
    const o = state.owner[x];
    const t = map.terrain[x];
    const plain = (cfg.baseDefence + (t === MOUNTAIN ? cfg.terrainDefence.mountain : t === FOREST ? cfg.terrainDefence.forest : 0)) * 100;
    return Math.max(plain + (o >= 0 ? 200 : 0), memory.get(x) || 0);
  };
  const scored = targets.map((x) => {
    const o = state.owner[x];
    let value = 1 + (map.terrain[x] === MINE ? 1.5 : 0) + (o >= 0 ? 0.3 : 0.1);
    if (gang && o === leader) value += 0.8;
    return { x, need: Math.floor(guess(x) * 1.2) + 100, score: (value * (0.8 + 0.4 * rand())) / (guess(x) + 300) };
  }).sort((a, b) => b.score - a.score);
  const followers = Math.round(movers * g.listen);
  const strangers = movers - followers;
  // what the followers can carry, target by target
  const share = g.attack;
  let budget = Math.floor((force * followers * share) / movers);
  const chosen = [];
  for (const t of scored) {
    if (chosen.length >= cfg.maxCaptures) break;
    if (t.need <= budget) { chosen.push({ x: t.x, w: t.need }); budget -= t.need; }
  }
  if (!chosen.length && scored.length) chosen.push({ x: scored.reduce((a, b) => (a.need <= b.need ? a : b)).x, w: 1 }); // one all-in try
  const danger = border.map((x) => ({ x, w: 1 + (hot.get(x) || 0) * 3 })).sort((a, b) => b.w - a.w).slice(0, 3);
  const add = (map2, x, k) => { map2[x] = (map2[x] || 0) + k; };
  const groupSplit = [{ k: 'a', w: chosen.length ? share : 0 }, { k: 'd', w: danger.length ? g.defend : 0 }, { k: 'w', w: Math.max(0.05, 1 - share - g.defend) }].filter((o) => o.w > 0);
  split(followers, groupSplit, (o, k) => {
    if (o.k === 'a') split(k, chosen, (t, n) => add(out.attack, t.x, n));
    else if (o.k === 'd') split(k, danger, (t, n) => add(out.defend, t.x, n));
    else out.work += k;
  });
  for (let i = 0; i < strangers; i += 1) { // the others press what they like
    const r = rand();
    if (r < 0.5 && targets.length) add(out.attack, rand.pick(targets), 1);
    else if (r < 0.7 && border.length) add(out.defend, rand.pick(border), 1);
    else if (r < 0.9 || !front.size) out.work += 1;
    else add(out.scout, rand.pick([...front]), 1);
  }
  return out;
}

/**
 * Plays one season. Gives the final table and what happened each day. `gang` = everyone likes attacking the leader.
 * `spy(before, input, result, day)` sees every night (tests, measuring).
 */
export function playSeason(cfg, seed, { countries = 40, turnout = 'real', late = 6, sizes, gang = true, days = cfg.seasonDays, spy } = {}) {
  const rand = rng(seed * 7919 + 13);
  const map = makeMap(cfg, seed);
  const groups = makeGroups(rand, countries, { turnout, late, sizes, smallOutside: cfg.smallOutside });
  let state = emptyState(map);
  const memory = groups.map(() => new Map());
  const pacts = []; // { a, b, from, to }
  const traitorTo = groups.map(() => -1);
  const history = [];
  const daily = [];
  for (let day = 0; day < days; day += 1) {
    while (state.countries.length < groups.length && groups[state.countries.length].join <= day) {
      // the middle sites are kept for late joiners: a late start on the safe rim would be an advantage
      const i = state.countries.length;
      const first = groups.filter((g) => g.join === 0).length;
      const spare = groups.length - first;
      addCountry(cfg, map, state, { late: day > 0, site: !cfg.lateInside ? i : i < first ? i + spare : i - first });
    }
    const counts = cellCounts(state);
    const leader = counts.indexOf(Math.max(...counts));
    const live = new Set(pacts.filter((p) => day >= p.from && day < p.to).map((p) => (p.a < p.b ? `${p.a}-${p.b}` : `${p.b}-${p.a}`)));
    const input = { countries: {}, pacts: [...live].map((k) => k.split('-').map(Number)), betray: [] };
    const hot = daily.length ? daily[daily.length - 1].hot : new Map();
    const actors = [];
    state.countries.forEach((_, c) => {
      const mine = new Set([...live].filter((k) => k.split('-').map(Number).includes(c)));
      if (mine.size && rand() < 0.04 + 0.08 * (1 - groups[c].loyal)) { // stab a partner
        const k = rand.pick([...mine]);
        const other = k.split('-').map(Number).find((x) => x !== c);
        input.betray.push([c, other]);
        mine.delete(k);
      }
      input.countries[c] = plan(cfg, map, state, c, groups[c], { rand, counts, pacts: mine, memory: memory[c], hot, leader, gang });
      actors.push(c);
    });
    const before = state;
    const res = night(cfg, map, state, input);
    state = res.state;
    if (spy) spy(before, input, res, day, map);
    for (const [a, b] of res.events.betrayed) {
      traitorTo[a] = day + cfg.traitorDays;
      for (const p of pacts) if ((p.a === a && p.b === b) || (p.a === b && p.b === a)) p.to = Math.min(p.to, day + 1);
    }
    const hotNow = new Map();
    for (const [x, , who, , defence] of res.events.held) { hotNow.set(x, 1); memory[who].set(x, defence); }
    for (const c of actors) for (const x of Object.keys(input.countries[c].scout).map(Number)) memory[c].set(x, 500 + state.fort[x] * cfg.fortDefence * 100 + (map.terrain[x] === MOUNTAIN ? 1000 : map.terrain[x] === FOREST ? 500 : 0));
    // neighbours sign pacts for the next days
    const n2 = cellCounts(state);
    state.countries.forEach((_, c) => {
      if (rand() > 0.35 || pacts.filter((p) => p.to > day + 1 && (p.a === c || p.b === c)).length >= 3) return;
      const near = new Set();
      state.owner.forEach((o, x) => { if (o === c) for (const y of map.next[x]) if (state.owner[y] >= 0 && state.owner[y] !== c) near.add(state.owner[y]); });
      const ok = [...near].filter((d) => traitorTo[d] < day && !pacts.some((p) => p.to > day + 1 && ((p.a === c && p.b === d) || (p.a === d && p.b === c))) && pacts.filter((p) => p.to > day + 1 && (p.a === d || p.b === d)).length < 3);
      if (ok.length) { const d = rand.pick(ok); pacts.push({ a: c, b: d, from: day + 1, to: day + 1 + cfg.pactDays }); }
    });
    history.push(n2);
    const land = map.cells.length - cfg.water;
    daily.push({
      hot: hotNow,
      captures: res.events.taken.length,
      wars: res.events.taken.filter((t) => t[1] >= 0).length, // land taken from another country
      movedCountries: new Set(res.events.taken.flatMap((t) => [t[1], t[2]]).filter((c) => c >= 0)).size,
      owned: n2.reduce((s, x) => s + x, 0) / land,
      top: Math.max(...n2) / land,
      leader: n2.indexOf(Math.max(...n2)),
      alive: n2.filter((x) => x > 1).length,
      walls: state.fort.reduce((s, x) => s + x, 0),
      coins: Math.max(...state.countries.map((c) => c.coins)),
      betrayals: res.events.betrayed.length,
    });
  }
  const last = history.slice(-cfg.scoreDays);
  const table = state.countries.map((_, c) => ({ c, size: groups[c].size, listen: groups[c].listen, join: groups[c].join, score: last.reduce((s, h) => s + (h[c] || 0), 0) / last.length }))
    .sort((a, b) => b.score - a.score || a.c - b.c);
  table.forEach((r, i) => { r.rank = i + 1; });
  return { table, daily, map, state, groups };
}
