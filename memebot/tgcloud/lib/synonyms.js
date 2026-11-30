/*
 * Phase 7: synonyms, kept by the owner and admins (panel → 🔁). A group like
 * "خنده = لبخند، قهقهه" makes each word find memes indexed with any of the others (both
 * directions; lib/store.js search). Words are normalised like search words (ZWNJ removed); each
 * item must be one word, 2 to SYN_MAX_GROUP per group.
 *
 * callback_data: a:sy list | a:sya add | a:syr:<row id> remove that word from every group.
 * Text input: users.state adm:syn.
 */
import { SYN_LIST, SYN_MAX_GROUP } from './config.js';
import * as admin from './adminstore.js';
import { t } from './i18n.js';
import { normalize } from './normalize.js';
import * as store from './store.js';
import { answer, edit, send } from './tg.js';
import { cut, iso } from './util.js';

export const STATE_SYN = 'adm:syn';
const ZWNJ = String.fromCharCode(0x200c);

/* "a = b، c" → normalised single words, or null when an item has several words. */
export function parseGroup(text) {
  const items = String(text || '').split(/[=,،;؛\n|]+/).map((x) => normalize(x)).filter(Boolean);
  const words = [];
  for (const item of items) {
    if (item.includes(' ')) return null;
    const w = item.split(ZWNJ).join('');
    if (w && !words.includes(w)) words.push(w);
  }
  return words;
}

/* a:sy */
export async function showSynonyms(ctx, messageId = null) {
  const rows = await admin.listSynonyms(SYN_LIST * SYN_MAX_GROUP);
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.word)) groups.set(r.word, { id: r.id, alts: [] });
    groups.get(r.word).alts.push(r.alt);
  }
  const list = [...groups.entries()].slice(0, SYN_LIST);
  const lines = list.map(([w, g]) => `• ${iso(w)} ↔ ${iso(g.alts.join('، '))}`);
  const text = t(ctx.lang, 'syn.title', { list: lines.length ? lines.join('\n') : t(ctx.lang, 'syn.none') });
  const kb = [];
  for (let i = 0; i < list.length && i < 20; i += 2) {
    kb.push(list.slice(i, i + 2).map(([w, g]) => ({ text: `❌ ${cut(w, 20)}`, callback_data: `a:syr:${g.id}` })));
  }
  kb.push([{ text: t(ctx.lang, 'syn.add_btn'), callback_data: 'a:sya' }]);
  kb.push([{ text: t(ctx.lang, 'adm.back'), callback_data: 'a:p' }]);
  if (messageId && (await edit(ctx, 'syn.list', messageId, text, kb))) return;
  await send(ctx, 'syn.list', text, kb);
}

/* Text while adm:syn is pending. */
export async function onInput(ctx, user, msg, nowSec) {
  await store.clearState(user.id);
  const words = parseGroup(msg.text);
  if (!words || words.length < 2 || words.length > SYN_MAX_GROUP) {
    await send(ctx, 'syn.bad', t(ctx.lang, 'syn.bad', { max: SYN_MAX_GROUP }));
  } else {
    const n = await admin.addSynonymGroup(words, nowSec);
    await send(ctx, 'syn.added', t(ctx.lang, 'syn.added', { words: iso(words.join('، ')), n }));
  }
  return showSynonyms(ctx);
}

/* a:syr:<id> */
export async function remove(ctx, id, messageId) {
  const word = await admin.removeSynonymWord(id);
  await answer(ctx, word ? t(ctx.lang, 'syn.removed', { word }) : t(ctx.lang, 'adm.done_already'));
  return showSynonyms(ctx, messageId);
}
