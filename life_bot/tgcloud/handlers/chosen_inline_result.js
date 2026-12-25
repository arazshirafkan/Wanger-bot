// Somebody sent an offer from inline mode: a creature is born (lib/life.js). The core has no such handler.
// Needs inline feedback (BotFather /setinlinefeedback at 100%, or the lab's button); without it, the first press
// of the button completes the birth.
import { chosen } from '../lib/life.js';

export default async function (result) {
  return chosen(result);
}
