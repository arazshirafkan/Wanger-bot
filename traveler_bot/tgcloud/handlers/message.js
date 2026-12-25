// Every incoming message. The core (lib/core/app.js) decides who may do what, then calls lib/bot.js.
// Returns the trace of the Bot API calls it made, which `npx tgcloud run` prints.
import { onMessage } from '../lib/bot.js';

export default async function (message) {
  return onMessage(message);
}
