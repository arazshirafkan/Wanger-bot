/*
 * Phase 8: the bot's own membership changed — added to or removed from a group (lib/groups.js), or a
 * user blocked / unblocked it in private. Returns the trace of Bot API calls.
 */
import { onMyChatMember } from '../lib/groups.js';

export default async function (update) {
  try {
    return await onMyChatMember(update);
  } catch (err) {
    console.error('my_chat_member handler failed:', err);
    return { error: String((err && err.message) || err) };
  }
}
