/* Phase 8: the meme maker Mini App — see lib/maker.js. POST /api/makerSave */
import { makerSave } from '../lib/maker.js';

export default async function (input, ctx) {
  return makerSave(input || {}, ctx);
}
