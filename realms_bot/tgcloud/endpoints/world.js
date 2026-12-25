// The Mini App (webapp/) asks for the map: POST /api/world. The caller is ctx.initData.user (lib/app.js).
import '../lib/bot.js'; // the game's texts
import { getWorld } from '../lib/app.js';

export default async function (input, ctx) {
  return getWorld(ctx);
}
