// The probe that runs on Telegram Serverless (run.mjs sends it with `tgcloud run`; it is never deployed).
// op chat / web read public chats only; op channel posts a few test messages in the private channel it is
// given and deletes them; op seed / bench use the probe's own tables with made-up data.
import { api, db, fetch, InputFile } from 'sdk';
import { sql } from 'sdk/db';
import { entry, SETS, typoRows } from '../lib/data.js';
import { search } from '../lib/engine.js';

const said = (e) => String((e && (e.description || e.message)) || e).slice(0, 200);
async function attempt(fn) {
  const t = Date.now();
  try {
    return { ok: true, ms: Date.now() - t, v: await fn(), took: Date.now() - t };
  } catch (e) {
    return { ok: false, error: said(e), code: e && e.code, retry: e && e.parameters && e.parameters.retry_after, took: Date.now() - t };
  }
}

/** engine.mjs writes plain SQL with "?"; the platform's db takes only the sql`` tag. */
const plain = (text, params) => {
  const parts = text.split('?');
  let q = sql`${sql.raw(parts[0])}`;
  params.forEach((p, i) => {
    q = sql`${q}${p}${sql.raw(parts[i + 1])}`;
  });
  return q;
};
const engineDb = { all: (text, ...params) => db.all(plain(text, params)) };

const OPS = {
  async me() {
    const m = await api.getMe();
    return { id: m.id, username: m.username, inline: !!m.supports_inline_queries };
  },

  /** What a bot that isn't a member learns about public chats. */
  async chat({ list }) {
    const me = await api.getMe();
    const out = [];
    for (const name of list) {
      const id = /^-?\d+$/.test(name) ? Number(name) : `@${name}`;
      const chat = await attempt(() => api.getChat({ chat_id: id }));
      const count = await attempt(() => api.getChatMemberCount({ chat_id: id }));
      const self = await attempt(() => api.getChatMember({ chat_id: id, user_id: me.id }));
      const admins = await attempt(() => api.getChatAdministrators({ chat_id: id }));
      const c = chat.v || {};
      const byId = chat.ok && typeof id === 'string' ? await attempt(() => api.getChat({ chat_id: c.id })) : null;
      out.push({
        name,
        getChat: chat.ok ? { ms: chat.took, id: c.id, type: c.type, title: c.title || c.first_name, about: String(c.description || c.bio || '').slice(0, 60), fields: Object.keys(c).join(' '), pinned_date: c.pinned_message ? c.pinned_message.date : null } : chat.error,
        byId: byId && (byId.ok ? 'ok' : byId.error),
        members: count.ok ? count.v : count.error,
        self: self.ok ? self.v.status : self.error,
        admins: admins.ok ? `${admins.v.length} listed, owner ${admins.v.some((a) => a.status === 'creator') ? 'shown' : 'not shown'}` : admins.error,
      });
    }
    return out;
  },

  /** How many getChat calls in a row before a 429 (stops at the first one). */
  async rate({ list, n }) {
    const t = Date.now();
    for (let i = 0; i < n; i += 1) {
      const r = await attempt(() => api.getChat({ chat_id: `@${list[i % list.length]}` }));
      if (!r.ok) return { done: i, error: r.error, code: r.code, retry: r.retry, ms: Date.now() - t };
    }
    return { done: n, ms: Date.now() - t };
  },

  /** Is Telegram's public page readable from the platform? (only looked at; the bot doesn't use it unless the owner says so) */
  async web({ list }) {
    const out = [];
    for (const path of list) {
      out.push({ path, ...(await attempt(async () => {
        const res = await fetch(`https://t.me/${path}`);
        const body = await res.text();
        const dates = [...body.matchAll(/datetime="([^"]+)"/g)].map((m) => m[1]);
        return { status: res.status, bytes: body.length, extra: (/tgme_page_extra">\s*([^<]*)/.exec(body) || [])[1] || null, last: dates[dates.length - 1] || null };
      })) });
    }
    return out;
  },

  async sql() {
    const out = {};
    for (const [name, text] of Object.entries({
      fts5: 'CREATE VIRTUAL TABLE zz_fts USING fts5(a)',
      fts4: 'CREATE VIRTUAL TABLE zz_fts USING fts4(a)',
      create_table: 'CREATE TABLE zz_plain (a INTEGER)',
      pragma: 'PRAGMA compile_options',
      json_each: "SELECT count(*) AS n FROM json_each('[1,2,3]')",
      max_text: "SELECT max('a', 'b') AS m",
      cte: 'WITH x AS (SELECT 1 AS a) SELECT a FROM x',
      window: 'SELECT row_number() OVER (ORDER BY 1) AS n',
      ln: 'SELECT ln(2) AS n',
      edit: "SELECT editdist3('a','b') AS n",
    })) out[name] = await attempt(() => (/^(CREATE)/.test(text) ? db.run(sql.raw(text)) : db.all(sql.raw(text))));
    for (const t of ['zz_fts', 'zz_plain']) await attempt(() => db.run(sql.raw(`DROP TABLE IF EXISTS ${t}`)));
    return out;
  },

  /** The sync channel: post, read back by message id, a pinned state others can pull, a file, clean up. */
  async channel({ chat }) {
    const out = {};
    const ids = [];
    const step = async (name, fn) => {
      out[name] = await attempt(fn);
      return out[name].v;
    };
    const items = Array.from({ length: 12 }, (_, i) => ({ i, u: `demo_${i}`, t: 'آشپزی گیاهی', a: 'توضیح کوتاه یک کانال خیالی برای آزمایش همگام‌سازی', k: 'غذا گیاهی', m: 1200 + i }));
    const text = `#ws0 ${JSON.stringify({ v: 1, from: 1, to: 12, items })}`;
    const a = await step('post', async () => {
      const m = await api.sendMessage({ chat_id: chat, text, disable_notification: true });
      ids.push(m.message_id);
      return { id: m.message_id, chars: text.length, same: m.text === text };
    });
    if (!a) return out;
    await step('pin', () => api.pinChatMessage({ chat_id: chat, message_id: a.id, disable_notification: true }));
    await step('edit', async () => !!(await api.editMessageText({ chat_id: chat, message_id: a.id, text: `${text} ` + 'x' })));
    await step('pull_pinned', async () => {
      const c = await api.getChat({ chat_id: chat });
      return c.pinned_message ? { id: c.pinned_message.message_id, fresh: String(c.pinned_message.text || '').endsWith('x'), text: !!c.pinned_message.text } : null;
    });
    await step('read_by_id', async () => {
      const m = await api.forwardMessage({ chat_id: chat, from_chat_id: chat, message_id: a.id, disable_notification: true });
      ids.push(m.message_id);
      return { id: m.message_id, same: String(m.text || '').startsWith(text) };
    });
    await step('file', async () => {
      const bytes = new Uint8Array(1500000).fill(65);
      const m = await api.sendDocument({ chat_id: chat, document: new InputFile(bytes, 'snapshot.json', { type: 'application/json' }), disable_notification: true });
      ids.push(m.message_id);
      const back = await api.getFileContent(m.document.file_id);
      return { sent: bytes.length, read: back.length };
    });
    await step('post_rate', async () => {
      for (let i = 0; i < 25; i += 1) {
        const r = await attempt(() => api.sendMessage({ chat_id: chat, text: `#ws0 ${i}`, disable_notification: true }));
        if (!r.ok) return { done: i, error: r.error, retry: r.retry };
        ids.push(r.v.message_id);
      }
      return { done: 25 };
    });
    await step('clean', () => api.deleteMessages({ chat_id: chat, message_ids: ids }));
    out.left = out.clean.ok ? 0 : ids;
    return out;
  },

  /** Adds made-up entries from..to with the statements the real bot would use. */
  async seed({ from, to }) {
    const t = Date.now();
    const rows = [];
    const posts = [];
    const df = new Map();
    for (let id = from; id <= to; id += 1) {
      const e = entry(id);
      rows.push(e.row);
      for (const [term, w] of e.w) {
        posts.push([term, e.r, id, w, e.kind, e.cat, e.size]);
        df.set(term, (df.get(term) || 0) + 1);
      }
    }
    const cols = (n) => sql.raw(Array.from({ length: n }, (_, i) => `json_extract(value, '$[${i}]')`).join(', '));
    const chunks = async (list, n, fn) => {
      for (let i = 0; i < list.length; i += n) await fn(JSON.stringify(list.slice(i, i + n)));
    };
    await chunks(rows, 1000, (j) => db.run(sql`INSERT OR IGNORE INTO entries SELECT ${cols(12)} FROM json_each(${j})`));
    await chunks(posts, 4000, (j) => db.run(sql`INSERT OR IGNORE INTO posts SELECT ${cols(7)} FROM json_each(${j})`));
    const typos = [...df.keys()].flatMap(typoRows);
    await chunks([...df], 4000, (j) => db.run(sql`INSERT INTO terms SELECT ${cols(2)} FROM json_each(${j}) WHERE true ON CONFLICT(term) DO UPDATE SET df = df + excluded.df`));
    await chunks(typos, 4000, (j) => db.run(sql`INSERT OR IGNORE INTO typos SELECT ${cols(2)} FROM json_each(${j})`));
    return { entries: rows.length, posts: posts.length, typos: typos.length, ms: Date.now() - t };
  },

  async bench({ times = 5 }) {
    const out = [];
    for (const [set, list] of Object.entries(SETS)) {
      const ms = [];
      let found = 0;
      const r = await attempt(async () => {
        for (let i = 0; i < times; i += 1) {
          for (const [text, opt] of list) {
            const t = Date.now();
            const res = await search(engineDb, text, opt);
            ms.push(Date.now() - t);
            if (res.rows.length) found += 1;
          }
        }
      });
      ms.sort((a, b) => a - b);
      out.push({ set, p50: ms[ms.length >> 1], max: ms[ms.length - 1], found: `${found}/${ms.length}`, ...(r.ok ? {} : { error: r.error }) });
    }
    return out;
  },

  /** What a careless query does on a big table. */
  async scan() {
    return {
      count: await attempt(() => db.get(sql`SELECT count(*) AS n FROM entries`)),
      like: await attempt(async () => (await db.all(sql`SELECT id FROM entries WHERE title LIKE '%گیاهی%' OR about LIKE '%گیاهی%' ORDER BY r LIMIT 50`)).length),
    };
  },
};

export default async function probe(input) {
  const op = OPS[input && input.op];
  if (!op) throw new Error(`unknown op; one of ${Object.keys(OPS).join(', ')}`);
  return JSON.stringify(await op(input)); // a string: the CLI prints it as it is, on one line
}
