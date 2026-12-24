// Background: redraws the messages that are due (ageing, death, phase 0's timed edits) and queues its next run.
import { tick } from '../lib/clock.js';
import * as mother from '../lib/core/mother.js';

export default async function (input) {
  const ctx = { trace: [] };
  try {
    return { ...(await tick(ctx, input)), trace: ctx.trace };
  } catch (err) {
    console.error('tasks/tick failed:', err);
    await mother.reportError('tasks/tick', err);
    return { error: true, trace: ctx.trace };
  }
}
