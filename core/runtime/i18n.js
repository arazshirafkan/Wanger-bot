// The core's texts in 13 languages (one module per language in ./lang/, keys as in lang/en.js), the user's
// language, and the language picker. A bot adds its own texts with createBot({ texts }) and may override any
// core text by using the same key. Texts may hold HTML (parse_mode HTML) and {placeholders} (fill() in
// text.js); the values put into them are escaped by whoever calls t(). A key a language lacks comes out in
// config.FALLBACK_LANG, then English. In Persian and Arabic every line of a text starts with a
// RIGHT-TO-LEFT MARK, so a line that begins with an emoji, a number, a /command or a Latin name still lays
// out right to left (button labels, keys starting with "btn_", are left as they are).
import * as config from '../config.js';
import { fill } from './text.js';
import ar from './lang/ar.js';
import de from './lang/de.js';
import en from './lang/en.js';
import es from './lang/es.js';
import fa from './lang/fa.js';
import fr from './lang/fr.js';
import id from './lang/id.js';
import pt from './lang/pt.js';
import ru from './lang/ru.js';
import tr from './lang/tr.js';
import uk from './lang/uk.js';
import uz from './lang/uz.js';
import zh from './lang/zh.js';

/** The languages, in the picker's order, each in its own words. */
export const LANG_NAMES = {
  ru: 'Русский',
  en: 'English',
  fa: 'فارسی',
  ar: 'العربية',
  zh: '简体中文',
  uz: 'Oʻzbekcha',
  es: 'Español',
  uk: 'Українська',
  fr: 'Français',
  id: 'Bahasa Indonesia',
  de: 'Deutsch',
  pt: 'Português',
  tr: 'Türkçe',
};
export const LANGS = Object.keys(LANG_NAMES);

const TEXTS = { ar: { ...ar }, de: { ...de }, en: { ...en }, es: { ...es }, fa: { ...fa }, fr: { ...fr }, id: { ...id }, pt: { ...pt }, ru: { ...ru }, tr: { ...tr }, uk: { ...uk }, uz: { ...uz }, zh: { ...zh } };
const AUTO = config.DEFAULT_LANG === 'auto';
const FALLBACK = LANGS.includes(config.FALLBACK_LANG) ? config.FALLBACK_LANG : 'en';
const DEFAULT = LANGS.includes(config.DEFAULT_LANG) ? config.DEFAULT_LANG : FALLBACK;
const RLM = '\u200F';

export const isRtl = (lang) => lang === 'fa' || lang === 'ar';

/** Adds the bot's texts ({ fa: {...}, en: {...}, ... }); a key the core also has replaces the core's text. */
export function addTexts(dict) {
  for (const lang of LANGS) Object.assign(TEXTS[lang], (dict && dict[lang]) || {});
}

/** In Persian and Arabic: every line of `text` starts right to left. Other languages: unchanged. */
export function dir(lang, text) {
  if (!isRtl(lang)) return text;
  return String(text).split('\n').map((line) => (line && !line.startsWith(RLM) ? RLM + line : line)).join('\n');
}

const has = (lang, key) => !!TEXTS[lang] && Object.prototype.hasOwnProperty.call(TEXTS[lang], key);

/** The text `key` in `lang` (else in the fallback language, else English, else the key), placeholders filled. */
export function t(lang, key, vars) {
  const from = [lang, FALLBACK, 'en'].find((l) => has(l, key));
  if (!from) return key;
  const s = fill(TEXTS[from][key], vars);
  return key.startsWith('btn_') ? s : dir(from, s);
}

/** Telegram's language_code to one of ours, or null. Close languages read the nearest one we have. */
export function fromTelegram(code) {
  const base = String(code || '').toLowerCase().split(/[-_]/)[0];
  if (LANGS.includes(base)) return base;
  if (base === 'in' || base === 'ms') return 'id'; // Indonesian's old code; Malay reads Indonesian
  if (base === 'az') return 'tr';
  if (['be', 'kk', 'ky', 'tg'].includes(base)) return 'ru';
  return null;
}

/**
 * The user's language: the one they picked; else, with DEFAULT_LANG 'auto', their Telegram language (or the
 * fallback when we don't have it); else DEFAULT_LANG.
 */
export function pickLang(saved, languageCode) {
  if (LANGS.includes(saved)) return saved;
  if (AUTO) return fromTelegram(languageCode) || FALLBACK;
  return DEFAULT;
}

/** The language picker: every language in its own words, two per row, the current one ticked. */
export function langPicker(lang) {
  const kb = [];
  for (let i = 0; i < LANGS.length; i += 2) {
    kb.push(LANGS.slice(i, i + 2).map((l) => ({ text: `${l === lang ? '✅ ' : ''}${LANG_NAMES[l]}`, callback_data: `~l:${l}` })));
  }
  return { text: t(lang, 'lang_title'), kb };
}
