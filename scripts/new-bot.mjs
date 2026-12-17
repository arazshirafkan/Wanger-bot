#!/usr/bin/env node
// Creates a new bot on the Wanger core: the only way new bots are started in this repository (root
// AGENTS.md, "New bots"). It copies core/template/ into a new top-level folder, fills in the bot's names,
// copies the core into it (scripts/core-sync.mjs), writes its check/deploy workflow
// (.github/workflows/<folder>.yml from core/workflow.yml), adds it to the tables in the root AGENTS.md and
// README.md and to the drift check (.github/workflows/live-drift.yml), then prints what is left to do by hand.
//
//   node scripts/new-bot.mjs <folder> --title "<Title>" [--key <key>] [--secret <NAME>_TGCLOUD_TOKEN] [--hub <id>|0]
//
//   <folder>  lowercase letters, digits, _ and -: the bot's folder (quiz_bot)
//   --title   the bot's name for people (letters of any language, digits, spaces and . _ ( ) ! -)
//   --key     its key in the mother bot's catalog (default: the folder with _ for -)
//   --secret  the repository secret with its CLI token (default: <KEY>_TGCLOUD_TOKEN)
//   --hub     the mother bot's hub channel (default: the "Bot hub" channel); 0 = not connected
// Nothing is committed: review the new folder and the changed files, run its tests, then open a pull request.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { coreBots, KEY_RE, ROOT, syncBot } from './core-sync.mjs';

export const DEFAULT_HUB = -1005942693401; // the "Bot hub" channel the mother bot and its children post in
const FOLDER_RE = /^[a-z][a-z0-9_-]{1,40}$/;
const TITLE_RE = /^[\p{L}\p{M}\p{N} ._()!-]{2,40}$/u;
const SECRET_RE = /^[A-Z][A-Z0-9_]*_TGCLOUD_TOKEN$/;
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
      if (!['title', 'key', 'secret', 'hub'].includes(name)) fail(`unknown option ${a}`);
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

function usedSecrets(root) {
  const dir = path.join(root, '.github/workflows');
  const used = new Map();
  if (!fs.existsSync(dir)) return used;
  for (const f of fs.readdirSync(dir)) {
    for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/secrets\.([A-Za-z0-9_]+)/g)) used.set(m[1], f);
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
  const secretUser = usedSecrets(root).get(secret);
  if (secretUser) fail(`the secret ${secret} is already used by .github/workflows/${secretUser}; give another with --secret`);
  const hub = a.hub === undefined ? DEFAULT_HUB : Number(a.hub);
  if (!Number.isSafeInteger(hub) || (hub !== 0 && hub > -1000000000000)) fail('--hub must be a channel id (-100…) or 0');
  const workflow = path.join(root, '.github/workflows', `${folder}.yml`);
  if (fs.existsSync(workflow)) fail(`.github/workflows/${folder}.yml already exists`);

  const action = `DEPLOY_${key.toUpperCase()}`;
  const vars = {
    __FOLDER__: folder,
    __TITLE__: a.title,
    __KEY__: key,
    __SECRET__: secret,
    __ACTION__: action,
    __HUB__: String(hub),
    __PACKAGE__: folder.replace(/_/g, '-'),
  };
  fs.mkdirSync(path.join(root, folder));
  copyTemplate(path.join(root, 'core/template'), path.join(root, folder), vars);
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
  if (insertAfterLastRow(path.join(root, '.github/workflows/live-drift.yml'), /^\s*- \{ folder: [^,]+, secret: [A-Z0-9_]+ \}\s*$/, (prev) => `${prev.match(/^\s*/)[0]}- { folder: ${folder}, secret: ${secret} }`)) done.push('the drift check (live-drift.yml)');
  else if (fs.existsSync(path.join(root, '.github/workflows/live-drift.yml'))) todo.push(`add { folder: ${folder}, secret: ${secret} } to the matrix in .github/workflows/live-drift.yml`);
  return { folder, key, secret, action, hub, done, todo };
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
  console.log(`✓ created ${r.folder} (key ${r.key}, secret ${r.secret}, deploy action ${r.action}${r.hub ? '' : ', not connected to the mother bot'})`);
  for (const d of r.done) console.log(`  + ${d}`);
  console.log('\nNext:');
  for (const t of r.todo) console.log(`  • ${t}`);
  console.log(`  • write the bot's features in ${r.folder}/tgcloud/lib/bot.js (and its own tables in tgcloud/schema.js), with tests in ${r.folder}/test/`);
  console.log(`  • cd ${r.folder} && npm test; then from the root: node scripts/check-bots.mjs ${r.folder}`);
  console.log('  • commit on a branch from the latest origin/main and open a pull request (the owner merges)');
  console.log(`  • the owner: BotFather → the bot → Serverless → CLI Access, saved as the repository secret ${r.secret}; then`);
  console.log(`    Actions → the bot's workflow: CHECK_ONLY, then ${r.action} (from main only)`);
  if (r.hub) console.log(`  • the owner: make the bot an admin of the "Bot hub" channel and add it in the mother bot (/admin → 🤖) with the key ${r.key}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
