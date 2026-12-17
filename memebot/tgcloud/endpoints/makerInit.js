/* Phase 8: the meme maker Mini App — see lib/maker.js. POST /api/makerInit */
import { makerInit } from '../lib/maker.js';

export default async function (input, ctx) {
  return makerInit(input || {}, ctx);
}
