// Background, phase 0: how many edits of one message Telegram accepts in a row (lib/lab.js).
import { speedRun } from '../lib/lab.js';
import * as mother from '../lib/core/mother.js';

export default async function (input) {
  const ctx = { trace: [] };
  try {
    await speedRun(ctx, input || {});
  } catch (err) {
    console.error('tasks/speed failed:', err);
    await mother.reportError('tasks/speed', err);
  }
  return { trace: ctx.trace };
}
