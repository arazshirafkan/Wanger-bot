// The owner's side of the directory (copy 1): the queue of new entries, reported entries, adding many at once,
// how far the launch goal is, the sync channel, backups and ads. Every entry point checks c.isOwner again.
import { api, db, InputFile } from 'sdk';
import { sql } from 'sdk/db';
import * as alerts from './alerts.js';
import { CATS, isCat } from './categories.js';
import { BULK_MAX, OWNERS, READY_PER_CAT, READY_TOTAL, UNFAIR_LIMIT } from './config.js';
import { byStatus, countStatus, findChat, getEntry, insertEntry, linkOf, nowSec, readiness, rowsToEntries, setPeople, update } from './entries.js';
import { langOf, lookUp } from './lookup.js';
import { tellSender } from './notices.js';
import { entryVerdict } from './safety.js';
import * as sync from './sync.js';
import { card, catGrid, catName, inline, int, line } from './ui.js';
import { parseChannelInput } from './core/admin.js';
import * as store from './core/store.js';
import { asciiDigits } from './core/text.js';

export const REJECT = ['forbidden', 'scam', 'dead', 'quality', 'category', 'fake'];
const LANG_CYCLE = ['fa', 'en', 'ar', 'tr', 'ru', 'uz', 'de', 'fr', 'es', 'pt', 'uk', 'id', 'zh'];

/** The rows this bot adds to /admin. */
export async function panel(c) {
  const [pending, hidden] = await Promise.all([countStatus('pending'), countStatus('hidden')]);
  return [
    [c.btn(`${c.t('btn_queue')} (${c.num(pending)})`, 'q:0'), c.btn(`${c.t('btn_reported')} (${c.num(hidden)})`, 'h:0')],
    [c.btn(c.t('btn_bulk'), 'bu'), c.btn(c.t('btn_ready'), 'rd')],
    [c.btn(c.t('btn_sync'), 'sy'), c.btn(c.t('btn_backup_file'), 'bf')],
    [c.btn(c.t('btn_ads'), 'ad')],
  ];
}

/** A wrapper: the owner only, and only where the directory is kept. */
export const guard = (fn, anyCopy = false) => async (c, ...rest) => {
  if (!c.isOwner) return c.answer(c.t('not_owner'), true);
  if (!anyCopy && !(await sync.isMain(c))) return sync_only(c);
  return fn(c, ...rest);
};
const sync_only = (c) => c.show('main_only', c.t('main_only'), [[c.menuBtn()]]);

/** Puts entries on air: index, the other copies, and the people who waited for them. */
export async function publish(c, ids) {
  for (const id of ids) {
    const e = await update(id, { status: 'live', note: null, reports: 0 });
    if (e) await db.run(sql`UPDATE reports SET state = 'fair' WHERE entry_id = ${id} AND state = 'open'`);
  }
  await alerts.notify(c, ids);
}

const flagLines = (c, e) => String(e.flags || '').split(',').filter(Boolean).map((f) => `⚠️ ${inline(c.t(`flag_${f}`))}`);

// ---------- the queue ----------

export const queue = guard(async (c, [after]) => {
  const list = await byStatus('pending', int(after), 1);
  const e = list[0] || (int(after) ? (await byStatus('pending', 0, 1))[0] : null);
  if (!e) return c.show('queue_empty', c.t('queue_empty'), [[c.btn(c.t('btn_panel'), '~a')]]);
  const left = await countStatus('pending');
  const kb = [
    [c.btn(c.t('btn_approve'), `qa:${e.id}`), c.btn(c.t('btn_reject'), `qr:${e.id}`)],
    [c.btn(c.t('btn_edit_cat'), `qc:${e.id}`), c.btn(`🌐 ${e.lang}`, `ql:${e.id}`), c.btn(c.t('btn_block'), `qb:${e.id}`)],
    [c.btn(c.t('btn_skip'), `q:${e.id}`), c.btn(c.t('btn_group'), 'qg')],
    [c.btn(c.t('btn_panel'), '~a')],
  ];
  if (linkOf(e)) kb.unshift([c.urlBtn(c.t('btn_open_chat'), linkOf(e))]);
  return c.show('queue', card(c, e, ['', ...flagLines(c, e), inline(c.t('queue_left', { n: c.num(left) }))]), kb);
});

/** The pending entry of a button, or null when it was handled already (a second press changes nothing). */
async function pendingOf(c, arg) {
  const e = await getEntry(int(arg));
  if (e && e.status === 'pending') return e;
  await c.answer(c.t('already_done'));
  return null;
}

export const approve = guard(async (c, [arg]) => {
  const e = await pendingOf(c, arg);
  if (e) {
    await publish(c, [e.id]);
    await tellSender(c, e, 'approved');
  }
  return queue(c, [arg]);
});
export const rejectAsk = guard(async (c, [arg]) => {
  const id = int(arg);
  const kb = REJECT.map((r, i) => [c.btn(c.t(`rj_${r}`), `qx:${id}:${i}`)]);
  return c.show('reject_ask', c.t('reject_ask'), [...kb, [c.btn(c.t('btn_own_reason'), `qo:${id}`)], [c.btn(c.t('btn_back'), `q:${Math.max(0, id - 1)}`)]]);
});
export const reject = guard(async (c, [arg, i]) => {
  const e = await pendingOf(c, arg);
  const code = REJECT[int(i)];
  if (e && code) {
    await update(e.id, { status: 'rejected', note: code });
    await tellSender(c, e, 'rejected', { code });
  }
  return queue(c, [arg]);
});
export const reasonAsk = guard(async (c, [arg]) => {
  await c.ask('reason', { id: int(arg) });
  return c.show('reason_ask', c.t('reason_ask'), [[c.btn(c.t('btn_cancel'), `q:${Math.max(0, int(arg) - 1)}`)]]);
});
export const onReason = guard(async (c, message, { id }) => {
  await c.clear();
  const e = await pendingOf(c, String(id));
  if (e) {
    await update(e.id, { status: 'rejected', note: 'other' });
    await tellSender(c, e, 'rejected', { reason: c.esc(c.short(message.text || '', 200)) });
  }
  return queue(c, [String(id)]);
});
export const catAsk = guard(async (c, [arg]) => c.show('queue_cat', c.t('add_cat'), [...catGrid(c, `qd:${int(arg)}`, CATS), [c.btn(c.t('btn_back'), `q:${Math.max(0, int(arg) - 1)}`)]]));
export const setCat = guard(async (c, [arg, cat]) => {
  if (isCat(int(cat)) && (await pendingOf(c, arg))) await update(int(arg), { cat: int(cat) });
  return queue(c, [String(Math.max(0, int(arg) - 1))]);
});
export const nextLang = guard(async (c, [arg]) => {
  const e = await pendingOf(c, arg);
  if (e) await update(e.id, { lang: LANG_CYCLE[(LANG_CYCLE.indexOf(e.lang) + 1) % LANG_CYCLE.length] });
  return queue(c, [String(Math.max(0, int(arg) - 1))]);
});
/** Blocked: off the results, and its chat id can't be registered again by anyone. */
export const block = guard(async (c, [arg]) => {
  const e = await getEntry(int(arg));
  if (e && e.status !== 'blocked') {
    await update(e.id, { status: 'blocked', note: 'owner_block' });
    await db.run(sql`UPDATE reports SET state = 'fair' WHERE entry_id = ${e.id}`);
    await c.answer(c.t('blocked_done'));
  }
  return e && e.status === 'hidden' ? reported(c, [arg]) : queue(c, [arg]);
});

/** Ten at a time. The ids are in the button's screen state, so only what was shown is approved. */
export const group = guard(async (c) => {
  const list = (await byStatus('pending', 0, 40)).filter((e) => !e.flags).slice(0, 10);
  if (!list.length) return c.show('queue_group_none', c.t('group_none'), [[c.btn(c.t('btn_back'), 'q:0')]]);
  await c.ask('group', { ids: list.map((e) => e.id) });
  return c.show('queue_group', c.dir(`${c.t('group_title')}\n\n${list.map((e, i) => line(c, e, i + 1)).join('\n\n')}`), [[c.btn(c.t('btn_approve_all', { n: c.num(list.length) }), 'qy')], [c.btn(c.t('btn_back'), 'q:0')]]);
});
export const groupYes = guard(async (c) => {
  const s = await store.getState(c.userId);
  if (!s || s.name !== 'group') return c.answer(c.t('expired'), true);
  await c.clear();
  const ok = [];
  for (const id of s.data.ids) {
    const e = await getEntry(id);
    if (e && e.status === 'pending') ok.push(e);
  }
  await publish(c, ok.map((e) => e.id));
  for (const e of ok) await tellSender(c, e, 'approved');
  await c.answer(c.t('group_done', { n: c.num(ok.length) }));
  return queue(c, ['0']);
});

// ---------- reported or hidden entries ----------

export const reported = guard(async (c, [after]) => {
  const e = (await byStatus('hidden', int(after), 1))[0] || (int(after) ? (await byStatus('hidden', 0, 1))[0] : null);
  if (!e) return c.show('reported_empty', c.t('queue_empty'), [[c.btn(c.t('btn_panel'), '~a')]]);
  const why = await db.all(sql`SELECT reason, count(*) AS c FROM reports WHERE entry_id = ${e.id} AND state = 'open' GROUP BY reason`);
  const lines = why.map((x) => `🚩 ${inline(c.t(`rp_${x.reason}`))}: ${c.num(x.c)}`);
  const kb = [[c.btn(c.t('btn_restore'), `hr:${e.id}`), c.btn(c.t('btn_block'), `qb:${e.id}`)], [c.btn(c.t('btn_skip'), `h:${e.id}`), c.btn(c.t('btn_panel'), '~a')]];
  if (linkOf(e)) kb.unshift([c.urlBtn(c.t('btn_open_chat'), linkOf(e))]);
  return c.show('reported', card(c, e, ['', `${inline(c.t('hidden_why'))} ${inline(c.t(`hw_${/^copy_/.test(e.note || '') ? 'copy' : ['reports', 'danger', 'taken', 'words'].includes(e.note) ? e.note : 'reports'}`))}`, ...lines]), kb);
});
/** Back on air: the reports were unfair, and people who keep doing that lose the "hide at once" power. */
export const restore = guard(async (c, [arg]) => {
  const e = await getEntry(int(arg));
  if (e && e.status === 'hidden') {
    await db.run(sql`UPDATE reports SET state = 'unfair' WHERE entry_id = ${e.id} AND state = 'open'`);
    await publish(c, [e.id]);
  }
  return reported(c, [arg]);
});
export async function trusted(userId) {
  const r = await db.get(sql`SELECT count(*) AS c FROM (SELECT 1 FROM reports WHERE user_id = ${userId} AND state = 'unfair' LIMIT ${UNFAIR_LIMIT})`);
  return Number(r.c) < UNFAIR_LIMIT;
}

// ---------- many at once ----------

export const bulk = guard(async (c) => c.show('bulk_cat', c.t('bulk_cat'), [...catGrid(c, 'bc', CATS), [c.btn(c.t('btn_panel'), '~a')]]));
export const bulkCat = guard(async (c, [cat]) => {
  if (!isCat(int(cat))) return null;
  await c.ask('bulk', { cat: int(cat) });
  return c.show('bulk_ask', c.t('bulk_ask', { n: c.num(BULK_MAX), cat: inline(catName(c, int(cat))) }), [[c.btn(c.t('btn_cancel'), 'bu')]]);
});

/** Looks every username up (five at a time) and shows what would be added; nothing is saved yet. */
export const onBulk = guard(async (c, message, { cat }) => {
  const names = new Map();
  for (const w of String(message.text || '').split(/[\s,،]+/)) {
    const p = parseChannelInput(w);
    if (p.username && !names.has(p.username.toLowerCase())) names.set(p.username.toLowerCase(), p.username);
  }
  const all = [...names.values()].slice(0, BULK_MAX);
  if (!all.length) return c.send('bulk_none', c.t('add_invalid'), [[c.btn(c.t('btn_cancel'), 'bu')]]);
  const add = [];
  const lines = [];
  let busy = false;
  for (let i = 0; i < all.length; i += 5) {
    const found = await Promise.all(all.slice(i, i + 5).map(async (username) => (busy ? { error: 'busy' } : lookUp(c, { username }))));
    for (const [j, f] of found.entries()) {
      const name = `@${c.esc(all[i + j])}`;
      if (f.error) {
        if (f.error === 'busy') busy = true;
        lines.push(`❌ ${name}: ${inline(c.t(f.error === 'busy' ? 'bulk_busy' : 'bulk_missing'))}`);
        continue;
      }
      const old = await findChat(f.chatId, f.username);
      const about = c.short(f.description.replace(/https?:\/\/\S+|t\.me\/\S+|@\w+/gi, ''), 160);
      const v = entryVerdict({ ...f, about, keywords: '' });
      if (old && !['removed', 'rejected', 'dead', 'pending'].includes(old.status)) lines.push(`♻️ ${name}: ${inline(c.t('bulk_dup'))}`);
      else if ((old && old.status === 'removed' && old.note === 'owner') || v.refuse) lines.push(`⛔️ ${name}: ${inline(c.t('bulk_refused'))}`);
      else {
        const { description, guess, ...rest } = f;
        add.push({ ...rest, checkedAt: guess ? 0 : nowSec(), about, keywords: '', cat, lang: langOf(`${f.title} ${about}`), flags: v.flags.join(',') });
        lines.push(`${v.flags.length ? '⚠️' : '✅'} ${name}: ${c.esc(c.short(f.title, 40))}`);
      }
    }
  }
  if (!add.length) return c.send('bulk_preview', c.dir(`${c.t('bulk_preview')}\n\n${lines.join('\n')}`), [[c.btn(c.t('btn_back'), 'bu')]]);
  await c.ask('bulk_ok', { cat, add });
  return c.send('bulk_preview', c.dir(`${c.t('bulk_preview')}\n\n${lines.join('\n')}`), [[c.btn(c.t('btn_add_all', { n: c.num(add.length) }), 'by')], [c.btn(c.t('btn_cancel'), 'bu')]]);
});
export const bulkYes = guard(async (c) => {
  const s = await store.getState(c.userId);
  if (!s || s.name !== 'bulk_ok') return c.answer(c.t('expired'), true);
  await c.ask('bulk', { cat: s.data.cat }); // the next message goes to the same category
  const ids = [];
  for (const row of s.data.add) {
    const old = await findChat(row.chatId, row.username);
    if (old && ['removed', 'rejected', 'dead', 'pending'].includes(old.status)) {
      await update(old.id, { ...row, fails: 0 });
      ids.push(old.id);
    } else if (!old) {
      const e = await insertEntry(row);
      if (e) ids.push(e.id);
    }
  }
  await publish(c, ids);
  const r = await readiness();
  return c.show('bulk_done', c.t('bulk_done', { n: c.num(ids.length), total: c.num(r.total), goal: c.num(READY_TOTAL) }), [[c.btn(c.t('btn_ready'), 'rd'), c.btn(c.t('btn_panel'), '~a')]]);
});

export const ready = guard(async (c) => {
  const r = await readiness();
  const lines = CATS.map(([id], i) => `${r.cats[i] >= READY_PER_CAT ? '✅' : '▫️'} ${catName(c, id)}: ${c.num(r.cats[i])}/${c.num(READY_PER_CAT)}`);
  return c.show('ready', c.dir(`${c.t(r.ready ? 'ready_yes' : 'ready_no', { total: c.num(r.total), goal: c.num(READY_TOTAL) })}\n\n${lines.join('\n')}`), [[c.btn(c.t('btn_bulk'), 'bu'), c.btn(c.t('btn_panel'), '~a')]]);
}, true);

// ---------- the sync channel ----------

export const syncInfo = guard(async (c) => {
  const s = await sync.status(c);
  return c.show('sync', c.t('sync_info', { role: inline(c.t(s.main ? 'role_main' : 'role_copy')), chat: s.chat ? `<code>${s.chat}</code>` : '—', done: c.num(s.done), last: c.num(s.last) }), [[c.btn(c.t('btn_refresh'), 'sy'), c.btn(c.t('btn_panel'), '~a')]]);
}, true);
/** /sync -100… */
export const syncSet = guard(async (c, arg) => {
  if (!arg) return syncInfo(c);
  const error = await sync.connect(c, arg);
  if (error) return c.send('sync_bad', c.t('sync_bad'), [[c.btn(c.t('btn_sync'), 'sy')]]);
  await c.send('sync_ok', c.t('sync_ok'));
  return syncInfo(c);
}, true);
/** /role main | copy | auto: which copy keeps the directory, when the first one is lost. */
export const roleSet = guard(async (c, arg) => {
  if (['main', 'copy', 'auto'].includes(arg)) await store.kvSet('role', arg === 'auto' ? '' : arg);
  return syncInfo(c);
}, true);

// ---------- backup: a file in the owner's own chat ----------
// It also holds who sent and who proved each entry, which never goes to the sync channel.

const PART = 2000;
/** Sends one part of the backup; returns { n, last } (n = rows in it). */
export async function sendBackup(chat, after, part) {
  const rows = await db.all(sql`SELECT e.*, p.submitter, p.owner FROM entries e LEFT JOIN people p ON p.entry_id = e.id WHERE e.id > ${after} ORDER BY e.id LIMIT ${PART}`);
  if (!rows.length) return { n: 0, last: 0 };
  const text = JSON.stringify({ wanger_search: 1, part, at: nowSec(), entries: rows.map(({ terms, ...x }) => x) });
  await api.sendDocument({ chat_id: chat, document: new InputFile(utf8(text), `wanger-search-${part}.json`, { type: 'application/json' }) });
  return { n: rows.length, last: rows.length === PART ? Number(rows[rows.length - 1].id) : 0 };
}
export const backup = guard(async (c, [after = '0', part = '1']) => {
  const r = await sendBackup(c.userId, int(after), int(part));
  if (!r.n) return c.answer(c.t('queue_empty'), true);
  const kb = r.last ? [[c.btn(c.t('btn_next'), `bf:${r.last}:${int(part) + 1}`)]] : [];
  return c.send('backup_done', c.t('backup_done', { n: c.num(r.n) }), [...kb, [c.btn(c.t('btn_panel'), '~a')]]);
});

/** The owner sends a backup file back: rows this copy lacks are added; what is here stays. */
export async function onFile(c, message) {
  const d = message.document;
  if (!c.isOwner || !d || !/^wanger-search-\d+\.json$/.test(d.file_name || '')) return false;
  if (!(await sync.isMain(c))) {
    await sync_only(c);
    return true;
  }
  let doc = null;
  try {
    doc = JSON.parse(fromUtf8(await api.getFileContent(d.file_id)));
  } catch {
    doc = null;
  }
  if (!doc || doc.wanger_search !== 1 || !Array.isArray(doc.entries)) {
    await c.send('restore_bad', c.t('restore_bad'));
    return true;
  }
  const live = [];
  let added = 0;
  for (const x of doc.entries.slice(0, PART)) {
    const r = await db.run(sql`INSERT OR IGNORE INTO entries (id, chat_id, ukey, username, invite, kind, cat, lang, title, about, keywords, members, size, verified, status, note, flags, r, good, bad, reports, fails, checked_at, created_at, rev)
      VALUES (${x.id}, ${x.chat_id}, ${x.ukey}, ${x.username}, ${x.invite}, ${x.kind}, ${x.cat}, ${x.lang}, ${x.title}, ${x.about}, ${x.keywords}, ${x.members}, ${x.size}, ${x.verified}, ${x.status}, ${x.note}, ${x.flags},
        ${x.r}, ${x.good}, ${x.bad}, ${x.reports}, ${x.fails}, ${x.checked_at}, ${x.created_at}, ${x.rev})`);
    if (r.rowsAffected) {
      added += 1;
      if (x.status === 'live') live.push(x.id);
    }
    if (x.submitter || x.owner) await setPeople(x.id, { submitter: x.submitter, owner: x.owner });
  }
  // Indexing takes several statements an entry: the rest is done by the health task (entries without terms).
  for (const id of live.slice(0, 100)) await update(id, {}, { quiet: true });
  await c.send('restore_done', c.t('restore_done', { n: c.num(added) }), [[c.btn(c.t('btn_panel'), '~a')]]);
  return true;
}
/** Live entries that aren't in the index yet (after a restore, or a run that was cut off). */
export async function indexMissing(limit = 40) {
  const rows = rowsToEntries(await db.all(sql`SELECT * FROM entries WHERE status = 'live' AND terms IS NULL ORDER BY id LIMIT ${limit}`));
  for (const e of rows) await update(e.id, {}, { quiet: true });
  return rows.length;
}

/** UTF-8 by hand: TextEncoder isn't promised in the isolate. */
export function utf8(s) {
  const out = [];
  for (const ch of s) {
    const x = ch.codePointAt(0);
    if (x < 0x80) out.push(x);
    else if (x < 0x800) out.push(0xc0 | (x >> 6), 0x80 | (x & 63));
    else if (x < 0x10000) out.push(0xe0 | (x >> 12), 0x80 | ((x >> 6) & 63), 0x80 | (x & 63));
    else out.push(0xf0 | (x >> 18), 0x80 | ((x >> 12) & 63), 0x80 | ((x >> 6) & 63), 0x80 | (x & 63));
  }
  return new Uint8Array(out);
}
export function fromUtf8(b) {
  const out = [];
  for (let i = 0; i < b.length;) {
    const x = b[i];
    const size = x < 0x80 ? 1 : x < 0xe0 ? 2 : x < 0xf0 ? 3 : 4;
    let code = size === 1 ? x : x & (0xff >> (size + 1));
    for (let j = 1; j < size; j += 1) code = (code << 6) | (b[i + j] & 63);
    out.push(String.fromCodePoint(code));
    i += size;
  }
  return out.join('');
}

// ---------- ads: off by default, always labelled, never in the ranking or inline ----------

export const adsPanel = guard(async (c) => {
  const on = (await store.kvGet('ads')) === '1';
  const rows = await db.all(sql`SELECT id, title, cat, until FROM ads ORDER BY id DESC LIMIT 20`);
  const lines = rows.map((a) => `• ${c.esc(a.title)}${Number(a.until) < nowSec() ? ' ⌛️' : ''}`);
  return c.show('ads', c.dir(`${c.t('ads_title', { state: inline(c.t(on ? 'state_on' : 'state_off')) })}\n\n${lines.join('\n') || '—'}`), [
    ...rows.map((a) => [c.btn(`🗑 ${c.short(a.title, 40)}`, `ax:${a.id}`)]),
    [c.btn(c.t(on ? 'btn_ads_off' : 'btn_ads_on'), 'at'), c.btn(c.t('btn_ads_add'), 'an')],
    [c.btn(c.t('btn_panel'), '~a')],
  ]);
}, true);
export const adsToggle = guard(async (c) => {
  await store.kvSet('ads', (await store.kvGet('ads')) === '1' ? '0' : '1');
  return adsPanel(c);
}, true);
export const adsAsk = guard(async (c) => {
  await c.ask('ad');
  return c.show('ads_ask', c.t('ads_ask'), [[c.btn(c.t('btn_cancel'), 'ad')]]);
}, true);
export const adsDelete = guard(async (c, [arg]) => {
  await db.run(sql`DELETE FROM ads WHERE id = ${int(arg)}`);
  return adsPanel(c);
}, true);
export const onAd = guard(async (c, message) => {
  const [title, body, url, days, cat] = String(message.text || '').split('\n').map((x) => x.trim()).map((x, i) => (i > 2 ? asciiDigits(x) : x));
  const n = Number(days);
  if (!title || !body || !/^https:\/\/t\.me\/[\w+/?=-]+$/.test(url || '') || !(n >= 1 && n <= 90) || !(int(cat) === 0 || isCat(int(cat))) || entryVerdict({ title, about: body, keywords: '' }).refuse) {
    return c.send('ads_ask', c.t('ads_ask'), [[c.btn(c.t('btn_cancel'), 'ad')]]);
  }
  await c.clear();
  await db.run(sql`INSERT INTO ads (title, body, url, cat, until) VALUES (${c.short(title, 60)}, ${c.short(body, 160)}, ${url}, ${int(cat)}, ${nowSec() + n * 86400})`);
  return adsPanel(c);
}, true);
/** One labelled ad for a results page, or null. */
export async function adFor(cat) {
  if ((await store.kvGet('ads')) !== '1') return null;
  return db.get(sql`SELECT title, body, url FROM ads WHERE cat IN (0, ${cat || 0}) AND until > ${nowSec()} ORDER BY cat DESC, random() LIMIT 1`);
}
