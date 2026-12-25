// A planet without Telegram: the bot's real genes and laws (tgcloud/lib/genome.js, rules.js) with simulated people.
//   node sim/evolve.mjs            every scenario, as a Markdown table
//   node sim/evolve.mjs bodies     50 creatures alive at the end of the "mixed" run
// People have a limited number of looks a day (attention). That, not a hidden rule, is what stops an explosion.
import { draw } from '../tgcloud/lib/body.js';
import { distance, FIRST, GENES, litter, lookKey, randomFrom, sleep, traits } from '../tgcloud/lib/genome.js';
import * as R from '../tgcloud/lib/rules.js';

const H = 3600;
const gene = (g, name) => parseInt(g[GENES.indexOf(name)], 36);

/** How each kind of person picks one of the offered children. */
const TASTES = {
  random: (kids, parent, rnd) => kids[Math.floor(rnd() * kids.length)],
  strange: (kids, parent) => best(kids, (k) => distance(k.genome, parent)),
  ornate: (kids) => best(kids, (k) => gene(k.genome, 'eyes') + (Number(lookKey(k.genome)[4]) > 0 ? 9 : 0) + (Number(lookKey(k.genome)[5]) > 0 ? 9 : 0) + (Number(lookKey(k.genome)[6]) > 0 ? 9 : 0)),
  plain: (kids) => best(kids, (k) => -gene(k.genome, 'eyes') - gene(k.genome, 'pattern')),
  longlife: (kids) => best(kids, (k) => traits(k.genome).cap),
  fertile: (kids) => best(kids, (k) => traits(k.genome).brood),
};
function best(kids, score) {
  return kids.reduce((a, b) => (score(b) > score(a) ? b : a));
}

export const SCENARIOS = {
  'مخلوط (اصلی)': { tastes: ['random', 'strange', 'ornate', 'plain', 'longlife', 'fertile'] },
  'انتخاب تصادفی': { tastes: ['random'] },
  'همه عجیب‌پسند': { tastes: ['strange'] },
  'همه پرزاد‌پسند': { tastes: ['fertile'] },
  'همه پرعمر‌پسند': { tastes: ['longlife'] },
  'فقط چت دونفره': { tastes: ['random', 'strange', 'ornate'], groups: 0 },
  'فقط دونفره، علاقه‌مند': { tastes: ['random', 'strange', 'ornate'], groups: 0, send: 0.45 },
  'آدم‌های خیلی فعال': { tastes: ['random', 'strange', 'ornate'], send: 0.45, attention: 20 },
  'آدم‌های کم‌حوصله': { tastes: ['random', 'strange', 'ornate'], send: 0.12, attention: 4 },
};

export function simulate({ tastes, seed = 'planet', people = 600, groups = 2, send = 0.28, touch = 0.6, open = 0.75, attention = 8, days = 260, founders = 150, founderDays = 20, maxGen = 0 }) {
  const rnd = randomFrom(seed);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  // chats: private ones between two people, and groups of 5-16
  const chats = [];
  const mine = Array.from({ length: people }, () => []);
  const addChat = (members) => {
    const id = chats.push(members) - 1;
    for (const m of members) mine[m].push(id);
  };
  for (let p = 0; p < people; p += 1) for (let k = 0; k < 3; k += 1) addChat([p, (p + 1 + Math.floor(rnd() * (people - 1))) % people]);
  for (let k = 0; k < (people * groups) / 10; k += 1) addChat([...new Set(Array.from({ length: 5 + Math.floor(rnd() * 12) }, () => Math.floor(rnd() * people)))]);
  const taste = Array.from({ length: people }, (_, i) => TASTES[tastes[i % tastes.length]]);
  const looked = new Map(); // `${person}:${day}` -> looks used
  const births = new Map();

  const events = Array.from({ length: days * 24 + 1 }, () => []);
  const later = (hour, ev) => { if (hour <= days * 24) events[hour].push(ev); };
  const wait = () => 1 + Math.floor(-Math.log(1 - rnd()) * 9);
  const all = [];
  const species = [{ proto: FIRST, born: 0, last: 0 }];
  const branches = new Map();
  let id = 0;

  const lay = (genome, parent, chat, sender, hour) => {
    id += 1;
    const c = { id, genome, parent, chat, sender, gen: parent ? parent.gen + 1 : 1, laid: hour, kids: 0, by: new Map(), species: parent ? parent.species : 0, branch: parent ? parent.branch : 0 };
    for (const m of chats[chat]) if (m !== sender) later(hour + wait(), { m, c });
    return c;
  };
  const see = (m, hour) => {
    const k = `${m}:${Math.floor(hour / 24)}`;
    const n = looked.get(k) || 0;
    if (n >= attention) return false;
    looked.set(k, n + 1);
    return true;
  };
  const hatch = (c, m, hour) => {
    const t = traits(c.genome);
    c.hatched = hour;
    c.base = hour + t.base / H;
    c.cap = hour + t.cap / H;
    c.dies = Math.min(c.cap, c.base + t.touch / H);
    c.brood = t.brood;
    c.touched = new Set([m]);
    all.push(c);
    // species, by the bot's rule (species.js)
    const far = distance(c.genome, species[c.species].proto) > R.SPECIES_DISTANCE;
    if (!far) c.branch = 0;
    else if (!c.branch) { c.branch = c.id; branches.set(c.id, { proto: c.genome, members: [], people: new Set() }); }
    if (c.branch) {
      const b = branches.get(c.branch);
      if (b.species !== undefined) { c.species = b.species; c.branch = 0; } else {
        b.members.push(c);
        b.people.add(m);
        if (b.members.length >= R.SPECIES_MEMBERS && b.people.size >= R.SPECIES_PEOPLE) {
          b.species = species.push({ proto: b.proto, born: hour, last: hour }) - 1;
          for (const x of b.members) if (x.branch === c.branch) { x.species = b.species; if (x !== c) x.branch = 0; }
          c.branch = 0;
        }
      }
    }
    for (const x of chats[c.chat]) if (x !== m) later(hour + wait(), { m: x, c });
    if (rnd() < 0.5) later(hour + wait(), { m, c }); // whoever opened it may come back too
    maybeSend(c, m, hour);
  };
  const maybeSend = (c, m, hour) => {
    if (rnd() >= send || c.kids >= c.brood || hour >= c.dies) return;
    const day = `${m}:${Math.floor(hour / 24)}`;
    const n = c.by.get(m) || 0;
    if (n >= R.PER_PARENT || (births.get(day) || 0) >= R.PER_DAY) return;
    const kids = litter(c.genome, `${seed}|${c.id}|${m}|${n}`);
    const kid = taste[m](kids, c.genome, rnd);
    const chat = pick(mine[m]);
    c.by.set(m, n + 1);
    births.set(day, (births.get(day) || 0) + 1);
    c.kids += 1;
    lay(kid.genome, c, chat, m, hour);
  };

  const curve = [];
  let deepest = 0;
  for (let hour = 0; hour <= days * 24; hour += 1) {
    if (hour < founderDays * 24 && rnd() < founders / (founderDays * 24)) {
      const m = Math.floor(rnd() * people);
      lay(litter(FIRST, `${seed}|cell|${hour}`, { size: 1 })[0].genome, null, pick(mine[m]), m, hour);
    }
    for (const { m, c } of events[hour]) {
      if (c.hatched === undefined) {
        if (hour - c.laid >= R.EGG_SEC / H || m === c.sender || !see(m, hour)) continue;
        if (rnd() < open) hatch(c, m, hour);
        continue;
      }
      if (hour >= c.dies || !see(m, hour)) continue;
      if (!c.touched.has(m) && rnd() < touch) {
        c.touched.add(m);
        const half = sleep(c.genome, hour * H).asleep ? R.SLEEP_TOUCH : 1;
        c.dies = Math.min(c.cap, c.dies + (traits(c.genome).touch / H) * half);
      }
      maybeSend(c, m, hour);
      if (rnd() < 0.5) later(hour + wait(), { m, c }); // comes back to look at it
    }
    if (hour % 24 === 0) {
      const alive = all.filter((c) => c.dies > hour);
      for (const c of alive) { species[c.species].last = hour; deepest = Math.max(deepest, c.gen); }
      curve.push(alive.length);
      if (!alive.length && hour > founderDays * 24) break;
      if (maxGen && deepest >= maxGen) break;
      for (let i = all.length - 1; i >= 0; i -= 1) if (all[i].dies <= hour) { all[i] = all[all.length - 1]; all.pop(); }
    }
  }
  const alive = all;
  const sample = Array.from({ length: Math.min(400, alive.length) }, () => pick(alive));
  let far = 0;
  for (let i = 1; i < sample.length; i += 1) far += distance(sample[i].genome, sample[i - 1].genome);
  const mean = (f) => (alive.length ? alive.reduce((a, c) => a + f(c), 0) / alive.length : 0);
  const steady = curve.slice(Math.floor(curve.length / 3));
  const hourEnd = (curve.length - 1) * 24;
  return {
    alive, born: id, days: curve.length - 1, deepest, curve,
    low: Math.min(...steady), high: Math.max(...steady),
    looks: new Set(alive.map((c) => lookKey(c.genome))).size,
    spread: sample.length > 1 ? far / (sample.length - 1) : 0,
    species: species.length, living: species.filter((s) => s.last >= hourEnd).length,
    cap: mean((c) => traits(c.genome).cap / 86400), brood: mean((c) => traits(c.genome).brood), touch: mean((c) => traits(c.genome).touch / H), rate: mean((c) => traits(c.genome).rate * 100),
  };
}

export function table(rows) {
  const out = ['| آدم‌ها | روز | عمیق‌ترین نسل | تولد | زنده در دو‌سوم آخر | شکل‌های متفاوتِ زنده | فاصلهٔ ژنی میانگین | گونه‌ها (زنده) | سقف عمر | بچه | انرژی لمس | جهش |', '|---|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const [name, r] of rows) out.push(`| ${name} | ${r.days} | ${r.deepest} | ${r.born} | ${r.low} تا ${r.high} | ${r.looks} از ${r.alive.length} | ${r.spread.toFixed(1)} | ${r.species} (${r.living}) | ${r.cap.toFixed(1)} روز | ${r.brood.toFixed(1)} | ${r.touch.toFixed(0)} ساعت | ${r.rate.toFixed(1)}٪ |`);
  return out.join('\n');
}

export function bodies(alive, n = 50, perRow = 5) {
  const step = Math.max(1, Math.floor(alive.length / n));
  const chosen = alive.filter((_, i) => i % step === 0).slice(0, n);
  const out = [];
  for (let i = 0; i < chosen.length; i += perRow) {
    const ds = chosen.slice(i, i + perRow).map((c) => [...draw(c.genome, 'adult'), `gen ${c.gen}`]);
    const h = Math.max(...ds.map((d) => d.length));
    for (let k = 0; k < h; k += 1) out.push(ds.map((d) => (d[k - (h - d.length)] || '').padEnd(15)).join('').trimEnd());
    out.push('');
  }
  return out.join('\n');
}

if (process.argv[1] && process.argv[1].endsWith('evolve.mjs')) {
  if (process.argv[2] === 'bodies') console.log(bodies(simulate(SCENARIOS['مخلوط (اصلی)']).alive));
  else {
    // One process per scenario, at most one per processor.
    const { spawn } = await import('node:child_process');
    const { availableParallelism } = await import('node:os');
    const names = Object.keys(SCENARIOS);
    if (process.argv[2] === 'one') {
      const { alive, ...r } = simulate(SCENARIOS[names[Number(process.argv[3])]]);
      console.log(JSON.stringify({ ...r, alive: { length: alive.length } }));
    } else {
      const rows = [];
      const queue = names.map((_, i) => i);
      const work = async () => {
        while (queue.length) {
          const i = queue.shift();
          rows[i] = await new Promise((resolve) => {
            let out = '';
            const child = spawn(process.execPath, [...process.execArgv, process.argv[1], 'one', String(i)]);
            child.stdout.on('data', (d) => { out += d; });
            child.on('close', () => resolve([names[i], JSON.parse(out)]));
          });
        }
      };
      await Promise.all(Array.from({ length: Math.min(names.length, availableParallelism()) }, work));
      console.log(table(rows));
    }
  }
}
