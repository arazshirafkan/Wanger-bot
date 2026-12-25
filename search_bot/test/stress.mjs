// The stress test (not in npm test, it takes a minute): the bot's own modules on a big made-up directory in
// node:sqlite, with every statement's plan checked: none may walk a whole table. Times are this computer's, not
// Telegram's (docs/probe/run.mjs bench measures there).
//   node --no-warnings --import ./test/core/sdk/register.mjs test/stress.mjs [entries=100000]
import { performance } from 'node:perf_hooks';
import { createHarness, lastScreen } from './core/harness.mjs';
import { db, sql, statements } from './core/sdk/db.mjs';
import { entry, SETS } from '../docs/bench/data.mjs';

const TOTAL = Number(process.argv[2] || 100000);
const h = await createHarness(new URL('..', import.meta.url), { bare: false });
const E = await import('../tgcloud/lib/entries.js');
const { search } = await import('../tgcloud/lib/engine.js');
const { deletes } = await import('../tgcloud/lib/normalize.js');
const now = E.nowSec();
const dfs = new Map();
const chunk = async (table, cols, rows) => {
  const values = cols.split(',').map((c, i) => `json_extract(value, '$[${i}]')`).join(', ');
  await db.run(sql`INSERT OR IGNORE INTO ${sql.raw(`${table} (${cols}) SELECT ${values}`)} FROM json_each(${JSON.stringify(rows)})`);
};
await db.run(sql`BEGIN`);
for (let id = 1; id <= TOTAL;) {
  const es = [];
  const ps = [];
  for (let k = 0; k < 500 && id <= TOTAL; k += 1, id += 1) {
    const x = entry(id);
    const words = [...x.w.keys()];
    es.push([id, -1006000000000 - id, `u${id}`, `u${id}`, x.kind, x.cat, 'fa', `کانال ${words.slice(0, 3).join(' ')}`, 'توضیح ساختگی برای آزمایش سرعت', '', id % 60000, x.size, 'live', x.r, JSON.stringify([x.r, x.kind, x.cat, x.size, 'fa', ...words]), now - (id % 3000000), now, id]);
    for (const [w, weight] of x.w) {
      ps.push([w, x.r, id, weight, x.kind, x.cat, x.size, 'fa']);
      dfs.set(w, (dfs.get(w) || 0) + 1);
    }
  }
  await chunk('entries', 'id, chat_id, ukey, username, kind, cat, lang, title, about, keywords, members, size, status, r, terms, checked_at, created_at, rev', es);
  await chunk('posts', 'term, r, entry_id, w, kind, cat, size, lang', ps);
}
const terms = [...dfs];
for (let i = 0; i < terms.length; i += 200) {
  await chunk('terms', 'term, df', terms.slice(i, i + 200));
  await chunk('typos', 'del, term', terms.slice(i, i + 200).filter(([t]) => t.length >= 4).flatMap(([t]) => deletes(t).map((d) => [d, t])));
}
await db.run(sql`COMMIT`);
console.log(`${TOTAL} entries, ${terms.length} words`);

const scans = new Set();
const watch = async (name, fn, times = 15) => {
  const ms = [];
  let count = 0;
  for (let i = 0; i < times; i += 1) {
    statements.on = true;
    statements.list = [];
    const a = performance.now();
    await fn(i);
    ms.push(performance.now() - a);
    count = Math.max(count, statements.list.length);
    statements.on = false;
    if (i < 2) {
      for (const s of statements.list) {
        if (!/^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)/i.test(s)) continue;
        for (const p of await db.all(sql.raw(`EXPLAIN QUERY PLAN ${s.replace(/[?:@$]\w+|\?/g, "NULL")}`))) {
          // Small tables and derived tables are fine to walk; the directory's own tables aren't.
          if (/^SCAN (entries|posts|terms|typos|e|t|votes|reports|people|saved|entry_days|search_seen)\b/.test(p.detail) && !/USING (COVERING )?INDEX/.test(p.detail)) scans.add(`${name}: ${p.detail} in ${s.replace(/\s+/g, ' ').slice(0, 140)}`);
        }
      }
    }
  }
  ms.sort((a, b) => a - b);
  console.log(`${name.padEnd(28)} middle ${ms[Math.floor(ms.length / 2)].toFixed(1)} ms, slowest ${ms[ms.length - 1].toFixed(1)} ms, at most ${count} statements`);
};
for (const [name, list] of Object.entries(SETS)) await watch(name, (i) => search(...list[i % list.length]));
const u = h.user(5001);
const owner = h.user(h.config.OWNERS[0]);
await u.send('/start');
const health = await import('../tgcloud/lib/health.js');
let shown;
await watch('a search message', async () => {
  shown = lastScreen((await u.send('آشپزی گیاهی')).calls);
  h.advance(10);
});
const first = shown.data[0][0].slice(2);
await watch('a card', () => u.press(`e:${first}`));
await watch('a good channel', () => u.press('g'));
await watch('gems', () => u.press('gm'));
await watch('a category, page 1', () => u.press('c:3:0'));
await watch('the owner panel', () => owner.send('/admin'));
await watch('readiness', () => owner.press('rd'));
await watch('the queue', () => owner.press('q:0'));
await watch('an edit', (i) => E.update(1000 + i, { title: `نام تازهٔ شمارهٔ ${i}` }));
await watch('hide', (i) => E.hide(2000 + i, 'reports'));
await watch('a health round', async () => {
  h.advance(900);
  await health.round();
}, 3);
await watch('/delete_me', async () => {
  await u.send('/start');
  await u.press('delete_me:yes');
}, 3);
await h.close();
console.log(scans.size ? `whole-table reads:\n  ${[...scans].join('\n  ')}` : 'no statement walks a whole table');
process.exit(scans.size ? 1 : 0);
