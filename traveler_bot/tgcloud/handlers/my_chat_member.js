// The bot's own membership changed. In a private chat that means a user blocked ("kicked") or unblocked the
// bot; in a group, that it was added or removed. The core marks them, so broadcasts skip them, and tells the mother bot.
import { onMember } from '../lib/bot.js';

export default async function (update) {
  return onMember(update);
}
