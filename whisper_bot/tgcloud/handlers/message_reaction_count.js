// A post's reaction counts changed in a channel where the bot is an admin. The Anonymous Wall's channel
// keeps them for "🔥 the week's top" (lib/confess.js); elsewhere it only carries the usual side work.
import { onReactionCount } from '../lib/router.js';

export default async function (update) {
  try {
    return await onReactionCount(update);
  } catch (err) {
    console.error('message_reaction_count handler failed:', err);
    return { error: true };
  }
}
