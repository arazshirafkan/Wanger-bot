// The locale files: aegis/locales/<lang>/<namespace>.json, each a flat { key: "text" } object.
// A string's full key is "<namespace>.<key>". Strings are Telegram HTML (parse_mode HTML) and may
// use {placeholders}. Shared by scripts/build-locales.mjs and the unit tests.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT } from './dotenv.mjs';

/* FULL: every key, one runtime module each. MORE: added later; a key they don't have falls back to English
   at runtime, except in CORE namespaces, which every language must have in full (validate). The platform
   caps both the number of modules and a module's size (1 MiB), so a MORE language is stored packed
   (raw deflate + base64) in the spare room of the six string modules, and unpacked when first used
   (lib/i18n/index.js); only its LIGHT keys — the ones read in every language at once — stay plain, in more.js. */
export const FULL = ['fa', 'en', 'ru', 'zh', 'fr'];
export const MORE = ['ar', 'uz', 'es', 'uk', 'id', 'de', 'pt', 'tr'];
export const LANGS = [...FULL, ...MORE];
export const CORE = ['start', 'lang', 'common', 'join', 'cmd', 'errors', 'app', 'rights', 'levels', 'site'];
export const LOCALES_DIR = path.join(ROOT, 'locales');
export const OUT_DIR = path.join(ROOT, 'tgcloud/lib/i18n/strings');
export const SITE_FILE = path.join(ROOT, 'webapp/site-strings.js');

/** { lang: { "ns.key": "text" } } plus the problems found while reading. */
export function readLocales() {
  const dicts = {};
  const problems = [];
  for (const lang of LANGS) {
    const dir = path.join(LOCALES_DIR, lang);
    dicts[lang] = {};
    if (!fs.existsSync(dir)) {
      problems.push(`${lang}: folder locales/${lang}/ is missing`);
      continue;
    }
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
      const ns = file.replace(/\.json$/, '');
      let data;
      try {
        data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      } catch (e) {
        problems.push(`${lang}/${file}: invalid JSON (${e.message})`);
        continue;
      }
      for (const [k, v] of Object.entries(data)) {
        if (typeof v !== 'string') problems.push(`${lang}/${file}: "${k}" is not a string`);
        else dicts[lang][`${ns}.${k}`] = v;
      }
    }
  }
  return { dicts, problems };
}

const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

/** Every key in every language, the same placeholders everywhere, no empty strings. */
export function validate(dicts) {
  const problems = [];
  const all = new Set();
  for (const lang of LANGS) for (const k of Object.keys(dicts[lang] || {})) all.add(k);
  for (const key of [...all].sort()) {
    const ref = dicts.en[key];
    for (const lang of LANGS) {
      const v = (dicts[lang] || {})[key];
      if (v === undefined) {
        if (FULL.includes(lang) || CORE.includes(key.split('.')[0])) problems.push(`${lang}: missing key "${key}"`);
        continue;
      }
      if (ref === undefined) problems.push(`${lang}: "${key}" is not an English key`);
      if (!v.trim()) problems.push(`${lang}: empty string "${key}"`);
      if (ref !== undefined && placeholders(v) !== placeholders(ref)) {
        problems.push(`${lang}: "${key}" has placeholders {${placeholders(v)}} but en has {${placeholders(ref)}}`);
      }
    }
  }
  return problems;
}

/*
 * LIGHT: keys the bot reads in every language at once (typed command words, the language picker, the
 * command menus, sign / month / currency / genre names, dream keywords, game answers). They stay plain
 * so that parsing one message never unpacks eight languages.
 */
export const LIGHT = '^(?:(?:alias|modcmd|seccmd|advcmd|soccmd|qacmd|funcmd|mediacmd|notecmd|cmd|lang)\\.|fallist\\.signs$|fun\\.(?:month_[gj]_\\d+|cur_\\w+|cg_\\w+|cl_\\w+)$|dreamlist\\.k_|gamelist\\.(?:c_|ra_|wa_n_))';
/* the most a string module may weigh (the platform refuses a module over 1 MiB) */
export const MODULE_BUDGET = 1000000;
const HOSTS = ['more', 'zh', 'en', 'fr', 'fa', 'ru'];

const dictLines = (dict, pad) => Object.keys(dict).sort().map((k) => `${pad}${JSON.stringify(k)}: ${JSON.stringify(dict[k])},`).join('\n');
const bytes = (s) => Buffer.byteLength(s, 'utf8');

/** One MORE language's packed text: raw deflate + base64 of its keys outside LIGHT (sorted, deterministic). */
export function pack(dict) {
  const re = new RegExp(LIGHT);
  const heavy = {};
  for (const k of Object.keys(dict).sort()) if (!re.test(k)) heavy[k] = dict[k];
  return zlib.deflateRawSync(Buffer.from(JSON.stringify(heavy), 'utf8'), { level: 9 }).toString('base64');
}

/**
 * The six runtime modules: strings/<lang>.js for each FULL language (its dictionary) and strings/more.js
 * (LIGHT keys of the MORE languages); each MORE language's pack goes, biggest first, to the module with
 * the most room left. [file name, source] pairs, deterministic.
 */
export function renderStrings(dicts) {
  const re = new RegExp(LIGHT);
  const head = (from) => `/*\n * GENERATED by scripts/build-locales.mjs from aegis/locales/${from}/*.json — do not edit here.\n */\n`;
  const body = {};
  for (const lang of FULL) body[lang] = `${head(lang)}export default {\n${dictLines(dicts[lang], '  ')}\n};\n`;
  const light = MORE.map((lang) => {
    const d = {};
    for (const k of Object.keys(dicts[lang])) if (re.test(k)) d[k] = dicts[lang][k];
    return `  ${lang}: {\n${dictLines(d, '    ')}\n  },`;
  });
  body.more = `${head(`{${MORE.join(',')}}`)}/* LIGHT keys of the added languages, plain; the rest of each is packed (see scripts/locales.mjs). */\nexport const LIGHT = new RegExp(${JSON.stringify(LIGHT)});\nexport const light = {\n${light.join('\n')}\n};\n`;
  const packs = MORE.map((lang) => [lang, pack(dicts[lang])]).sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
  const room = Object.fromEntries(HOSTS.map((h) => [h, MODULE_BUDGET - bytes(body[h]) - 200]));
  const placed = Object.fromEntries(HOSTS.map((h) => [h, []]));
  for (const [lang, b64] of packs) {
    const host = [...HOSTS].sort((a, b) => room[b] - room[a])[0];
    const line = `  ${lang}: ${JSON.stringify(b64)},`;
    if (room[host] < bytes(line)) throw new Error(`no string module has room for the ${lang} pack (${bytes(line)} bytes): add a module`);
    placed[host].push(line);
    room[host] -= bytes(line) + 1;
  }
  return HOSTS.map((h) => {
    const lines = placed[h].sort();
    const src = `${body[h]}/* packed languages kept in this module's spare room (raw deflate + base64; lib/i18n/index.js) */\nexport const packs = {${lines.length ? `\n${lines.join('\n')}\n` : ''}};\n`;
    if (bytes(src) > MODULE_BUDGET) throw new Error(`strings/${h}.js would weigh ${bytes(src)} bytes`);
    return [`${h}.js`, src];
  });
}

/** How much of each language is translated: { lang: [keys, of] }. */
export function coverage(dicts) {
  const n = Object.keys(dicts.en).length;
  return Object.fromEntries(LANGS.map((l) => [l, [Object.keys(dicts[l] || {}).filter((k) => dicts.en[k] !== undefined).length, n]]));
}

/** The landing page's strings (the "site" namespace of every language) as a browser script for webapp/about.html. */
export function renderSite(dicts) {
  const out = {};
  for (const lang of LANGS) {
    const keys = Object.keys(dicts.en).filter((x) => x.startsWith('site.')).sort();
    if (!keys.every((k) => dicts[lang][k] !== undefined)) continue; /* a landing page only in a language it is complete in */
    out[lang] = {};
    for (const k of keys) out[lang][k.slice(5)] = dicts[lang][k];
  }
  return `/* GENERATED by scripts/build-locales.mjs from aegis/locales/<lang>/site.json — do not edit here. */\nwindow.AEGIS_SITE = ${JSON.stringify(out, null, 1)};\n`;
}
