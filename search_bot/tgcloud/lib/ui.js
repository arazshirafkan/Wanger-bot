// Pieces several screens share: how an entry looks, the query kept in a message's first line, small parsers.
import { catEmoji, KIND_EMOJI } from './categories.js';
import { linkOf } from './entries.js';
import { dir } from './core/i18n.js';
import { num } from './core/text.js';

export const int = (s) => (/^\d{1,12}$/.test(s || '') ? Number(s) : 0);
export const back = (c, data, key = 'btn_back') => c.btn(c.t(key), data);

/** A date the reader knows: Persian calendar for fa, year-month-day for the rest. No Intl. */
export function date(lang, sec) {
  const d = new Date((sec + 12600) * 1000);
  const [gy, gm, gd] = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
  const two = (x) => String(x).padStart(2, '0');
  if (lang !== 'fa') return `${gy}-${two(gm)}-${two(gd)}`;
  const sum = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334][gm - 1];
  const gy2 = gm > 2 ? gy + 1 : gy;
  let days = 355666 + 365 * gy + Math.floor((gy2 + 3) / 4) - Math.floor((gy2 + 99) / 100) + Math.floor((gy2 + 399) / 400) + gd + sum;
  let jy = -1595 + 33 * Math.floor(days / 12053);
  days %= 12053;
  jy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    jy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  const jm = days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30);
  const jd = 1 + (days < 186 ? days % 31 : (days - 186) % 30);
  return num('fa', `${jy}/${two(jm)}/${two(jd)}`);
}

export const members = (c, e) => (e.members === null ? c.t('members_unknown') : c.t('members', { n: c.num(e.members) }));
export const checked = (c, e) => (e.checkedAt ? c.t('checked', { d: date(c.lang, e.checkedAt) }) : c.t('never_checked'));
/** t() starts right-to-left lines with a mark; inside a line it isn't wanted. */
export const inline = (s) => String(s).replace(/\u200F/g, '');

/** An entry in two or three lines, for results. */
export function line(c, e, i) {
  const url = linkOf(e);
  const name = c.esc(c.short(e.title, 60));
  const head = `${i === undefined ? '' : `<b>${c.num(i)}.</b> `}${KIND_EMOJI[e.kind]} ${url ? `<a href="${c.esc(url).replace(/"/g, '%22')}">${name}</a>` : name}${e.verified ? ' ✅' : ''}`;
  const facts = [members(c, e), checked(c, e)].map(inline).join(' · ');
  return `${head}\n${e.about ? `${c.esc(c.short(e.about, 90))}\n` : ''}<i>${facts}</i>`;
}

export const catName = (c, id) => `${catEmoji(id)} ${inline(c.t(`cat_${id}`))}`;

/** The whole card of one entry. extra: more lines (why it is shown, a warning). */
export function card(c, e, extra = []) {
  const kw = e.keywords ? `🏷 ${c.esc(e.keywords)}` : null;
  return c.dir([
    `${KIND_EMOJI[e.kind]} <b>${c.esc(e.title)}</b>${e.verified ? ' ✅' : ''}`,
    e.username ? `@${c.esc(e.username)}` : null,
    '',
    e.about ? c.esc(e.about) : null,
    kw,
    `${catName(c, e.cat)} · ${inline(members(c, e))}`,
    inline(checked(c, e)),
    inline(c.t('last_post_unknown')),
    e.verified ? inline(c.t('verified_means')) : inline(c.t('not_verified')),
    ...extra,
  ].filter((x) => x !== null).join('\n'));
}

/** Rows of category buttons, two per row: callback `${prefix}:<id>`. */
export function catGrid(c, prefix, cats) {
  const kb = [];
  cats.forEach(([id], i) => {
    if (i % 2 === 0) kb.push([]);
    kb[kb.length - 1].push(c.btn(catName(c, id), `${prefix}:${id}`));
  });
  return kb;
}

/** The query isn't stored anywhere: it is read back from the first line «…» of the results message. */
export function queryOf(q) {
  const text = q && q.message && typeof q.message.text === 'string' ? q.message.text : '';
  const m = /«([^«»\n]{1,120})»/.exec(text.split('\n')[0]);
  return m ? m[1] : null;
}
export const quoted = (c, text) => `🔎 «${c.esc(c.short(String(text).replace(/[«»\n]/g, ' '), 100))}»`;
export { dir };
