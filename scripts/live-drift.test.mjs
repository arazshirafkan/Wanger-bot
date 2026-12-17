// Tests for scripts/live-drift.mjs against throwaway git repositories and fake live snapshots
// (<bot>/.tgcloud/remote/, as `tgcloud fetch` leaves it). Run: node --test scripts/live-drift.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DRIFT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'live-drift.mjs');
const GIT_ENV = {
  GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
};

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function write(dir, rel, content) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), content);
}

/**
 * A repository whose main has two commits for bot/: first a.js v1, b.js and schema.js, then a.js v2,
 * c.js added and b.js removed. bot/tgcloud/lib/env.js is ignored (generated at deploy time).
 */
function setup() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'live-drift-'));
  git(repo, 'init', '--quiet', '--initial-branch=main');
  write(repo, '.gitignore', 'bot/tgcloud/lib/env.js\n.tgcloud/\n');
  write(repo, 'bot/tgcloud/schema.js', 'export const s = 1;\n');
  write(repo, 'bot/tgcloud/lib/a.js', 'export const a = 1;\n');
  write(repo, 'bot/tgcloud/lib/b.js', 'export const b = 1;\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '--quiet', '-m', 'first');
  const first = git(repo, 'rev-parse', 'HEAD');
  write(repo, 'bot/tgcloud/lib/a.js', 'export const a = 2;\n');
  write(repo, 'bot/tgcloud/handlers/c.js', 'export default () => {};\n');
  fs.rmSync(path.join(repo, 'bot/tgcloud/lib/b.js'));
  git(repo, 'add', '-A');
  git(repo, 'commit', '--quiet', '-m', 'second');
  return { repo, bot: path.join(repo, 'bot'), first };
}

/** The live bot: a snapshot of module paths → contents. */
function live(t, modules) {
  const dir = path.join(t.bot, '.tgcloud', 'remote');
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [m, c] of Object.entries(modules)) write(dir, m, c);
}

const CURRENT = {
  'schema.js': 'export const s = 1;\n',
  'lib/a.js': 'export const a = 2;\n',
  'handlers/c.js': 'export default () => {};\n',
};

function check(t, ...extra) {
  const summary = path.join(t.repo, '..', `${path.basename(t.repo)}-summary.md`);
  const r = spawnSync(process.execPath, [DRIFT, t.bot, '--ref', 'main', '--summary', summary, ...extra],
    { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, summary: fs.existsSync(summary) ? fs.readFileSync(summary, 'utf8') : '' };
}

test('the live bot is main: every module the same', () => {
  const t = setup();
  live(t, CURRENT);
  const r = check(t);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /✅ every live module is in main/);
  assert.match(r.out, /3 live modules: 3 same as main/);
  assert.match(r.summary, /✅/, 'written to the job summary too');
});

test('main moved on and was not deployed yet: older and removed modules are fine', () => {
  const t = setup();
  live(t, { 'schema.js': 'export const s = 1;\n', 'lib/a.js': 'export const a = 1;\n', 'lib/b.js': 'export const b = 1;\n' });
  const r = check(t);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\| `lib\/a\.js` \| older \|/);
  assert.match(r.out, /\| `lib\/b\.js` \| removed \|/);
  assert.match(r.out, /\| `handlers\/c\.js` \| in main, not live yet \|/);
});

test('code main never had is DRIFT, and the run fails', () => {
  const t = setup();
  live(t, { ...CURRENT, 'lib/a.js': 'export const a = 3; // from a branch\n', 'lib/new.js': 'export const n = 1;\n' });
  const r = check(t);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /⚠️ 2 live module\(s\) main never had/);
  assert.match(r.out, /\| `lib\/a\.js` \| \*\*DRIFT\*\* \|/);
  assert.match(r.out, /\| `lib\/new\.js` \| \*\*DRIFT\*\* \|/);
  assert.match(r.out, /Bring that code into main first/);
});

test('a version only a merge commit made (a conflict resolution) counts as main', () => {
  const t = setup();
  git(t.repo, 'checkout', '--quiet', '-b', 'side', t.first);
  write(t.repo, 'bot/tgcloud/lib/a.js', 'export const a = 10;\n');
  git(t.repo, 'commit', '--quiet', '-am', 'side');
  git(t.repo, 'checkout', '--quiet', 'main');
  spawnSync('git', ['merge', '--quiet', 'side'], { cwd: t.repo, env: { ...process.env, ...GIT_ENV } }); // conflicts in a.js
  write(t.repo, 'bot/tgcloud/lib/a.js', 'export const a = 12; // both\n');
  git(t.repo, 'commit', '--quiet', '-am', 'merge side');
  live(t, { ...CURRENT, 'lib/a.js': 'export const a = 12; // both\n' });
  assert.equal(check(t).code, 0);
  live(t, { ...CURRENT, 'lib/a.js': 'export const a = 10;\n' });
  const r = check(t);
  assert.equal(r.code, 0, 'the side branch is in main now');
  assert.match(r.out, /\| `lib\/a\.js` \| older \|/);
});

test('a generated file (ignored by git) is compared with the one generated here, never DRIFT', () => {
  const t = setup();
  live(t, { ...CURRENT, 'lib/env.js': 'export const ENV = { ownerId: 1 };\n' });
  let r = check(t);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\| `lib\/env\.js` \| generated \(not generated here\) \|/);
  write(t.repo, 'bot/tgcloud/lib/env.js', 'export const ENV = { ownerId: 1 };\n');
  r = check(t);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /1 generated/);
  assert.doesNotMatch(r.out, /lib\/env\.js/, 'the same as here: not listed');
  write(t.repo, 'bot/tgcloud/lib/env.js', 'export const ENV = { ownerId: 2 };\n');
  r = check(t);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /generated \(deploy-time settings differ from the ones generated here\)/);
});

test('a stamped version.js passes when its commit is in main, and is DRIFT when it is not', () => {
  const t = setup();
  const head = git(t.repo, 'rev-parse', '--short', 'main');
  live(t, { ...CURRENT, 'lib/core/version.js': `export const VERSION = Object.freeze({ version: "0.1.0", commit: "${head}", built_at: 1 });\n` });
  let r = check(t);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /1 stamped/);
  git(t.repo, 'checkout', '--quiet', '-b', 'feature');
  write(t.repo, 'bot/tgcloud/lib/a.js', 'export const a = 99;\n');
  git(t.repo, 'commit', '--quiet', '-am', 'not merged');
  const branchCommit = git(t.repo, 'rev-parse', '--short', 'HEAD');
  git(t.repo, 'checkout', '--quiet', 'main');
  live(t, { ...CURRENT, 'lib/core/version.js': `export const VERSION = Object.freeze({ version: "0.1.0", commit: "${branchCommit}", built_at: 1 });\n` });
  r = check(t);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, new RegExp(`deployed from commit ${branchCommit}, which is not in main`));
});

test('no snapshot or a shallow checkout: a clear error, not a pass', () => {
  const t = setup();
  let r = check(t);
  assert.equal(r.code, 2);
  assert.match(r.out, /run `tgcloud fetch` there first/);
  const shallow = path.join(t.repo, '..', `${path.basename(t.repo)}-shallow`);
  git(path.dirname(t.repo), 'clone', '--quiet', '--depth', '1', `file://${t.repo}`, shallow);
  write(shallow, 'bot/.tgcloud/remote/schema.js', 'export const s = 1;\n');
  const s = spawnSync(process.execPath, [DRIFT, path.join(shallow, 'bot'), '--ref', 'HEAD'], { encoding: 'utf8' });
  assert.equal(s.status, 2);
  assert.match(`${s.stdout}${s.stderr}`, /shallow/);
});
