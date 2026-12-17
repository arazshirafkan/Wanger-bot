// handlers/inline_query — `@Wanger_Motionbot …` in any chat (Phase 7; inline mode is switched on in BotFather).
import { runHandler } from '../lib/boundary.js';
import { onInline } from '../lib/bot/growth_ui.js';

export default function (inlineQuery, ctx) {
  return runHandler('inline_query', inlineQuery, ctx, (app) => onInline(app, inlineQuery));
}
