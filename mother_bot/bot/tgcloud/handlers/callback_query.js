// A button press: lib/router.js onCallback (every press is answered).
import { onCallback } from '../lib/router.js';

export default async function (query, ctx) {
  try {
    return await onCallback(query, ctx);
  } catch (err) {
    console.error('callback_query handler failed:', err);
    return { error: true };
  }
}
