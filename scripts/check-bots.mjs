#!/usr/bin/env node
// The rule for bots built on the Wanger core (root AGENTS.md, "New bots"), checked: every top-level folder
// with a bot.json must have its files, its up-to-date core copies, the core's tables, imports the platform
// can load, at most MAX_MODULES modules, a deploy that runs the guard and never fully pushes, three copies
// (three tokens) with their own secrets, its own check/deploy workflow from main for every copy, a unique key,
// and its rows in the root docs and every copy in the drift check. Bots made before the core (no bot.json) are
// not checked. A copy without a username yet is only a warning.
//
//   node scripts/check-bots.mjs             every core bot; exit 1 if any rule is broken
//   node scripts/check-bots.mjs <folder>…   only these
//   node scripts/check-bots.mjs --list      print the core bots' folders, one per line (CI runs their tests)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COPIES, coreBots, diffBot, readManifest, ROOT } from './core-sync.mjs';

export const MAX_MODULES = 90; // the platform refused a deploy at 104 modules; leave room
const CORE_TABLES = ['core_users', 'core_state', 'core_kv', 'core_channels', 'core_broadcasts', 'mother_hub'];
const REQUIRED = ['README.md', 'AGENTS.md', 'CLAUDE.md', 'bot.json', 'package.json', 'package-lock.json', 'tgcloud.jsonc', '.gitignore',
  'docs/tgcloud-sdk.md', 'tgcloud/schema.js', 'tgcloud/lib/config.js', 'tgcloud/lib/bot.js', 'tgcloud/handlers/message.js',
  'tgcloud/handlers/callback_query.js', 'tgcloud/handlers/channel_post.js', 'tgcloud/handlers/my_chat_member.js', 'test/e2e.mjs'];

const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

function jsFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...jsFiles(full));
    else if (e.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const IMPORT_RE = /(?:^|[\s;])(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Problems with one bot, as readable strings; `warnings` gets what isn't wrong but still to do. */
export function checkBot(root, folder, { allManifests = new Map(), warnings = [] } = {}) {
  const dir = path.join(root, folder);
  const problems = [];
  let m;
  try {
    m = readManifest(root, folder);
  } catch (err) {
    return [err.message];
  }
  if (!/^[\p{L}\p{M}\p{N} ._()!-]{2,40}$/u.test(String(m.title || ''))) problems.push('bot.json: "title" is missing or has characters other than letters, digits, spaces and . _ ( ) ! -');
  const secrets = m.instances.map((i) => i.secret);
  const names = m.instances.map((i) => String(i.username || '').toLowerCase()).filter(Boolean);
  if (m.instances.length !== COPIES) problems.push(`bot.json: "instances" must list ${COPIES} copies (three tokens), not ${m.instances.length}`);
  if (new Set(secrets).size !== secrets.length) problems.push('bot.json: every copy needs its own secret');
  if (new Set(names).size !== names.length) problems.push('bot.json: every copy needs its own username');
  const missing = m.instances.map((inst, i) => (inst.username ? null : i + 1)).filter(Boolean);
  if (missing.length) warnings.push(`bot.json: copy ${missing.join(', ')} has no username yet, so users aren't shown it as a backup`);
  for (const [other, om] of allManifests) {
    if (other === folder) continue;
    if (om.key === m.key) problems.push(`bot.json: the key "${m.key}" is also ${other}'s`);
    for (const inst of om.instances || []) {
      if (secrets.includes(inst.secret)) problems.push(`bot.json: the secret ${inst.secret} is also ${other}'s`);
      if (inst.username && names.includes(String(inst.username).toLowerCase())) problems.push(`bot.json: @${inst.username} is also a copy of ${other}`);
    }
  }

  for (const rel of REQUIRED) if (!fs.existsSync(path.join(dir, rel))) problems.push(`${rel} is missing`);
  for (const d of diffBot(root, folder)) problems.push(`${d.file.slice(folder.length + 1)}: ${d.problem === 'differs' ? 'differs from the core (run node scripts/core-sync.mjs)' : d.problem === 'missing' ? 'core copy missing (run node scripts/core-sync.mjs)' : 'not in the core (run node scripts/core-sync.mjs)'}`);

  const gi = read(path.join(dir, '.gitignore')) || '';
  for (const entry of ['.tgcloud/', 'node_modules/']) if (!gi.split('\n').some((l) => l.trim() === entry)) problems.push(`.gitignore must ignore ${entry}`);
  const tracked = spawnSync('git', ['ls-files', '--', `${folder}/.tgcloud`, `${folder}/.env`, `${folder}/node_modules`], { cwd: root, encoding: 'utf8' });
  if (tracked.status === 0 && tracked.stdout.trim()) problems.push(`never commit these: ${tracked.stdout.trim().split('\n').join(', ')}`);

  const schema = read(path.join(dir, 'tgcloud/schema.js')) || '';
  for (const t of CORE_TABLES) if (!new RegExp(`table\\(\\s*['"]${t}['"]`).test(schema)) problems.push(`tgcloud/schema.js does not declare the core table ${t}`);

  const tg = path.join(dir, 'tgcloud');
  const modules = jsFiles(tg);
  if (modules.length > MAX_MODULES) problems.push(`tgcloud/ has ${modules.length} modules (at most ${MAX_MODULES})`);
  for (const flat of ['handlers', 'endpoints', 'tasks']) {
    const d = path.join(tg, flat);
    if (fs.existsSync(d) && fs.readdirSync(d, { withFileTypes: true }).some((e) => e.isDirectory())) problems.push(`tgcloud/${flat}/ must be one level only`);
  }
  for (const file of modules) {
    const rel = path.relative(dir, file).split(path.sep).join('/');
    const src = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const match of src.matchAll(IMPORT_RE)) {
      const spec = match[1] || match[2];
      if (spec === 'sdk' || spec.startsWith('sdk/')) continue;
      if (!spec.startsWith('./') && !spec.startsWith('../')) {
        problems.push(`${rel}: imports "${spec}" (only "sdk", "sdk/…" and relative paths exist at runtime)`);
        continue;
      }
      if (!spec.endsWith('.js')) problems.push(`${rel}: "${spec}" must end in .js`);
      const target = path.resolve(path.dirname(file), spec);
      if (!target.startsWith(tg + path.sep)) problems.push(`${rel}: "${spec}" is outside tgcloud/ (not deployed)`);
      else if (spec.endsWith('.js') && !fs.existsSync(target)) problems.push(`${rel}: "${spec}" does not exist`);
    }
  }
  if (!/\bcreateBot\s*\(/.test(read(path.join(tg, 'lib/bot.js')) || '')) problems.push('tgcloud/lib/bot.js must build the bot with createBot() from ./core/app.js');

  let pkg = {};
  try {
    pkg = JSON.parse(read(path.join(dir, 'package.json')) || '{}');
  } catch {
    problems.push('package.json is not valid JSON');
  }
  const scripts = pkg.scripts || {};
  if (!scripts.test) problems.push('package.json has no "test" script');
  if (!/scripts\/deploy-guard\.mjs/.test(scripts.predeploy || '')) problems.push('package.json: "predeploy" must run ../scripts/deploy-guard.mjs');
  if (scripts.deploy && !/push tgcloud\b/.test(scripts.deploy)) problems.push('package.json: "deploy" must push the module folder only (tgcloud push tgcloud), never a full push');
  if (!(pkg.devDependencies && pkg.devDependencies['@tgcloud/cli'])) problems.push('package.json: devDependencies must pin @tgcloud/cli');

  const wf = read(path.join(root, '.github/workflows', `${folder}.yml`));
  if (!wf) problems.push(`.github/workflows/${folder}.yml is missing (its CHECK_ONLY / DEPLOY workflow)`);
  else {
    for (const sec of secrets) if (!new RegExp(`secret: ${sec}\\b`).test(wf)) problems.push(`.github/workflows/${folder}.yml does not deploy the copy with the secret ${sec}`);
    if (!wf.includes("github.ref == 'refs/heads/main'")) problems.push(`.github/workflows/${folder}.yml must run from main only`);
    if (!wf.includes(`working-directory: ${folder}`)) problems.push(`.github/workflows/${folder}.yml must work in ${folder}/`);
    if (!/push tgcloud\b/.test(wf) || /tgcloud push\s*$/m.test(wf)) problems.push(`.github/workflows/${folder}.yml must deploy with "push tgcloud" only`);
    if (!wf.includes('CHECK_ONLY')) problems.push(`.github/workflows/${folder}.yml needs a CHECK_ONLY action`);
  }

  const agents = read(path.join(root, 'AGENTS.md')) || '';
  if (!agents.split('\n').some((l) => l.startsWith(`| \`${folder}/\` |`))) problems.push(`the root AGENTS.md table has no row for \`${folder}/\``);
  if (!(read(path.join(root, 'README.md')) || '').includes(`\`${folder}/\``)) problems.push(`the root README.md does not list \`${folder}/\``);
  const drift = read(path.join(root, '.github/workflows/live-drift.yml'));
  for (const sec of drift ? secrets : []) {
    if (!drift.includes(`- { folder: ${folder}, secret: ${sec} }`)) problems.push(`.github/workflows/live-drift.yml does not check ${folder}'s copy with ${sec} (add { folder: ${folder}, secret: ${sec} })`);
  }
  return problems;
}

function main(argv) {
  const bots = coreBots();
  if (argv.includes('--list')) {
    for (const b of bots) console.log(b);
    return 0;
  }
  const targets = argv.length ? argv : bots;
  if (!targets.length) {
    console.log('No bots are built on the core yet (no top-level folder has a bot.json).');
    return 0;
  }
  const manifests = new Map();
  for (const b of bots) {
    try {
      manifests.set(b, readManifest(ROOT, b));
    } catch {
      /* reported by checkBot */
    }
  }
  let bad = 0;
  for (const folder of targets) {
    if (!bots.includes(folder)) {
      console.error(`✗ ${folder}: not a bot built on the core (no ${folder}/bot.json)`);
      bad += 1;
      continue;
    }
    const warnings = [];
    const problems = checkBot(ROOT, folder, { allManifests: manifests, warnings });
    for (const w of warnings) console.log(`  ⚠️ ${folder}: ${w}`);
    if (!problems.length) {
      console.log(`✓ ${folder} follows the rules for new bots`);
      continue;
    }
    bad += 1;
    console.log(`✗ ${folder}:`);
    for (const p of problems) console.log(`    • ${p}`);
  }
  if (bad) console.error('\nRules: the "New bots" section of the root AGENTS.md and core/README.md.');
  return bad ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
