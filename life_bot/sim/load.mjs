// A crowded planet on the local SQLite: how long the bot's own functions take with many creatures.
//   node --import ./test/register.mjs sim/load.mjs [creatures, default 100000]
// It measures our queries, not Telegram's servers, whose speed and limits are not published.
import { setupDatabase, db, sql } from '../test/core/sdk/db.mjs';
import * as schema from '../tgcloud/schema.js';
import { litter, FIRST, traits } from '../tgcloud/lib/genome.js';

setupDatabase(schema);
const N = Number(process.argv[2]) || 100000;
const now = Math.floor(Date.now() / 1000);
const { ensurePlanet, census, planet } = await import('../tgcloud/lib/planet.js');
await ensurePlanet('load');
const parents = [];
await db.run(sql`BEGIN`);
for (let id = 1; id <= N; id += 1) {
  const p = id > 200 ? parents[Math.max(0, parents.length - 1 - Math.floor((id * 7919) % 4000))] : null;
  const genome = litter(p ? p.genome : FIRST, `l${id}`, { size: 1 })[0].genome;
  const born = now - Math.floor(((N - id) / N) * 60 * 86400);
  const tr = traits(genome);
  const dies = born + Math.min(tr.cap, tr.base + 3 * tr.touch);
  parents.push({ id, genome, gen: p ? p.gen + 1 : 1 });
  await db.run(sql`INSERT INTO life_creatures (imid, parent_id, gen, genome, bkey, lang, born_at, hatched_at, base_at, cap_at, dies_at, kin, deepest, next_at)
    VALUES (${`IM${id}`}, ${p ? p.id : 0}, ${p ? p.gen + 1 : 1}, ${genome}, ${`${(id * 2654435761 % 2 ** 32).toString(16).padStart(10, '0')}:1:0`}, 'fa', ${born}, ${born}, ${born + tr.base}, ${born + tr.cap}, ${dies}, ${N - id >> 6}, 1, ${dies > now ? now + 3600 + (id % 7200) : null})`);
  for (let k = 0; k < 3; k += 1) await db.run(sql`INSERT INTO life_links (creature_id, user_id, role, gain) VALUES (${id}, ${1000 + ((id * 31 + k * 977) % 50000)}, ${k ? 't' : 's'}, 3600)`);
}
await db.run(sql`COMMIT`);
const bytes = async () => Number((await db.get(sql`PRAGMA page_count`)).page_count) * Number((await db.get(sql`PRAGMA page_size`)).page_size);
const size = await bytes();

const { byId, touch, pack, nextDue } = await import('../tgcloud/lib/creatures.js');
const { onHatch, sweepSpecies } = await import('../tgcloud/lib/species.js');
const { ancestry } = await import('../tgcloud/lib/pages.js');
const { bear, tagOf, sentFrom, offspring } = await import('../tgcloud/lib/birth.js');
const { tree } = await import('../tgcloud/lib/tree.js');
await db.run(sql`UPDATE core_kv SET value = 1 WHERE key = 'life:open'`);
const p = await planet();
const last = await byId(N);
const ctx = { trace: [] };
const cases = {
  'خواندن یک موجود': () => byId(N - 5),
  'لمس': (i) => touch(last, 900000 + i, now),
  'سه بچهٔ پیشنهادی': (i) => offspring(p, last, tagOf(p.secret, i, last.id), 1),
  'سقف هر نفر از یک والد': (i) => sentFrom(last.id, tagOf(p.secret, i, last.id)),
  'تولد': (i) => bear(p, { parent: last.id, slot: 0, seq: 1, tag: tagOf(p.secret, i, last.id), key: `${tagOf(p.secret, i, last.id)}:1:0`, lab: 0 }, last, { imid: `N${i}`, via: 'chosen', lang: 'fa', now }),
  'باز شدن تخم (شمارش ۲۰۰ نیا)': (i) => onHatch(ctx, last, 800000 + i, now),
  'شجره‌نامه': () => ancestry(N),
  'کار بعدی کِی است': () => nextDue(),
  'فشرده‌سازی ۴۰ مرده': () => pack(now),
  'بررسی انقراض': () => sweepSpecies(ctx, now),
  'سرشماری': async (i) => census(now + 4000 * (i + 1)),
  'درخت مینی‌اپ': () => tree({}, { id: 1000, lang: 'fa' }),
};
console.log(`${N} creatures, generation ${last.gen}\n\n| کار | میانگین | بدترین |\n|---|---|---|`);
for (const [name, fn] of Object.entries(cases)) {
  const ms = [];
  for (let i = 0; i < 20; i += 1) {
    const t = process.hrtime.bigint();
    await fn(i);
    ms.push(Number(process.hrtime.bigint() - t) / 1e6);
  }
  console.log(`| ${name} | ${(ms.reduce((a, b) => a + b) / ms.length).toFixed(1)} ms | ${Math.max(...ms).toFixed(1)} ms |`);
}
// What packing gives back: every dead creature packed, the freed pages counted.
await db.run(sql`UPDATE life_creatures SET dies_at = dies_at - ${400 * 86400}, next_at = NULL`);
while ((await pack(now, 2000)) > 0) ;
await db.run(sql`VACUUM`);
console.log(`\nهر موجود با ۳ ارتباط: ${Math.round(size / N)} بایت · بعد از فشرده‌سازی: ${Math.round((await bytes()) / N)} بایت`);
