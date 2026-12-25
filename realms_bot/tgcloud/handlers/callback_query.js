// Every inline-button press; each one is answered. The core routes "~…" codes itself and the rest to
// lib/bot.js (callbacks).
import { bot } from '../lib/bot.js';

export default async function (callbackQuery) {
  return bot.callback_query(callbackQuery);
}
