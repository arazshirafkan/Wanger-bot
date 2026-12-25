// The quality bar: 100 fixed Persian searches on a made-up directory; at least 85 must have a right answer in the
// first three. It measures the engine's own choices, not real channels. Run: npm test
import { createHarness } from './core/harness.mjs';
import { DIRECTORY, QUERIES } from './directory.mjs';

const h = await createHarness(new URL('..', import.meta.url));
const entries = await import('../tgcloud/lib/entries.js');
const { search } = await import('../tgcloud/lib/engine.js');
const keyOf = new Map();
for (const [i, d] of DIRECTORY.entries()) {
  const e = await entries.insertEntry({ ...d, chatId: -1002000000000 - i, username: `made_up_${i}`, kind: 1, members: 100 + ((i * 7919) % 50000) });
  await entries.update(e.id, { status: 'live' });
  keyOf.set(e.id, d.key);
}
const missed = [];
for (const { q, right } of QUERIES) {
  const top = (await search(q)).rows.slice(0, 3).map((x) => keyOf.get(x.id));
  if (!top.some((k) => right.includes(k))) missed.push(`${q} → ${top.join(', ') || '(nothing)'} (right: ${right.join(' ')})`);
}
await h.close();
const good = QUERIES.length - missed.length;
console.log(`${good}/${QUERIES.length} searches have a right answer in the first three, among ${DIRECTORY.length} entries${missed.length ? `\n  ${missed.join('\n  ')}` : ''}`);
if (QUERIES.length !== 100 || good < 85) process.exit(1);
