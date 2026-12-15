// Posts in channels where the bot is an admin. Only the mother bot's hub matters (lib/mother.js reads
// its config, bans and codes from there); every other post, e.g. in the mandatory-join channels, is ignored.
import { onHubPost } from '../lib/mother.js';

export default async function (post) {
  try {
    if (await onHubPost(post)) return { hub: true };
  } catch (err) {
    // onHubPost never throws; this is a last resort so nothing escapes to the platform.
    console.error('channel_post handler failed:', err);
  }
  return { ignored: true };
}
