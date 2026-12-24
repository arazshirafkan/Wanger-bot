// What people do with creatures: the inline offers, the birth of a sent message, and the buttons under it.
import { t, pickLang } from './core/i18n.js';
import { isOwner } from './core/join.js';
import * as mother from './core/mother.js';
import { kvSet, nowSec } from './core/store.js';
import { describeError } from './core/tg.js';
import { bear, bornToday, giveDayBack, hasCell, isSender, makeOffer, offspring, readOffer, sentFrom, tagOf, takeDay } from './birth.js';
import { draw, face, pre, span } from './body.js';
import { byId, byImid, edit, linkSender, planProbes, redraw, touch } from './creatures.js';
import { onTheSide } from './clock.js';
import { changed, FIRST } from './genome.js';
import { planet, readRef } from './planet.js';
import { DAY, LAB_KINDS, PER_DAY, PER_PARENT } from './rules.js';
import { mac } from './sign.js';
import { onHatch } from './species.js';

const bare = (s) => s.replace(/\u200F/g, ''); // titles are plain one-line labels

// ---------- inline queries: read only, one per keystroke ----------

/** What the "first cell" button types: works only for the person it was given to. */
export const cellQuery = (secret, userId) => `c-${mac(secret, `c|${Number(userId)}`, 12)}`;

/** The message as it is sent: an egg. Its button carries the offer, so the first press can complete the birth. */
function egg(lang, offer, genome, title, description) {
  return {
    type: 'article',
    id: offer,
    title,
    description,
    input_message_content: { message_text: `${pre(draw(genome, 'egg'))}\n${t(lang, 'coming')}`, parse_mode: 'HTML' },
    reply_markup: { inline_keyboard: [[{ text: t(lang, 'btn_touch'), callback_data: offer }]] },
  };
}

/** What is new about a child, in words. */
function news(lang, from, child) {
  const genes = changed(from, child.genome).map((g) => bare(t(lang, `gene_${g}`)));
  if (!genes.length) return bare(t(lang, 'inline_same'));
  return `${child.big ? '🌟' : '🧬'} ${genes.join(' · ')}`;
}

/** The eggs this person may send for this query, or the reason there are none (a text key). */
async function offers(c, query) {
  const p = await planet();
  const now = nowSec();
  if (!p.secret || !query) return { note: 'inline_open' };
  if (c.isOwner && query === 'cell') {
    const tag = tagOf(p.secret, c.userId, 0);
    const seq = (await sentFrom(0, tag)) + 1;
    const [child] = offspring(p, null, tag, seq);
    return { eggs: LAB_KINDS.map((kind) => egg(c.lang, makeOffer(p.secret, c.userId, { parent: 0, slot: kind, seq }), child.genome, `${kind}) ${bare(c.t(`kind_${kind}`))}`, bare(c.t('inline_tap')))) };
  }
  if (query === cellQuery(p.secret, c.userId)) {
    if (!p.open) return { note: 'inline_closed' };
    const tag = tagOf(p.secret, c.userId, 0);
    if (await hasCell(c.userId, tag)) return { note: 'inline_had' };
    const seq = Math.floor(now / DAY); // a second try, after an egg nobody opened, is on another day
    const [child] = offspring(p, null, tag, seq);
    if (!child) return { note: 'inline_none' };
    return { eggs: [egg(c.lang, makeOffer(p.secret, c.userId, { parent: 0, slot: 0, seq }), child.genome, face(child.genome), `${bare(c.t('inline_cell'))} · ${news(c.lang, FIRST, child)}`)] };
  }
  const id = readRef(p.secret, query);
  const cr = id === null ? null : await byId(id);
  if (!cr) return { note: 'inline_open' };
  if (cr.hatchedAt === null || cr.diesAt <= now || cr.kids >= cr.brood) return { note: 'inline_none' };
  if (!p.open && !cr.lab) return { note: 'inline_closed' };
  const tag = tagOf(p.secret, c.userId, cr.id);
  const [sent, today] = await Promise.all([sentFrom(cr.id, tag), bornToday(c.userId, now)]);
  if (sent >= PER_PARENT || today >= PER_DAY) return { note: 'inline_limit' };
  const seq = sent + 1;
  return { eggs: offspring(p, cr, tag, seq).map((child, slot) => egg(c.lang, makeOffer(p.secret, c.userId, { parent: cr.id, slot, seq }), child.genome, face(child.genome), news(c.lang, cr.genome, child))) };
}

export async function inline(c, q) {
  const { eggs = [], note } = await offers(c, String(q.query || '').trim());
  await c.call('answerInlineQuery', {
    inline_query_id: q.id,
    results: eggs,
    cache_time: 0,
    is_personal: true,
    ...(eggs.length ? {} : { button: { text: bare(c.t(note || 'inline_none')), start_parameter: 'what' } }),
  }, 'inline');
}

// ---------- birth ----------

const unborn = (ctx, imid, lang, genome = FIRST) => edit(ctx, imid, `${pre(draw(genome, 'egg'))}\n${t(lang, 'unborn')}`, [[{ text: t(lang, 'btn_fossil'), callback_data: 'x' }]], 'unborn');

/** Records a birth if the planet allows it; true if this call made it. */
async function birth(p, o, { imid, via, lang, now }) {
  const parent = o.parent ? await byId(o.parent) : null;
  if (!p.open && !o.lab && !(parent && parent.lab)) return false;
  return bear(p, o, parent, { imid, via, lang, now });
}

/** handlers/chosen_inline_result: somebody sent one of the offers. */
export async function chosen(res) {
  const ctx = { trace: [] };
  const done = (outcome) => ({ outcome, trace: ctx.trace });
  try {
    const from = res && res.from;
    if (!from || !res.inline_message_id) return done('no_message_id');
    const p = await planet();
    const o = readOffer(p.secret, res.result_id);
    if (!o || !isSender(p.secret, o, from.id)) return done('not_ours');
    const now = nowSec();
    const imid = res.inline_message_id;
    const lang = pickLang(null, from.language_code);
    if (!(await mother.peek(from.id, { admin: isOwner(from.id) })).ok) {
      await unborn(ctx, imid, lang);
      return done('gate');
    }
    let cr = await byImid(imid);
    let born = false;
    if (!cr) {
      const counted = o.lab ? true : await takeDay(from.id, now);
      // A first cell also needs the person's own record: the egg check alone forgets after packing.
      const again = !o.parent && !o.lab && (await hasCell(from.id, o.tag));
      born = counted && !again && (await birth(p, o, { imid, via: 'chosen', lang, now }));
      if (counted && !born && !o.lab) await giveDayBack(from.id, now);
      cr = await byImid(imid);
    }
    if (cr) {
      const first = await linkSender(cr.id, from.id);
      if (!born && first && !o.lab) await takeDay(from.id, now); // the button was faster; now we know who sent it
      if (born && o.lab) await planProbes(cr.id, cr.bornAt);
      if (born) await redraw(ctx, cr.id, { force: true, view: 'birth' });
    } else {
      await unborn(ctx, imid, lang);
    }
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

/** A fossil's button: opens its pedigree in the bot. */
async function openPedigree(c, p, ref) {
  if (!p.me || readRef(p.secret, ref) === null) return c.answer(c.t('dead'), true);
  c.answered = true;
  return c.call('answerCallbackQuery', { callback_query_id: c.callbackId, url: `https://t.me/${p.me}?start=${ref}` }, 'pedigree');
}

async function press(c, q) {
  const imid = q.inline_message_id;
  const data = String(q.data || '');
  const no = await barred(c);
  if (no) return c.answer(no, true);
  if (data === 'x') return c.answer(c.t('unborn'), true);
  const p = await planet();
  if (data.startsWith('f:')) return openPedigree(c, p, data.slice(2)); // works for copies and packed fossils too
  const now = nowSec();
  let cr = imid ? await byImid(imid) : null;
  let born = false;
  if (!cr) {
    const o = imid ? readOffer(p.secret, data) : null;
    if (!o) return c.answer(c.t('copy'), true); // a forwarded copy, or a made-up button
    const mine = isSender(p.secret, o, c.userId);
    if (!(mine && !o.parent && !o.lab && (await hasCell(c.userId, o.tag)))) born = await birth(p, o, { imid, via: 'button', lang: c.lang, now });
    cr = await byImid(imid);
    if (!cr) {
      // Nothing was born: a copy of an egg that lives elsewhere, or the parent can't have this child any more.
      const parent = o.parent ? await byId(o.parent) : null;
      if (!p.open && !o.lab && !(parent && parent.lab)) return c.answer(c.t('closed'), true);
      const barren = o.parent && (!parent || parent.diesAt <= now || parent.kids >= parent.brood);
      if (!barren) return c.answer(c.t('copy'), true);
      await c.answer(c.t('unborn'), true);
      return unborn(c, imid, c.lang);
    }
    if (born) {
      if (mine && (await linkSender(cr.id, c.userId)) && !o.lab) await takeDay(c.userId, now);
      if (o.lab) await planProbes(cr.id, cr.bornAt);
    }
  }
  if (cr.diesAt <= now) {
    await c.answer(c.t(cr.hatchedAt === null ? 'unborn' : 'dead'));
    return redraw(c, cr.id, { force: cr.gone });
  }
  if (cr.hatchedAt === null && cr.bkey.startsWith(`${tagOf(p.secret, c.userId, cr.parentId)}:`)) {
    await c.answer(c.t('own_egg'), true);
    return redraw(c, cr.id, { force: born || cr.gone });
  }
  const r = await touch(cr, c.userId, now);
  if (r.result === 'hatched') {
    await c.answer(c.t('hatched'));
    await onHatch(c, cr, c.userId, now);
  } else if (r.result === 'ok') {
    const more = (await byId(cr.id)).diesAt - cr.diesAt;
    await c.answer(more > 0 ? c.t(r.asleep ? 'touched_asleep' : 'touched', { more: span(c.lang, more) }) : c.t('touched_full'));
  } else {
    await c.answer(c.t(r.result === 'again' ? 'touched_again' : 'dead'));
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
