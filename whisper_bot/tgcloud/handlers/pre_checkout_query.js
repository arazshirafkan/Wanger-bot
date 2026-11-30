// Telegram asks whether to take a ⭐ payment (lib/stars.js): the bot must answer within 10 seconds.
import { onPreCheckout } from '../lib/router.js';

export default async function (query) {
  try {
    return await onPreCheckout(query);
  } catch (err) {
    console.error('pre_checkout_query handler failed:', err);
    return { error: true };
  }
}
