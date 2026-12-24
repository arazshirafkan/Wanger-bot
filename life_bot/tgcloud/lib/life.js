// What people do with creatures: the inline offers, the birth of a sent message, and the buttons under it.
import { t, pickLang } from './core/i18n.js';
import { isOwner } from './core/join.js';
import * as mother from './core/mother.js';
import { kvSet, nowSec } from './core/store.js';
import { describeError } from './core/tg.js';
import { bear, isSender, makeOffer, readChildQuery, readOffer, secret } from './birth.js';
import { BODIES, pre, span } from './body.js';
import { byId, byImid, childrenOf, edit, link, planProbes, redraw, touch } from './creatures.js';
import { onTheSide } from './clock.js';
import { KINDS, MAX_CELLS, MAX_CHILDREN } from './rules.js';

// ---------- inline queries: read only, one per keystroke ----------

const EGG = [
  '.---.',
  '| ? |',
  "'---'",
];

/** The message as it is sent. Its button carries the offer, so the first press can complete the birth. */
function offerResult(lang, offer, title, description) {
  return {
    type: 'article',
    id: offer,
    title,
    description,
    input_message_content: { message_text: `${pre(EGG)}\n${t(lang, 'coming')}`, parse_mode: 'HTML' },
    reply_markup: { inline_keyboard: [[{ text: t(lang, 'btn_touch'), callback_data: offer }]] },
  };
}

const bare = (s) => s.replace(/\u200F/g, ''); // titles are plain one-line labels

export async function inline(c, q) {
  const key = await secret();
  const query = String(q.query || '').trim();
  const results = [];
  let note = 'inline_open';
  const parent = readChildQuery(key, query);
  if (parent !== null) {
    const cr = await byId(parent);
    if (cr && cr.diesAt > nowSec() && cr.kids < MAX_CHILDREN) {
      const offer = makeOffer(key, c.userId, { parent, kind: 0, seq: cr.kids + 1 });
      results.push(offerResult(c.lang, offer, bare(c.t('inline_child')), bare(c.t('inline_tap'))));
    } else {
      note = 'inline_none';
    }
  } else if (key && c.isOwner && (query === '' || query === 'cell')) {
    const cells = await childrenOf(0);
    for (let kind = 1; kind < KINDS.length && cells < MAX_CELLS; kind += 1) {
      const offer = makeOffer(key, c.userId, { parent: 0, kind, seq: cells + 1 });
      results.push(offerResult(c.lang, offer, `${kind}) ${bare(c.t(`kind_${kind}`))}`, bare(c.t('inline_tap'))));
    }
  }
  await c.call('answerInlineQuery', {
    inline_query_id: q.id,
    results,
    cache_time: 0,
    is_personal: true,
    ...(results.length ? {} : { button: { text: bare(c.t(note)), start_parameter: 'inline' } }),
  }, 'inline');
}

// ---------- birth ----------

/** After bear(): the new creature gets its sender, its probes, and its real body. */
async function settle(ctx, cr, senderId) {
  if (senderId) await link(cr.id, senderId, 's');
  if (cr.kind > 0) await planProbes(cr.id, cr.bornAt);
  return redraw(ctx, cr.id, { force: true, view: 'birth' });
}

const unborn = (ctx, imid, lang) => edit(ctx, imid, `${pre(BODIES.fossil)}\n${t(lang, 'unborn')}`, [[{ text: t(lang, 'btn_fossil'), callback_data: 'x' }]], 'unborn');

/** handlers/chosen_inline_result: somebody sent one of the offers. */
export async function chosen(res) {
  const ctx = { trace: [] };
  const done = (outcome) => ({ outcome, trace: ctx.trace });
  try {
    const from = res && res.from;
    if (!from || !res.inline_message_id) return done('no_message_id');
    const key = await secret();
    const o = readOffer(key, res.result_id);
    if (!o || !isSender(key, o, from.id)) return done('not_ours');
    if (!(await mother.peek(from.id, { admin: isOwner(from.id) })).ok) return done('gate');
    const now = nowSec();
    const imid = res.inline_message_id;
    const lang = pickLang(null, from.language_code);
    const born = await bear(o, { imid, via: 'chosen', lang, now });
    const cr = await byImid(imid);
    if (born) await settle(ctx, cr, from.id);
    else if (cr) await link(cr.id, from.id, 's'); // the button was faster; now we know who sent it
    else await unborn(ctx, imid, lang);
    await kvSet('life:chosen_at', now);
    await onTheSide(ctx);
    return done(born ? 'born' : cr ? 'already' : 'unborn');
  } catch (err) {
    console.error('handlers/chosen_inline_result failed:', err);
    await mother.reportError('handlers/chosen_inline_result', err);
    return { ...done('error'), error: describeError(err) };
  }
}

// ---------- the buttons under a creature (the core's otherCallback: no gate, no forced join) ----------

/** Why this person may not play now, or null. The core doesn't ask the mother bot for these buttons. */
async function barred(c) {
  const gate = await mother.peek(c.userId, { admin: c.isOwner });
  if (gate.ok) return null;
  if (gate.reason === 'ban') return c.t('gate_ban');
  const cfg = await mother.config();
  return cfg && cfg.msg ? gate.text : c.t('gate_closed');
}

async function press(c, q) {
  const imid = q.inline_message_id;
  const data = String(q.data || '');
  const no = await barred(c);
  if (no) return c.answer(no, true);
  if (data === 'x') return c.answer(c.t('unborn'), true);
  const now = nowSec();
  let cr = imid ? await byImid(imid) : null;
  let born = false;
  if (!cr) {
    const key = await secret();
    const o = imid ? readOffer(key, data) : null;
    if (!o) return c.answer(c.t('copy'), true); // a forwarded copy, or a made-up button
    born = await bear(o, { imid, via: 'button', lang: c.lang, now });
    cr = await byImid(imid);
    if (!cr) {
      // Nothing was born: a copy of a message that lives elsewhere, or the parent is dead or has all its children.
      const parent = o.parent ? await byId(o.parent) : null;
      const barren = o.parent && (!parent || parent.diesAt <= now || parent.kids >= MAX_CHILDREN);
      if (!barren) return c.answer(c.t('copy'), true);
      await c.answer(c.t('unborn'), true);
      return unborn(c, imid, c.lang);
    }
    if (born) {
      if (isSender(key, o, c.userId)) await link(cr.id, c.userId, 's');
      if (cr.kind > 0) await planProbes(cr.id, cr.bornAt);
    }
  }
  if (cr.diesAt <= now) {
    await c.answer(c.t('dead'));
    return redraw(c, cr.id, { force: cr.gone });
  }
  const before = cr.diesAt;
  const r = await touch(cr.id, c.userId, now);
  if (r === 'ok') {
    const more = (await byId(cr.id)).diesAt - before;
    await c.answer(more > 0 ? c.t('touched', { more: span(c.lang, more) }) : c.t('touched_full'));
  } else {
    await c.answer(c.t(r === 'again' ? 'touched_again' : 'dead'));
  }
  return redraw(c, cr.id, { force: born || cr.gone });
}

export async function button(c, q) {
  // Errors stay here: the core would write to this person's private chat, which most of them never opened.
  try {
    await press(c, q);
    await onTheSide(c);
  } catch (err) {
    console.error('creature button failed:', err);
    await mother.reportError('creature button', err);
    if (!c.answered) await c.answer(c.t('error'), true);
  }
}

