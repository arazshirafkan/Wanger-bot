// A tiny scenario runner: every scenario's result, unexpected console.error included, and the exit code.
export const errors = [];
console.error = (...args) => errors.push(args.map((a) => (a && a.stack) || String(a)).join(' '));
console.warn = () => {};
const results = [];
export async function scenario(name, fn, { noisy = false } = {}) {
  const before = errors.length;
  try {
    await fn();
    if (errors.length > before && !noisy) throw new Error(`unexpected console.error: ${errors.slice(before).join(' | ')}`);
    results.push({ name });
  } catch (err) {
    results.push({ name, err });
  }
}
export function finish() {
  let failed = 0;
  for (const r of results) {
    if (r.err) failed += 1;
    console.log(`${r.err ? '✗' : '✓'} ${r.name}${r.err ? `\n    ${String(r.err.stack || r.err).split('\n').slice(0, 8).join('\n    ')}` : ''}`);
  }
  console.log(`\n${results.length - failed}/${results.length} scenarios passed`);
  process.exit(failed ? 1 : 0);
}
