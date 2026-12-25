// Searching in the private chat and inline: results, filters, the card of one entry, 👍👎, reports. A search is
// never stored with its user: the buttons read the words back from the message's first line, and the totals
// (countSearch) keep only a salted hash for at most 7 days.
import { cache, db } from 'sdk';
import { sql } from 'sdk/db';
import * as alerts from './alerts.js';
import { CATS, catWords, isCat, KIND_EMOJI } from './categories.js';
import { PAGE, REPORTS_PER_DAY, REPORTS_TO_HIDE, SEARCHES_PER_MINUTE } from './config.js';
import { search } from './engine.js';
import { bump, byCategory, getLive, getMany, hide, linkOf, list, period, takeQuota } from './entries.js';
import { flat, parseQuery, words } from './normalize.js';
import { tellOwner } from './notices.js';
import { adFor, trusted } from './review.js';
import { searchVerdict } from './safety.js';
import { sha256 } from './sha256.js';
import * as sync from './sync.js';
import { card, catGrid, catName, inline, int, line, queryOf, quoted } from './ui.js';
import * as store from './core/store.js';
import { num } from './core/text.js';
import { LANG_NAMES, LANGS } from './core/i18n.js';

const FOUND_MAX = 60;

/** 20 searches a minute per person. The counter is only in the platform's cache; if that fails, searching goes on. */
async function tooFast(userId) {
  try {
    return (await cache.incr(`s/${userId}/${Math.floor(Date.now() / 60000)}`, 1, { ttl: 120 })) > SEARCHES_PER_MINUTE;
  } catch {
    return false;
  }
}

/** The fixed answers to searches that never get results. */
function refuse(c, verdict) {
  if (verdict === 'harm') return c.send('harm', c.t('harm'), [[c.menuBtn()]]);
  if (verdict === 'csam') return c.send('csam', c.t('csam'), [[c.menuBtn()]]);
  return c.send('banned', c.t('banned'), [[c.menuBtn()]]);
}

export async function onText(c, text) {
  const verdict = searchVerdict(text);
  if (verdict) return refuse(c, verdict);
  if (!parseQuery(text).length) return c.send('no_words', c.t('no_words'), [[c.menuBtn()]]);
  if (!c.isOwner && (await tooFast(c.userId))) return c.send('too_fast', c.t('too_fast'));
  return results(c, c.normalize(text), {}, 0, true);
}

const filterData = (f) => `${f.kind || 0}:${f.cat || 0}:${f.size || 0}:${f.lang || 0}`;
function parseFilters([kind, cat, size, lang]) {
  return {
    kind: int(kind) <= 3 ? int(kind) : 0, cat: isCat(int(cat)) ? int(cat) : 0, size: int(size) <= 3 ? int(size) : 0, lang: LANGS.includes(lang) ? lang : 0,
  };
}

/** The words of the pressed message; without them the button is too old. */
async function pressedQuery(c, q) {
  const text = queryOf(q);
  if (text && !searchVerdict(text)) return text;
  await c.answer(c.t('expired'), true);
  return null;
}

/** s:page:kind:cat:size:lang */
export async function page(c, [p, ...f], q) {
  const text = await pressedQuery(c, q);
  return text ? results(c, text, parseFilters(f), int(p), false) : null;
}

async function results(c, text, f, p, first) {
  const found = await search(text, f, FOUND_MAX);
  const pages = Math.ceil(found.rows.length / PAGE);
  const at = Math.min(p, Math.max(0, pages - 1));
  const part = found.rows.slice(at * PAGE, at * PAGE + PAGE);
  const rows = await getMany(part.map((x) => x.id));
  const fd = filterData(f);
  const filtered = fd !== '0:0:0:0';
  if (!rows.length) return empty(c, text, f, filtered);
  if (first) await countSearch(c.userId, text);
  await bump(rows.map((e) => e.id), 'shown');
  const head = [quoted(c, text)];
  if (found.corrected) head.push(c.t('corrected', { q: c.esc(found.corrected) }));
  else if (!found.rows[0].all) head.push(c.t('only_close'));
  const lines = rows.map((e, i) => line(c, e, at * PAGE + i + 1));
  const ad = await adFor(f.cat || rows[0].cat);
  if (ad) lines.push(`${inline(c.t('ad_label'))}\n<a href="${c.esc(ad.url)}">${c.esc(ad.title)}</a>\n${c.esc(ad.body)}`);
  const kb = [rows.map((e, i) => c.btn(c.num(at * PAGE + i + 1), `e:${e.id}`))];
  const nav = [];
  if (at > 0) nav.push(c.btn(c.t('btn_prev'), `s:${at - 1}:${fd}`));
  nav.push(c.btn(`${filtered ? '🔘 ' : ''}${c.t('btn_filters')}`, `f:${fd}`));
  if (at < pages - 1) nav.push(c.btn(c.t('btn_next'), `s:${at + 1}:${fd}`));
  kb.push(nav);
  if (!found.rows[0].all) kb.push([c.btn(c.t('btn_alert'), 'al')]);
  kb.push([c.menuBtn()]);
  return c.show('results', c.dir(`${head.join('\n')}\n\n${lines.join('\n\n')}`), kb);
}

/** Nothing: categories the words belong to, and "tell me when it's found". */
async function empty(c, text, f, filtered) {
  const mine = parseQuery(text).map((w) => w.stem);
  const cats = CATS.filter(([id]) => words(catWords(id)).some((w) => mine.includes(w))).slice(0, 2);
  const kb = catGrid(c, 'c', cats);
  if (filtered) kb.push([c.btn(c.t('btn_no_filter'), 's:0:0:0:0:0')]);
  kb.push([c.btn(c.t('btn_alert'), 'al')], [c.btn(c.t('btn_cats'), 'cs'), c.menuBtn()]);
  return c.show('empty', c.dir(`${quoted(c, text)}\n${c.t(filtered ? 'empty_filtered' : 'empty')}`), kb);
}

export async function alertOn(c, args, q) {
  const text = await pressedQuery(c, q);
  return text ? c.answer(c.t(await alerts.add(c, text)), true) : null;
}

/** The filters screen keeps the first line, so every button still knows the words. */
export async function filters(c, args, q) {
  const text = await pressedQuery(c, q);
  if (!text) return null;
  const f = parseFilters(args);
  const pick = (label, patch, on) => c.btn(`${on ? '✅ ' : ''}${label}`, `f:${filterData({ ...f, ...patch })}`);
  const kb = [
    [1, 2, 3].map((k) => pick(`${KIND_EMOJI[k]} ${inline(c.t(`kind_${k}`))}`, { kind: f.kind === k ? 0 : k }, f.kind === k)),
    [1, 2, 3].map((k) => pick(inline(c.t(`size_${k}`)), { size: f.size === k ? 0 : k }, f.size === k)),
    ['fa', 'en', 'ar'].map((l) => pick(LANG_NAMES[l], { lang: f.lang === l ? 0 : l }, f.lang === l)),
    [c.btn(f.cat ? `✅ ${catName(c, f.cat)}` : c.t('btn_filter_cat'), `fc:${filterData(f)}`)],
    [c.btn(c.t('btn_apply'), `s:0:${filterData(f)}`)],
  ];
  return c.show('filters', c.dir(`${quoted(c, text)}\n${c.t('filters')}`), kb);
}
export async function filterCat(c, args, q) {
  const text = await pressedQuery(c, q);
  if (!text) return null;
  const f = parseFilters(args);
  const kb = [];
  CATS.forEach(([id], i) => {
    if (i % 2 === 0) kb.push([]);
    kb[kb.length - 1].push(c.btn(catName(c, id), `f:${filterData({ ...f, cat: id })}`));
  });
  kb.push([c.btn(c.t('btn_any_cat'), `f:${filterData({ ...f, cat: 0 })}`)]);
  return c.show('filters', c.dir(`${quoted(c, text)}\n${c.t('add_cat')}`), kb);
}

// ---------- categories ----------

export const categories = (c) => c.show('cats', c.t('cats'), [...catGrid(c, 'c', CATS), [c.menuBtn()]]);
export async function category(c, [cat, p]) {
  const id = int(cat);
  if (!isCat(id)) return c.answer(c.t('expired'), true);
  const at = int(p);
  const ids = await byCategory(id, at * PAGE, PAGE + 1);
  const rows = await getMany(ids.slice(0, PAGE));
  if (!rows.length) return c.show('cat_empty', `${catName(c, id)}\n\n${c.t('cat_empty')}`, [[c.btn(c.t('btn_add'), 'add')], [c.btn(c.t('btn_back'), 'cs')]]);
  await bump(rows.map((e) => e.id), 'shown');
  const nav = [];
  if (at > 0) nav.push(c.btn(c.t('btn_prev'), `c:${id}:${at - 1}`));
  if (ids.length > PAGE) nav.push(c.btn(c.t('btn_next'), `c:${id}:${at + 1}`));
  const kb = [rows.map((e, i) => c.btn(c.num(at * PAGE + i + 1), `e:${e.id}`)), ...(nav.length ? [nav] : []), [c.btn(c.t('btn_back'), 'cs')]];
  return c.show('cat', c.dir(`<b>${catName(c, id)}</b>\n\n${rows.map((e, i) => line(c, e, at * PAGE + i + 1)).join('\n\n')}`), kb);
}

// ---------- one entry ----------

const WHY = ['name', 'keyword', 'cat', 'about', 'close', 'verified', 'fresh'];
/** Which of the ranking's reasons hold for this entry and these words, as bits of WHY. */
function whyMask(e, text) {
  let mask = (e.verified ? 32 : 0) + (e.checkedAt ? 64 : 0);
  if (!text) return mask;
  const has = (s) => {
    const w = words(s, { pairs: true });
    return parseQuery(text).some((q) => w.some((x) => x === q.word || x === q.stem || (q.stem.length > 2 && x.startsWith(q.stem))));
  };
  const parts = [e.title, `${e.keywords} ${String(e.username || '').replace(/_/g, ' ')}`, catWords(e.cat), e.about].map(has);
  parts.forEach((x, i) => {
    if (x) mask += 2 ** i;
  });
  return parts.some(Boolean) ? mask : mask + 16;
}

async function cardScreen(c, e, mask, asNew, extra = []) {
  const isSaved = await db.get(sql`SELECT 1 AS x FROM saved WHERE user_id = ${c.userId} AND entry_id = ${e.id}`);
  const kb = [];
  if (linkOf(e)) kb.push([c.urlBtn(c.t('btn_open_chat'), linkOf(e))]);
  kb.push([c.btn(c.t(isSaved ? 'btn_unsave' : 'btn_save'), `sv:${e.id}:${mask}`), c.btn(c.t('btn_to_list'), `la:${e.id}`)]);
  kb.push([c.btn(`👍 ${c.num(e.good)}`, `v:${e.id}:1:${mask}`), c.btn(`👎 ${c.num(e.bad)}`, `v:${e.id}:0:${mask}`), c.btn(c.t('btn_report'), `r:${e.id}`)]);
  kb.push([c.btn(c.t('btn_why'), `w:${e.id}:${mask}`), c.menuBtn()]);
  return asNew ? c.send('card', card(c, e, extra), kb) : c.show('card', card(c, e, extra), kb);
}

/** The live entry of a button, or null when it's gone (the person is told). */
async function live(c, arg) {
  const e = await getLive(int(arg));
  if (!e) await (c.callbackId ? c.answer(c.t('gone'), true) : c.send('gone', c.t('gone'), [[c.menuBtn()]]));
  return e;
}

export async function open(c, [arg], q) {
  const e = await live(c, arg);
  if (!e) return null;
  await bump([e.id], 'opened');
  return cardScreen(c, e, whyMask(e, queryOf(q)), true);
}
export async function reopen(c, [arg]) {
  const e = await live(c, arg);
  return e ? cardScreen(c, e, whyMask(e, null), false) : null;
}
export async function why(c, [arg, m]) {
  const e = await live(c, arg);
  if (!e) return null;
  const lines = WHY.filter((x, i) => int(m) & (2 ** i)).map((x) => `• ${inline(c.t(`why_${x}`))}`);
  return cardScreen(c, e, int(m), false, ['', `<b>${inline(c.t('why_title'))}</b>`, ...lines, inline(c.t('why_note'))]);
}

export async function vote(c, [arg, value, m]) {
  const e = await live(c, arg);
  if (!e) return null;
  const v = value === '1' ? 1 : 0;
  // Only the press that changes the row moves the totals.
  const added = await db.run(sql`INSERT OR IGNORE INTO votes (entry_id, user_id, v) VALUES (${e.id}, ${c.userId}, ${v})`);
  let d = added.rowsAffected ? [v, 1 - v] : null;
  if (!d) {
    const flipped = await db.run(sql`UPDATE votes SET v = ${v} WHERE entry_id = ${e.id} AND user_id = ${c.userId} AND v <> ${v}`);
    if (flipped.rowsAffected) d = v ? [1, -1] : [-1, 1];
  }
  if (!d) return c.answer(c.t('voted_already'));
  await db.run(sql`UPDATE entries SET good = max(0, good + ${d[0]}), bad = max(0, bad + ${d[1]}) WHERE id = ${e.id}`);
  await c.answer(c.t('voted'));
  return cardScreen(c, await getLive(e.id) || e, int(m), false);
}

// ---------- reports ----------

export const REASONS = ['spam', 'dead', 'category', 'fake', 'danger'];
export async function reportAsk(c, [arg]) {
  const e = await live(c, arg);
  if (!e) return null;
  return c.show('report', c.t('report_ask', { title: c.esc(e.title) }), [...REASONS.map((r, i) => [c.btn(c.t(`rp_${r}`), `rr:${e.id}:${i}`)]), [c.btn(c.t('btn_back'), `eo:${e.id}`)]]);
}
/** One report per person. Three people, or one trusted person's "dangerous", hide it until the owner looks. */
export async function report(c, [arg, i]) {
  const e = await live(c, arg);
  const reason = REASONS[int(i)];
  if (!e || !reason) return null;
  const done = await db.get(sql`SELECT 1 AS x FROM reports WHERE entry_id = ${e.id} AND user_id = ${c.userId}`);
  if (done) return c.answer(c.t('reported_already'), true);
  if (!(await takeQuota(c.userId, 'report', REPORTS_PER_DAY))) return c.answer(c.t('report_limit'), true);
  const r = await db.run(sql`INSERT OR IGNORE INTO reports (entry_id, user_id, reason, at) VALUES (${e.id}, ${c.userId}, ${reason}, ${store.nowSec()})`);
  if (r.rowsAffected) {
    const open = Number((await db.get(sql`SELECT count(*) AS c FROM (SELECT 1 FROM reports WHERE entry_id = ${e.id} AND state = 'open' LIMIT 50)`)).c);
    await db.run(sql`UPDATE entries SET reports = ${open} WHERE id = ${e.id}`);
    const danger = reason === 'danger' && (await trusted(c.userId));
    if (danger || open >= REPORTS_TO_HIDE) {
      const main = await sync.isMain(c);
      if (await hide(e.id, danger ? 'danger' : 'reports', main)) await (main ? tellOwner(c) : sync.flag(c, e.id, reason));
    }
  }
  return c.show('report_done', c.t('report_done'), [[c.menuBtn()]]);
}

// ---------- totals of searches ----------

/** This period's salt, made by SQLite's random(); the old one is overwritten, so old hashes can't be linked. */
async function salt() {
  const now = String(period());
  const [p, s] = String((await store.kvGet('salt')) || '').split(':');
  if (p === now && s) return s;
  const x = String((await db.get(sql`SELECT hex(CAST(random() AS TEXT) || CAST(random() AS TEXT)) AS h`)).h);
  await store.kvSet('salt', `${now}:${x}`);
  return x;
}
export const hashOf = async (userId) => sha256(`${await salt()}:${userId}`).slice(0, 24);

/**
 * Counts a phrase once per person and period. Only when every word already stands in 3 or more entries: a name, a
 * phone number, a username or anything else personal isn't a directory word, so it never gets here.
 */
async function countSearch(userId, text) {
  const q = parseQuery(text).map((w) => w.stem);
  if (!q.length || /[0-9@]/.test(flat(text)) || text.includes('@')) return;
  const known = await db.all(sql`SELECT term FROM terms WHERE term IN (${list(q)}) AND df >= 3`);
  if (known.length < new Set(q).size) return;
  const key = `${period()}|${q.join(' ')}`;
  const r = await db.run(sql`INSERT OR IGNORE INTO search_seen (q, who) VALUES (${key}, ${await hashOf(userId)})`);
  if (r.rowsAffected) await db.run(sql`INSERT INTO search_pop (q, n) VALUES (${key}, 1) ON CONFLICT(q) DO UPDATE SET n = search_pop.n + 1`);
}

// ---------- inline: reads only ----------

const INLINE_PAGE = 20;
export async function inlineQuery(c, q) {
  const text = String(q.query || '');
  const verdict = searchVerdict(text);
  const answer = (results, extra = {}) => c.call('answerInlineQuery', { inline_query_id: q.id, results, cache_time: 300, is_personal: true, ...extra }, 'inline');
  if (verdict === 'harm') return answer([], { button: { text: c.short(inline(c.t('inline_harm')), 60), start_parameter: 'harm' } });
  if (verdict) return answer([]);
  if (!parseQuery(text).length) return answer([], { button: { text: c.short(inline(c.t('inline_hint')), 60), start_parameter: 'inline' } });
  const at = int(q.offset);
  const found = await search(text, {}, FOUND_MAX);
  const rows = await getMany(found.rows.slice(at, at + INLINE_PAGE).map((x) => x.id));
  if (!rows.length && !at) return answer([], { button: { text: c.short(inline(c.t('inline_none')), 60), start_parameter: 'inline' } });
  return answer(rows.map((e) => ({
    type: 'article', id: `e${e.id}`, title: c.short(`${KIND_EMOJI[e.kind]} ${e.title}${e.verified ? ' ✅' : ''}`, 90),
    description: c.short(`${e.about}${e.members === null ? '' : ` · ${num(c.lang, e.members)}`}`, 120),
    input_message_content: { message_text: card(c, e), parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
    ...(linkOf(e) ? { reply_markup: { inline_keyboard: [[c.urlBtn(c.t('btn_open_chat'), linkOf(e))]] } } : {}),
  })), { next_offset: at + INLINE_PAGE < found.rows.length ? String(at + INLINE_PAGE) : '' });
}
/** Telegram tells which result was sent: +1 for the entry, and nothing about who or what was typed. */
export async function inlineChosen(chosen) {
  const id = int(String((chosen && chosen.result_id) || '').slice(1));
  if (id && (await getLive(id))) await bump([id], 'chosen');
}
