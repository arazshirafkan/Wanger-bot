// `sdk/db` for the own server and the tests: the `sql` tag, the schema DSL (creating and extending the
// tables the way `tgcloud migrate` does) and the raw db.run / db.all / db.get / db.values methods, on
// node:sqlite. Stricter than needed on purpose: an `undefined` parameter or a foreign key throws.
import { DatabaseSync } from 'node:sqlite';

// ---------- sql`…` ----------

class Sql {
  constructor(chunks) {
    this.chunks = chunks;
  }

  render(params = {}, counter = { n: 0 }) {
    let text = '';
    for (const c of this.chunks) {
      if ('text' in c) text += c.text;
      else if ('column' in c) text += `"${c.column.name}"`;
      else if ('sql' in c) text += c.sql.render(params, counter).text;
      else {
        counter.n += 1;
        params[`:p${counter.n}`] = c.value;
        text += `:p${counter.n}`;
      }
    }
    return { text, params };
  }
}

export function sql(strings, ...values) {
  const chunks = [];
  strings.forEach((s, i) => {
    chunks.push({ text: s });
    if (i < values.length) {
      const v = values[i];
      if (v instanceof Sql) chunks.push({ sql: v });
      else if (v && v.__column) chunks.push({ column: v });
      else chunks.push({ value: v });
    }
  });
  return new Sql(chunks);
}
sql.raw = (text) => new Sql([{ text }]);

// ---------- schema DSL ----------

class Column {
  constructor(type, name, opts = {}) {
    this.type = type;
    this.name = name;
    this.opts = opts;
    this.mods = {};
  }

  primaryKey(o = {}) {
    this.mods.pk = true;
    this.mods.autoIncrement = !!o.autoIncrement;
    return this;
  }

  notNull() {
    this.mods.notNull = true;
    return this;
  }

  unique() {
    this.mods.unique = true;
    return this;
  }

  default(v) {
    this.mods.def = v;
    return this;
  }

  references() {
    throw new Error('Foreign keys are not supported');
  }
}

const factory = (type) => (name, opts) => new Column(type, name, opts);
export const integer = factory('INTEGER');
export const text = factory('TEXT');
export const real = factory('REAL');
export const foreignKey = () => {
  throw new Error('Foreign keys are not supported');
};

class Index {
  constructor(name, unique) {
    this.name = name;
    this.unique = unique;
  }

  on(...cols) {
    this.cols = cols;
    return this;
  }

  where(cond) {
    this.cond = cond;
    return this;
  }
}
export const index = (name) => new Index(name, false);
export const uniqueIndex = (name) => new Index(name, true);

export function table(name, columns, extras) {
  // Like Drizzle, the table's own fields stay out of the way of column names.
  const t = { __table: true, __name: name, __columns: [], __indexes: [] };
  const refs = {};
  for (const [key, col] of Object.entries(columns)) {
    col.name = col.name || key;
    t.__columns.push(col);
    refs[key] = { __column: true, table: name, name: col.name };
    t[key] = refs[key];
  }
  if (extras) t.__indexes = Object.values(extras(refs));
  return t;
}

function literal(v) {
  if (v instanceof Sql) return v.render().text;
  if (typeof v === 'number') return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
}

function columnDdl(c) {
  let s = `"${c.name}" ${c.type}`;
  if (c.mods.pk) s += ' PRIMARY KEY' + (c.mods.autoIncrement ? ' AUTOINCREMENT' : '');
  if (c.mods.notNull) s += ' NOT NULL';
  if (c.mods.unique) s += ' UNIQUE';
  if ('def' in c.mods) s += ` DEFAULT ${literal(c.mods.def)}`;
  return s;
}

function indexDdl(t, ix) {
  const on = ix.cols.map((c) => `"${c.name}"`).join(', ');
  let where = '';
  if (ix.cond) {
    const r = ix.cond.render();
    if (Object.keys(r.params).length) throw new Error(`Index ${ix.name}: parameters are not allowed in DDL`);
    where = ` WHERE ${r.text}`;
  }
  return `CREATE ${ix.unique ? 'UNIQUE ' : ''}INDEX "${ix.name}" ON "${t.__name}" (${on})${where}`;
}

const tablesOf = (schema) => Object.values(schema).filter((x) => x && x.__table);

/**
 * The statements that bring `database` up to `schema`: missing tables, missing columns of existing
 * tables and missing indexes. Nothing is ever dropped or changed.
 */
export function migration(schema, database) {
  const names = (type) => new Set(database.prepare('SELECT name FROM sqlite_master WHERE type = ?').all(type).map((r) => r.name));
  const tables = names('table');
  const indexes = names('index');
  const out = [];
  for (const t of tablesOf(schema)) {
    if (!tables.has(t.__name)) out.push(`CREATE TABLE "${t.__name}" (${t.__columns.map(columnDdl).join(', ')})`);
    else {
      const have = new Set(database.prepare(`PRAGMA table_info("${t.__name}")`).all().map((r) => r.name));
      for (const c of t.__columns) if (!have.has(c.name)) out.push(`ALTER TABLE "${t.__name}" ADD COLUMN ${columnDdl(c)}`);
    }
    for (const ix of t.__indexes) if (!indexes.has(ix.name)) out.push(indexDdl(t, ix));
  }
  return out;
}

// ---------- db ----------

let database = null;
const prepared = new Map(); // query text → statement, the most recent PREPARED_MAX
const PREPARED_MAX = 300;
export const stats = { queries: 0 };

/**
 * Opens the database and creates or extends the tables of the given schema module(s). In memory by
 * default (tests); the own server passes a file, kept in WAL mode.
 */
export function setupDatabase(schema, file = ':memory:') {
  database = new DatabaseSync(file);
  prepared.clear();
  if (file !== ':memory:') database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  for (const s of Array.isArray(schema) ? schema : [schema]) {
    for (const stmt of migration(s, database)) database.exec(stmt);
  }
  return database;
}

/** Runs `fn` (synchronous) in one transaction: all of it or nothing. For the own server's code only. */
export function transaction(fn) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const r = fn(database);
    database.exec('COMMIT');
    return r;
  } catch (err) {
    database.exec('ROLLBACK');
    throw err;
  }
}

export const rawDatabase = () => database;

function prepare(query, params) {
  if (!database) throw new Error('setupDatabase() was not called');
  let text = query;
  let bound = params || {};
  if (query instanceof Sql) ({ text, params: bound } = query.render());
  const clean = {};
  for (const [k, v] of Object.entries(bound)) {
    if (v === undefined) throw new Error(`undefined SQL parameter ${k} in: ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
    if (typeof v === 'boolean') throw new Error(`boolean SQL parameter ${k}: pass 0/1 in: ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
    if (v !== null && typeof v === 'object') throw new Error(`object SQL parameter ${k} in: ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
    clean[k] = v;
  }
  stats.queries += 1;
  let stmt = prepared.get(text);
  if (stmt) prepared.delete(text);
  else {
    stmt = database.prepare(text);
    if (prepared.size >= PREPARED_MAX) prepared.delete(prepared.keys().next().value);
  }
  prepared.set(text, stmt);
  return { stmt, params: clean, text };
}

// db.all / db.get / db.values are for reads only (the platform picks the mode by method).
function reader(text) {
  if (!/^\s*(SELECT|WITH)\b/i.test(text)) throw new Error(`write through a read method: ${text.replace(/\s+/g, ' ').slice(0, 120)}`);
}

export const db = {
  async run(query, params) {
    const { stmt, params: p, text } = prepare(query, params);
    if (/\bRETURNING\b/i.test(text)) {
      const rows = stmt.all(p).map((r) => ({ ...r }));
      return { rowsAffected: rows.length, lastInsertRowid: 0, rows };
    }
    const r = stmt.run(p);
    return { rowsAffected: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid), rows: [] };
  },
  async all(query, params) {
    const { stmt, params: p, text } = prepare(query, params);
    reader(text);
    return stmt.all(p).map((r) => ({ ...r }));
  },
  async get(query, params) {
    const { stmt, params: p, text } = prepare(query, params);
    reader(text);
    const r = stmt.get(p);
    return r ? { ...r } : null;
  },
  async values(query, params) {
    const { stmt, params: p, text } = prepare(query, params);
    reader(text);
    return stmt.all(p).map((r) => Object.values(r));
  },
};

export default db;
