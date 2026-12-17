// Tests for scripts/deploy-guard.mjs against throwaway git repositories (a bare "origin" and clones).
// Run: node --test scripts/deploy-guard.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GUARD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'deploy-guard.mjs');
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

/** A bare origin with one commit on main (bot/app.js and other/readme.md) and a clone of it. */
function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-guard-'));
  const origin = path.join(base, 'origin.git');
  git(base, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
  const work = path.join(base, 'work');
  git(base, 'clone', '--quiet', origin, work);
  git(work, 'checkout', '--quiet', '-b', 'main');
  fs.mkdirSync(path.join(work, 'bot'));
  fs.mkdirSync(path.join(work, 'other'));
  fs.writeFileSync(path.join(work, 'bot', 'app.js'), 'export const v = 1;\n');
  fs.writeFileSync(path.join(work, 'other', 'readme.md'), 'other\n');
  git(work, 'add', '-A');
  git(work, 'commit', '--quiet', '-m', 'first');
  git(work, 'push', '--quiet', 'origin', 'main');
  return { base, origin, work, bot: path.join(work, 'bot') };
}

/** Another clone pushes a new commit to main (main moves on). */
function mainMovesOn(t, file = 'bot/mother.js') {
  const other = path.join(t.base, `other-${Date.now()}-${Math.random()}`);
  git(t.base, 'clone', '--quiet', '--branch', 'main', t.origin, other);
  fs.writeFileSync(path.join(other, file), 'export const connected = true;\n');
  git(other, 'add', '-A');
  git(other, 'commit', '--quiet', '-m', 'connect to the mother bot');
  git(other, 'push', '--quiet', 'origin', 'main');
}

function guard(dir, env = {}) {
  const clean = { ...process.env, ...GIT_ENV, ...env };
  for (const k of ['GITHUB_ACTIONS', 'GITHUB_REF', 'ALLOW_UNSAFE_DEPLOY']) if (!(k in env)) delete clean[k];
  const r = spawnSync(process.execPath, [GUARD, dir], { encoding: 'utf8', env: clean });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('main, committed and pushed: allowed', () => {
  const t = setup();
  const r = guard(t.bot);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /✔ deploy guard: main @ \w+ contains origin\/main/);
});

test('a branch behind origin/main is refused, with the commits it would undo', () => {
  const t = setup();
  git(t.work, 'checkout', '--quiet', '-b', 'feature');
  fs.writeFileSync(path.join(t.bot, 'app.js'), 'export const v = 2;\n');
  git(t.work, 'commit', '--quiet', '-am', 'phase 8');
  git(t.work, 'push', '--quiet', 'origin', 'feature');
  mainMovesOn(t);
  const r = guard(t.bot);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /1 commit\(s\) behind origin\/main/);
  assert.match(r.out, /connect to the mother bot/);
  git(t.work, 'merge', '--quiet', '--no-edit', 'origin/main');
  git(t.work, 'push', '--quiet', 'origin', 'feature');
  const after = guard(t.bot);
  assert.equal(after.code, 0, after.out);
  assert.match(after.out, /open \(or update\) its pull request to main/);
});

test('uncommitted changes in the bot folder are refused; changes elsewhere are not its business', () => {
  const t = setup();
  fs.writeFileSync(path.join(t.work, 'other', 'readme.md'), 'changed\n');
  assert.equal(guard(t.bot).code, 0);
  fs.writeFileSync(path.join(t.bot, 'app.js'), 'export const v = 3;\n');
  fs.writeFileSync(path.join(t.bot, 'new.js'), 'export {};\n');
  const r = guard(t.bot);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /uncommitted changes in this bot's folder/);
  assert.match(r.out, /app\.js/);
  assert.match(r.out, /new\.js/);
});

test('a commit that is not on GitHub is refused', () => {
  const t = setup();
  fs.writeFileSync(path.join(t.bot, 'app.js'), 'export const v = 4;\n');
  git(t.work, 'commit', '--quiet', '-am', 'local only');
  const r = guard(t.bot);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /not on GitHub yet/);
});

test('a single-branch clone of another branch (as a session may have): origin/main is fetched, a push counts', () => {
  const t = setup();
  git(t.work, 'push', '--quiet', 'origin', 'main:old-session');
  const single = path.join(t.base, 'single');
  git(t.base, 'clone', '--quiet', '--single-branch', '--branch', 'old-session', t.origin, single);
  assert.equal(spawnSync('git', ['rev-parse', '--verify', '--quiet', 'origin/main'], { cwd: single }).status, 1, 'no origin/main at first');
  git(single, 'checkout', '--quiet', '-b', 'feature');
  fs.writeFileSync(path.join(single, 'bot', 'app.js'), 'export const v = 6;\n');
  git(single, 'commit', '--quiet', '-am', 'feature');
  assert.match(guard(path.join(single, 'bot')).out, /not on GitHub yet/);
  assert.equal(git(single, 'rev-parse', 'origin/main'), git(t.work, 'rev-parse', 'main'), 'the guard fetched origin/main');
  git(single, 'push', '--quiet', 'origin', 'feature');
  assert.equal(git(single, 'branch', '--remotes', '--contains', 'HEAD'), '', 'no remote-tracking ref for the pushed branch');
  const r = guard(path.join(single, 'bot'));
  assert.equal(r.code, 0, r.out);
});

test('ALLOW_UNSAFE_DEPLOY=1 lets an emergency through, saying what is wrong', () => {
  const t = setup();
  fs.writeFileSync(path.join(t.bot, 'app.js'), 'export const v = 5;\n');
  const r = guard(t.bot, { ALLOW_UNSAFE_DEPLOY: '1' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /going on anyway/);
  assert.match(r.out, /uncommitted changes/);
});

test('on GitHub Actions only main may deploy', () => {
  const t = setup();
  assert.equal(guard(t.bot, { GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/main' }).code, 0);
  const r = guard(t.bot, { GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/feature' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /from main only/);
});

test('a folder outside git is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-guard-nogit-'));
  const r = guard(dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /not a git checkout/);
});
