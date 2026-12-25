// What the Mini App (webapp/) shows: the planet's tree. Read only. The platform has verified ctx.initData; bans,
// maintenance and forced join are checked here. Nothing about people is sent, except which creatures are the
// caller's own.
import { db, EndpointError } from 'sdk';
import { sql } from 'sdk/db';
import { isRtl, pickLang, t } from './core/i18n.js';
import { checkJoin, isOwner } from './core/join.js';
import * as mother from './core/mother.js';
import { nowSec, userLang } from './core/store.js';
import { num } from './core/text.js';
import { draw, face, span, stageOf } from './body.js';
import { byId } from './creatures.js';
import { speciesById, speciesName } from './species.js';
import './bot.js'; // adds the bot's texts

const n = (v) => Number(v || 0);
const TRUNK = 1200; // creatures with the most descendants: always a connected tree
const TWIGS = 400; // and their living children
const KIDS = 60;
const bare = (s) => s.replace(/<[^>]+>/g, '');

/** Wraps an endpoint: who is asking, may they, in which language. */
export const page = (name, fn, { join = false } = {}) => async (input, ctx) => {
  const user = ctx && ctx.initData && ctx.initData.user;
  if (!user || !user.id) throw new EndpointError('no user', { code: 'NO_USER' });
  try {
    if (!(await mother.peek(user.id, { admin: isOwner(user.id) })).ok) throw new EndpointError('not now', { code: 'GATE' });
    if (join && !(await checkJoin({ trace: [] }, user.id)).ok) throw new EndpointError('join first', { code: 'JOIN' });
    const saved = await userLang(user.id);
    return await fn(input || {}, { id: n(user.id), lang: pickLang(saved.lang, saved.tgLang || user.language_code) });
  } catch (err) {
    if (!(err instanceof EndpointError)) {
      console.error(`endpoints/${name} failed:`, err);
      await mother.reportError(`endpoints/${name}`, err);
    }
    throw err;
  }
};

/** One creature for the canvas: id, parent, hatched, dies, species, descendants, generation, face, mine. */
const node = (r) => [n(r.id), n(r.parent_id), n(r.hatched_at), n(r.dies_at), n(r.species_id), n(r.kin), n(r.gen), face(r.genome), n(r.mine)];
const columns = (userId) => sql`c.id, c.parent_id, c.hatched_at, c.dies_at, c.species_id, c.kin, c.gen, c.genome,
  EXISTS (SELECT 1 FROM life_links l WHERE l.creature_id = c.id AND l.user_id = ${userId} AND l.role = 's') AS mine`;

export async function tree(input, who) {
  const now = nowSec();
  const trunk = await db.all(sql`SELECT ${columns(who.id)} FROM life_creatures c WHERE hatched_at IS NOT NULL AND lab = 0 ORDER BY kin DESC, id DESC LIMIT ${TRUNK}`);
  const have = new Set(trunk.map((r) => n(r.id)));
  const twigs = trunk.length < TRUNK ? [] : await db.all(sql`
    SELECT ${columns(who.id)} FROM life_creatures c WHERE c.packed = 0 AND c.dies_at > ${now} AND c.hatched_at IS NOT NULL AND c.lab = 0
      AND c.parent_id IN (SELECT id FROM life_creatures WHERE hatched_at IS NOT NULL AND lab = 0 ORDER BY kin DESC, id DESC LIMIT ${TRUNK}) LIMIT ${TWIGS}`);
  const text = (k) => bare(t(who.lang, k));
  return {
    now,
    nodes: [...trunk, ...twigs.filter((r) => !have.has(n(r.id)))].map(node),
    lang: who.lang,
    rtl: isRtl(who.lang),
    text: { title: text('btn_app'), hint: text('app_hint'), empty: text('app_empty'), more: text('app_more'), error: text('app_error'), mine: text('app_mine') },
  };
}

const idOf = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);

export async function kids(input, who) {
  const rows = await db.all(sql`SELECT ${columns(who.id)} FROM life_creatures c WHERE c.parent_id = ${idOf(input.id)} AND c.hatched_at IS NOT NULL AND c.lab = 0 AND c.parent_id > 0 ORDER BY kin DESC LIMIT ${KIDS}`);
  return { nodes: rows.map(node) };
}

export async function one(input, who) {
  const cr = await byId(idOf(input.id));
  if (!cr || cr.lab || cr.hatchedAt === null) throw new EndpointError('no such creature', { code: 'NOT_FOUND' });
  const now = nowSec();
  const stage = stageOf(cr, now);
  const s = await speciesById(cr.speciesId);
  const vars = { gen: num(who.lang, cr.gen), age: span(who.lang, Math.min(now, cr.diesAt) - cr.hatchedAt) };
  return {
    body: draw(cr.genome, stage).join('\n'),
    species: s ? speciesName(s) : '',
    lines: [
      stage === 'fossil' ? t(who.lang, 'line_fossil', { ...vars, n: num(who.lang, cr.kids) }) : t(who.lang, 'line_alive', { ...vars, left: span(who.lang, cr.diesAt - now) }),
      t(who.lang, 'ped_kin', { kin: num(who.lang, cr.kin), deep: num(who.lang, Math.max(0, cr.deepest - cr.gen)) }),
    ],
  };
}
