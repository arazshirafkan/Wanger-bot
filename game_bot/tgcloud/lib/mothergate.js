/*
 * The mother bot's gate (lib/mother.js) as this bot shows it, for the bot's chat and inline mode: null when
 * the user may go on, else the notice as plain text in their language (or the team's own words, when it
 * wrote some). The owner always passes. `inline`: mother.peek, ban and maintenance only and nothing written
 * (an inline query comes with every keystroke, so slow mode would stop the typing). The Mini App's endpoints
 * are not gated: the app has no screen for it, and slow mode would stop its polling.
 */
import { OWNER_ID } from './config.js';
import { t } from './i18n/index.js';
import * as mother from './mother.js';

export async function motherNotice(userId, lang, { inline = false } = {}) {
  const admin = userId === OWNER_ID;
  const g = inline ? await mother.peek(userId, { admin }) : await mother.gate(userId, { admin });
  if (g.ok) return null;
  if (g.reason === 'ban') return t(lang, 'mother_ban');
  const cfg = await mother.config();
  if (cfg && cfg.msg) return g.text;
  if (g.reason === 'slow') return t(lang, 'mother_slow', { n: Math.max(5, Number(cfg && cfg.slow) || 30) });
  return t(lang, 'mother_closed');
}

/* Counts a served update for the mother bot (ctx.motherServed = { id, isNew }; not when it failed). */
export async function motherTrack(ctx) {
  if (ctx.motherServed && !ctx.error) await mother.track(ctx.motherServed.id, ctx.motherServed.isNew);
}
