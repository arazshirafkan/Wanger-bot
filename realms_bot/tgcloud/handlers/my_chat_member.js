// The bot's own membership changed. In a private chat that means a user blocked ("kicked") or unblocked the
// bot: the core marks them, so broadcasts skip them, and tells the mother bot.
import { bot } from '../lib/bot.js';

export default async function (update) {
  return bot.my_chat_member(update);
}
