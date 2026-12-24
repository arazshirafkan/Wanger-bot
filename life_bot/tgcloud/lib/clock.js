// Waking up by itself: one background task (tasks/tick.js) that always queues its own next run for the moment
// something is due. The platform runs a task at most once and never retries, so a lost run is noticed by the
// next update, which queues a new one. If tasks don't work at all, updates still do the due work on the side.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { tasks } from 'sdk/tasks';
import { kvSet, nowSec } from './core/store.js';
import { nextDue, processDue, runDue } from './creatures.js';
import { census } from './planet.js';
import { SIDE_BATCH, TICK_BATCH, TICK_MAX_SEC } from './rules.js';

const AT = 'life:tick'; // when the queued run is due; 0 = none queued
const LATE_SEC = 180; // a run this late is taken for lost

/** Queues the next run if none is queued, or if the queued one is lost or later than needed. */
export async function arm() {
  const due = await nextDue();
  if (due === null) return;
  const now = nowSec();
  const at = Math.min(Math.max(due, now + 1), now + TICK_MAX_SEC);
  const claim = await db.run(sql`
    INSERT INTO core_kv (key, value) VALUES (${AT}, ${String(at)})
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
    WHERE CAST(core_kv.value AS INTEGER) > ${at} OR CAST(core_kv.value AS INTEGER) < ${now - LATE_SEC}`);
  if (!claim.rowsAffected) return;
  try {
    await tasks.enqueue('tick', { at }, { delay: at - now });
  } catch (err) {
    console.warn(`tasks.enqueue(tick) failed: ${String((err && (err.description || err.message)) || err)}`);
    await kvSet(AT, 0);
    await kvSet('life:tick_err', String((err && (err.type || err.message)) || err).slice(0, 80));
  }
}

/** One run of the background task. A run that was replaced by an earlier one does nothing. */
export async function tick(ctx, input) {
  const mine = await db.run(sql`UPDATE core_kv SET value = '0' WHERE key = ${AT} AND value = ${String(input && input.at)}`);
  if (!mine.rowsAffected) return { replaced: true };
  await kvSet('life:tick_ran', nowSec());
  try {
    await census(nowSec());
    return { done: await runDue(ctx, TICK_BATCH) };
  } finally {
    await arm();
  }
}

/** After an update has been served: a little due work, and the next run queued. */
export async function onTheSide(ctx) {
  await processDue(ctx, SIDE_BATCH);
  await arm();
}
