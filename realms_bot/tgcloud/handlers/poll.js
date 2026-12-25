// Only for waking itself (lib/clock.js): the bot stops its own poll, Telegram sends this update, a fresh run starts.
import { bot } from '../lib/bot.js';

export default async function (poll) {
  return bot.poll(poll);
}
