/*
 * Every user-visible string comes from here. The texts live in aegis/locales/<lang>/<ns>.json and
 * are compiled into strings/<lang>.js (scripts/build-locales.mjs); a key is "<ns>.<key>".
 *
 * t(lang, key, vars) fills {placeholders}. Number vars come out in the language's digits and
 * grouping (Persian digits for fa); there is no Intl in the isolate. Persian (fa) is right-to-left:
 * every line of a fa string starts with a RIGHT-TO-LEFT MARK, so a line that begins with an emoji,
 * a number or a Latin name still lays out right-to-left; Arabic (ar) too. The languages added later
 * (ar, uz, es, uk, id, de, pt, tr) are packed — the platform caps the number of modules and their size —
 * into the spare room of the six string modules and unpacked the first time a text of the language is
 * needed; their LIGHT keys (read in every language at once: command words, sign and month names …) are
 * plain in strings/more.js, so parsing a message never unpacks them. A key one of them doesn't have yet
 * comes out in English. Vars are inserted as given: callers pass user content through iso() (escaped and
 * direction-isolated).
 */
import { DEFAULT_LANG, LANGS } from '../config.js';
import { inflateRaw, unbase64 } from '../core/files.js';
import { foldApos, normalizeWord, RLM, utf8Text } from '../core/util.js';
import en, { packs as enPacks } from './strings/en.js';
import fa, { packs as faPacks } from './strings/fa.js';
import fr, { packs as frPacks } from './strings/fr.js';
import { LIGHT, light, packs as morePacks } from './strings/more.js';
import ru, { packs as ruPacks } from './strings/ru.js';
import zh, { packs as zhPacks } from './strings/zh.js';

const PACKS = { ...enPacks, ...faPacks, ...frPacks, ...morePacks, ...ruPacks, ...zhPacks };
/* full dictionaries: the five built in, and each added language once unpacked */
const DICTS = { fa, en, ru, zh, fr };

/* The whole dictionary of a language (an added one is unpacked here, once per isolate). */
export function dictOf(lang) {
  if (!DICTS[lang]) {
    const heavy = PACKS[lang] ? JSON.parse(utf8Text(inflateRaw(unbase64(PACKS[lang])).data)) : {};
    DICTS[lang] = { ...(light[lang] || {}), ...heavy };
  }
  return DICTS[lang];
}

/* One text of a language, or undefined: a LIGHT key of an added language is read without unpacking it. */
function lookup(lang, key) {
  if (!DICTS[lang] && LIGHT.test(key)) return (light[lang] || {})[key];
  return dictOf(lang)[key];
}

export { LANGS };
export const isLang = (l) => LANGS.includes(l);
export const isRtl = (lang) => lang === 'fa' || lang === 'ar';

/* A Telegram language_code to one of ours (English when unknown). */
export function pickLang(code) {
  const c = String(code || '').toLowerCase();
  const base = c.slice(0, 2);
  if (LANGS.includes(base)) return base;
  if (base === 'in' || base === 'ms') return 'id'; /* Indonesian's old code; Malay reads it */
  if (base === 'az') return 'tr';
  if (['be', 'kk', 'ky', 'tg'].includes(base)) return 'ru';
  return DEFAULT_LANG;
}

const DIGITS_FA = '۰۱۲۳۴۵۶۷۸۹';
const GROUP = { fa: '٬', en: ',', zh: ',', ru: '\u202F', fr: '\u202F', ar: ',', uz: '\u202F', es: '.', uk: '\u202F', id: '.', de: '.', pt: '.', tr: '.' };
const DECIMAL = { fa: '٫', es: ',', id: ',', de: ',', pt: ',', tr: ',', uk: ',', uz: ',' };

export function num(lang, n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return String(n);
  const neg = v < 0;
  const [int, frac] = String(Math.abs(v)).split('.');
  let grouped = int;
  if (int.length > 4) grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, GROUP[lang] || ',');
  let s = `${neg ? '-' : ''}${grouped}${frac ? `${DECIMAL[lang] || '.'}${frac}` : ''}`;
  if (lang === 'fa') s = s.replace(/[0-9]/g, (d) => DIGITS_FA[Number(d)]);
  return s;
}

function rtlLines(s) {
  return s.split('\n').map((line) => (line && line[0] !== RLM ? RLM + line : line)).join('\n');
}

export function t(lang, key, vars) {
  const l = isLang(lang) ? lang : DEFAULT_LANG;
  let s = lookup(l, key);
  if (s === undefined) s = DICTS[DEFAULT_LANG][key];
  if (s === undefined) {
    console.warn(`i18n: missing key ${key}`);
    return key;
  }
  if (vars) {
    s = s.replace(/\{(\w+)\}/g, (m, k) => {
      const v = vars[k];
      if (v === undefined || v === null) return '';
      if (typeof v === 'number') return num(l, v);
      return String(v).replace(/(^|\n)\u200F/g, '$1'); /* a t() label inside another string: its marks come from the outer line */
    });
  }
  return isRtl(l) ? rtlLines(s) : s;
}

export const has = (key) => DICTS[DEFAULT_LANG][key] !== undefined;

/* "2 d 3 h", "1 h 5 min", "42 s" in the language (minutes are dropped once there are days). */
export function dur(lang, sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = d ? 0 : Math.floor((s % 3600) / 60);
  const parts = [];
  if (d) parts.push(t(lang, 'common.dur_d', { n: d }));
  if (h) parts.push(t(lang, 'common.dur_h', { n: h }));
  if (m) parts.push(t(lang, 'common.dur_m', { n: m }));
  if (!d && !h && (!m || s % 60)) parts.push(t(lang, 'common.dur_s', { n: s % 60 }));
  return parts.join(' ').replace(new RegExp(RLM, 'g'), '');
}

/*
 * Words typed instead of commands, from a locale namespace of every language (so Persian and
 * English words both work whatever the user's language): "alias" for private-chat commands
 * (aliasCommand), "modcmd" for the group's moderation commands (modCommand), "seccmd" for the security
 * commands (wordCommand). { word → command }.
 */
const wordKey = (s) => foldApos(normalizeWord(s));
const wordMaps = {};
function wordMap(ns) {
  if (wordMaps[ns]) return wordMaps[ns];
  const map = new Map();
  const prefix = `${ns}.`;
  for (const lang of LANGS) {
    /* command words are LIGHT keys: an added language is not unpacked for them */
    const src = LIGHT.test(`${prefix}x`) ? DICTS[lang] || light[lang] || {} : dictOf(lang);
    for (const [key, value] of Object.entries(src)) {
      if (!key.startsWith(prefix)) continue;
      const cmd = key.slice(prefix.length);
      for (const word of value.split('|')) {
        const w = wordKey(word);
        if (w && !map.has(w)) map.set(w, cmd);
      }
    }
  }
  wordMaps[ns] = map;
  return map;
}
export const aliasCommand = (text) => wordMap('alias').get(wordKey(text)) || null;
export const modCommand = (text) => wordMap('modcmd').get(wordKey(text)) || null;
export const wordCommand = (ns, text) => wordMap(ns).get(wordKey(text)) || null;
/* Every word (normalized) that stands for `cmd` in the namespace, in all languages. */
export const wordsOf = (ns, cmd) => [...wordMap(ns)].filter(([, c]) => c === cmd).map(([w]) => w);

/* The language's own name ("فارسی", "English", …) for the picker. */
export const langName = (lang) => lookup(lang, 'lang.name');
export const langFlag = (lang) => lookup(lang, 'lang.flag');
/* The language buttons, three to a row (the picker and a chat's language): b(lang) → a button. */
export const langRows = (b) => {
  const order = ['fa', 'en', 'ar', 'ru', 'uk', 'uz', 'zh', 'tr', 'id', 'fr', 'es', 'de', 'pt'];
  const rows = [];
  for (let i = 0; i < order.length; i += 3) rows.push(order.slice(i, i + 3).map(b));
  return rows;
};
