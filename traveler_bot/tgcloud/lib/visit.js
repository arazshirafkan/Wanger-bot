// A visit: what the traveler says at each stage, and the steps between them. A stage is taken in the
// database first and sent after, so no stage is ever sent twice (docs/DESIGN.md, part 2).
import * as mother from './core/mother.js';
import { dir } from './core/i18n.js';
import { esc, num } from './core/text.js';
import { kvGet } from './core/store.js';
import { db, gbuttons, gedit, getGroup, getMsg, gsend, mayEdit, n, nowSec, parse, saveMsg, sql, t, tally, top, vote, votes } from './base.js';
import { FRESH_VISITS, HOUR, NEED_OPEN } from './config.js';
import * as items from './items.js';
import { goNext, settle } from './queue.js';
import * as story from './story.js';
import { depart, enter, getT, giveBack, stageNow, stageTime, take, vkeyOf } from './travelers.js';
import { bare, voice } from './voices.js';

const fx = (lang, s) => (s ? `\n\n<i>${s}</i>` : '');
export const fiction = (lang) => t(lang, 'fiction', { name: voice(lang).name });
const btn = (text, data) => ({ text, callback_data: data });

// ---------- the visit's row ----------

export async function getVisit(vkey) {
  const r = await db.get(sql`SELECT * FROM tv_visits WHERE vkey = ${vkey}`);
  if (!r) return null;
  const num0 = (v) => (v === null || v === undefined ? null : n(v));
  return { vkey: r.vkey, gid: n(r.gid), trip: n(r.trip), routeIn: r.route_in, routeOut: r.route_out, opts: parse(r.opts, {}), food: num0(r.food), seat: num0(r.seat), frames: parse(r.frames, {}), taleItem: num0(r.tale_item), taleAi: r.tale_ai || null };
}
/** The row follows from the traveler's: made again if the run that moved the traveler was cut off. */
async function openVisit(T) {
  await db.run(sql`INSERT OR IGNORE INTO tv_visits (vkey, lang, trip, gid, started_at, route_in) VALUES (${vkeyOf(T)}, ${T.lang}, ${T.trip}, ${T.gid}, ${nowSec()}, ${T.route})`);
  return getVisit(vkeyOf(T));
}

const pickRandom = (list) => list[Math.floor(Math.random() * list.length)];

/** A frame of `cat` not used the last FRESH_VISITS times this traveler used one; `ok` filters the ones that fit. */
export async function frame(T, V, cat, ok = () => true) {
  const list = voice(T.lang)[cat];
  const rows = await db.all(sql`SELECT frames FROM tv_visits WHERE lang = ${T.lang} AND trip < ${T.trip} AND frames LIKE ${`%"${cat}"%`} ORDER BY trip DESC LIMIT ${FRESH_VISITS}`);
  const used = rows.map((r) => parse(r.frames, {})[cat]);
  const all = list.map((_, i) => i).filter((i) => ok(list[i]));
  const fresh = all.filter((i) => !used.includes(i));
  // Too few that fit: the one used longest ago (used[0] is the newest).
  const i = fresh.length ? pickRandom(fresh) : all.sort((a, b) => used.indexOf(b) - used.indexOf(a))[0];
  V.frames[cat] = i;
  await db.run(sql`UPDATE tv_visits SET frames = ${JSON.stringify(V.frames)} WHERE vkey = ${V.vkey}`);
  return list[i];
}
const say = (s, vars = {}) => String(s).replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : String(vars[k])));
const parts = (s) => {
  const i = String(s).indexOf('¦');
  return i < 0 ? [String(s).trim(), ''] : [s.slice(0, i).trim(), s.slice(i + 1).trim()];
};

/** What it remembers of this group's last finished visit. */
export async function memory(T) {
  const r = await db.get(sql`SELECT * FROM tv_visits WHERE gid = ${T.gid} AND lang = ${T.lang} AND outcome = 'done' AND trip < ${T.trip} ORDER BY trip DESC LIMIT 1`);
  if (!r) return null;
  const answer = await db.get(sql`SELECT text FROM tv_answers WHERE gid = ${T.gid} AND vkey = ${r.vkey} ORDER BY id LIMIT 1`);
  const item = await db.get(sql`SELECT text FROM tv_items WHERE vkey = ${r.vkey} AND status = 'shelf' LIMIT 1`);
  return { days: Math.max(1, Math.round((nowSec() - n(r.ended_at)) / 86400)), food: r.food === null ? null : n(r.food), seat: r.seat === null ? null : n(r.seat), answer: answer && answer.text, item: item && item.text };
}

// ---------- the knock ----------

const openKey = (vkey) => `${vkey}:open`;
export const openButton = (lang, vkey, count) => [[btn(t(lang, 'btn_open', { n: num(lang, count), need: num(lang, NEED_OPEN) }), `o:${vkey}`)]];

async function knock(c, T, g) {
  const V = await openVisit(T);
  const v = voice(T.lang);
  const mem = await memory(T);
  const hello = mem ? say(pickRandom(v.knock2), { days: num(T.lang, mem.days) }) : `${await frame(T, V, 'knock')} ${pickRandom(v.way[T.route] || v.way.m)}`;
  const text = dir(T.lang, `🚪 ${hello}${fx(T.lang, `${fiction(T.lang)} ${t(T.lang, 'wait_label')}`)}`);
  const sent = await gsend(c, g, 'knock', text, openButton(T.lang, V.vkey, 0), { loud: true });
  if (sent.ok) await saveMsg(openKey(V.vkey), g.gid, sent.id);
  else if (sent.kind === 'retry') await giveBack(T, 0, sent.after);
  else if (sent.kind === 'gone') await leave(c, T, 'gone');
}

/** Someone pressed "I open the door". */
export async function open(c, T, g, userId, messageId) {
  const vkey = vkeyOf(T);
  if (!(await getMsg(openKey(vkey)))) await saveMsg(openKey(vkey), g.gid, messageId); // the send was cut off before it was noted
  await vote(openKey(vkey), userId);
  await c.answer(t(T.lang, 'opened_toast'));
  const count = await votes(openKey(vkey));
  if (count < NEED_OPEN) {
    if (await mayEdit(openKey(vkey))) await gbuttons(c, g, messageId, openButton(T.lang, vkey, count));
    return;
  }
  const now = await enter(T);
  if (!now) return; // another press was the third one
  await openVisit(now);
  await gedit(c, g, messageId, 'opened', dir(T.lang, `🚪 ${pickRandom(voice(T.lang).opened)}`));
  await play(c, now, g);
}

// ---------- the stages ----------

const isBusy = async (vkey) => (await votes(`${vkey}:f`)) + (await votes(`${vkey}:s`)) + (await votes(`${vkey}:ask`)) > 0;

function hostButtons(lang, vkey, opts, counts) {
  const v = voice(lang);
  const row = (kind, list, names) => list.map((i) => {
    const c = n(counts[kind][i]);
    return [btn(`${names[i]}${c ? ` · ${num(lang, c)}` : ''}`, `${kind}:${vkey}:${i}`)];
  });
  return [...row('f', opts.f, v.foods), ...row('s', opts.s, v.seats)];
}
const routeNames = (lang) => ({ m: t(lang, 'btn_mountain'), s: t(lang, 'btn_sea'), c: t(lang, 'btn_city') });
function routeButtons(lang, vkey, counts) {
  const names = routeNames(lang);
  return [Object.keys(names).map((k) => btn(`${names[k]}${counts[k] ? ` · ${num(lang, counts[k])}` : ''}`, `r:${vkey}:${k}`))];
}
/** Three different numbers below `len`, `keep` among them. */
function three(len, keep) {
  const out = keep === null || keep === undefined ? [] : [keep];
  while (out.length < 3) {
    const i = Math.floor(Math.random() * len);
    if (!out.includes(i)) out.push(i);
  }
  return out;
}

const STAGES = {
  2: async (T, V, mem) => {
    const v = voice(T.lang);
    const known = mem && mem.food !== null && mem.seat !== null;
    V.opts = { f: three(v.foods.length, known ? mem.food : null), s: three(v.seats.length, known ? mem.seat : null) };
    await db.run(sql`UPDATE tv_visits SET opts = ${JSON.stringify(V.opts)} WHERE vkey = ${V.vkey}`);
    const text = known ? say(pickRandom(v.host2), { food: bare(v.foods[mem.food]), seat: bare(v.seats[mem.seat]) }) : await frame(T, V, 'host');
    return { id: 'host', text, kb: hostButtons(T.lang, V.vkey, V.opts, { f: {}, s: {} }) };
  },
  3: async (T, V) => {
    const v = voice(T.lang);
    const end = await story.ending();
    if (end) return { text: v[end], label: t(T.lang, 'label_story') };
    const shard = await story.shard(T);
    if (shard) {
      const link = t(T.lang, 'clue_how', { code: shard.code });
      return { text: `${say(pickRandom(v.shard), { who: shard.name })}\n\n🧩 <b>${shard.name}</b>\n❝ ${shard.text} ❞\n<code>${shard.code}</code>`, label: `${t(T.lang, 'label_story')} ${link}` };
    }
    let it = V.taleItem ? await items.getItem(V.taleItem) : await items.taleItem(T);
    if (it && it.status !== 'bag') it = null;
    if (!it) return { text: await frame(T, V, 'road'), label: t(T.lang, 'label_road') };
    await db.run(sql`UPDATE tv_items SET told = told + 1 WHERE id = ${it.id}`);
    await db.run(sql`UPDATE tv_visits SET tale_item = ${it.id} WHERE vkey = ${V.vkey}`);
    V.taleItem = it.id;
    const [a, b] = V.taleAi ? parts(esc(V.taleAi)) : parts(await frame(T, V, 'tale'));
    return { text: `${a}\n\n${items.quote(T.lang, it.text)}\n\n${b}`, label: t(T.lang, 'label_item'), kb: [[btn(t(T.lang, 'btn_report'), `rp:${it.id}`)]] };
  },
  4: async (T, V, mem) => {
    const before = mem && mem.answer ? `${say(pickRandom(voice(T.lang).ans2), { a: esc(mem.answer) })} ` : '';
    return { id: 'ask', text: before + (await frame(T, V, 'ask')), label: t(T.lang, 'ask_label') };
  },
  5: async (T, V) => {
    const it = await items.giftItem(T, V.taleItem);
    if (it && (await items.shelve(T, it))) {
      const [a, b] = parts(await frame(T, V, 'gift'));
      return {
        gift: true, item: it, text: `${a}\n\n${items.quote(T.lang, it.text)}${b ? `\n\n${b}` : ''}`,
        label: `${t(T.lang, 'label_item')} ${t(T.lang, 'gift_way', { n: num(T.lang, items.homesOf(it, T)), d: num(T.lang, items.daysOf(it)) })} /shelf`,
        kb: [[btn(t(T.lang, 'btn_report'), `rp:${it.id}`)]],
      };
    }
    const s = await frame(T, V, 'roadgift');
    await items.shelveRoad(T, V.frames.roadgift);
    return { gift: true, item: null, text: parts(s)[1], label: `${t(T.lang, 'label_roadgift')} /shelf` };
  },
  6: async (T, V, mem) => {
    const before = mem && mem.item ? `${say(pickRandom(voice(T.lang).item2), { i: esc(mem.item) })} ` : '';
    return { id: 'keep', text: before + (await frame(T, V, 'keep')), label: t(T.lang, 'keep_label') };
  },
  7: async (T, V) => {
    const a = await db.get(sql`SELECT text FROM tv_answers WHERE vkey = ${V.vkey} ORDER BY length(text) DESC LIMIT 1`);
    const before = a ? `${say(pickRandom(voice(T.lang).echo), { a: esc(a.text) })} ` : '';
    return { id: 'route', text: before + (await frame(T, V, 'route')), label: t(T.lang, 'route_label'), kb: routeButtons(T.lang, V.vkey, {}) };
  },
  8: async (T, V) => {
    const v = voice(T.lang);
    const known = V.food !== null && V.seat !== null;
    const [title, body] = parts(await frame(T, V, 'letter', (s) => known || !/\{(food|seat)\}/.test(s)));
    const vars = known ? { food: bare(v.foods[V.food]), seat: bare(v.seats[V.seat]) } : {};
    const me = parse(await kvGet('me'), {});
    const kb = me.u ? [[{ text: t(T.lang, 'btn_light'), url: `https://t.me/${me.u}?startgroup=lamp` }]] : null;
    return { text: `✉️ <b>${say(title, vars)}</b>\n\n${say(body, vars)}\n\n${v.name}`, label: `${fiction(T.lang)}${me.u ? ` @${me.u}` : ''}`, kb };
  },
};

/** What the votes of earlier stages decided, noted once their time is over. */
async function close(c, T, g, V) {
  const { vkey } = V;
  if (T.stage >= 3 && V.food === null && V.opts.f) {
    const f = top(await tally(`${vkey}:f`));
    const s = top(await tally(`${vkey}:s`));
    if (f !== null || s !== null) {
      V.food = f === null ? V.opts.f[0] : n(f);
      V.seat = s === null ? V.opts.s[0] : n(s);
      await db.run(sql`UPDATE tv_visits SET food = ${V.food}, seat = ${V.seat} WHERE vkey = ${vkey} AND food IS NULL`);
      const m = await getMsg(`${vkey}:host`);
      const v = voice(T.lang);
      if (m) await gedit(c, g, m.messageId, 'host_done', dir(T.lang, `${v.foods[V.food]} · ${v.seats[V.seat]}`));
    }
  }
  if (T.stage >= 7) await items.closeBallot(c, T, g);
  if (T.stage >= 8 && !V.routeOut) {
    V.routeOut = top(await tally(`${vkey}:r`)) || T.route;
    await db.run(sql`UPDATE tv_visits SET route_out = ${V.routeOut} WHERE vkey = ${vkey}`);
    const m = await getMsg(`${vkey}:route`);
    if (m) await gedit(c, g, m.messageId, 'route_done', dir(T.lang, routeNames(T.lang)[V.routeOut]));
  }
}

/** Sends the stage that T has just taken. */
async function play(c, T, g) {
  const V = await openVisit(T);
  await close(c, T, g, V);
  const mem = T.stage === 2 || T.stage === 4 || T.stage === 6 ? await memory(T) : null;
  const s = await STAGES[T.stage](T, V, mem);
  const sent = await gsend(c, g, `stage${T.stage}`, dir(T.lang, `${s.text}${fx(T.lang, s.label)}`), s.kb || null);
  if (sent.ok) {
    if (s.id) await saveMsg(`${V.vkey}:${s.id}`, g.gid, sent.id);
    if (s.gift) await items.shelved(c, T, g, s.item, sent.id);
  } else if (sent.kind === 'retry' || sent.kind === 'gone') {
    if (s.gift) await items.unshelve(T, s.item);
    if (sent.kind === 'gone') return leave(c, T, 'gone');
    return giveBack(T, T.stage - 1, sent.after);
  }
  if (T.stage === 8) await leave(c, T, 'done');
  return null;
}

/** Ends the trip: the group's side first (repeatable), the traveler's own row last. */
export async function leave(c, T, outcome) {
  await openVisit(T);
  const g = await getGroup(T.gid);
  if (outcome === 'noshow' && g) {
    const m = await getMsg(openKey(vkeyOf(T)));
    if (m) await gedit(c, g, m.messageId, 'noshow', dir(T.lang, `🚪 ${t(T.lang, g.noShow ? 'noshow_last' : 'noshow', { name: voice(T.lang).name })}`));
  }
  await db.run(sql`DELETE FROM tv_items WHERE vkey = ${vkeyOf(T)} AND status IN ('draft', 'ballot')`);
  await settle(T, outcome);
  const V = await getVisit(vkeyOf(T));
  const moved = await depart(T, V && V.routeOut);
  if (moved) await items.pack(moved);
}

/** One step of one traveler whose time has come. */
export async function step(c, T) {
  const now = nowSec();
  if (T.state === 'road') {
    await items.pack(T);
    const next = await goNext(c, T);
    if (next) await knock(c, next.T, next.g);
    return;
  }
  const g = await getGroup(T.gid);
  if (!g || !g.active || g.lamp === 'wipe') {
    await leave(c, T, 'gone');
    return;
  }
  if (T.state === 'knock') {
    if (T.stage === 0) { // the knock was refused for a moment (429): once more
      const again = await take(T, 1, now + 2 * HOUR);
      if (again) await knock(c, again, g);
      return;
    }
    await leave(c, T, (await getMsg(openKey(vkeyOf(T)))) ? 'noshow' : 'unsure');
    return;
  }
  if (T.stage === 8) { // the letter was taken but the run was cut off: go
    await leave(c, T, 'done');
    return;
  }
  let stage = stageNow(T, now);
  if (stage <= T.stage) {
    await take(T, T.stage, stageTime(T, T.stage + 1));
    return;
  }
  if (stage >= 5 && stage <= 7 && !(await isBusy(vkeyOf(T)))) {
    await take(T, 7, stageTime(T, 8)); // a silent group isn't bothered: only the letter is left
    return;
  }
  const taken = await take(T, stage, stage === 8 ? now + 600 : stageTime(T, stage + 1));
  if (taken) await play(c, taken, g);
}

// ---------- presses during the visit ----------

/** Food, seat and route votes. */
export async function choose(c, T, g, kind, choice, userId, messageId) {
  const vkey = vkeyOf(T);
  const V = await getVisit(vkey);
  const openNow = kind === 'r' ? T.stage === 7 : T.stage === 2;
  if (T.state !== 'visit' || !V || !openNow) return c.answer(t(T.lang, 'closed_toast'));
  const ok = kind === 'r' ? ['m', 's', 'c'].includes(choice) : (V.opts[kind] || []).map(String).includes(choice);
  if (!ok) return c.answer();
  await vote(`${vkey}:${kind}`, userId, choice);
  await c.answer(t(T.lang, 'vote_toast'));
  if (!(await mayEdit(`${vkey}:${kind === 'r' ? 'route' : 'host'}`))) return null;
  const kb = kind === 'r' ? routeButtons(T.lang, vkey, await tally(`${vkey}:r`)) : hostButtons(T.lang, vkey, V.opts, { f: await tally(`${vkey}:f`), s: await tally(`${vkey}:s`) });
  return gbuttons(c, g, messageId, kb);
}

/** Runs a step so that one broken traveler never stops the others or repeats on every update. */
export async function safeStep(c, T) {
  try {
    await step(c, T);
  } catch (err) {
    console.error(`traveler ${T.lang} step failed:`, err);
    await mother.reportError('traveler step', err);
    const now = await getT(T.lang);
    if (now && now.trip === T.trip && now.state === T.state) await db.run(sql`UPDATE tv_travelers SET due_at = ${nowSec() + 300} WHERE lang = ${now.lang} AND trip = ${now.trip} AND due_at <= ${nowSec()}`);
  }
}
