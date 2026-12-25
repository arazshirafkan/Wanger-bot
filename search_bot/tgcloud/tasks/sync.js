// Sends the rest of the directory's changes to the copies when one update wasn't enough (lib/sync.js).
import { keepUp } from '../lib/sync.js';

export default async function () {
  await keepUp({ userId: 0, chatId: 0, trace: [] });
}
