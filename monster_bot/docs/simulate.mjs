#!/usr/bin/env node
// Phase 0 balance simulation (no bot code, no dependencies): node monster_bot/docs/simulate.mjs
// Same seed, same numbers. The activity model below is an ASSUMPTION (nobody has measured the owner's groups):
// conversations of a few people, short gaps, a heavy-tailed share per member, a day/evening rhythm.
const RULES = {
  cooldown: 20, personCap: 40, goalPerActive: 5, goalMin: 20, goalMax: 400, capRatio: 1.5,
  goalSatiety: 60, goalXp: 100, decayPerHour: 2,
  sampleAfterCap: 5, // after the group's daily cap, 1 message in 5 is still counted (weight 5) for the personality
  sampleHuge: 25, hugeAfter: 3000, // after 3000 messages in a day, 1 in 25 (weight 25)
};
const DAYS = 60;

function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const normal = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const expo = (r, mean) => -Math.log(1 - r()) * mean;
function pick(r, cum) { const x = r() * cum[cum.length - 1]; let lo = 0, hi = cum.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < x) lo = m + 1; else hi = m; } return lo; }
const cumulative = (w) => { let s = 0; return w.map((x) => (s += x)); };
const HOURS = cumulative([5, 4, 3, 2, 1, 0.5, 0.5, 1, 2, 3, 4, 4, 5, 5, 4, 4, 5, 6, 7, 8, 9, 10, 9, 7]);

/** One day of messages: [second of day, member], in order. */
function dayOf(r, members, perDay) {
  const target = Math.max(0, Math.round(perDay * Math.exp(0.35 * normal(r) - 0.06)));
  const out = [];
  while (out.length < target) {
    let t = pick(r, HOURS) * 3600 + r() * 3600;
    const people = Array.from({ length: 2 + Math.floor(r() * 3) }, () => pick(r, members));
    for (let n = 4 + Math.floor(expo(r, 14)); n > 0 && out.length < target; n -= 1) {
      out.push([Math.min(86399, Math.floor(t)), people[Math.floor(r() * people.length)]]);
      t += 1 + expo(r, 14);
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}

function levelOf(xp) { return Math.floor((1 + Math.sqrt(1 + (8 * xp) / 100)) / 2); }

/** goalBy 'week': different members counted in the last 7 days (the brief); 'day': their mean number per day. */
function simulate({ size, perDay, seed, goalBy = 'week' }) {
  const r = rng(seed);
  const members = cumulative(Array.from({ length: size }, () => Math.exp((size > 20 ? 1.6 : 0.7) * normal(r))));
  let sat = 60, satAt = 0, xp = 0;
  const seen = []; // per day: Set of counted members
  const s = { msgs: 0, food: 0, goal: 0, active: 0, reached: 0, asleep: 0, satSum: 0, writes: 0, reads: 0, night: 0, nightFood: 0, food1: 0, nightW: 0, w: 0, lvl30: 0 };
  for (let d = 0; d < DAYS; d += 1) {
    const week = seen.slice(-7);
    const active = goalBy === 'week' ? new Set(week.flatMap((x) => [...x])).size : Math.round(week.reduce((n, x) => n + x.size, 0) / Math.max(1, week.length));
    const goal = Math.min(RULES.goalMax, Math.max(RULES.goalMin, RULES.goalPerActive * active));
    const cap = Math.floor(goal * RULES.capRatio);
    const last = new Map(), food = new Map(), today = new Set();
    let total = 0, n = 0;
    for (const [sec, m] of dayOf(r, members, perDay)) {
      n += 1; s.msgs += 1; s.reads += 1;
      const night = sec < 5 * 3600 ? 1 : 0;
      s.night += night;
      const full = total >= cap;
      const every = !full ? 1 : n > RULES.hugeAfter ? RULES.sampleHuge : RULES.sampleAfterCap;
      if (every > 1 && n % every) continue;
      if (last.has(m) && sec - last.get(m) < RULES.cooldown) continue;
      if (!full && (food.get(m) || 0) >= RULES.personCap) continue;
      last.set(m, sec); today.add(m);
      s.writes += 2; // the member's day row, the group's row
      s.nightW += night * every; s.w += every;
      if (full) continue;
      food.set(m, (food.get(m) || 0) + 1);
      total += 1; s.nightFood += night;
      const now = d * 86400 + sec;
      const h = (now - satAt) / 3600;
      s.asleep += Math.max(0, h - sat / RULES.decayPerHour);
      sat = Math.min(100, Math.max(0, sat - h * RULES.decayPerHour) + RULES.goalSatiety / goal);
      satAt = now; xp += RULES.goalXp / goal;
    }
    seen.push(today);
    s.writes += 2; // the day's roll-over
    s.food += total; s.goal += goal; s.active += active; s.reached += total >= goal ? 1 : 0;
    s.satSum += Math.max(0, sat - ((d + 1) * 86400 - satAt) / 3600 * RULES.decayPerHour);
    if (d === 29) s.lvl30 = levelOf(xp);
  }
  return { size, perDay, active: s.active / DAYS, goal: s.goal / DAYS, food: s.food / DAYS, reached: s.reached / DAYS, sat: s.satSum / DAYS,
    asleep: s.asleep / (DAYS * 24), lvl30: s.lvl30, lvl60: levelOf(xp), writes: s.writes / DAYS, reads: s.reads / DAYS,
    night: s.night / s.msgs, nightFood: s.nightFood / Math.max(1, s.food), nightW: s.nightW / Math.max(1, s.w) };
}

const pct = (x) => `${Math.round(100 * x)}%`;
const mean = (rows, k) => rows.reduce((a, x) => a + x[k], 0) / rows.length;
console.log(`# Life (${DAYS} days, mean of 20 groups each)\n`);
console.log('| members | messages/day | active in 7 days | goal | food/day | goal reached | satiety at midnight | asleep | level day 30 / 60 | DB writes/day | writes/message |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
const bias = [];
const GROUPS = [[5, 15], [5, 60], [5, 200], [50, 60], [50, 250], [50, 1000], [500, 300], [500, 1500], [500, 8000]];
const runs = (size, perDay, goalBy) => Array.from({ length: 20 }, (_, i) => simulate({ size, perDay, seed: size * 1000 + perDay * 7 + i, goalBy }));
for (const [size, perDay] of GROUPS) {
  const rows = runs(size, perDay, 'week');
  const v = (k) => mean(rows, k);
  console.log(`| ${size} | ${perDay} | ${v('active').toFixed(0)} | ${v('goal').toFixed(0)} | ${v('food').toFixed(0)} | ${pct(v('reached'))} | ${v('sat').toFixed(0)} | ${pct(v('asleep'))} | ${v('lvl30').toFixed(1)} / ${v('lvl60').toFixed(1)} | ${v('writes').toFixed(0)} | ${(v('writes') / v('reads')).toFixed(2)} |`);
  bias.push(`| ${size} | ${perDay} | ${pct(v('night'))} | ${pct(v('nightFood'))} | ${pct(v('nightW'))} |`);
}
console.log('\n# Night share: what really happened, counting only until the daily cap, counting with samples after the cap\n');
console.log('| members | messages/day | real | only until the cap | with samples |\n|---|---|---|---|---|');
console.log(bias.join('\n'));
console.log('\n# The goal from the mean number of active members per day, instead of everyone seen in 7 days\n');
console.log('| members | messages/day | goal | food/day | goal reached | asleep | level day 30 / 60 |\n|---|---|---|---|---|---|---|');
for (const [size, perDay] of GROUPS) {
  const rows = runs(size, perDay, 'day'), v = (k) => mean(rows, k);
  console.log(`| ${size} | ${perDay} | ${v('goal').toFixed(0)} | ${v('food').toFixed(0)} | ${pct(v('reached'))} | ${pct(v('asleep'))} | ${v('lvl30').toFixed(1)} / ${v('lvl60').toFixed(1)} |`);
}

// ---------- personality: raw shares against shares relative to a usual group ----------
const TRAITS = ['night', 'fun', 'voice', 'media', 'long', 'reply'];
const USUAL = [0.12, 0.15, 0.03, 0.08, 0.06, 0.30]; // assumed shares of a usual group; to be measured in phase 2
{
  const r = rng(77);
  const raw = new Array(6).fill(0), rel = new Array(6).fill(0), N = 20000;
  for (let i = 0; i < N; i += 1) {
    const share = USUAL.map((u) => Math.min(0.95, u * Math.exp(0.6 * normal(r))));
    raw[share.indexOf(Math.max(...share))] += 1;
    const q = share.map((x, j) => x / USUAL[j]);
    rel[q.indexOf(Math.max(...q))] += 1;
  }
  console.log('\n# Personality of 20,000 random groups\n');
  console.log(`| method | ${TRAITS.join(' | ')} |\n|---|---|---|---|---|---|---|`);
  console.log(`| largest raw share | ${raw.map((x) => pct(x / N)).join(' | ')} |\n| largest share relative to usual | ${rel.map((x) => pct(x / N)).join(' | ')} |`);
}

// ---------- battle: every combination of three rounds, exactly ----------
// moves 0 attack, 1 defend, 2 trick: attack > trick > defend > attack
const B = { win: 100, draw: 50, ability: 15, level: 10, satiety: 10, luck: 30 };
const wins = (a, b) => (a === 0 && b === 2) || (a === 2 && b === 1) || (a === 1 && b === 0);
const KINDS = ['night', 'clown', 'singer', 'hunter', 'philosopher', 'warrior'];
/** Each ability pays B.ability where random play makes it happen once in three battles on average. */
function ability(kind, res, mine) {
  if (kind === 'night') return res[0] === -1 ? 1 : 0; // lost the first round
  if (kind === 'singer') return res[0] === 0 ? 1 : 0; // drew the first round
  if (kind === 'hunter') return res[2] === 1 ? 1 : 0; // won the last round
  const move = { clown: 2, philosopher: 1, warrior: 0 }[kind];
  return res.reduce((n, x, i) => n + (x === 1 && mine[i] === move ? 1 : 0), 0);
}
/** P(luck difference makes d + luckA - luckB > 0), = 0 : luck is an integer 0..B.luck for each side. */
function outcome(d) {
  let w = 0, t = 0; const n = B.luck + 1;
  for (let x = 0; x < n; x += 1) for (let y = 0; y < n; y += 1) { const v = d + x - y; if (v > 0) w += 1; else if (v === 0) t += 1; }
  return [w / (n * n), t / (n * n)];
}
const cache = new Map();
const odds = (d) => { if (!cache.has(d)) cache.set(d, outcome(d)); return cache.get(d); };
/** a, b: { kind, mix: [p attack, p defend, p trick], bonus } -> { win, tie } for a. */
function battle(a, b) {
  let win = 0, tie = 0;
  for (let i = 0; i < 729; i += 1) {
    const x = [i % 3, Math.floor(i / 3) % 3, Math.floor(i / 9) % 3], y = [Math.floor(i / 27) % 3, Math.floor(i / 81) % 3, Math.floor(i / 243) % 3];
    const p = x.reduce((q, m) => q * a.mix[m], 1) * y.reduce((q, m) => q * b.mix[m], 1);
    if (!p) continue;
    const ra = x.map((m, k) => (wins(m, y[k]) ? 1 : wins(y[k], m) ? -1 : 0)), rb = ra.map((v) => -v);
    const score = (res) => res.reduce((n, v) => n + (v === 1 ? B.win : v === 0 ? B.draw : 0), 0);
    const d = score(ra) - score(rb) + B.ability * (ability(a.kind, ra, x) - ability(b.kind, rb, y)) + (a.bonus || 0) - (b.bonus || 0);
    const [w, t] = odds(d); win += p * w; tie += p * t;
  }
  return { win, tie };
}
const EVEN = [1 / 3, 1 / 3, 1 / 3];
const LEAN = { night: EVEN, singer: EVEN, hunter: EVEN, clown: [0.2, 0.2, 0.6], philosopher: [0.2, 0.6, 0.2], warrior: [0.6, 0.2, 0.2] };
const cell = (o) => `${(100 * (o.win + o.tie / 2)).toFixed(1)}`;
console.log('\n# Battle: win % of the row against the column (a tie counts half), random moves, equal strength\n');
console.log(`| | ${KINDS.join(' | ')} | mean |\n|---|---|---|---|---|---|---|---|`);
for (const a of KINDS) { const o = KINDS.map((b) => battle({ kind: a, mix: EVEN }, { kind: b, mix: EVEN })); console.log(`| ${a} | ${o.map(cell).join(' | ')} | ${(o.reduce((s, q) => s + 100 * (q.win + q.tie / 2), 0) / 6).toFixed(1)} |`); }
console.log('\n# The same when groups play their own ability\'s move 60% of the time\n');
console.log(`| | ${KINDS.join(' | ')} | mean |\n|---|---|---|---|---|---|---|---|`);
for (const a of KINDS) { const o = KINDS.map((b) => battle({ kind: a, mix: LEAN[a] }, { kind: b, mix: LEAN[b] })); console.log(`| ${a} | ${o.map(cell).join(' | ')} | ${(o.reduce((s, q) => s + 100 * (q.win + q.tie / 2), 0) / 6).toFixed(1)} |`); }
console.log('\n# Strength: the stronger side\'s win % (random moves, no ability difference)\n');
for (const [name, bonus] of [['equal', 0], ['full satiety against zero', B.satiety], ['highest level bonus and full satiety against none', B.satiety + B.level]]) {
  const o = battle({ kind: 'hunter', mix: EVEN, bonus }, { kind: 'hunter', mix: EVEN });
  console.log(`- ${name}: ${cell(o)}% (exact ties ${(100 * o.tie).toFixed(1)}%)`);
}
{
  const o = battle({ kind: 'hunter', mix: EVEN, bonus: 0 }, { kind: 'warrior', mix: [1, 0, 0], bonus: B.satiety + B.level });
  const c = battle({ kind: 'hunter', mix: [0, 1, 0], bonus: 0 }, { kind: 'warrior', mix: [1, 0, 0], bonus: B.satiety + B.level });
  console.log(`- the strongest warrior that always attacks, against the weakest monster: random moves beat it ${cell(o)}%, always defending beats it ${cell(c)}%`);
}

// ---------- months to a level ----------
console.log('\n# Days to a level (100 XP a day at the goal, 150 at the cap)\n\n| level | total XP | at the goal | at the cap | goal + one battle a day (win 40, draw 20, loss 10 XP: 24 on average) |\n|---|---|---|---|---|');
for (const n of [5, 10, 20]) { const x = 50 * n * (n - 1); console.log(`| ${n} | ${x} | ${Math.ceil(x / 100)} | ${Math.ceil(x / 150)} | ${Math.ceil(x / 124)} |`); }
