// Before `npm run deploy` (Telegram Serverless): only code that is committed, pushed and contains the
// latest origin/main goes live, so a deploy never removes someone else's work. While this project is a
// folder of a bigger repository, that repository's own guard decides.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shared = path.join(ROOT, '..', 'scripts', 'deploy-guard.mjs');
if (fs.existsSync(shared)) {
  try {
    execFileSync(process.execPath, [shared, '.'], { cwd: ROOT, stdio: 'inherit' });
  } catch {
    process.exit(1);
  }
} else if (process.env.ALLOW_UNSAFE_DEPLOY !== '1') {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  const contains = (a, b) => {
    try {
      git('merge-base', '--is-ancestor', a, b);
      return true;
    } catch {
      return false;
    }
  };
  git('fetch', '--quiet', 'origin');
  const problems = [];
  if (git('status', '--porcelain')) problems.push('there are uncommitted changes');
  if (!contains('origin/main', 'HEAD')) problems.push('origin/main has commits this code does not contain: merge it first');
  if (!git('branch', '-r', '--contains', 'HEAD')) problems.push('this commit is not pushed');
  if (problems.length) {
    console.error(`Not deployed:\n- ${problems.join('\n- ')}\n(emergency only: ALLOW_UNSAFE_DEPLOY=1)`);
    process.exit(1);
  }
}
