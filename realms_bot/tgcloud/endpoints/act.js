// The Mini App (webapp/) makes a move or gives an order: POST /api/act { kind, day, cell } (lib/app.js).
import '../lib/bot.js'; // the game's texts
import { act } from '../lib/app.js';

export default async function (input, ctx) {
  return act(input, ctx);
}
