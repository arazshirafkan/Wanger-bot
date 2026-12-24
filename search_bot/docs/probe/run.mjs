#!/usr/bin/env node
// Phase 0: the questions only a real bot can answer, asked on Telegram Serverless itself with `tgcloud run`.
// Nothing is deployed. Use it only on a new, empty bot: it creates four tables with made-up data, and
// `clean` drops them. The CLI access token comes from TGCLOUD_TOKEN and is never printed or written.
//
//   node search_bot/docs/probe/run.mjs telegram <username>…   getChat & co. for public chats, the 429 limit, t.me
//   node search_bot/docs/probe/run.mjs sql                    FTS and SQL functions
//   node search_bot/docs/probe/run.mjs channel <-100…>        the sync channel (the bot is an admin there)
//   node search_bot/docs/probe/run.mjs bench [entries]        search speed with made-up entries (default 100000)
//   node search_bot/docs/probe/run.mjs clean                  drops the probe's tables
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORK = process.env.PROBE_DIR || path.join(os.tmpdir(), 'search-bot-probe'); // outside the repository
const CLI = path.join(WORK, 'node_modules/@tgcloud/cli/bin/tgcloud.js');
if (!/^app\d+:\S+$/.test(process.env.TGCLOUD_TOKEN || '')) {
  console.error('TGCLOUD_TOKEN must be the new bot\'s CLI access token (app<id>:<secret>, BotFather → Serverless → CLI Access).');
  process.exit(1);
}

function setup({ drop = false } = {}) {
  for (const d of ['.tgcloud', 'tgcloud/endpoints', 'tgcloud/lib']) fs.mkdirSync(path.join(WORK, d), { recursive: true });
  fs.writeFileSync(path.join(WORK, 'package.json'), '{"name":"probe","private":true,"type":"module"}\n');
  fs.writeFileSync(path.join(WORK, 'tgcloud.jsonc'), '{}\n');
  for (const f of ['normalize', 'engine', 'data']) {
    const src = fs.readFileSync(path.join(HERE, '../bench', `${f}.mjs`), 'utf8').replace(/\.mjs'/g, ".js'");
    fs.writeFileSync(path.join(WORK, 'tgcloud/lib', `${f}.js`), src);
  }
  fs.copyFileSync(path.join(HERE, 'probe.js'), path.join(WORK, 'tgcloud/endpoints/probe.js'));
  let schema = fs.readFileSync(path.join(HERE, 'schema.js'), 'utf8');
  if (drop) schema = schema.replace(/^(export const [\s\S]*?\));$/gm, "$1.deprecated('phase 0 probe');");
  fs.writeFileSync(path.join(WORK, 'tgcloud/schema.js'), schema);
  if (!fs.existsSync(CLI)) spawnSync('npm', ['install', '--no-audit', '--no-fund', '@tgcloud/cli@0.3.0'], { cwd: WORK, stdio: 'inherit' });
}

const env = { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', TGCLOUD_NO_PAGER: '1', NODE_USE_ENV_PROXY: '1' };
const pause = (s) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000);

function cli(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: WORK, env, encoding: 'utf8', maxBuffer: 64e6 });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}` };
}

function run(input) {
  for (let i = 0; ; i += 1) {
    const r = cli(['run', 'endpoints/probe', JSON.stringify(input), '--ctx', '{"initData":{"user":{"id":1}}}']);
    const wait = /retry after (\d+)/i.exec(r.ok ? '' : r.out);
    if (wait && i < 20) {
      pause(Number(wait[1]) + 1);
      continue;
    }
    if (!r.ok) return { failed: r.out.trim().slice(-600) };
    const line = r.out.split('\n').reverse().find((l) => l.startsWith('< '));
    try {
      return JSON.parse(line.slice(2).replace(/\s+\d+ms\s*$/, ''));
    } catch {
      return { unread: r.out.slice(-2000) };
    }
  }
}
const print = (name, v) => console.log(`\n## ${name}\n${JSON.stringify(v, null, 1)}`);

const [what, ...rest] = process.argv.slice(2);
if (what === 'telegram') {
  setup();
  print('me', run({ op: 'me' }));
  print('chat', run({ op: 'chat', list: rest }));
  print('rate', run({ op: 'rate', list: rest, n: 60 }));
  print('web', run({ op: 'web', list: rest.flatMap((u) => [u, `s/${u}`]) }));
} else if (what === 'sql') {
  setup();
  print('sql', run({ op: 'sql' }));
} else if (what === 'channel' && /^-100\d+$/.test(rest[0] || '')) {
  setup();
  print('channel', run({ op: 'channel', chat: Number(rest[0]) }));
} else if (what === 'bench') {
  setup();
  console.log(cli(['migrate', '--safe', '--local']).out.trim());
  const n = Number(rest[0] || 100000);
  const step = 1000;
  for (let from = 1; from <= n; from += step) {
    const r = run({ op: 'seed', from, to: Math.min(n, from + step - 1) });
    if (r.failed || r.unread) {
      print('seed failed', r);
      break;
    }
    if (from === 1 || from % 10000 === 1) console.log(`seeded ${from + step - 1}: ${JSON.stringify(r)}`);
  }
  print('bench', run({ op: 'bench' }));
  print('scan', run({ op: 'scan' }));
} else if (what === 'clean') {
  setup({ drop: true });
  console.log(cli(['migrate', '--yes', '--local']).out.trim());
} else {
  console.error('usage: run.mjs telegram <username>… | sql | channel <-100…> | bench [entries] | clean');
  process.exit(1);
}
