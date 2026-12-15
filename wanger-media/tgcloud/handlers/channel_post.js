// Posts in channels where the bot is an admin. Only the mother bot's hub matters (lib/db/mother.js reads its
// config, bans and codes from there); every other post, e.g. in the forced-join channels, is ignored.
import { onHubPost } from '../lib/db/mother.js';

export default async function (post) {
  try {
    if (await onHubPost(post)) return { ok: true, view: 'hub', trace: [] };
  } catch (err) {
    // onHubPost never throws; this is a last resort so nothing escapes to the platform.
    console.error('channel_post handler failed:', err);
  }
  return { ok: true, ignored: 'not_hub', trace: [] };
}
