#!/usr/bin/env node
// Live drift check: does a live bot run code that main never had?
//
// Run it in a bot's folder right after `tgcloud fetch`: the CLI keeps what is live in
// <bot>/.tgcloud/remote/ (module paths, relative to tgcloud/). Every live module is compared with main:
//   same       identical to main's file
//   older      identical to an earlier version in main's history: main has changes not deployed yet
//   removed    gone from main, but its live content was in main once (a module-folder push keeps it)
//   generated  a deploy-time file git ignores (memebot's lib/env.js): compared with the one generated here
//   stamped    wanger-music's lib/core/version.js: the commit it names must be in main
//   DRIFT      content main never had: code deployed from a branch or a local copy, not merged
// DRIFT means the next deploy from main would remove that code from the live bot, so it has to be brought
// into main first (the "Branches and deploys" rules in the root AGENTS.md). Exit code 1 when anything
// drifted; with --summary FILE the table is also written there (the job summary on GitHub Actions).
//
// Usage: node scripts/live-drift.mjs <bot folder> [--ref origin/main] [--summary FILE]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const bot = path.resolve(argv.find((a, i) => !a.startsWith('--') && !['--ref', '--summary'].includes(argv[i - 1])) || '.');

let cwd = bot; // the repository's top folder once known: every path below is relative to it
function git(args, input) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', input, maxBuffer: 256 * 1024 * 1024 });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

function fail(message) {
  console.error(`✗ live drift: ${message}`);
  process.exit(2);
}

const top = git(['rev-parse', '--show-toplevel']);
if (!top.ok) fail(`${bot} is not inside a git checkout.`);
cwd = top.out;
const folder = path.relative(top.out, bot).split(path.sep).join('/');
const ref = opt('--ref') || (git(['rev-parse', '--verify', '--quiet', 'origin/main']).ok ? 'origin/main' : 'HEAD');
if (!git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).ok) fail(`no ${ref} to compare with (fetch it, with its history).`);
if (git(['rev-parse', '--is-shallow-repository']).out === 'true') fail('the checkout is shallow: fetch the whole history (fetch-depth: 0).');

const remote = path.join(bot, '.tgcloud', 'remote');
if (!fs.existsSync(remote)) fail(`no live snapshot in ${folder}/.tgcloud/remote: run \`tgcloud fetch\` there first.`);

/** Every object reachable from main's history: each version of each file main ever had. */
const known = new Set(git(['rev-list', '--objects', '--no-object-names', ref]).out.split('\n'));

function walk(dir, rel = '', out = []) {
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(dir, r, out);
    else if (e.isFile()) out.push(r);
  }
  return out;
}

const blobOf = (content) => git(['hash-object', '--stdin'], content).out;

const rows = [];
for (const mod of walk(remote).sort()) {
  const repoPath = `${folder ? `${folder}/` : ''}tgcloud/${mod}`;
  const content = fs.readFileSync(path.join(remote, mod), 'utf8');
  const blob = blobOf(content);
  const current = git(['rev-parse', '--verify', '--quiet', `${ref}:${repoPath}`]);
  let state;
  let note = '';
  if (current.ok && current.out === blob) state = 'same';
  else if (!current.ok && git(['check-ignore', '--quiet', '--no-index', repoPath]).ok) {
    const local = path.join(top.out, repoPath);
    if (fs.existsSync(local) && fs.readFileSync(local, 'utf8') === content) state = 'generated';
    else {
      state = 'generated';
      note = fs.existsSync(local) ? 'deploy-time settings differ from the ones generated here' : 'not generated here';
    }
  } else if (/\/version\.js$/.test(mod) && /\bcommit:\s*"([0-9a-f]{7,40})"/.test(content)) {
    const commit = /\bcommit:\s*"([0-9a-f]{7,40})"/.exec(content)[1];
    const full = git(['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]);
    if (full.ok && git(['merge-base', '--is-ancestor', full.out, ref]).ok) state = 'stamped';
    else {
      state = 'DRIFT';
      note = `deployed from commit ${commit}, which is not in main`;
    }
  } else if (known.has(blob)) state = current.ok ? 'older' : 'removed';
  else state = 'DRIFT';
  rows.push({ mod, state, note });
}

/** Modules main has that aren't live yet (a deploy would add them). */
const live = new Set(rows.map((r) => r.mod));
const notLive = git(['ls-tree', '-r', '--name-only', ref, '--', `${folder ? `${folder}/` : ''}tgcloud/`]).out
  .split('\n').filter(Boolean).map((p) => p.slice(`${folder ? `${folder}/` : ''}tgcloud/`.length))
  .filter((m) => m.endsWith('.js') && !live.has(m) && (m === 'schema.js' || /^(lib|handlers|endpoints|tasks)\//.test(m)));

const count = (s) => rows.filter((r) => r.state === s).length;
const drift = rows.filter((r) => r.state === 'DRIFT');
const lines = [];
lines.push(`### ${folder || '.'}: ${drift.length ? `⚠️ ${drift.length} live module(s) main never had` : '✅ every live module is in main'}`);
lines.push('');
lines.push(`${rows.length} live modules: ${count('same')} same as main, ${count('older')} older (main has undeployed changes), `
  + `${count('removed')} removed from main, ${count('generated')} generated, ${count('stamped')} stamped`
  + `${drift.length ? `, **${drift.length} DRIFT**` : ''}; ${notLive.length} in main but not live yet.`);
const listed = rows.filter((r) => ['older', 'removed', 'DRIFT'].includes(r.state) || r.note);
if (listed.length || notLive.length) {
  lines.push('');
  lines.push('| module | state |');
  lines.push('|---|---|');
  for (const r of listed) lines.push(`| \`${r.mod}\` | ${r.state === 'DRIFT' ? '**DRIFT**' : r.state}${r.note ? ` (${r.note})` : ''} |`);
  for (const m of notLive) lines.push(`| \`${m}\` | in main, not live yet |`);
}
if (drift.length) {
  lines.push('');
  lines.push('The live bot runs code that is not in main, so a deploy from main would remove it. Bring that code into '
    + 'main first (find the branch that has it, merge main into it, open its pull request), then deploy from main.');
}
const text = `${lines.join('\n')}\n`;
process.stdout.write(text);
const summary = opt('--summary');
if (summary) fs.appendFileSync(summary, `${text}\n`);
process.exit(drift.length ? 1 : 0);
