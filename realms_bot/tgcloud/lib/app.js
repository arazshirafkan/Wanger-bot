// The Mini App's server side: what a citizen may see and do. The person comes from the platform's verified
// init data and the country from their citizenship, never from the browser; Telegram is asked (once a day)
// whether they are still in the group. The rest of the world is sent as names, emblems and borders only:
// others' walls, coins, orders and moves stay on the server.
import { db, EndpointError } from 'sdk';
import { sql } from 'sdk/db';
import { OWNERS } from './config.js';
import { plainContext } from './context.js';
import * as K from './countries.js';
import { isRtl, pickLang } from './core/i18n.js';
import * as mother from './core/mother.js';
import { nowSec, userLang } from './core/store.js';
import { resolveWorld, pulse } from './clock.js';
import { choices, movedToday, myMove, setMove } from './moves.js';
import { cellCounts, standing } from './night.js';
import { orderWall } from './politics.js';
import { dayOf, endOf, GAME, MAX_TARGETS } from './rules.js';
import * as V from './views.js';
import { moveText } from './war.js';
import { countriesOf, loadWorld, queueLength, unpackState } from './worlds.js';

const n = (v) => Number(v || 0);
const plain = (s) => s.replace(/<[^>]+>|\u200F/g, '');
const own = (o) => o.map((v) => String.fromCharCode(49 + v)).join('');

async function enter(ctx) {
  const user = ctx && ctx.initData && ctx.initData.user;
  if (!user || !user.id) throw new EndpointError('no user', { code: 'NO_USER' });
  const c = plainContext(user.id, user);
  const l = await userLang(user.id);
  c.lang = pickLang(l.lang, user.language_code || l.tgLang);
  const gate = await mother.peek(user.id, { admin: OWNERS.includes(Number(user.id)) });
  if (!gate.ok) throw new EndpointError(plain(c.t(gate.reason === 'ban' ? 'gate_ban' : 'gate_closed')), { code: 'CLOSED' });
  const z = await K.citizen(user.id);
  const k = z && (await K.byId(z.country_id));
  if (!k) throw new EndpointError(plain(c.t('menu_none')), { code: 'NO_COUNTRY' });
  const now = nowSec();
  if (n(z.checked_at) < now - 86400) {
    if ((await K.inGroup(c, k.chat_id, user.id)) === 'no') throw new EndpointError(plain(c.t('not_member')), { code: 'NOT_MEMBER' });
    await db.run(sql`UPDATE r_citizens SET checked_at = ${now} WHERE user_id = ${user.id}`);
  }
  if (k.world_id && (await resolveWorld(k.world_id)) !== 'done') throw new EndpointError(plain(c.t('expired')), { code: 'BUSY' });
  c.country = await K.byId(k.id);
  const world = c.country.status === 'live' && c.country.slot !== null ? await loadWorld(c.country.world_id) : null;
  if (!world) throw new EndpointError(plain(c.t(c.country.status === 'blocked' ? 'blocked' : c.country.status === 'queue' ? (c.country.world_id ? 'queue_joined' : 'queue') : 'founding', { country: V.plainTitle(c.country), n: c.num(await queueLength()) })), { code: 'NO_WORLD' });
  if (world.status === 'frozen') throw new EndpointError(plain(c.t('frozen')), { code: 'FROZEN' });
  return { c, world };
}

const mayCommand = async (c) => !!(await db.get(sql`SELECT 1 AS x FROM r_commanders WHERE country_id = ${c.country.id} AND user_id = ${c.userId}`));

/** Everything the page draws. */
async function picture(c, world, full) {
  const { slot } = c.country;
  const [all, can, mine, boss, moved] = await Promise.all([countriesOf(world.id), choices(world, slot), myMove(c.userId, world.day), mayCommand(c), movedToday(c.country.id, world.day)]);
  const counts = cellCounts(world.state);
  const me = world.state.countries[slot];
  const out = {
    day: world.day,
    dayNo: world.state.day + 1,
    days: GAME.seasonDays,
    left: Math.max(0, endOf(dayOf(nowSec())) - nowSec()),
    owner: own(world.state.owner),
    me: { slot, coins: me.coins, moved, boss },
    move: mine ? { kind: mine.kind, cell: mine.cell === null ? null : n(mine.cell), text: plain(await moveText(c, world, all, mine)) } : null,
    can: { a: can.attack, d: can.defend, s: can.scout },
    targets: can.targets,
    builds: boss ? can.builds : [],
    walls: world.state.owner.flatMap((o, x) => (o === slot && world.state.fort[x] ? [[x, world.state.fort[x]]] : [])),
    defence: world.state.owner.flatMap((o, x) => { if (o !== slot) return []; const d = standing(GAME, world.map, world.state, x, counts); return [[x, Math.round((d.soft + d.walls) / 100)]]; }),
  };
  if (!full) return out;
  const prev = world.night && (await db.get(sql`SELECT state FROM r_nights WHERE world_id = ${world.id} AND day = ${world.day - 1}`));
  return {
    ...out,
    radius: GAME.radius,
    terrain: [...world.map.terrain].join(''),
    lang: c.lang,
    rtl: isRtl(c.lang),
    countries: world.state.countries.map((k, s) => ({
      name: all[s] ? all[s].name : '—', emblem: all[s] ? V.flag(all[s]) : '❔', color: all[s] ? n(all[s].color) : 0, capital: k.gone ? -1 : k.capital, cells: counts[s], shield: Math.max(0, k.shieldTo - world.state.day), traitor: Math.max(0, k.traitorTo - world.state.day),
    })),
    before: prev ? own(unpackState(prev.state).owner) : null,
    names: world.state.owner.map((_, x) => V.cell(world, x)),
    text: Object.fromEntries(['app_attack', 'app_defend', 'app_scout', 'app_target', 'app_wall', 'app_play', 'app_mine', 'app_free', 'app_walls', 'app_defence', 'app_hint', 'app_retry', 'btn_work', 'mv_none',
      'land_plain', 'land_forest', 'land_mountain', 'land_mine', 'land_water'].map((k) => [k, plain(c.t(k))])),
  };
}

/** endpoints/world: the map and everything on it. */
export async function getWorld(ctx) {
  const { c, world } = await enter(ctx);
  return picture(c, world, true);
}

/** endpoints/act: { kind: a d s w (a move) / target / wall, day, cell }. Gives { said, ...the changed parts }. */
export async function act(input, ctx) {
  const { c, world } = await enter(ctx);
  const kind = String((input && input.kind) || '');
  const cell = Number(input && input.cell);
  const { slot } = c.country;
  let said;
  if (['a', 'd', 's', 'w'].includes(kind)) {
    const got = await setMove({ userId: c.userId, world, slot, countryId: c.country.id, day: Number(input.day), kind, cell: kind === 'w' ? null : cell, now: nowSec() });
    if (got !== 'ok') said = got.wait ? c.t('mv_wait', { n: c.num(got.wait) }) : c.t(`mv_${got}`);
    else said = await moveText(c, world, await countriesOf(world.id), { kind, cell });
  } else if (kind === 'target' || kind === 'wall') {
    if (!(await mayCommand(c))) said = c.t('not_commander');
    else if (Number(input.day) !== world.day || world.day !== dayOf(nowSec()) || !Number.isInteger(cell)) said = c.t('mv_over');
    else if (kind === 'wall') said = { true: c.t('build_ok', { cell: V.cell(world, cell) }), null: c.t('own_done'), false: c.t('build_no') }[String(await orderWall(world, slot, cell))];
    else said = await toggleTarget(c, world, cell);
  } else throw new EndpointError('unknown action', { code: 'BAD_ACTION' });
  await mother.track(c.userId);
  const out = { said: plain(said), ...(await picture(c, world, false)) };
  await pulse();
  return out;
}

async function toggleTarget(c, world, x) {
  const id = c.country.id;
  const can = await choices(world, c.country.slot);
  if (can.targets.includes(x)) await db.run(sql`DELETE FROM r_orders WHERE world_id = ${world.id} AND day = ${world.day} AND country_id = ${id} AND kind = 'target' AND value = ${x}`);
  else {
    if (!can.attack.includes(x) || can.targets.length >= MAX_TARGETS) return c.t('mv_bad');
    await db.run(sql`INSERT INTO r_orders (world_id, day, country_id, kind, value) SELECT ${world.id}, ${world.day}, ${id}, 'target', ${x}
      WHERE (SELECT count(*) FROM r_orders q WHERE q.world_id = ${world.id} AND q.day = ${world.day} AND q.country_id = ${id} AND q.kind = 'target') < ${MAX_TARGETS}`);
  }
  return c.t('own_done');
}
