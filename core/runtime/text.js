// Text helpers: HTML escaping, Persian and ASCII digits, cleaning user input, cutting, commands.

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/** Escapes text for parse_mode HTML. Use it on everything a user (or Telegram) wrote. */
export function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Western digits shown as Persian digits. */
export function faDigits(value) {
  return String(value).replace(/[0-9]/g, (d) => FA_DIGITS[d]);
}

// Thousands separators by language (there is no Intl in the isolate).
const GROUP = { fa: '٬', en: ',', zh: ',', ar: ',', ru: '\u202F', fr: '\u202F', uz: '\u202F', uk: '\u202F', es: '.', id: '.', de: '.', pt: '.', tr: '.' };

/** A whole number the reader's way: grouped thousands, and Persian digits for 'fa'. Anything else as it is. */
export function num(lang, value) {
  const s = String(value);
  if (!/^-?\d+$/.test(s)) return lang === 'fa' ? faDigits(s) : s;
  const neg = s.startsWith('-');
  const digits = neg ? s.slice(1) : s;
  const grouped = digits.length > 4 ? digits.replace(/\B(?=(\d{3})+(?!\d))/g, GROUP[lang] || ',') : digits;
  const out = `${neg ? '-' : ''}${grouped}`;
  return lang === 'fa' ? faDigits(out) : out;
}

/** Persian (۰-۹) and Arabic-Indic (٠-٩) digits to ASCII, for parsing what users type. */
export function asciiDigits(s) {
  return String(s ?? '')
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

/**
 * Cleans user text: Arabic yeh and kaf to their Persian forms (so a search finds both spellings),
 * control characters removed (newlines and tabs kept), outer whitespace trimmed.
 */
export function normalize(s) {
  return String(s ?? '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .trim();
}

/** Length in characters (code points), the way a person counts them. */
export function charLength(s) {
  return [...String(s ?? '')].length;
}

/** One line of at most `max` characters, with an ellipsis when cut. */
export function short(s, max) {
  const chars = [...String(s ?? '').replace(/\s+/g, ' ').trim()];
  return chars.length > max ? `${chars.slice(0, Math.max(1, max - 1)).join('')}…` : chars.join('');
}

/** Puts values into {name} placeholders. Values are inserted as they are: escape user text first. */
export function fill(template, vars = {}) {
  return String(template).replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m));
}

/** "/cmd@bot rest" -> { name, arg }, or null when the text isn't a command. */
export function parseCommand(text) {
  if (typeof text !== 'string') return null;
  const m = /^\/([A-Za-z0-9_]{1,32})(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/.exec(text.trim());
  return m ? { name: m[1].toLowerCase(), arg: (m[2] || '').trim() } : null;
}
