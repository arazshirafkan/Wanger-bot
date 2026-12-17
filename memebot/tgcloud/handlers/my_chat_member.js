/*
 * Phase 8: the bot's own membership changed — added to or removed from a group (lib/groups.js), or a
 * user blocked / unblocked it in private. Returns the trace of Bot API calls.
 */
import { onMyChatMember } from '../lib/groups.js';
import { reportError } from '../lib/mother.js';

export default async function (update) {
  try {
    return await onMyChatMember(update);
  } catch (err) {
    console.error('my_chat_member handler failed:', err);
    await reportError('handlers/my_chat_member', err);
    return { error: String((err && err.message) || err) };
  }
}
