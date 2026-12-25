// What everyone sees in the private chat: the menu, their own creatures, a creature's pedigree, the museum, a
// species and its naming, and their own settings. Pages show creatures only: never who sent them or where they
// live. The one exception is a discoverer's name, if that person agreed.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { OWNERS } from './config.js';
import { pickLang, t } from './core/i18n.js';
import { whoAmI } from './core/peers.js';
import { nowSec, userLang } from './core/store.js';
import { hasCell, tagOf } from './birth.js';
import { draw, face, pre, span, stageOf } from './body.js';
import { byId } from './creatures.js';
import { cellQuery } from './life.js';
import { ensurePlanet, planet, readRef, refOf } from './planet.js';
import { DAY } from './rules.js';
import { speciesById, speciesName } from './species.js';

const n = (v) => Math.trunc(Number(v || 0)) || 0; // numbers also come back from buttons
const PAGE = 8;
const PATH = 10; // ancestors shown in a pedigree, plus the first cell

/** A date in the reader's digits. */
export const day = (c, sec) => {
  const s = new Date(sec * 1000).toISOString().slice(0, 10);
  return c.lang === 'fa' ? s.split('-').map((x) => c.num(x)).join('/') : s;
};
const MARK = { egg: '🥚', dud: '🥀', baby: '🌱', adult: '🌱', old: '🌱', fossil: '🪨' };
const plain = (r) => ({ ...r, hatchedAt: r.hatched_at === null ? null : n(r.hatched_at), diesAt: n(r.dies_at) });
export const mark = (r, now) => MARK[stageOf(plain(r), now)];

export async function appButton(c) {
  const { id } = await whoAmI(c);
  return id ? [{ text: c.t('btn_app'), web_app: { url: `https://app${id}.tgcloud.ai/` } }] : null;
}

// ---------- menu ----------

export async function menu(c) {
  if (c.isOwner) {
    await whoAmI(c);
    await ensurePlanet(c.chatId);
  }
  const p = await planet();
  const kb = [];
  if (p.secret && p.open) {
    if (!(await hasCell(c.userId, tagOf(p.secret, c.userId, 0)))) kb.push([{ text: c.t('btn_first'), switch_inline_query: cellQuery(p.secret, c.userId) }]);
  }
  const app = await appButton(c);
  if (app) kb.push(app);
  kb.push([c.btn(c.t('btn_mine'), 'mine'), c.btn(c.t('btn_museum'), 'mus')]);
  kb.push([c.btn(c.t('btn_what'), 'what'), c.btn(c.t('btn_me'), 'me')]);
  if (c.isOwner) kb.push([c.btn(c.t('btn_planet'), 'planet')]);
  kb.push([c.backupBtn(), c.langBtn()]);
  const text = `${c.t('menu', { name: c.esc(c.firstName) })}${p.open ? '' : `\n\n${c.t('closed')}`}`;
  return c.show('menu', text, kb);
}

export const what = (c) => c.show('what', c.t('what'), [[c.menuBtn()]]);

/** /start with a payload: "what", a creature's signed id (from a fossil), or anything else = the menu. */
export async function start(c, arg) {
  if (arg === 'what') return what(c);
  if (/^k/.test(arg || '')) return pedigree(c, arg);
  return menu(c);
}

// ---------- my creatures ----------

export async function mine(c, page = 0) {
  const now = nowSec();
  const p = await planet();
  const at = Math.max(0, Math.min(1000, n(page)));
  const rows = await db.all(sql`
    SELECT c.* FROM life_links l JOIN life_creatures c ON c.id = l.creature_id
    WHERE l.user_id = ${c.userId} AND l.role = 's' AND c.lab = 0 ORDER BY l.creature_id DESC LIMIT ${PAGE + 1} OFFSET ${at * PAGE}`);
  const kb = [];
  const lines = rows.slice(0, PAGE).map((r, i) => {
    const deep = r.hatched_at === null ? 0 : n(r.deepest) - n(r.gen);
    kb.push(c.btn(`${mark(r, now)} ${c.num(at * PAGE + i + 1)}`, `p:${refOf(p.secret, r.id)}`));
    return `${c.num(at * PAGE + i + 1)}. ${mark(r, now)} <code>${c.esc(face(r.genome))}</code>\n${c.t('mine_line', { gen: c.num(n(r.gen)), kin: c.num(n(r.kin)), deep: c.num(deep) })}`;
  });
  const grid = [];
  for (let i = 0; i < kb.length; i += 4) grid.push(kb.slice(i, i + 4));
  pager(c, grid, 'mine', at, rows.length > PAGE);
  grid.push([c.menuBtn()]);
  return c.show('mine', c.dir(`${c.t('mine_title')}\n\n${lines.length ? lines.join('\n') : c.t('mine_none')}`), grid);
}

function pager(c, kb, code, at, more) {
  const row = [];
  if (at > 0) row.push(c.btn('◀️', `${code}:${at - 1}`));
  if (more) row.push(c.btn('▶️', `${code}:${at + 1}`));
  if (row.length) kb.push(row);
}

// ---------- pedigree ----------

/** From a creature up to its first cell: at most PATH of the nearest ancestors, and the first cell itself. */
export const ancestry = (id) => db.all(sql`
  WITH RECURSIVE up(id, parent_id, gen, genome, hatched_at, dies_at, depth) AS (
    SELECT id, parent_id, gen, genome, hatched_at, dies_at, 0 FROM life_creatures WHERE id = ${id}
    UNION ALL SELECT c.id, c.parent_id, c.gen, c.genome, c.hatched_at, c.dies_at, up.depth + 1 FROM life_creatures c JOIN up ON c.id = up.parent_id
    LIMIT 20000)
  SELECT * FROM up WHERE depth <= ${PATH} OR parent_id = 0 ORDER BY depth DESC LIMIT ${PATH + 2}`);

export async function pedigree(c, ref) {
  const p = await planet();
  const id = readRef(p.secret, ref);
  const cr = id === null ? null : await byId(id);
  if (!cr) return c.show('pedigree', c.t('ped_none'), [[c.menuBtn()]]);
  const now = nowSec();
  const stage = stageOf(cr, now);
  const path = await ancestry(cr.id);
  const lines = [];
  path.forEach((r, i) => {
    if (i && n(r.parent_id) !== n(path[i - 1].id)) lines.push(`⋮ ${c.num(n(r.gen) - n(path[i - 1].gen) - 1)}`);
    lines.push(`${mark(r, now)} ${c.num(n(r.gen))} · <code>${c.esc(face(r.genome))}</code>`);
  });
  const sp = cr.lab ? null : await speciesById(cr.speciesId);
  const facts = [];
  if (stage === 'egg') facts.push(c.t('line_egg', { gen: c.num(cr.gen) }));
  else if (stage === 'dud') facts.push(c.t('unborn'));
  else {
    const vars = { gen: c.num(cr.gen), age: span(c.lang, Math.min(now, cr.diesAt) - cr.hatchedAt) };
    facts.push(stage === 'fossil' ? c.t('line_fossil', { ...vars, n: c.num(cr.kids) }) : c.t('line_alive', { ...vars, left: span(c.lang, cr.diesAt - now) }));
    facts.push(c.t('ped_kin', { kin: c.num(cr.kin), deep: c.num(Math.max(0, cr.deepest - cr.gen)) }));
  }
  const kb = [];
  if (sp && cr.hatchedAt !== null) {
    kb.push([c.btn(`🧬 ${c.short(speciesName(sp), 40)}`, `s:${sp.id}`)]);
    if (c.isOwner) kb.push([c.btn(c.t('btn_ban'), `ban:${ref}`)]);
  }
  kb.push([c.menuBtn()]);
  const body = pre(draw(cr.genome, stage === 'dud' ? 'egg' : stage));
  return c.show('pedigree', `${body}\n${facts.join('\n')}\n\n${c.t('ped_title')}\n${c.dir(lines.join('\n'))}`, kb);
}

// ---------- museum ----------

const alive = (id, now) => sql`(SELECT count(*) FROM life_creatures WHERE species_id = ${id} AND dies_at > ${now} AND hatched_at IS NOT NULL)`;

export async function museum(c) {
  const now = nowSec();
  const r = await db.get(sql`
    SELECT (SELECT count(*) FROM life_species WHERE extinct_at IS NULL) AS living, (SELECT count(*) FROM life_species WHERE extinct_at IS NOT NULL) AS extinct`);
  return c.show('museum', c.t('mus_title', { living: c.num(n(r && r.living)), extinct: c.num(n(r && r.extinct)), date: day(c, now) }), [
    [c.btn(c.t('btn_living'), 'sl:0'), c.btn(c.t('btn_extinct'), 'sx:0')],
    [c.btn(c.t('btn_strange'), 'odd')],
    [c.menuBtn()],
  ]);
}

export async function speciesList(c, extinct, page) {
  const now = nowSec();
  const at = Math.max(0, Math.min(10000, n(page)));
  const rows = await db.all(extinct
    ? sql`SELECT * FROM life_species WHERE extinct_at IS NOT NULL ORDER BY extinct_at DESC LIMIT ${PAGE + 1} OFFSET ${at * PAGE}`
    : sql`SELECT s.*, ${alive(sql`s.id`, now)} AS members FROM life_species s WHERE extinct_at IS NULL ORDER BY id DESC LIMIT ${PAGE + 1} OFFSET ${at * PAGE}`);
  const kb = rows.slice(0, PAGE).map((s) => [c.btn(`${extinct ? '🪨' : '🌱'} ${c.short(speciesName(s), 32)}${extinct ? '' : ` · ${c.num(n(s.members))}`}`, `s:${s.id}`)]);
  pager(c, kb, extinct ? 'sx' : 'sl', at, rows.length > PAGE);
  kb.push([c.btn(c.t('btn_museum'), 'mus')]);
  return c.show('species_list', `<b>${c.t(extinct ? 'btn_extinct' : 'btn_living')}</b>${rows.length ? '' : `\n\n${c.t('mus_none')}`}`, kb);
}

export async function strange(c) {
  const p = await planet();
  const now = nowSec();
  const rows = await db.all(sql`SELECT * FROM life_creatures WHERE leap > 0 AND hatched_at IS NOT NULL ORDER BY leap DESC LIMIT 6`);
  const lines = rows.map((r, i) => `${c.num(i + 1)}. ${mark(r, now)} <code>${c.esc(face(r.genome))}</code>`);
  const kb = [rows.slice(0, 3), rows.slice(3)].filter((x) => x.length)
    .map((part, k) => part.map((r, i) => c.btn(`${mark(r, now)} ${c.num(k * 3 + i + 1)}`, `p:${refOf(p.secret, r.id)}`)));
  kb.push([c.btn(c.t('btn_museum'), 'mus')]);
  return c.show('strange', c.dir(`${c.t('strange_title')}\n\n${lines.length ? lines.join('\n') : c.t('mus_none')}`), kb);
}

/** One species. Its discoverer may name it here; the owner sees the name waiting for approval. */
export async function speciesPage(c, id) {
  const s = await speciesById(n(id));
  if (!s) return c.answer(c.t('expired'), true);
  const now = nowSec();
  const p = await planet();
  const end = s.extinct_at === null ? null : n(s.extinct_at);
  const lines = [`🧬 <b>${c.esc(speciesName(s))}</b>`];
  if (speciesName(s) !== s.latin) lines.push(`<i>${c.esc(s.latin)}</i>`);
  if (s.finder_name && n(s.name_status) === 2) lines.push(c.t('sp_finder', { name: c.esc(s.finder_name) }));
  lines.push(c.t('sp_born', { date: day(c, n(s.born_at)) }));
  if (end) lines.push(c.t('sp_extinct', { date: day(c, end), age: span(c.lang, end - n(s.born_at)) }));
  else lines.push(c.t('sp_members', { n: c.num(n((await db.get(sql`SELECT ${alive(s.id, now)} AS c`)).c)) }));
  const kb = [];
  if (n(s.root_id)) kb.push([c.btn(c.t('btn_root'), `p:${refOf(p.secret, s.root_id)}`)]);
  if (s.last_id !== null) kb.push([c.btn(c.t('btn_last'), `p:${refOf(p.secret, s.last_id)}`)]);
  if (n(s.finder_id) === c.userId) {
    if ([0, 3].includes(n(s.name_status))) kb.push([c.btn(c.t('btn_name'), `nm:${s.id}`)]);
    else if (n(s.name_status) === 1) lines.push(c.t('name_wait', { name: c.esc(s.name) }));
  }
  if (c.isOwner && n(s.name_status) === 1) kb.push([c.btn(c.t('btn_ok'), `nok:${s.id}`), c.btn(c.t('btn_refuse'), `nno:${s.id}`)]);
  if (c.isOwner && n(s.name_status) === 2) kb.push([c.btn(c.t('btn_unname'), `nno:${s.id}`)]);
  kb.push([c.btn(c.t('btn_museum'), 'mus'), c.menuBtn()]);
  return c.show('species', `${pre(draw(s.proto, 'adult'))}\n${lines.join('\n')}`, kb);
}

// ---------- naming ----------

// Only a first sieve (parts of words, several languages); the owner reads every name before it is public.
const ROUGH = ['fuck', 'shit', 'cunt', 'nigg', 'fagg', 'whore', 'slut', 'rape', 'porn', 'nazi', 'hitler', 'penis', 'vagin', 'puta', 'mierda', 'merde', 'fick', 'hure', 'scheiss', 'orospu', 'siktir', 'kontol', 'memek', 'хуй', 'хуе', 'пизд', 'ебат', 'ебан', 'бляд', 'сука', 'کیر', 'کس ', 'کون', 'جنده', 'کسکش', 'شرموط', 'منيوك', '操', '屄', 'admin', 'telegram', 'http', 'www'];

/** The cleaned name, or null if it can't be one: 2-24 letters, spaces, hyphens or apostrophes. */
export function cleanName(c, raw) {
  const s = c.normalize(raw).replace(/\s+/g, ' ').slice(0, 200);
  const len = [...s].length;
  if (len < 2 || len > 24 || !/^[\p{L}\p{M}][\p{L}\p{M}\u200c '’-]*$/u.test(s)) return null;
  const flat = `${s.toLowerCase()} `;
  return ROUGH.some((w) => flat.includes(w) || flat.replace(/[ '’\u200c-]/g, '').includes(w.trim() === w ? w : '\u0000')) ? null : s;
}

const nameable = async (c, id) => {
  const s = await speciesById(n(id));
  return s && n(s.finder_id) === c.userId && [0, 3].includes(n(s.name_status)) ? s : null;
};

export async function askName(c, id) {
  const s = await nameable(c, id);
  if (!s) return c.answer(c.t('expired'), true);
  await c.ask('name', { id: n(s.id) });
  return c.show('name_ask', c.t('name_ask', { name: c.esc(s.latin) }), [[c.menuBtn()]]);
}

export async function onName(c, message, data) {
  const s = await nameable(c, data.id);
  if (!s) {
    await c.clear();
    return menu(c);
  }
  const name = cleanName(c, message.text);
  if (!name) return c.send('name_bad', c.t('name_bad'), [[c.menuBtn()]]);
  if (await db.get(sql`SELECT id FROM life_species WHERE name = ${name} AND name_status IN (1, 2) LIMIT 1`)) return c.send('name_taken', c.t('name_taken'), [[c.menuBtn()]]);
  await c.ask('namewho', { id: n(s.id), name });
  return c.send('name_who', c.t('name_who', { name: c.esc(name), me: c.esc(c.short(c.firstName, 30)) }), [
    [c.btn(c.t('btn_credit'), 'nw:1')], [c.btn(c.t('btn_anon'), 'nw:0')],
  ]);
}

/** The last step of naming: with or without the discoverer's own name. Then the owner reads it. */
export async function saveName(c, credit, state) {
  const s = state && state.name === 'namewho' ? await nameable(c, state.data.id) : null;
  if (!s) return c.answer(c.t('expired'), true);
  await c.clear();
  await db.run(sql`
    UPDATE life_species SET name = ${state.data.name}, name_status = 1, finder_name = ${credit ? c.short(c.firstName, 30) : null}
    WHERE id = ${s.id} AND finder_id = ${c.userId} AND name_status IN (0, 3)`);
  await tellOwner(c, s, state.data.name);
  return c.show('name_sent', c.t('name_sent'), [[c.menuBtn()]]);
}

async function tellOwner(c, s, name) {
  const saved = await userLang(OWNERS[0]);
  const lang = pickLang(saved.lang, saved.tgLang);
  await c.send('name_review', t(lang, 'name_review', { name: c.esc(name), latin: c.esc(s.latin) }), [
    [c.btn(t(lang, 'btn_ok'), `nok:${s.id}`), c.btn(t(lang, 'btn_refuse'), `nno:${s.id}`)],
  ], OWNERS[0]);
}

// ---------- my settings: news, and erasing myself ----------

export async function me(c, notice) {
  const r = await db.get(sql`SELECT news FROM life_people WHERE user_id = ${c.userId}`);
  const on = n(r && r.news) === 1;
  return c.show('me', `${notice ? `${notice}\n\n` : ''}${c.t('me')}`, [
    [c.btn(c.t(on ? 'btn_news_off' : 'btn_news_on'), `news:${on ? 0 : 1}`)],
    [c.btn(c.t('btn_erase'), 'erase')],
    [c.menuBtn()],
  ]);
}

export async function setNews(c, on) {
  await db.run(sql`INSERT INTO life_people (user_id, news) VALUES (${c.userId}, ${on ? 1 : 0}) ON CONFLICT(user_id) DO UPDATE SET news = excluded.news`);
  return me(c);
}

export const eraseAsk = (c) => c.show('erase', c.t('erase_ask'), [[c.btn(c.t('btn_erase_yes'), 'erase:1')], [c.btn(c.t('btn_me'), 'me')]]);

/**
 * Cuts every tie between this person and creatures. Creatures keep their lives and their place in the tree. What
 * stays: that this person has made a first cell (not which one), and when they erased (once a day at most, or
 * erasing would be a way to touch the same creature again and again).
 */
export async function erase(c) {
  const now = nowSec();
  const p = await planet();
  const uid = c.userId;
  const cell = p.secret && (await hasCell(uid, tagOf(p.secret, uid, 0))) ? 1 : 0;
  const claim = await db.run(sql`
    INSERT INTO life_people (user_id, cell, erased_at) VALUES (${uid}, ${cell}, ${now})
    ON CONFLICT(user_id) DO UPDATE SET cell = MAX(cell, ${cell}), news = 0, news_at = 0, erased_at = ${now} WHERE erased_at <= ${now - DAY}`);
  if (!claim.rowsAffected) return me(c, c.t('erase_wait'));
  await db.run(sql`UPDATE life_creatures SET bkey = '' WHERE id IN (SELECT creature_id FROM life_links WHERE user_id = ${uid} AND role = 's')`);
  await db.run(sql`DELETE FROM life_links WHERE user_id = ${uid} AND role = 's'`);
  await db.run(sql`UPDATE life_links SET user_id = -id WHERE user_id = ${uid}`);
  await db.run(sql`UPDATE life_branch_people SET user_id = -id WHERE user_id = ${uid}`);
  await db.run(sql`
    UPDATE life_species SET finder_id = NULL, finder_name = NULL, name = CASE WHEN name_status = 2 THEN name END,
      name_status = CASE WHEN name_status = 2 THEN 2 ELSE 0 END WHERE finder_id = ${uid}`);
  return me(c, c.t('erase_done'));
}

