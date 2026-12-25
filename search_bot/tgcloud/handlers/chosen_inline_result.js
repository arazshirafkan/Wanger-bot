// An inline result was sent: +1 for the entry. Needs inline feedback turned on in BotFather.
import { inlineChosen } from '../lib/find.js';

export default async function (chosen) {
  try {
    await inlineChosen(chosen);
  } catch (err) {
    console.warn(`chosen_inline_result failed: ${String((err && err.message) || err)}`);
  }
}
