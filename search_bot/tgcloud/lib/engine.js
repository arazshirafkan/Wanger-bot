// The search engine: a word-by-word table (posts), since the platform has no FTS. Every statement reads a bounded
// number of rows however large the directory is (the platform stops a statement at about 50,000). An entry has the
// same r in all of its rows, so "does it have word B too?" is one key lookup.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { catWords } from './categories.js';
import { deletes, MAX_QUERY_WORDS, oneTypo, parseQuery, stem, words } from './normalize.js';

const READ = 1500; // rows of the rarest word that are looked at
const READ_FILTERED = 12000; // the same with a filter on
const VARIANTS = 6; // forms of one word
const MAX_TERMS = 60;
const W = { title: 8, keyword: 6, cat: 3, about: 2 };

const n = (v) => Number(v || 0);
const join = (parts, sep = sql`, `) => parts.reduce((a, b) => (a ? sql`${a}${sep}${b}` : sql`${b}`), null);
const list = (values) => join(values.map((v) => sql`${v}`));

// ---------- writing ----------

/** The words of an entry with their weights: name, keywords, category, description, username. */
export function entryWords(e) {
  const w = new Map();
  const add = (text, weight, opt) => {
    for (const x of words(text, opt)) w.set(x, Math.max(weight, w.get(x) || 0));
  };
  add(e.title, W.title, { pairs: true });
  add(e.keywords, W.keyword, { pairs: true });
  if (e.username) add(e.username.replace(/_/g, ' '), W.keyword);
  add(e.about, W.about);
  add(catWords(e.cat), W.cat);
  return [...w].sort((a, b) => b[1] - a[1]).slice(0, MAX_TERMS);
}

/** Takes an entry's words out of the index. Only the caller that empties entries.terms does the work. */
export async function unindex(id) {
  const row = await db.get(sql`SELECT terms FROM entries WHERE id = ${id}`);
  if (!row || !row.terms) return;
  const r = await db.run(sql`UPDATE entries SET terms = NULL WHERE id = ${id} AND terms = ${row.terms}`);
  if (!r.rowsAffected) return;
  const [rank, , , , , ...old] = JSON.parse(row.terms);
  await db.run(sql`DELETE FROM posts WHERE r = ${rank} AND entry_id = ${id} AND term IN (${list(old)})`);
  await db.run(sql`UPDATE terms SET df = max(0, df - 1) WHERE term IN (${list(old)})`);
}

/** Puts a live entry in the index, or updates it; nothing is written when nothing changed. */
export async function indexEntry(e) {
  const w = entryWords(e);
  const terms = w.map(([t]) => t);
  const mark = JSON.stringify([e.r, e.kind, e.cat, e.size, e.lang, ...terms]);
  if (e.terms === mark) return;
  await unindex(e.id);
  if (!terms.length) return;
  // Marked first: a run that stops half way leaves rows that the next unindex() still finds.
  const r = await db.run(sql`UPDATE entries SET terms = ${mark} WHERE id = ${e.id} AND terms IS NULL AND status = 'live'`);
  if (!r.rowsAffected) return;
  await db.run(sql`INSERT OR REPLACE INTO posts (term, r, entry_id, w, kind, cat, size, lang) VALUES ${join(w.map(([t, x]) => sql`(${t}, ${e.r}, ${e.id}, ${x}, ${e.kind}, ${e.cat}, ${e.size}, ${e.lang})`))}`);
  const had = new Set((await db.all(sql`SELECT term FROM terms WHERE term IN (${list(terms)})`)).map((x) => x.term));
  await db.run(sql`INSERT INTO terms (term, df) VALUES ${join(terms.map((t) => sql`(${t}, 1)`))} ON CONFLICT(term) DO UPDATE SET df = terms.df + 1`);
  const near = terms.filter((t) => !had.has(t) && t.length >= 4).flatMap((t) => deletes(t).map((d) => [d, t]));
  for (let i = 0; i < near.length; i += 400) {
    await db.run(sql`INSERT OR IGNORE INTO typos (del, term) VALUES ${join(near.slice(i, i + 400).map(([d, t]) => sql`(${d}, ${t})`))}`);
  }
}

// ---------- reading ----------

/** What a query word may match: [{ term, df, k, typo }], k = how much that form counts. */
async function expand(q, isLast) {
  const out = (await db.all(sql`SELECT term, df FROM terms WHERE term IN (${q.word}, ${q.stem}) AND df > 0`)).map((t) => ({ term: t.term, df: n(t.df), k: 1 }));
  if (isLast && q.stem.length >= 3) {
    const more = await db.all(sql`SELECT term, df FROM (SELECT term, df FROM terms WHERE term > ${q.stem} AND term < ${`${q.stem}\uffff`} LIMIT 300) WHERE df > 0 ORDER BY df DESC LIMIT ${VARIANTS}`);
    for (const t of more) if (!out.some((x) => x.term === t.term)) out.push({ term: t.term, df: n(t.df), k: 0.6 });
  }
  if (!out.length && q.word.length >= 4) {
    const keys = [q.word, ...deletes(q.word)];
    const near = await db.all(sql`
      SELECT t.term, t.df FROM typos y JOIN terms t ON t.term = y.term WHERE y.del IN (${list(keys)}) AND t.df > 0
      UNION SELECT term, df FROM terms WHERE term IN (${list(keys)}) AND df > 0 LIMIT 200`);
    near.filter((x) => oneTypo(q.word, x.term)).sort((a, b) => n(b.df) - n(a.df)).slice(0, 3)
      .forEach((t) => out.push({ term: t.term, df: n(t.df), k: 0.5, typo: true }));
  }
  return out.slice(0, VARIANTS);
}

/** The query's words with their forms; a joined word nobody uses is tried as its parts. */
async function understand(text) {
  const split = [];
  for (const w of parseQuery(text)) {
    if (w.parts.length > 1 && !(await db.get(sql`SELECT 1 AS x FROM terms WHERE term IN (${w.word}, ${w.stem}) AND df > 0`))) {
      split.push(...w.parts.map((p) => ({ word: p, stem: p, parts: [] })));
    } else split.push(w);
  }
  const q = split.slice(0, MAX_QUERY_WORDS);
  const groups = await Promise.all(q.map((w, i) => expand(w, i === q.length - 1)));
  // «کتاب خانه» also means «کتابخانه»: a joined form in the index stands for both of its words.
  const pairs = q.slice(1).map((w, i) => [i, stem(q[i].word + w.word)]);
  const joined = pairs.length ? await db.all(sql`SELECT term, df FROM terms WHERE term IN (${list(pairs.map((p) => p[1]))}) AND df > 0`) : [];
  for (const [i, word] of pairs) {
    const t = joined.find((x) => x.term === word);
    if (t) for (const at of [i, i + 1]) groups[at] = [{ term: t.term, df: n(t.df), k: 1 }, ...groups[at].filter((x) => !x.typo && x.term !== t.term)].slice(0, VARIANTS);
  }
  return { q, groups };
}

/**
 * Entries for a query, best first: { rows: [{ id, all, score }], corrected, words }. all = every word matched.
 * filters: { kind, cat, size, lang }. 75% is how well the text fits, 25% the entry's own quality (r).
 */
export async function search(text, { kind, cat, size, lang } = {}, limit = 60) {
  const { q, groups } = await understand(text);
  const known = groups.filter((g) => g.length);
  const wordsOf = q.map((w) => w.stem);
  if (!known.length) return { rows: [], corrected: null, words: wordsOf };
  const corrected = groups.some((g) => g.length && g.every((t) => t.typo))
    ? groups.map((g, i) => (g.length && g[0].typo ? g[0].term : q[i].word)).join(' ')
    : null;
  const idf = (g) => Math.log(1 + 100000 / g.reduce((s, t) => s + t.df, 0));
  known.sort((a, b) => idf(b) - idf(a));
  const weights = known.map(idf);
  const full = weights.reduce((s, x) => s + x, 0);
  const cond = [];
  if (kind) cond.push(sql`kind = ${kind}`);
  if (cat) cond.push(sql`cat = ${cat}`);
  if (size) cond.push(sql`size = ${size}`);
  if (lang) cond.push(sql`lang = ${lang}`);

  /** Reads from the word at `at` (the others are looked up for each entry). */
  const read = async (at) => {
    const lead = known[at];
    const per = Math.ceil((cond.length ? READ_FILTERED : READ) / lead.length);
    const scans = lead.map((t) => sql`SELECT * FROM (SELECT entry_id, r, w * ${t.k} AS w, kind, cat, size, lang FROM posts WHERE term = ${t.term} ORDER BY r, entry_id LIMIT ${per})`);
    const others = known.map((g, i) => (i === at
      ? sql`p.w AS ${sql.raw(`w${i}`)}`
      : sql`(SELECT max(x.w * CASE x.term ${join(g.map((t) => sql`WHEN ${t.term} THEN ${t.k}`), sql` `)} ELSE 0 END) FROM posts x WHERE x.term IN (${list(g.map((t) => t.term))}) AND x.r = p.r AND x.entry_id = p.entry_id) AS ${sql.raw(`w${i}`)}`));
    return db.all(sql`SELECT p.entry_id AS id, p.r AS r, ${join(others)}
      FROM (SELECT entry_id, r, max(w) AS w FROM (${join(scans, sql` UNION ALL `)}) ${cond.length ? sql`WHERE ${join(cond, sql` AND `)}` : sql``} GROUP BY entry_id, r ORDER BY r LIMIT ${READ}) p`);
  };

  const best = new Map();
  const take = (rows) => rows.forEach((row) => {
    let fit = 0;
    let hit = 0;
    weights.forEach((x, i) => {
      const w = n(row[`w${i}`]);
      if (w) hit += 1;
      fit += (x / full) * Math.min(1, w / W.title);
    });
    best.set(n(row.id), { id: n(row.id), hit, all: hit === q.length, score: 0.75 * fit * (hit / q.length) + 0.25 * (1 - n(row.r) / 100) });
  });
  take(await read(0));
  // Nothing has the rarest word together with the rest: entries with the other words are still close.
  if (known.length > 1 && [...best.values()].filter((x) => x.hit === known.length).length < 5) take(await read(1));
  const rows = [...best.values()].sort((a, b) => b.hit - a.hit || b.score - a.score || a.id - b.id);
  return { rows: rows.slice(0, limit), corrected, words: wordsOf };
}
