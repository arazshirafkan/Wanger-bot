// Runs the tgcloud CLI for Wanger Media only:
//   npm run tg -- <command> [args]   any CLI command (status, diff, push, migrate, run, webhook, …)
//
// - The CLI access token (app<id>:<secret>, never the bot token) comes ONLY from the environment
//   variable Media_BOT_TGCLOUD_TOKEN and is handed to the CLI as TGCLOUD_TOKEN for the child process.
//   It is never printed or written to disk. A generic TGCLOUD_TOKEN is ignored on purpose: this
//   repository holds several bots and that token could belong to any of them.
// - The CLI acts on the nearest folder with a `.tgcloud/` directory. This script runs from
//   wanger-media/ and makes sure wanger-media/.tgcloud/ exists, so it can never touch another bot
//   in this repository (the repository root is the to-do bot).
// - Behind an HTTPS proxy, Node's fetch needs NODE_USE_ENV_PROXY=1; it is set when a proxy is.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'node_modules/@tgcloud/cli/bin/tgcloud.js');
const TOKEN_VAR = 'Media_BOT_TGCLOUD_TOKEN';
const token = (process.env[TOKEN_VAR] || '').trim(); // pasted values often carry stray spaces

if (!fs.existsSync(CLI)) {
  console.error('The tgcloud CLI is not installed: run `npm install` in wanger-media/ first.');
  process.exit(1);
}
if (!/^app\d+:\S+$/.test(token)) {
  console.error(`${TOKEN_VAR} is missing or is not a CLI access token (app<id>:<secret>). Get it from BotFather → the bot → Serverless → CLI Access.`);
  process.exit(1);
}
fs.mkdirSync(path.join(ROOT, '.tgcloud'), { recursive: true });

const env = { ...process.env, TGCLOUD_TOKEN: token };
delete env[TOKEN_VAR];
if (process.env.HTTPS_PROXY || process.env.https_proxy) env.NODE_USE_ENV_PROXY = '1';

// What goes live must be in main: the repository's deploy guard (../scripts/deploy-guard.mjs, the
// "Branches and deploys" rules in the root AGENTS.md) runs before every push and deploy.
function deployGuard() {
  if (process.env.DEPLOY_GUARD_PASSED === '1') return;
  const guard = path.join(ROOT, '..', 'scripts', 'deploy-guard.mjs');
  if (!fs.existsSync(guard)) return;
  const r = spawnSync(process.execPath, [guard, ROOT], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status === null ? 1 : r.status);
}

const args = process.argv.slice(2);
if (args[0] === 'deploy' || args[0] === 'push') deployGuard();
const r = spawnSync(process.execPath, [CLI, ...(args.length ? args : ['--help'])], { cwd: ROOT, env, stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);
