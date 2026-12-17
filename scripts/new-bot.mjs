#!/usr/bin/env node
// Creates a new bot on the Wanger core: the only way new bots are started in this repository (root
// AGENTS.md, "New bots"). It copies core/template/ into a new top-level folder, writes its bot.json (with its
// three copies: three Telegram bots, three tokens), fills in the bot's names, copies the core into it
// (scripts/core-sync.mjs), writes its check/deploy workflow (.github/workflows/<folder>.yml from
// core/workflow.yml, every copy in turn), adds it to the tables in the root AGENTS.md and README.md and every
// copy to the drift check (.github/workflows/live-drift.yml), then prints what is left to do by hand.
//
//   node scripts/new-bot.mjs <folder> --title "<Title>" [--key <key>] [--secret <NAME>_TGCLOUD_TOKEN]
//                            [--usernames <bot1>,<bot2>,<bot3>] [--hub <id>|0]
//
//   <folder>     lowercase letters, digits, _ and -: the bot's folder (quiz_bot)
//   --title      the bot's name for people (letters of any language, digits, spaces and . _ ( ) ! -)
//   --key        its key in the mother bot's catalog, shared by its three copies (default: the folder, _ for -)
//   --secret     copy 1's repository secret (default <KEY>_TGCLOUD_TOKEN); copies 2 and 3 get <NAME>_2_… and <NAME>_3_…
//   --usernames  the three copies' Telegram usernames, in order (can be added to bot.json later)
//   --hub        the mother bot's hub channel (default: the "Bot hub" channel); 0 = not connected
// Nothing is committed: review the new folder and the changed files, run its tests, then open a pull request.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COPIES, coreBots, KEY_RE, ROOT, SECRET_RE, syncBot, USERNAME_RE } from './core-sync.mjs';

export const DEFAULT_HUB = -1005942693401; // the "Bot hub" channel the mother bot and its children post in
const FOLDER_RE = /^[a-z][a-z0-9_-]{1,40}$/;
const TITLE_RE = /^[\p{L}\p{M}\p{N} ._()!-]{2,40}$/u;
const RESERVED = new Set(['core', 'scripts', 'docs', 'node_modules', 'test', 'tests', 'tmp']);

function fail(message) {
  const err = new Error(message);
  err.usage = true;
  throw err;
}

function parseArgs(argv) {
  const out = { folder: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const name = a.slice(2);
      if (!['title', 'key', 'secret', 'usernames', 'hub'].includes(name)) fail(`unknown option ${a}`);
      if (i + 1 >= argv.length) fail(`${a} needs a value`);
      out[name] = argv[i + 1];
      i += 1;
    } else if (!out.folder) {
      out.folder = a;
    } else {
      fail(`unexpected argument ${a}`);
    }
  }
  return out;
}

/** Keys already used in the mother bot's catalog: every bot's mother client copy and every bot.json. */
function usedKeys(root) {
  const keys = new Map();
  const walk = (dir, depth) => {
    if (depth > 4) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'core') continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (e.name.endsWith('.js') && /mother/i.test(e.name)) {
        const m = fs.readFileSync(full, 'utf8').match(/^export const BOT_KEY = '([^']+)';/m);
        if (m && m[1] !== 'change_me') keys.set(m[1], path.relative(root, full));
      }
    }
  };
  walk(root, 0);
  for (const folder of coreBots(root)) {
    try {
      keys.set(JSON.parse(fs.readFileSync(path.join(root, folder, 'bot.json'), 'utf8')).key, `${folder}/bot.json`);
    } catch {
      /* check-bots reports a broken bot.json */
    }
  }
  return keys;
}

/** Usernames the core bots' copies already have (lowercase -> where). */
function usedUsernames(root) {
  const used = new Map();
  for (const folder of coreBots(root)) {
    try {
      for (const inst of JSON.parse(fs.readFileSync(path.join(root, folder, 'bot.json'), 'utf8')).instances || []) {
        if (inst && inst.username) used.set(String(inst.username).toLowerCase(), `${folder}/bot.json`);
      }
    } catch {
      /* check-bots reports a broken bot.json */
    }
  }
  return used;
}

/** Repository secrets already in use: in any workflow (secrets.NAME, or a matrix's "secret: NAME") and in core bots' bot.json. */
function usedSecrets(root) {
  const dir = path.join(root, '.github/workflows');
  const used = new Map();
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      const text = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const m of text.matchAll(/secrets\.([A-Za-z0-9_]+)|\bsecret:\s*([A-Z][A-Z0-9_]+)/g)) used.set(m[1] || m[2], `.github/workflows/${f}`);
    }
  }
  for (const folder of coreBots(root)) {
    try {
      for (const inst of JSON.parse(fs.readFileSync(path.join(root, folder, 'bot.json'), 'utf8')).instances || []) {
        if (inst && inst.secret && !used.has(inst.secret)) used.set(inst.secret, `${folder}/bot.json`);
      }
    } catch {
      /* check-bots reports a broken bot.json */
    }
  }
  return used;
}

function copyTemplate(src, dest, vars) {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, e.name);
    const to = path.join(dest, e.name === '_gitignore' ? '.gitignore' : e.name);
    if (e.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      copyTemplate(from, to, vars);
    } else {
      let text = fs.readFileSync(from, 'utf8');
      for (const [k, v] of Object.entries(vars)) text = text.split(k).join(v);
      fs.writeFileSync(to, text);
    }
  }
}

/**
 * Inserts a line after the last line of the first block of lines that match `rowRe` (a table, a list).
 * `line` is the text, or a function of the block's last line (to keep its indentation). False if there is none.
 */
function insertAfterLastRow(file, rowRe, line) {
  if (!fs.existsSync(file)) return false;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  let last = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (rowRe.test(lines[i])) last = i;
    else if (last >= 0) break;
  }
  if (last < 0) return false;
  lines.splice(last + 1, 0, typeof line === 'function' ? line(lines[last]) : line);
  fs.writeFileSync(file, lines.join('\n'));
  return true;
}

export function createBot(root, argv) {
  const a = parseArgs(argv);
  const folder = a.folder;
  if (!folder || !FOLDER_RE.test(folder)) fail('the folder must be lowercase letters, digits, _ and - (2-41 characters), e.g. quiz_bot');
  if (RESERVED.has(folder)) fail(`${folder} is a reserved name`);
  if (fs.existsSync(path.join(root, folder))) fail(`${folder}/ already exists`);
  if (!a.title || !TITLE_RE.test(a.title)) fail('--title is required: 2-40 letters, digits, spaces or . _ ( ) ! -');
  const key = a.key || folder.replace(/-/g, '_');
  if (!KEY_RE.test(key)) fail(`the key "${key}" must match ${KEY_RE}; give one with --key`);
  const taken = usedKeys(root).get(key);
  if (taken) fail(`the key "${key}" is already used (${taken}); give another with --key`);
  const secret = a.secret || `${key.toUpperCase()}_TGCLOUD_TOKEN`;
  if (!SECRET_RE.test(secret)) fail(`the secret "${secret}" must look like NAME_TGCLOUD_TOKEN`);
  const base = secret.slice(0, -'_TGCLOUD_TOKEN'.length);
  const secrets = [secret, ...Array.from({ length: COPIES - 1 }, (_, i) => `${base}_${i + 2}_TGCLOUD_TOKEN`)];
  const inUse = usedSecrets(root);
  for (const s of secrets) if (inUse.has(s)) fail(`the secret ${s} is already used by ${inUse.get(s)}; give another with --secret`);
  const usernames = a.usernames === undefined ? [] : String(a.usernames).split(',').map((u) => u.trim().replace(/^@/, ''));
  if (usernames.length > COPIES) fail(`--usernames takes at most ${COPIES} usernames, one per copy`);
  const takenNames = usedUsernames(root);
  usernames.forEach((u, i) => {
    if (!u) return;
    if (!USERNAME_RE.test(u)) fail(`"${u}" is not a bot username (5-32 letters, digits and _, ending in "bot")`);
    if (takenNames.has(u.toLowerCase())) fail(`@${u} is already a copy of another bot (${takenNames.get(u.toLowerCase())})`);
    if (usernames.findIndex((x) => x.toLowerCase() === u.toLowerCase()) !== i) fail(`@${u} is given twice`);
  });
  const hub = a.hub === undefined ? DEFAULT_HUB : Number(a.hub);
  if (!Number.isSafeInteger(hub) || (hub !== 0 && hub > -1000000000000)) fail('--hub must be a channel id (-100…) or 0');
  const workflow = path.join(root, '.github/workflows', `${folder}.yml`);
  if (fs.existsSync(workflow)) fail(`.github/workflows/${folder}.yml already exists`);

  const action = `DEPLOY_${key.toUpperCase()}`;
  const vars = {
    __FOLDER__: folder,
    __TITLE__: a.title,
    __KEY__: key,
    __SECRET_2__: secrets[1],
    __SECRET_3__: secrets[2],
    __SECRET__: secret,
    __ACTION__: action,
    __PACKAGE__: folder.replace(/_/g, '-'),
    __MATRIX__: secrets.map((s, i) => `          - { copy: ${i + 1}, secret: ${s} }`).join('\n'),
  };
  const manifest = { key, title: a.title, hub, instances: secrets.map((s, i) => ({ secret: s, username: usernames[i] || '' })) };
  fs.mkdirSync(path.join(root, folder));
  copyTemplate(path.join(root, 'core/template'), path.join(root, folder), vars);
  fs.writeFileSync(path.join(root, folder, 'bot.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  syncBot(root, folder);

  let wf = fs.readFileSync(path.join(root, 'core/workflow.yml'), 'utf8');
  for (const [k, v] of Object.entries(vars)) wf = wf.split(k).join(v);
  fs.mkdirSync(path.dirname(workflow), { recursive: true });
  fs.writeFileSync(workflow, wf);

  const done = [`${folder}/ (from core/template/, with the core copied in)`, `.github/workflows/${folder}.yml`];
  const todo = [];
  if (insertAfterLastRow(path.join(root, 'AGENTS.md'), /^\| `[^`]+\/` \|/, `| \`${folder}/\` | ${a.title}: built on the shared core (tgcloud) |`)) done.push('a row in AGENTS.md');
  else todo.push(`add \`${folder}/\` to the table in the root AGENTS.md`);
  if (insertAfterLastRow(path.join(root, 'README.md'), /^\| \[`[^`]+\/`\]/, `| [\`${folder}/\`](${folder}/) | ${a.title} | Telegram Serverless (هسته‌ی Wanger) |`)) done.push('a row in README.md');
  else todo.push(`add \`${folder}/\` to the table in the root README.md`);
  const drift = path.join(root, '.github/workflows/live-drift.yml');
  if (insertAfterLastRow(drift, /^\s*- \{ folder: [^,]+, secret: [A-Z0-9_]+ \}\s*$/, (prev) => secrets.map((s) => `${prev.match(/^\s*/)[0]}- { folder: ${folder}, secret: ${s} }`).join('\n'))) {
    done.push('its three copies in the drift check (live-drift.yml)');
  } else if (fs.existsSync(drift)) {
    todo.push(`add ${secrets.map((s) => `{ folder: ${folder}, secret: ${s} }`).join(', ')} to the matrix in .github/workflows/live-drift.yml`);
  }
  if (usernames.filter(Boolean).length < COPIES) todo.push(`put the three copies' usernames in ${folder}/bot.json ("instances"), then run node scripts/core-sync.mjs`);
  return { folder, key, secret, secrets, action, hub, done, todo };
}

function main(argv) {
  let r;
  try {
    r = createBot(ROOT, argv);
  } catch (err) {
    if (!err.usage) throw err;
    console.error(`✗ ${err.message}\n\nusage: node scripts/new-bot.mjs <folder> --title "<Title>" [--key <key>] [--secret <NAME>_TGCLOUD_TOKEN] [--hub <id>|0]`);
    return 2;
  }
  console.log(`✓ created ${r.folder} (key ${r.key}, secrets ${r.secrets.join(', ')}, deploy action ${r.action}${r.hub ? '' : ', not connected to the mother bot'})`);
  for (const d of r.done) console.log(`  + ${d}`);
  console.log('\nNext:');
  for (const t of r.todo) console.log(`  • ${t}`);
  console.log(`  • write the bot's features in ${r.folder}/tgcloud/lib/bot.js (and its own tables in tgcloud/schema.js), with tests in ${r.folder}/test/`);
  console.log(`  • cd ${r.folder} && npm test; then from the root: node scripts/check-bots.mjs ${r.folder}`);
  console.log('  • commit on a branch from the latest origin/main and open a pull request (the owner merges)');
  console.log(`  • the owner: make three bots in BotFather with Serverless on; each one's CLI Access token is a repository secret:`);
  console.log(`    ${r.secrets.map((s, i) => `copy ${i + 1} → ${s}`).join(' · ')}; then Actions → the bot's workflow: CHECK_ONLY, then ${r.action} (from main only)`);
  if (r.hub) console.log(`  • the owner: make all three bots admins of the "Bot hub" channel, and add the bot once in the mother bot (/admin → 🤖) with the key ${r.key}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
