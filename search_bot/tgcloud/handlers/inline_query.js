// @bot words, in any chat: reads only, no writes (a query comes with every key press).
import { bot } from '../lib/bot.js';

export default async function (query) {
  return bot.inline_query(query);
}
