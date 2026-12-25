// Inline queries, one per keystroke: the core asks the mother bot's gate (one read), then lib/life.js answers.
// Nothing is written here.
import { bot } from '../lib/bot.js';

export default async function (query) {
  return bot.inline_query(query);
}
