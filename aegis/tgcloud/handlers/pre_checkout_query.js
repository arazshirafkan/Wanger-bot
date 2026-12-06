/* Someone is about to pay Aegis in Stars (support): Telegram waits for the answer. See lib/ui/admin.js stars. */
import { onPreCheckout } from '../lib/router.js';

export default async function (query, ctx) {
  return onPreCheckout(query, ctx);
}
