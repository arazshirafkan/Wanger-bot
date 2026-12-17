#!/usr/bin/env node
// Deploy guard: what goes live on Telegram Serverless must be in main, never behind it.
//
// Every bot's local deploy (`npm run deploy`, and `push` / `deploy` through its scripts/tg.mjs) runs this
// first. It refuses when:
//   1. the code doesn't contain the latest origin/main: a branch that is behind main would undo main's
//      changes on the live bot (this is how the meme bot lost its mother-bot connection in Dec 2026);
//   2. something in the bot's folder is not committed: what goes live must be in git;
//   3. the commit is not pushed to GitHub: it has to reach main through a pull request.
// The GitHub workflows deploy from main only, so on GitHub Actions it accepts main and refuses anything else.
// Emergency override (prints what is wrong and goes on): ALLOW_UNSAFE_DEPLOY=1.
// Rules: the "Branches and deploys" section of the repository's AGENTS.md.
//
// Usage: node scripts/deploy-guard.mjs <bot folder>   (exit 0 = deploy may go on)
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const dir = path.resolve(process.argv[2] || process.cwd());

function git(args, { timeout = 15000 } = {}) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', timeout });
  return { ok: r.status === 0, out: (r.stdout || '').replace(/\s+$/, ''), err: (r.stderr || '').trim() };
}

function finish(problems) {
  if (!problems.length) return;
  const override = process.env.ALLOW_UNSAFE_DEPLOY === '1';
  console.error(`\n✗ deploy guard: ${override ? 'ALLOW_UNSAFE_DEPLOY=1, going on anyway' : 'deploy refused'} (${path.basename(dir)})`);
  for (const p of problems) console.error(`  • ${p}`);
  if (override) {
    console.error('  Afterwards, get this exact code into main through a pull request.\n');
    return;
  }
  console.error('  Fix it and run the deploy again. Rules: "Branches and deploys" in the repository\'s AGENTS.md.');
  console.error('  (Only in an emergency: ALLOW_UNSAFE_DEPLOY=1.)\n');
  process.exit(1);
}

if (process.env.GITHUB_ACTIONS === 'true') {
  if (process.env.GITHUB_REF === 'refs/heads/main') process.exit(0);
  finish([`on GitHub Actions a deploy runs from main only (this run is ${process.env.GITHUB_REF || 'not on a branch'}).`]);
  process.exit(0);
}

const top = git(['rev-parse', '--show-toplevel']);
if (!top.ok) {
  finish(['this folder is not a git checkout, so nothing proves the code is in main. Deploy from a clone of the repository.']);
  process.exit(0);
}

const problems = [];
// An explicit refspec, so a single-branch clone (whose configured refspec leaves main out) still gets origin/main.
const fetched = git(['fetch', '--quiet', 'origin', '+refs/heads/main:refs/remotes/origin/main'], { timeout: 60000 });
if (!fetched.ok) console.error(`! deploy guard: couldn't fetch origin/main (${fetched.err.split('\n')[0] || 'no answer'}); checking against the last known origin/main.`);

if (!git(['rev-parse', '--verify', '--quiet', 'origin/main']).ok) {
  problems.push('there is no origin/main to compare with: run `git fetch origin +refs/heads/main:refs/remotes/origin/main`.');
} else if (!git(['merge-base', '--is-ancestor', 'origin/main', 'HEAD']).ok) {
  const behind = git(['rev-list', '--count', 'HEAD..origin/main']).out;
  const missing = git(['log', '--format=%h %s', '--max-count=5', 'HEAD..origin/main']).out.split('\n').filter(Boolean);
  problems.push(`this code is ${behind} commit(s) behind origin/main; deploying it would undo them on the live bot:`
    + missing.map((l) => `\n      ${l.slice(0, 110)}`).join('')
    + '\n    Bring main in first: `git pull --no-rebase origin main`, run the tests, push, then deploy.');
}

const dirty = git(['status', '--porcelain', '--untracked-files=all', '--', '.']).out.split('\n').filter(Boolean);
if (dirty.length) {
  problems.push(`uncommitted changes in this bot's folder (what goes live must be in git):`
    + dirty.slice(0, 10).map((l) => `\n      ${l}`).join('') + (dirty.length > 10 ? `\n      … and ${dirty.length - 10} more` : '')
    + '\n    Commit them (or discard them), then deploy.');
}

/**
 * Pushed: a remote-tracking branch contains HEAD, or (in a single-branch clone, whose push doesn't update
 * other remote-tracking refs) a branch on GitHub points at HEAD right now.
 */
function pushed() {
  if (git(['branch', '--remotes', '--contains', 'HEAD']).out) return true;
  const head = git(['rev-parse', 'HEAD']).out;
  const ls = git(['ls-remote', '--heads', 'origin'], { timeout: 60000 });
  return ls.ok && ls.out.split('\n').some((l) => l.split(/\s+/)[0] === head);
}

if (!pushed()) {
  problems.push('this commit is not on GitHub yet: `git push` it first, so it can reach main through a pull request.');
}

finish(problems);

const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).out;
const sha = git(['rev-parse', '--short', 'HEAD']).out;
console.log(`✔ deploy guard: ${branch} @ ${sha} contains origin/main, is committed and pushed.`);
if (branch !== 'main' && !git(['merge-base', '--is-ancestor', 'HEAD', 'origin/main']).ok) {
  console.log('  It is not in main yet: open (or update) its pull request to main right after this deploy.');
}
