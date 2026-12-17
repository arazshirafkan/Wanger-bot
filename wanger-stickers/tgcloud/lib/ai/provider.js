// The AiProvider interface (brief §14 Phase 5: "AI … through free-tier providers behind one
// AiProvider interface"). Every AI feature calls only this.
//
//   suggestEmojis(text)            → string[] (1–3)
//   captionIdeas(lang, mood, n)    → string[]
//   ready()                        → Promise<boolean>: may generate images right now
//   generateSticker(prompt)        → Promise<{ b64, format }> | throws UserError
//
// Suggestions are LOCAL (rule-based, lib/core/suggest.js; no key, no network). Image generation
// (Phase 7) uses Cloudflare Workers AI's free daily allowance once the owner adds two 🔑 secrets
// that only she can create — CF_ACCOUNT_ID and CF_AI_TOKEN (brief §1: free services only; keys never
// in code) — and turns on flags.ai. Persian prompts are translated to English first (m2m100), then
// FLUX.1 [schnell] draws a sticker-style picture; the Studio cuts it out and finishes it. Only the
// user's typed prompt leaves the bot — never their photos.
import { fetch } from 'sdk';
import { suggestEmojis, captionIdeas } from '../core/suggest.js';
import { UserError } from '../core/util.js';
import { system } from '../db/system.js';

const CF = 'https://api.cloudflare.com/client/v4/accounts/';
const IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';
const TRANSLATE_MODEL = '@cf/meta/m2m100-1.2b';
/** Asks for an isolated subject on a plain background, which the Studio's cutout removes cleanly. */
const STYLE = 'cute die-cut sticker illustration, bold outlines, flat vivid colors, single subject, centered, plain white background, no text:';
export const PROMPT_MAX = 200;

/** @param {any} app */
export function createAi(app) {
  const local = {
    name: 'local',
    suggestEmojis: (text) => suggestEmojis(String(text || '').slice(0, 500)),
    captionIdeas: (lang, mood, n = 4) => captionIdeas(lang, mood, n, (app.clock.now() % 97) / 97),
  };

  async function keys() {
    const account = await system.getSecret('CF_ACCOUNT_ID');
    const token = await system.getSecret('CF_AI_TOKEN');
    return account && token ? { account, token } : null;
  }

  async function run(k, model, body) {
    let res;
    try {
      res = await fetch(`${CF}${encodeURIComponent(k.account)}/ai/run/${model}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${k.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new UserError('ai.err.failed');
    }
    if (res.status === 429) throw new UserError('ai.err.busy');
    if (!res.ok) {
      app.log.warn('ai_http', { model, status: res.status });
      throw new UserError('ai.err.failed');
    }
    const j = await res.json();
    return (j && j.result) || {};
  }

  return {
    ...local,
    async ready() {
      return !!app.flag('ai') && !!(await keys());
    },
    async generateSticker(prompt) {
      const k = await keys();
      if (!app.flag('ai') || !k) throw new UserError('ai.err.unavailable');
      const p = String(prompt || '').replace(/\s+/g, ' ').trim().slice(0, PROMPT_MAX);
      if (!p) throw new UserError('ai.err.prompt');
      let text = p;
      if (/[؀-ۿ]/.test(p)) {
        const t = await run(k, TRANSLATE_MODEL, { text: p, source_lang: 'fa', target_lang: 'en' });
        if (t.translated_text) text = String(t.translated_text).slice(0, 400);
      }
      const out = await run(k, IMAGE_MODEL, { prompt: `${STYLE} ${text}` });
      if (!out.image) throw new UserError('ai.err.failed');
      return { b64: String(out.image), format: 'jpeg', prompt: text };
    },
  };
}
