#!/usr/bin/env node
// Phase 0: how fast is the word table with a big directory? Made-up data only.
//   node --no-warnings search_bot/docs/bench/bench.mjs [entries=100000]
import { DatabaseSync } from 'node:sqlite';
import { DDL, search } from './engine.mjs';
import { entry, pick, reseed, SETS as COMMON_SETS, typoRows } from './data.mjs';

const N = Number(process.argv[2] || 100000);
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA cache_size = -200000');
for (const s of DDL) db.exec(s);
const insE = db.prepare('INSERT INTO entries VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
const insP = db.prepare('INSERT INTO posts VALUES (?,?,?,?,?,?,?)');
const dfs = new Map();
let postings = 0;
let t = performance.now();
db.exec('BEGIN');
for (let id = 1; id <= N; id += 1) {
  const { row, w, r, kind, cat, size } = entry(id);
  insE.run(...row);
  for (const [term, weight] of w) {
    insP.run(term, r, id, weight, kind, cat, size);
    dfs.set(term, (dfs.get(term) || 0) + 1);
    postings += 1;
  }
}
const insT = db.prepare('INSERT INTO terms VALUES (?,?)');
const insY = db.prepare('INSERT OR IGNORE INTO typos VALUES (?,?)');
let typos = 0;
for (const [term, df] of dfs) {
  insT.run(term, df);
  for (const y of typoRows(term)) typos += Number(insY.run(...y).changes);
}
db.exec('COMMIT');
const mb = (db.prepare('PRAGMA page_count').get().page_count * db.prepare('PRAGMA page_size').get().page_size) / 1e6;
console.log(`${N} entries, ${postings} word rows (${(postings / N).toFixed(1)} per entry), ${dfs.size} words, ${typos} typo rows, ${mb.toFixed(0)} MB, built in ${((performance.now() - t) / 1000).toFixed(1)} s`);
console.log(`most common words: ${[...dfs].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w, n]) => `${w} ${n}`).join(', ')}`);

let statements = 0;
const plans = new Set();
const api = {
  all: async (sql, ...p) => {
    statements += 1;
    for (const x of db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...p)) if (/^SCAN (?!p$|\(|t$)/.test(x.detail) && !/subquery|CONSTANT/i.test(x.detail)) plans.add(x.detail);
    return db.prepare(sql).all(...p);
  },
};
reseed(1);
const used = [...dfs.keys()].filter((w) => w.length >= 6);
const some = Array.from({ length: 200 }, () => pick(used));
const SETS = {
  ...COMMON_SETS,
  'rare word': some.map((w) => [w]),
  'rare word with a typo': some.map((w) => [w.slice(0, 2) + w.slice(3)]), // a letter is missing
};
for (const [name, list] of Object.entries(SETS)) {
  const ms = [];
  let st = 0;
  let empty = 0;
  for (const [text, opt] of list) {
    await search(api, text, opt); // warm
    for (let i = 0; i < Math.ceil(40 / list.length); i += 1) {
      statements = 0;
      const a = performance.now();
      const r = await search({ all: async (s, ...p) => { statements += 1; return db.prepare(s).all(...p); } }, text, opt);
      ms.push(performance.now() - a);
      st = Math.max(st, statements);
      if (!r.rows.length) empty += 1;
    }
  }
  ms.sort((a, b) => a - b);
  console.log(`${name.padEnd(26)} p50 ${ms[Math.floor(ms.length / 2)].toFixed(1)} ms   p95 ${ms[Math.floor(ms.length * 0.95)].toFixed(1)} ms   statements ≤ ${st}   empty ${empty}/${ms.length}`);
}
t = performance.now();
for (let i = 0; i < 5; i += 1) db.prepare("SELECT id FROM entries WHERE title LIKE '%گیاهی%' OR about LIKE '%گیاهی%' ORDER BY r LIMIT 50").all();
console.log(`for comparison, LIKE over the whole table: ${((performance.now() - t) / 5).toFixed(0)} ms and ${N} rows read`);
console.log(plans.size ? `FULL SCANS: ${[...plans].join(' | ')}` : 'no statement scans a whole table (EXPLAIN QUERY PLAN)');
