/* Phase 8: the meme maker Mini App — see lib/maker.js. POST /api/makerIdeas */
import { makerIdeas } from '../lib/maker.js';

export default async function (input, ctx) {
  return makerIdeas(input || {}, ctx);
}
