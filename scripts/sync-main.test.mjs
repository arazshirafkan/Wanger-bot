// node --test scripts/sync-main.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { syncMain } from './sync-main.mjs';

/** A repository whose branch `work` and whose origin/main both changed the same files. */
function repo(t, base, main, work) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-main-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'work');
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  const save = (files, message) => {
    for (const [f, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      fs.writeFileSync(path.join(root, f), text);
    }
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', path.join(dir, 'origin')]);
  fs.mkdirSync(root);
  git('init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']]) git('config', k, v);
  git('remote', 'add', 'origin', path.join(dir, 'origin'));
  save({ 'scripts/core-sync.mjs': "import fs from 'node:fs';\nfs.writeFileSync('a_bot/test/core/x.mjs', 'generated\\n');\n", 'scripts/check-bots.mjs': '', 'a_bot/test/core/x.mjs': 'old\n', ...base }, 'base');
  git('branch', 'work');
  save(main, 'main');
  git('push', '-q', 'origin', 'main');
  git('checkout', '-q', 'work');
  save(work, 'work');
  return { root, git, read: (f) => fs.readFileSync(path.join(root, f), 'utf8') };
}
const table = (...bots) => `# T\n\n${bots.map((b) => `| \`${b}/\` | ${b} |`).join('\n')}\n\nend\n`;
const quiet = () => {};

test('rows added on both sides are both kept, and the core copies are made again', (t) => {
  const r = repo(t, { 'AGENTS.md': table('a') }, { 'AGENTS.md': table('a', 'b'), 'a_bot/test/core/x.mjs': 'main\n' },
    { 'AGENTS.md': table('a', 'c'), 'a_bot/test/core/x.mjs': 'mine\n' });
  assert.equal(syncMain(r.root, quiet), true);
  assert.equal(r.read('AGENTS.md'), table('a', 'c', 'b'));
  assert.equal(r.read('a_bot/test/core/x.mjs'), 'generated\n');
  assert.equal(r.git('status', '--porcelain'), '');
  assert.equal(syncMain(r.root, quiet), false, 'a second run has nothing to do');
});

test('any other conflict undoes the merge and names the file', (t) => {
  for (const [file, base, main, work] of [
    ['AGENTS.md', '| a | 1 |\n', '| a | 2 |\n', '| a | 3 |\n'], // the same row changed twice
    ['AGENTS.md', 'x\n\ny\n', 'x\nrule one\n\ny\n', 'x\nrule two\n\ny\n'], // prose, not rows
    ['a_bot/bot.js', '1\n', '2\n', '3\n'],
  ]) {
    const r = repo(t, { [file]: base }, { [file]: main }, { [file]: work });
    const head = r.git('rev-parse', 'HEAD');
    assert.throws(() => syncMain(r.root, quiet), (e) => e.message.includes(file) && e.message.includes('undone'));
    assert.equal(r.git('rev-parse', 'HEAD'), head);
    assert.equal(r.git('status', '--porcelain'), '');
    assert.equal(r.read(file), work);
  }
});

test('uncommitted work and main itself are refused', (t) => {
  const r = repo(t, {}, { a: '1' }, { b: '1' });
  fs.writeFileSync(path.join(r.root, 'b'), '2');
  assert.throws(() => syncMain(r.root, quiet), /commit your changes/);
  r.git('checkout', '-q', '-f', 'main');
  assert.throws(() => syncMain(r.root, quiet), /your own branch/);
});
