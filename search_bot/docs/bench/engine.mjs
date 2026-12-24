// Phase 0 prototype of the search engine: a word-by-word table (inverted index), as FTS isn't available on the
// platform. Every statement reads a bounded number of rows, however large the directory is. `db` is anything
// with all(sql, ...params); bench.mjs runs it on node:sqlite and ../probe/ on Telegram Serverless.
import { deletes, MAX_QUERY_WORDS, oneTypo, parseQuery } from './normalize.mjs';

export const DDL = [
  `CREATE TABLE entries (id INTEGER PRIMARY KEY, chat_id INTEGER UNIQUE, username TEXT, kind INTEGER, cat INTEGER, lang TEXT,
     title TEXT, about TEXT, keywords TEXT, members INTEGER, r INTEGER, terms TEXT)`,
  // r = 0 (best) … 99: the entry's quality without the query. It is part of the key, so the best entries of a
  // very common word come first and the reading can stop early. An entry has the same r in all of its rows, so
  // "does this entry also have word B?" is one key lookup.
  `CREATE TABLE posts (term TEXT, r INTEGER, entry_id INTEGER, w INTEGER, kind INTEGER, cat INTEGER, size INTEGER,
     PRIMARY KEY (term, r, entry_id)) WITHOUT ROWID`,
  'CREATE TABLE terms (term TEXT PRIMARY KEY, df INTEGER) WITHOUT ROWID',
  'CREATE TABLE typos (del TEXT, term TEXT, PRIMARY KEY (del, term)) WITHOUT ROWID', // words of 4+ letters, one letter dropped
];

export const READ = 1500; // rows of the rarest word that are looked at
export const READ_FILTERED = 12000; // the same when a filter is on (the filter columns are in the same row)
const VARIANTS = 6; // forms of one word (its stem, longer words that start with it, a corrected typo)
const HIGH = '\uffff';
const marks = (n) => Array(n).fill('?').join(',');

/** What each query word may match: [{ term, df, k }], k = how much that form counts. */
async function expand(db, q, isLast) {
  const exact = await db.all(`SELECT term, df FROM terms WHERE term IN (?, ?)`, q.word, q.stem);
  const list = exact.map((t) => ({ ...t, k: 1 }));
  if (isLast && q.stem.length >= 3) {
    for (const t of await db.all('SELECT term, df FROM (SELECT term, df FROM terms WHERE term > ? AND term < ? LIMIT 300) ORDER BY df DESC LIMIT ?', q.stem, q.stem + HIGH, VARIANTS)) {
      if (!list.some((x) => x.term === t.term)) list.push({ ...t, k: 0.6 });
    }
  }
  if (!list.length && q.word.length >= 4) {
    const keys = [q.word, ...deletes(q.word)];
    const near = await db.all(`SELECT DISTINCT t.term, t.df FROM typos y JOIN terms t ON t.term = y.term WHERE y.del IN (${marks(keys.length)})
      UNION SELECT term, df FROM terms WHERE term IN (${marks(keys.length)}) LIMIT 200`, ...keys, ...keys);
    for (const t of near.filter((x) => oneTypo(q.word, x.term)).sort((a, b) => b.df - a.df).slice(0, 3)) list.push({ ...t, k: 0.5, typo: true });
  }
  return list.filter((t) => t.df > 0).slice(0, VARIANTS);
}

/** Entries matching every word (or, with any = true, as many as possible), best first. */
export async function search(db, text, { kind, cat, size, limit = 50 } = {}) {
  let q = parseQuery(text);
  const split = [];
  for (const w of q) {
    if (w.parts.length > 1 && !(await db.all('SELECT 1 FROM terms WHERE term IN (?, ?) LIMIT 1', w.word, w.stem)).length) {
      split.push(...w.parts.map((p) => ({ word: p, stem: p, parts: [] })));
    } else split.push(w);
  }
  q = split.slice(0, MAX_QUERY_WORDS);
  if (!q.length) return { rows: [], corrected: null };
  const groups = [];
  for (const [i, w] of q.entries()) groups.push(await expand(db, w, i === q.length - 1));
  const known = groups.filter((g) => g.length);
  const corrected = groups.some((g) => g.some((t) => t.typo));
  if (!known.length) return { rows: [], corrected: null };
  const total = 100000;
  const idf = (g) => Math.log(1 + total / g.reduce((s, t) => s + t.df, 0));
  known.sort((a, b) => idf(b) - idf(a)); // start from the rarest word
  const [lead, ...rest] = known;
  const filters = [kind && ['kind', kind], cat && ['cat', cat], size && ['size', size]].filter(Boolean);
  const per = Math.ceil((filters.length ? READ_FILTERED : READ) / lead.length);
  const params = [];
  const scans = lead.map((t) => {
    params.push(t.k, t.term, per);
    return 'SELECT * FROM (SELECT entry_id, r, w * ? AS w, kind, cat, size FROM posts WHERE term = ? ORDER BY r, entry_id LIMIT ?)';
  });
  const where = filters.map(([c, v]) => {
    params.push(v);
    return `${c} = ?`;
  });
  const more = [];
  const moreParams = [];
  rest.forEach((g) => {
    more.push(`(SELECT max(w) FROM posts x WHERE x.term IN (${marks(g.length)}) AND x.r = p.r AND x.entry_id = p.entry_id)`);
    moreParams.push(...g.map((t) => t.term));
  });
  const rows = await db.all(`SELECT p.entry_id AS id, p.r AS r, p.w AS w0${more.map((m, i) => `, ${m} AS w${i + 1}`).join('')}
    FROM (SELECT entry_id, r, max(w) AS w FROM (${scans.join(' UNION ALL ')}) ${where.length ? `WHERE ${where.join(' AND ')}` : ''} GROUP BY entry_id ORDER BY r LIMIT ${READ}) p`,
  ...moreParams, ...params);
  const weights = known.map(idf);
  const full = weights.reduce((s, x) => s + x, 0);
  const scored = rows.map((row) => {
    let text01 = 0;
    let hit = 0;
    weights.forEach((x, i) => {
      const w = Number(row[`w${i}`] || 0);
      if (w) hit += 1;
      text01 += (x / full) * Math.min(1, w / 8);
    });
    return { id: row.id, hit, all: hit === q.length, score: 0.75 * text01 * (hit / q.length) + 0.25 * (1 - row.r / 100) };
  });
  scored.sort((a, b) => b.hit - a.hit || b.score - a.score || a.id - b.id);
  return { rows: scored.slice(0, limit), corrected: corrected ? known.map((g) => g[0].term) : null };
}
