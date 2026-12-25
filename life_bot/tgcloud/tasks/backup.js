// Background: one file of the planet's history to the owner (lib/owner.js), started from the planet panel.
import { exportPart } from '../lib/owner.js';
import * as mother from '../lib/core/mother.js';

export default async function (input) {
  try {
    return await exportPart(input || {});
  } catch (err) {
    console.error('tasks/backup failed:', err);
    await mother.reportError('tasks/backup', err);
    return { error: true };
  }
}
