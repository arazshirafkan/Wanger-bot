// POST /api/ai_generate { prompt } — Phase 7: a sticker picture from a sentence (Persian or English)
// through the AiProvider (Cloudflare Workers AI once the owner adds its keys and turns on flags.ai).
// Daily quota `ai_gen`, counted only after success. The Studio cuts the subject out and finishes it.
import { runEndpoint } from '../lib/endpoint.js';
import { UserError } from '../lib/core/util.js';

export default function (input, ctx) {
  return runEndpoint('ai_generate', input, ctx, { prompt: 'string' }, async (app, { prompt }) => {
    if (!(await app.ai.ready())) throw new UserError('ai.err.unavailable');
    await app.packs.checkQuota(app.user.tg_id, 'ai_gen');
    const r = await app.ai.generateSticker(prompt);
    await app.packs.countUsage(app.user.tg_id, 'ai_gen');
    app.stats.count('gen.ai');
    return { image: r.b64, format: r.format };
  });
}
