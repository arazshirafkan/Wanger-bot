// The owner's planet panel. The owner can open the planet, pause births, decide on names, forbid an offensive look
// from now on, and download the history. There is nothing here that could make one creature win.
import { api, db, InputFile } from 'sdk';
import { sql } from 'sdk/db';
import { tasks } from 'sdk/tasks';
import { OWNERS } from './config.js';
import { pickLang, t } from './core/i18n.js';
import { kvGet, kvSet, nowSec, userLang } from './core/store.js';
import { describeError, retryAfter, send } from './core/tg.js';
import { draw, pre, span } from './body.js';
import { byId, pausedUntil } from './creatures.js';
import { lookKey } from './genome.js';
import { ensurePlanet, planet, readRef, setBanned, setOpen } from './planet.js';
import { speciesPage } from './pages.js';
import { DAY } from './rules.js';
import { speciesById } from './species.js';

const n = (v) => Math.trunc(Number(v || 0)) || 0;
const EXPORT_ROWS = 5000;

async function stats(now) {
  return db.get(sql`
    SELECT (SELECT count(*) FROM life_creatures WHERE dies_at > ${now} AND hatched_at IS NOT NULL AND lab = 0) AS living,
      (SELECT count(*) FROM life_creatures WHERE dies_at > ${now} AND hatched_at IS NULL) AS eggs,
      (SELECT count(*) FROM life_creatures WHERE hatched_at IS NOT NULL AND lab = 0) AS hatched,
      (SELECT count(*) FROM life_creatures WHERE packed = 1) AS packed,
      (SELECT MAX(deepest) FROM life_creatures WHERE lab = 0 AND parent_id = 0) AS deepest,
      (SELECT COALESCE(SUM(n), 0) FROM life_days WHERE key >= ${`${Math.floor(now / DAY)}:`}) AS today,
      (SELECT count(*) FROM life_species) AS species,
      (SELECT count(*) FROM life_species WHERE extinct_at IS NOT NULL) AS extinct,
      (SELECT count(*) FROM life_species WHERE name_status = 1) AS names,
      (SELECT count(*) FROM life_creatures WHERE next_at <= ${now - 60}) AS late`);
}

export async function panel(c, notice) {
  await ensurePlanet(c.chatId);
  const now = nowSec();
  const [p, s, ran, pause] = await Promise.all([planet(), stats(now), kvGet('life:tick_ran'), pausedUntil()]);
  const v = Object.fromEntries(Object.entries(s).map(([k, x]) => [k, c.num(n(x))]));
  const lines = [
    c.t('pl_title'),
    c.t(p.open ? 'pl_open' : 'pl_paused'),
    c.t('pl_stats', v),
    `${c.t('lab_timer')} ${n(ran) ? c.t('ago', { t: span(c.lang, now - n(ran)) }) : c.t('lab_never')}`,
  ];
  if (pause > now) lines.push(`⏳ 429: ${span(c.lang, pause - now)}`);
  if (p.thrifty) lines.push(c.t('pl_thrifty'));
  return c.show('planet', c.dir(`${notice ? `${notice}\n\n` : ''}${lines.join('\n')}`), [
    [c.btn(c.t(p.open ? 'btn_pause' : 'btn_open'), p.open ? 'open:0' : 'open:1'), c.btn(c.t('btn_refresh'), 'planet')],
    [c.btn(`${c.t('btn_names')} (${v.names})`, 'names'), c.btn(`${c.t('btn_banned')} (${c.num(p.banned.length)})`, 'bans')],
    [c.btn(c.t('btn_export'), 'export'), c.btn(c.t('btn_lab'), 'lab')],
    [c.menuBtn()],
  ]);
}

export async function open(c, on) {
  await setOpen(on);
  if (on && !(await kvGet('life:opened_at'))) await kvSet('life:opened_at', nowSec());
  return panel(c);
}

// ---------- names ----------

export async function names(c) {
  const rows = await db.all(sql`SELECT id, name FROM life_species WHERE name_status = 1 ORDER BY id LIMIT 10`);
  const kb = rows.map((s) => [c.btn(c.short(s.name, 40), `s:${s.id}`)]);
  kb.push([c.btn(c.t('btn_planet'), 'planet')]);
  return c.show('names', rows.length ? c.t('btn_names') : c.t('mus_none'), kb);
}

/** Approves a waiting name, or refuses a waiting or public one. The discoverer hears about it either way. */
export async function judge(c, id, ok) {
  const s = await speciesById(n(id));
  const r = s && (await db.run(ok
    ? sql`UPDATE life_species SET name_status = 2 WHERE id = ${s.id} AND name_status = 1`
    : sql`UPDATE life_species SET name_status = 3, name = NULL, finder_name = NULL WHERE id = ${s.id} AND name_status IN (1, 2)`));
  if (!r || !r.rowsAffected) return c.answer(c.t('expired'), true);
  if (s.finder_id) {
    const saved = await userLang(n(s.finder_id));
    const lang = pickLang(saved.lang, saved.tgLang);
    await send(c, 'name_result', t(lang, ok ? 'name_ok' : 'name_no', { name: c.esc(s.name) }), null, n(s.finder_id));
  }
  return speciesPage(c, id);
}

// ---------- forbidden looks ----------

/** Asks first, then forbids the look of this creature for future births (`sure`). The living keep theirs. */
export async function ban(c, ref, sure) {
  const p = await planet();
  const id = readRef(p.secret, ref);
  const cr = id === null ? null : await byId(id);
  if (!cr) return c.answer(c.t('expired'), true);
  const key = lookKey(cr.genome);
  if (!sure) {
    return c.show('ban', `${pre(draw(cr.genome, 'adult'))}\n${c.t('ban_ask')}`, [[c.btn(c.t('btn_ban'), `ban:${ref}:1`)], [c.btn(c.t('btn_planet'), 'planet')]]);
  }
  if (!p.banned.includes(key)) await setBanned([...p.banned, key]);
  return panel(c, c.t('ban_done'));
}

const genomeOf = (key) => [...key].map((d, i) => (i === 0 ? (n(d) - 1) * 9 : i === 7 ? (n(d) ? 18 + (n(d) - 1) * 6 : 0) : n(d) * 4).toString(36)).join('') + 'hhhi0';

export async function bans(c, off) {
  const p = await planet();
  let list = p.banned;
  if (off) {
    list = list.filter((k) => k !== off);
    await setBanned(list);
  }
  const shown = list.slice(-6);
  const kb = shown.map((k, i) => [c.btn(`${c.num(i + 1)}. ${c.t('btn_unban')}`, `bans:${k}`)]);
  kb.push([c.btn(c.t('btn_planet'), 'planet')]);
  return c.show('bans', shown.length ? `${c.t('btn_banned')}\n${pre(shown.flatMap((k, i) => [`${i + 1})`, ...draw(genomeOf(k), 'adult'), '']))}` : c.t('mus_none'), kb);
}

// ---------- the history as files ----------

export async function startExport(c) {
  await tasks.enqueue('backup', { kind: 'species', after: 0, part: 1 });
  return c.answer(c.t('export_started'), true);
}

const cell = (v) => (v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

/** UTF-8 bytes (the isolate has no TextEncoder). */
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

const COLUMNS = {
  species: ['id', 'parent_id', 'root_id', 'proto', 'latin', 'name', 'name_status', 'born_at', 'extinct_at', 'last_id'],
  creatures: ['id', 'parent_id', 'gen', 'genome', 'species_id', 'branch_id', 'born_at', 'hatched_at', 'dies_at', 'leap', 'kin', 'deepest'],
};

/** One file of the backup (tasks/backup.js), then the next. No people and no message ids are in it. */
export async function exportPart(input, sendFile = (p) => api.sendDocument(p)) {
  const kind = input.kind === 'creatures' ? 'creatures' : 'species';
  const after = n(input.after);
  const rows = await db.all(kind === 'species'
    ? sql`SELECT * FROM life_species WHERE id > ${after} ORDER BY id LIMIT ${EXPORT_ROWS}`
    : sql`SELECT * FROM life_creatures WHERE id > ${after} AND lab = 0 AND hatched_at IS NOT NULL ORDER BY id LIMIT ${EXPORT_ROWS}`);
  if (rows.length) {
    const csv = [COLUMNS[kind].join(','), ...rows.map((r) => COLUMNS[kind].map((k) => cell(r[k])).join(','))].join('\n');
    const name = `life-${kind}-${new Date(nowSec() * 1000).toISOString().slice(0, 10)}-${n(input.part) || 1}.csv`;
    try {
      await sendFile({ chat_id: OWNERS[0], document: new InputFile(utf8(csv), name, { type: 'text/csv' }) });
    } catch (err) {
      const wait = retryAfter(err);
      if (!wait) throw new Error(`backup part ${input.part} (${kind}): ${describeError(err)}`);
      await tasks.enqueue('backup', input, { delay: wait });
      return { wait };
    }
  }
  if (rows.length === EXPORT_ROWS) await tasks.enqueue('backup', { kind, after: n(rows[rows.length - 1].id), part: n(input.part) + 1 }, { delay: 2 });
  else if (kind === 'species') await tasks.enqueue('backup', { kind: 'creatures', after: 0, part: 1 }, { delay: 1 });
  else await kvSet('life:export_at', nowSec());
  return { rows: rows.length };
}
