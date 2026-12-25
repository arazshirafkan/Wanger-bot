// The background round of lib/health.js; it queues the next one itself.
import { round } from '../lib/health.js';

export default async function () {
  return round();
}
