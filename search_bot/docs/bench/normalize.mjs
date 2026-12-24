// Phase 0 prototype: Persian normalisation for the search index and for queries (the same function on both
// sides). It uses no Intl, no \p{…} and no String#normalize, so it runs on the platform as it is.
// Invisible characters are written as escapes on purpose. The entry's original name is never changed: only
// the index uses this.
const ZWNJ = '\u200C';
const LETTERS = {
  '\u064A': '\u06CC', '\u0649': '\u06CC', '\u0626': '\u06CC', // ي ى ئ -> ی
  '\u0643': '\u06A9', // ك -> ک
  '\u0629': '\u0647', '\u06C0': '\u0647', '\u06BE': '\u0647', '\u06D5': '\u0647', // ة ۀ ھ ە -> ه
  '\u0623': '\u0627', '\u0625': '\u0627', '\u0622': '\u0627', '\u0671': '\u0627', // أ إ آ ٱ -> ا
  '\u0624': '\u0648', // ؤ -> و
};
const LETTERS_RE = new RegExp(`[${Object.keys(LETTERS).join('')}]`, 'g');
const MARKS_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u0621]/g; // harakat, tatweel, lone hamza
const INVISIBLE_RE = /[\u00AD\u200B\u200D-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFE0E\uFE0F\uFEFF]/g;
const NOT_WORD_RE = /[^0-9a-z\u00DF-\u00F6\u00F8-\u024F\u0400-\u04FF\u0620-\u064A\u066E-\u06D3\u06FA-\u06FF\u200C]+/g;

export const MAX_QUERY_CHARS = 100;
export const MAX_QUERY_WORDS = 6;
const MAX_WORD = 24;

// Words that say nothing about the topic of a channel.
export const STOP = new Set(['و', 'در', 'به', 'از', 'که', 'را', 'با', 'برای', 'این', 'ان', 'یک', 'هم', 'تا', 'یا', 'های', 'ها', 'the', 'of', 'and', 'for', 'a', 'in',
  'کانال', 'گروه', 'ربات', 'تلگرام', 'channel', 'group', 'bot', 'telegram']);

/** Words separated by one space; a ZWNJ stays only inside a word. */
export function normalize(text) {
  return String(text ?? '').toLowerCase()
    .replace(LETTERS_RE, (c) => LETTERS[c])
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(MARKS_RE, '').replace(INVISIBLE_RE, '')
    .replace(NOT_WORD_RE, ' ')
    .split(' ').map((w) => w.replace(/^\u200C+|\u200C+$/g, '').replace(/\u200C{2,}/g, ZWNJ)).filter(Boolean).join(' ');
}

const SUFFIXES = ['هایی', 'های', 'ها', 'ترین', 'تر'];
/** «کتابها», «کتابهای» -> «کتاب», only when at least 3 letters stay («تنها» and «بهتر» are left alone). */
export function stem(w) {
  for (const s of SUFFIXES) if (w.endsWith(s) && w.length - s.length >= 3) return w.slice(0, -s.length);
  return w;
}

/**
 * The index words of a text. «کتاب‌های» gives «کتابهای» and its stem; a compound like «آشپزی‌گیاهی» gives the
 * joined word and its parts, so all three spellings (joined, ZWNJ, space) meet.
 */
export function words(text) {
  const out = new Set();
  const add = (w) => {
    const c = w.slice(0, MAX_WORD);
    if (c && !STOP.has(c)) out.add(c);
  };
  for (const w of normalize(text).split(' ')) {
    if (!w) continue;
    const joined = w.split(ZWNJ).join('');
    add(joined);
    add(stem(joined));
    if (w.includes(ZWNJ)) for (const p of w.split(ZWNJ)) if (p.length > 1 && !SUFFIXES.includes(p)) add(stem(p));
  }
  return [...out];
}

/** A query's words: at most MAX_QUERY_WORDS, each { word, stem, parts }; a very long query is cut, never an error. */
export function parseQuery(text) {
  const out = [];
  for (const w of normalize(String(text ?? '').slice(0, MAX_QUERY_CHARS)).split(' ')) {
    const word = w.split(ZWNJ).join('').slice(0, MAX_WORD);
    if (!word || STOP.has(word) || out.some((x) => x.word === word)) continue;
    const parts = w.includes(ZWNJ) ? w.split(ZWNJ).filter((p) => p.length > 1 && !SUFFIXES.includes(p)) : [];
    out.push({ word, stem: stem(word), parts }); // parts: tried when nobody writes it joined («هوش‌مصنوعی» finds «هوش مصنوعی»)
    if (out.length === MAX_QUERY_WORDS) break;
  }
  return out;
}

/** Every string made by dropping one letter (used on both sides, so one wrong/missing/extra letter meets). */
export function deletes(w) {
  const out = new Set();
  for (let i = 0; i < w.length; i += 1) out.add(w.slice(0, i) + w.slice(i + 1));
  return [...out];
}

/** True if a and b differ by one letter: changed, added, dropped, or two neighbours swapped. */
export function oneTypo(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}
