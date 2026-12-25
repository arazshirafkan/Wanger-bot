// Static checks for the platform's module rules, on every file under tgcloud/:
// - syntax (node --check), imports only from `sdk*` or relative `.js` paths inside tgcloud/;
// - no Node or web globals the bare V8 isolate doesn't have (Buffer, TextEncoder, timers, URL, Intl…);
// - no foreign keys; handlers/ and endpoints/ flat; handler names are Bot API update types.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TG = path.join(ROOT, 'tgcloud');
const UPDATE_TYPES = new Set(['message', 'edited_message', 'channel_post', 'edited_channel_post', 'business_connection',
  'business_message', 'edited_business_message', 'deleted_business_messages', 'message_reaction', 'message_reaction_count',
  'inline_query', 'chosen_inline_result', 'callback_query', 'shipping_query', 'pre_checkout_query', 'purchased_paid_media',
  'poll', 'poll_answer', 'my_chat_member', 'chat_member', 'chat_join_request', 'chat_boost', 'removed_chat_boost']);
const FORBIDDEN = [
  /\bBuffer\b/, /\bTextEncoder\b/, /\bTextDecoder\b/, /\brequire\s*\(/, /\bprocess\./, /\bsetTimeout\b/, /\bsetInterval\b/,
  /\bsetImmediate\b/, /\bnew URL\b/, /\bURLSearchParams\b/, /\bIntl\./, /\btoLocale\w*String\b/, /\bstructuredClone\b/,
  /\batob\s*\(/, /\bbtoa\s*\(/, /\bglobalThis\.fetch\b/, /\.references\s*\(/, /\bforeignKey\s*\(/, /\bimport\s*\(/,
];

let failures = 0;
const fail = (file, msg) => {
  failures += 1;
  console.log(`✘ ${path.relative(ROOT, file)}: ${msg}`);
};

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

/** Code without comments (string contents like "https://" are kept). */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

const files = walk(TG);
for (const dir of ['handlers', 'endpoints']) {
  const d = path.join(TG, dir);
  if (!fs.existsSync(d)) continue;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) fail(path.join(d, e.name), `${dir}/ must be flat`);
    if (dir === 'handlers' && e.isFile() && !UPDATE_TYPES.has(e.name.replace(/\.js$/, ''))) fail(path.join(d, e.name), 'not a Bot API update type');
  }
}

for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (e) {
    fail(file, `syntax: ${String(e.stderr).split('\n').slice(0, 5).join(' ')}`);
  }
  const src = fs.readFileSync(file, 'utf8');
  const code = stripComments(src);
  for (const m of code.matchAll(/\bfrom\s+['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]/gm)) {
    const spec = m[1] || m[2];
    if (/^sdk(\/(db|api|fetch))?$/.test(spec)) continue;
    if (!spec.startsWith('./') && !spec.startsWith('../')) {
      fail(file, `import "${spec}" is not available on the platform`);
      continue;
    }
    if (!spec.endsWith('.js')) fail(file, `relative import "${spec}" must end in .js`);
    const target = path.resolve(path.dirname(file), spec);
    if (!target.startsWith(TG + path.sep)) fail(file, `import "${spec}" leaves tgcloud/`);
    else if (!fs.existsSync(target)) fail(file, `import "${spec}" does not exist`);
  }
  for (const re of FORBIDDEN) if (re.test(code)) fail(file, `uses ${re} (not available in the platform's isolate)`);
  if (/handlers\//.test(path.relative(TG, file)) && !/export default/.test(code)) fail(file, 'handler without export default');
}

// ---------- i18n: same keys and placeholders in every language, and every key the code uses exists ----------
const dicts = {};
const LANGS = (await import(path.join(TG, 'lib/config.js'))).LANGS;
for (const lang of LANGS) dicts[lang] = (await import(path.join(TG, 'lib/i18n', `${lang}.js`))).default;
const i18nFile = path.join(TG, 'lib/i18n');
const keysOf = (d) => Object.keys(d).sort();
const holes = (v) => (typeof v === 'string' ? [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',') : `list:${v.length}`);
for (const lang of LANGS.filter((l) => l !== 'fa')) {
  const a = new Set(keysOf(dicts.fa));
  const b = new Set(keysOf(dicts[lang]));
  for (const k of a) if (!b.has(k)) fail(i18nFile, `${lang}.js is missing "${k}"`);
  for (const k of b) if (!a.has(k)) fail(i18nFile, `${lang}.js has extra "${k}"`);
  for (const k of a) if (b.has(k) && holes(dicts.fa[k]) !== holes(dicts[lang][k])) fail(i18nFile, `"${k}": placeholders differ in ${lang} (${holes(dicts.fa[k])} vs ${holes(dicts[lang][k])})`);
}
// Telegram's length limits on texts the bot hands it (in UTF-16 units, the stricter count), in every language.
const LIMITS = [[/^bot\.short$/, 120], [/^bot\.description$/, 512], [/^cmd\./, 256], [/^rc\.placeholder$/, 64], [/^sx\.p_/, 32], [/^sx\.d_/, 255]];
for (const lang of LANGS) {
  for (const [k, v] of Object.entries(dicts[lang])) {
    for (const [re, max] of LIMITS) if (re.test(k) && (typeof v !== 'string' || !v.length || v.length > max)) fail(i18nFile, `${lang} "${k}" is ${typeof v === 'string' ? v.length : typeof v} long; Telegram allows 1-${max}`);
  }
}
// The random chat's reply-keyboard labels are matched against what users send, in every language: one
// label must never mean two different controls.
const K = ['next', 'end', 'report', 'xid'];
for (const a of K) {
  for (const b of K.filter((x) => x !== a)) {
    for (const la of LANGS) if (LANGS.some((lb) => dicts[la][`rc.k_${a}`] === dicts[lb][`rc.k_${b}`])) fail(i18nFile, `rc.k_${a} in ${la} is also another language's rc.k_${b}`);
  }
}
const { LANG_NAMES } = await import(path.join(TG, 'lib/i18n.js'));
for (const lang of LANGS) if (!LANG_NAMES[lang]) fail(path.join(TG, 'lib/i18n.js'), `no LANG_NAMES entry for ${lang}`);
const DYNAMIC = {
  kind: ['text', 'photo', 'video', 'animation', 'voice', 'audio', 'document', 'sticker', 'video_note'],
  cat: ['q', 'c', 'o', 'f', 'h', 'g', 'd'],
  'a.spam': ['restricted', 'flood', 'hour', 'target', 'duplicate'],
  'bc.s_': ['draft', 'running', 'done', 'stopped', 'cancelled'],
  'adm.rp_status_': ['open', 'banned', 'restricted', 'dismissed'],
  cmd: ['start', 'whisper', 'anon', 'link', 'inbox', 'profile', 'lang', 'help', 'privacy', 'admin'],
  'ad.perm_': ['cf', 'rp', 'ban', 'st', 'bc', 'ch'],
  'cf.flag_': ['offensive', 'link', 'phone', 'ai', 'ai_harassment', 'ai_threat', 'ai_hate', 'ai_sexual', 'ai_doxxing', 'ai_blocked', 'self_harm'],
  'qb.limit_': ['gap', 'box', 'day'],
  'ai.cat_': ['harassment', 'threat', 'hate', 'sexual', 'doxxing', 'self_harm', 'blocked', 'none'],
  ia: ['title', 'inbox', 'archive', 'filtered', 'all', 'search', 'more', 'empty', 'reply_ph', 'send', 'sent', 'to_archive', 'to_inbox', 'delete',
    'delete_confirm', 'block', 'unblock', 'report', 'report_confirm', 'reported', 'open_chat', 'opened_chat', 'cat', 'back', 'failed',
    'filtered_note', 'media_note', 'question', 'unread', 'deleted', 'blocked', 'unblocked', 'no_reply'],
  'cf.status_': ['approved', 'rejected'],
  'rc.k_': ['next', 'end', 'report', 'xid'],
  'vc.ui_': ['title', 'intro', 'effect', 'robot', 'high', 'low', 'record', 'stop', 'again', 'send', 'listen', 'processing', 'sending',
    'no_mic', 'unsupported', 'too_short'],
  'sx.p_': ['themes', 'badge', 'noads', 'unknown'],
  'sx.d_': ['themes', 'badge', 'noads'],
  'sx.thanks_': ['themes', 'badge', 'noads', 'unknown'],
  'ds.k_': ['n_users', 'n_dau', 'n_anon', 'n_whispers', 'n_confessions', 'n_rchats', 'n_qbq', 'n_joins', 'n_stars'],
  ds: ['title', 'range', 'days', 'today', 'total', 'table', 'day', 'value', 'none', 'failed', 'users', 'active', 'anon', 'whispers', 'stars',
    'tile_users', 'tile_active', 'tile_anon', 'tile_stars'],
  'cf.topic': ['love', 'uni', 'family', 'work', 'friend', 'heart', 'fun', 'ask'],
  'cf.tag': ['love', 'uni', 'family', 'work', 'friend', 'heart', 'fun', 'ask'],
  'rc.tag': ['music', 'film', 'game', 'sport', 'book', 'tech', 'travel', 'food', 'art', 'study', 'love', 'fun'],
  'rc.filtered_': ['offensive', 'link', 'phone'],
  'sp.l_': ['default', 'own', 'off'],
};
const used = new Set();
for (const [prefix, names] of Object.entries(DYNAMIC)) for (const n of names) used.add(prefix.endsWith('_') ? `${prefix}${n}` : `${prefix}.${n}`);
for (const code of ['no_recipient', 'no_text', 'too_many', 'bad_expiry', 'bad_capsule', 'self', 'bot', 'blocked', 'media_gone', 'media_posted']) for (const part of ['title', 'desc']) used.add(`w.err.${code}.${part}`);
for (const file of files.filter((f) => !f.includes(`${path.sep}i18n${path.sep}`))) {
  const code = stripComments(fs.readFileSync(file, 'utf8'));
  for (const m of code.matchAll(/'((?:w|wh|wd|wc|wst|wk|bl|a|in|q|cd|fs|fw|as|dd|pf|adm|bc|main|ws|help|privacy|join|lang|btn|common|e|time|cat|kind|cmd|bot|ad|hl|cf|rc|wm|qd|qb|ai|ia|it|sp|gb|wr|sx|ds|vc)\.[a-z_][\w.]*)'/g)) used.add(m[1]);
}
for (const k of used) if (!(k in dicts.fa)) fail(i18nFile, `key "${k}" is used but missing from the dictionaries`);
if (dicts.fa.qotd.length < 30) fail(i18nFile, 'the question-of-the-day pool is too small');

const count = files.length;
if (failures) {
  console.log(`\nstatic checks: ${failures} problem(s) in ${count} modules`);
  process.exit(1);
}
if (process.env.SHOW_UNUSED) console.log(keysOf(dicts.fa).filter((k) => !used.has(k)).join('\n'));
console.log(`✔ static checks: ${count} modules — syntax, imports, isolate globals, layout; i18n: ${keysOf(dicts.fa).length} keys × ${LANGS.length} languages, ${used.size} used`);
