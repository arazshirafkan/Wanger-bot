// Thirteen UI languages (config.js LANGS): Persian (fa), English (en), Russian (ru), Arabic (ar), Chinese (zh,
// Simplified), Uzbek (uz, Latin), Spanish (es), Ukrainian (uk), French (fr), Indonesian (id), German (de),
// Portuguese (pt, Brazil) and Turkish (tr). Every user-visible string lives in lib/i18n/<lang>.js under the
// same keys; t() fills {placeholders}. Callers escape user content before passing it in (the strings are
// HTML). A missing key falls back to English, then Persian.
import fa from './i18n/fa.js';
import en from './i18n/en.js';
import ru from './i18n/ru.js';
import ar from './i18n/ar.js';
import zh from './i18n/zh.js';
import uz from './i18n/uz.js';
import es from './i18n/es.js';
import uk from './i18n/uk.js';
import fr from './i18n/fr.js';
import id from './i18n/id.js';
import de from './i18n/de.js';
import pt from './i18n/pt.js';
import tr from './i18n/tr.js';
import { LANGS } from './config.js';

const DICT = { fa, en, ru, ar, zh, uz, es, uk, fr, id, de, pt, tr };

export const isLang = (l) => LANGS.includes(l);

/** Each language's own name, the same in every UI language (the picker, the broadcast audience). */
export const LANG_NAMES = {
  fa: '🇮🇷 فارسی',
  en: '🇬🇧 English',
  ru: '🇷🇺 Русский',
  ar: '🇸🇦 العربية',
  zh: '🇨🇳 中文',
  uz: '🇺🇿 Oʻzbekcha',
  es: '🇪🇸 Español',
  uk: '🇺🇦 Українська',
  fr: '🇫🇷 Français',
  id: '🇮🇩 Indonesia',
  de: '🇩🇪 Deutsch',
  pt: '🇧🇷 Português',
  tr: '🇹🇷 Türkçe',
};

export function t(lang, key, vars) {
  const d = DICT[lang] || DICT.en;
  let s = d[key];
  if (s === undefined) s = DICT.en[key];
  if (s === undefined) s = DICT.fa[key];
  if (s === undefined) return key;
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? '' : String(vars[k])));
}

/** A list from the dictionary (e.g. the questions of the day); same length in every language. */
export function list(lang, key) {
  const v = (DICT[lang] || DICT.en)[key];
  return Array.isArray(v) ? v : DICT.en[key] || [];
}

/** The language for a Telegram language_code, when the user hasn't chosen one yet. */
export function detectLang(code) {
  const c = String(code || '').toLowerCase().slice(0, 2); // "zh-hans", "pt-br" → zh, pt
  if (isLang(c)) return c;
  if (c === 'az') return 'tr'; // Azerbaijani is closest to Turkish
  if (c === 'ms') return 'id'; // Malay, to Indonesian
  if (['be', 'kk', 'ky', 'tg', 'hy'].includes(c)) return 'ru';
  if (c) return 'en';
  return 'fa';
}

/** The language to talk to `user` (a users row) or a raw Telegram `from` in. */
export function langOf(user, from) {
  if (user && isLang(user.lang)) return user.lang;
  if (from && from.language_code) return detectLang(from.language_code);
  if (user && isLang(user.tgLang)) return user.tgLang; // their Telegram language, seen on an earlier update
  return detectLang(null);
}

const DIGITS = { fa: '۰۱۲۳۴۵۶۷۸۹', ar: '٠١٢٣٤٥٦٧٨٩' };

/** A number in the language's digits (Persian digits for fa, Arabic-Indic for ar). */
export function num(lang, n) {
  const s = String(n);
  const d = DIGITS[lang];
  return d ? s.replace(/[0-9]/g, (x) => d[Number(x)]).replace('.', '٫') : s;
}

/**
 * An Arabic counted noun: 1 and 2 have their own words (the dual in the form used after منذ / بعد /
 * لمدة), 3-10 take the plural, 11-99 the accusative singular, and round hundreds the plain singular.
 */
function arCount(n, [one, two, few, many, hundred]) {
  if (n === 1) return one;
  if (n === 2) return two;
  const a = n % 100;
  const noun = a >= 3 && a <= 10 ? few : a >= 11 ? many : hundred;
  return `${num('ar', n)} ${noun}`;
}
const AR_UNITS = {
  d: ['يوم واحد', 'يومين', 'أيام', 'يومًا', 'يوم'],
  h: ['ساعة واحدة', 'ساعتين', 'ساعات', 'ساعة', 'ساعة'],
  m: ['دقيقة واحدة', 'دقيقتين', 'دقائق', 'دقيقة', 'دقيقة'],
};

/** Russian (and Ukrainian) plural form: one (1, 21), few (2-4, 22-24), many (the rest). */
export function ruPlural(n, one, few, many) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}

// Singular and plural nouns for the languages that only need those two (2+ and 0 take the plural; in
// French 0 and 1 are singular). German has the dative plural after «vor» ("vor 5 Tagen").
const TWO_FORMS = {
  en: { d: ['day', 'days'], h: ['hour', 'hours'], m: ['minute', 'minutes'] },
  es: { d: ['día', 'días'], h: ['hora', 'horas'], m: ['minuto', 'minutos'] },
  pt: { d: ['dia', 'dias'], h: ['hora', 'horas'], m: ['minuto', 'minutos'] },
  fr: { d: ['jour', 'jours'], h: ['heure', 'heures'], m: ['minute', 'minutes'] },
  de: { d: ['Tag', 'Tage'], h: ['Stunde', 'Stunden'], m: ['Minute', 'Minuten'] },
};
const DE_DATIVE = { d: ['Tag', 'Tagen'], h: ['Stunde', 'Stunden'], m: ['Minute', 'Minuten'] };
// No plural after a number.
const ONE_FORM = {
  tr: { d: 'gün', h: 'saat', m: 'dakika' },
  uz: { d: 'kun', h: 'soat', m: 'daqiqa' },
  id: { d: 'hari', h: 'jam', m: 'menit' },
};
// Russian and Ukrainian: nominative (a duration) and accusative ("… назад" / "… тому") forms.
const SLAVIC = {
  ru: { d: ['день', 'дня', 'дней'], h: ['час', 'часа', 'часов'], m: ['минута', 'минуты', 'минут'] },
  uk: { d: ['день', 'дні', 'днів'], h: ['година', 'години', 'годин'], m: ['хвилина', 'хвилини', 'хвилин'] },
};
const SLAVIC_AGO = {
  ru: { ...SLAVIC.ru, m: ['минуту', 'минуты', 'минут'] },
  uk: { ...SLAVIC.uk, h: ['годину', 'години', 'годин'], m: ['хвилину', 'хвилини', 'хвилин'] },
};

function unit(lang, n, key, { since = false } = {}) {
  if (SLAVIC[lang]) return `${n} ${ruPlural(n, ...(since ? SLAVIC_AGO : SLAVIC)[lang][key])}`;
  if (lang === 'de' && since) return `${n} ${DE_DATIVE[key][n === 1 ? 0 : 1]}`;
  if (TWO_FORMS[lang]) return `${n} ${TWO_FORMS[lang][key][n === 1 || (lang === 'fr' && n === 0) ? 0 : 1]}`;
  if (ONE_FORM[lang]) return `${n} ${ONE_FORM[lang][key]}`;
  if (lang === 'zh') return `${n}${{ d: '天', h: '小时', m: '分钟' }[key]}`; // 1小时30分钟
  if (lang === 'ar') return arCount(n, AR_UNITS[key]);
  return `${num('fa', n)} ${{ d: 'روز', h: 'ساعت', m: 'دقیقه' }[key]}`;
}

/** "1 hour 30 minutes" in the language. */
export function dur(lang, sec) {
  let s = Math.max(0, Math.round(sec));
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  const parts = [];
  if (d) parts.push(unit(lang, d, 'd'));
  if (h) parts.push(unit(lang, h, 'h'));
  if (m) parts.push(unit(lang, m, 'm'));
  if (!parts.length) return t(lang, 'time.lt_min');
  return parts.join(t(lang, 'time.and'));
}

/** "5 minutes ago" in the language. */
export function ago(lang, at, now = Math.floor(Date.now() / 1000)) {
  const diff = Math.max(0, now - at);
  if (diff < 60) return t(lang, 'time.now');
  let n;
  let k;
  if (diff < 3600) {
    n = Math.floor(diff / 60);
    k = 'm';
  } else if (diff < 86400) {
    n = Math.floor(diff / 3600);
    k = 'h';
  } else {
    n = Math.floor(diff / 86400);
    k = 'd';
  }
  return t(lang, 'time.ago', { t: unit(lang, n, k, { since: true }) });
}

/** "4.6" with one decimal, in the language's digits. */
export function avg(lang, sum, count) {
  if (!count) return num(lang, 0);
  return num(lang, (Math.round((sum / count) * 10) / 10).toFixed(1));
}
