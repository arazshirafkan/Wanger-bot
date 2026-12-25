#!/usr/bin/env node
// Brings the current branch up to date with origin/main in one step (root AGENTS.md, "Branches and deploys"):
//   1. merges origin/main;
//   2. resolves the two conflicts that every parallel new bot causes: rows both sides added to the same table or
//      list (AGENTS.md, README.md, live-drift.yml: both are kept), and the generated copies of the core;
//   3. copies the merged core into every core bot (scripts/core-sync.mjs) and checks the rules (check-bots.mjs).
// Any other conflict is a person's decision: the merge is undone and the files are named. Never pushes.
//
//   node scripts/sync-main.mjs      then run your bot's tests and push
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROW_FILES = new Set(['AGENTS.md', 'README.md', '.github/workflows/live-drift.yml']);
const ROW_RE = /^(\| .+ \|\s*|\s*- \{ folder: [^,]+, secret: [A-Z0-9_]+ \}\s*)$/;
const COPY_RE = /^[^/]+\/(tgcloud\/lib|test)\/core\//;

/** The text with every conflict resolved, or null if one is more than rows added on both sides. Needs diff3 markers. */
export function keepBothRows(text) {
  const out = [];
  let part = null; // null | 'ours' | 'base' | 'theirs'
  let hunk;
  for (const line of text.split('\n')) {
    if (part === null && line.startsWith('<<<<<<< ')) {
      part = 'ours';
      hunk = { ours: [], base: [], theirs: [] };
    } else if (part === 'ours' && line.startsWith('||||||| ')) part = 'base';
    else if (part === 'base' && line === '=======') part = 'theirs';
    else if (part === 'theirs' && line.startsWith('>>>>>>> ')) {
      const added = [...hunk.ours, ...hunk.theirs];
      if (hunk.base.length || !added.every((l) => ROW_RE.test(l))) return null;
      out.push(...new Set(added));
      part = null;
    } else if (part) hunk[part].push(line);
    else out.push(line);
  }
  return part ? null : out.join('\n');
}

export function syncMain(root, log = console.log) {
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const must = (...args) => {
    const r = git(...args);
    if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.stderr || r.stdout).trim()}`);
    return r.stdout;
  };
  const branch = must('rev-parse', '--abbrev-ref', 'HEAD').trim();
  if (branch === 'main' || branch === 'HEAD') throw new Error('switch to your own branch first');
  if (must('status', '--porcelain').trim()) throw new Error('commit your changes first');
  must('fetch', '-q', 'origin', 'main');
  if (git('merge-base', '--is-ancestor', 'origin/main', 'HEAD').status === 0) {
    log('✓ already contains origin/main');
    return false;
  }
  const merge = git('-c', 'merge.conflictStyle=diff3', 'merge', '--no-commit', '--no-ff', 'origin/main');
  if (git('rev-parse', '-q', '--verify', 'MERGE_HEAD').status !== 0) throw new Error(`git merge failed: ${(merge.stderr || merge.stdout).trim()}`);
  try {
    const stuck = [];
    for (const file of must('diff', '--name-only', '--diff-filter=U', '-z').split('\0').filter(Boolean)) {
      const full = path.join(root, file);
      if (COPY_RE.test(file)) {
        // Generated: core-sync writes it again below, or removes it.
        if (git('checkout', '--theirs', '--', file).status !== 0) fs.rmSync(full, { force: true });
      } else {
        const text = ROW_FILES.has(file) && fs.existsSync(full) ? keepBothRows(fs.readFileSync(full, 'utf8')) : null;
        if (text === null) {
          stuck.push(file);
          continue;
        }
        fs.writeFileSync(full, text);
      }
      must('add', '-A', '--', file);
      log(`  resolved ${file}`);
    }
    if (stuck.length) throw new Error(`these conflicts need a person: ${stuck.join(', ')}`);
    for (const script of ['core-sync.mjs', 'check-bots.mjs']) {
      const r = spawnSync(process.execPath, [path.join(root, 'scripts', script)], { cwd: root, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`${script} failed:\n${r.stdout}${r.stderr}`);
    }
    must('add', '-A');
    must('commit', '-q', '-m', `Merge origin/main into ${branch}`);
  } catch (err) {
    must('merge', '--abort');
    throw new Error(`${err.message}\nThe merge was undone; nothing changed.`);
  }
  log('✓ origin/main is merged and the core copies are up to date. Next: run your bot\'s tests, then push.');
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    syncMain(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  }
}
