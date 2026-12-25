// node run.mjs [seasons, default 150]: compares the rule sets over many seasons and prints a Markdown table.
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { GAME, SPEC } from './config.mjs';
import { playSeason } from './season.mjs';

const mean = (l) => (l.length ? l.reduce((s, x) => s + x, 0) / l.length : 0);

export function study(cfg, seasons, opts = {}) {
  const out = { top10: [], win: [], medScore: [], bigScore: [], ratio: [], rho: [], w: [[], [], [], []], moved: [[], [], [], []], top: [], alive: [], leaders: [], owned: [], walls: [], coins: [], betrayals: [], lateTop: [], best: [], jumpUp: [], led: [], winSmall: [] };
  for (let s = 1; s <= seasons; s += 1) {
    const { table, daily } = playSeason(cfg, s, opts);
    const n = table.length;
    const small = table.filter((r) => r.size <= 15);
    const big = table.filter((r) => r.size >= 150);
    const q = Math.ceil(n / 4);
    out.top10.push(small.some((r) => r.rank <= q) ? 1 : 0);
    out.jumpUp.push(small.filter((r) => r.rank <= n / 2).length / (small.length || 1));
    const led = small.filter((r) => r.listen >= 0.7);
    if (led.length) out.led.push(led.filter((r) => r.rank <= n / 2).length / led.length);
    out.winSmall.push(table[0].size <= 15 ? 1 : 0);
    out.win.push(table[0].size);
    out.best.push(small.length ? Math.min(...small.map((r) => r.rank)) : n);
    out.medScore.push(mean(small.map((r) => r.score)));
    out.bigScore.push(mean(big.map((r) => r.score)));
    const bySize = [...table].sort((a, b) => a.size - b.size);
    const d2 = bySize.reduce((t, r, i) => t + (r.rank - (n - i)) ** 2, 0);
    out.rho.push(1 - (6 * d2) / (n * (n * n - 1)));
    for (let w = 0; w < 4; w += 1) {
      const days = daily.slice(w * 7, w * 7 + 7);
      out.w[w].push(mean(days.map((d) => d.wars)));
      out.moved[w].push(mean(days.map((d) => d.movedCountries)) / n);
    }
    const end = daily[daily.length - 1];
    out.top.push(end.top);
    out.alive.push(end.alive);
    out.owned.push(end.owned);
    out.walls.push(end.walls);
    out.coins.push(end.coins);
    out.betrayals.push(daily.reduce((t, d) => t + d.betrayals, 0));
    let ch = 0;
    for (let i = 8; i < daily.length; i += 1) if (daily[i].leader !== daily[i - 1].leader) ch += 1;
    out.leaders.push(ch);
    const late = table.filter((r) => r.join > 0);
    if (late.length) out.lateTop.push(late.filter((r) => r.rank <= n / 2).length / late.length);
  }
  const p = (x) => `${(100 * x).toFixed(0)}%`;
  const f = (x) => x.toFixed(1);
  return {
    'small group (≤15) in the top quarter': p(mean(out.top10)),
    'small groups in the top half': p(mean(out.jumpUp)),
    '… of them, where 70 % follow the commander': p(mean(out.led)),
    'best rank of a small group (mean)': f(mean(out.best)),
    'score, small / big (≥150)': `${f(mean(out.medScore))} / ${f(mean(out.bigScore))}`,
    'size-score rank correlation': mean(out.rho).toFixed(2),
    'winner has ≤15 / ≤50 / ≤150 citizens': `${p(mean(out.winSmall))} / ${p(mean(out.win.map((x) => (x <= 50 ? 1 : 0))))} / ${p(mean(out.win.map((x) => (x <= 150 ? 1 : 0))))}`,
    'cells taken from others a night, weeks 1-4': out.w.map((l) => f(mean(l))).join(' / '),
    'countries whose land changed a night, weeks 1-4': out.moved.map((l) => p(mean(l))).join(' / '),
    'leader changes after day 8': f(mean(out.leaders)),
    'leader\'s share of the land at the end': p(mean(out.top)),
    'countries with more than the capital at the end': f(mean(out.alive)),
    'land owned at the end': p(mean(out.owned)),
    'wall levels at the end': f(mean(out.walls)),
    'richest treasury at the end': f(mean(out.coins)),
    'betrayals a season': f(mean(out.betrayals)),
    'late joiners in the top half': p(mean(out.lateTop)),
  };
}

export function print(columns) {
  const names = Object.keys(columns);
  console.log(`| | ${names.join(' | ')} |\n|---|${names.map(() => '---').join('|')}|`);
  for (const k of Object.keys(columns[names[0]])) console.log(`| ${k} | ${names.map((n) => columns[n][k]).join(' | ')} |`);
}

/** Studies every column in its own thread, at the same time: { name: [cfg, options] }. */
export async function studyAll(columns, seasons) {
  const names = Object.keys(columns);
  const done = await Promise.all(names.map((name) => new Promise((ok, bad) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { cfg: columns[name][0], opts: columns[name][1], seasons } });
    w.once('message', ok);
    w.once('error', bad);
  })));
  return Object.fromEntries(names.map((name, i) => [name, done[i]]));
}

if (!isMainThread) {
  parentPort.postMessage(study(workerData.cfg, workerData.seasons, workerData.opts));
} else if (process.argv[1].endsWith('run.mjs')) {
  const n = Number(process.argv[2]) || 150;
  print(await studyAll({
    'first numbers': [SPEC, {}],
    'first, equal turnout': [SPEC, { turnout: 'equal' }],
    corrected: [GAME, {}],
    'corrected, equal turnout': [GAME, { turnout: 'equal' }],
    'corrected, nobody gangs up': [GAME, { gang: false }],
    'corrected, sizes 5-50': [GAME, { sizes: [5, 50] }],
    'corrected, 12 countries': [GAME, { countries: 12, late: 3 }],
  }, n));
}
