// Posts in channels where the bot is an admin. The mother bot's hub comes first (lib/core/mother.js reads its
// config, bans and codes from there); other posts go to lib/bot.js (channelPost) if it has one.
import { bot } from '../lib/bot.js';

export default async function (post) {
  return bot.channel_post(post);
}
