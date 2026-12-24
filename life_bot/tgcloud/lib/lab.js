// The owner's laboratory (docs/PHASE0.md). Reports what Telegram allowed, tests edit speed, shows sample bodies on
// the owner's devices, and switches inline mode and its feedback on or off. Its creatures are outside the tree.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { tasks } from 'sdk/tasks';
import { kvGet, nowSec } from './core/store.js';
import { describeError } from './core/tg.js';
import { draw, pre, render, span } from './body.js';
import { byId, edit } from './creatures.js';
import { onTheSide } from './clock.js';
import { randomFrom } from './genome.js';
import { ensurePlanet, planet } from './planet.js';
import { PROBES, SPEED_EDITS } from './rules.js';

const n = (v) => Number(v || 0);
const SHOWN = 8;

function buttons(c) {
  return [
    [{ text: c.t('btn_cell'), switch_inline_query: 'cell' }],
    [c.btn(c.t('btn_refresh'), 'lab'), c.btn(c.t('btn_speed'), 'speed')],
    [c.btn(c.t('btn_shapes'), 'shapes')],
    [c.btn(c.t('btn_feedback_on'), 'setup:1'), c.btn(c.t('btn_feedback_off'), 'setup:0')],
    [c.btn(c.t('btn_planet'), 'planet'), c.menuBtn()],
  ];
}

async function creatureLines(c, now) {
  const rows = await db.all(sql`
    SELECT c.*, (SELECT count(*) FROM life_creatures k WHERE k.parent_id = c.id) AS kids,
      (SELECT count(*) FROM life_links l WHERE l.creature_id = c.id AND l.role = 't') AS touches
    FROM life_creatures c WHERE c.parent_id = 0 AND c.lab > 0 ORDER BY c.id DESC LIMIT ${SHOWN}`);
  const out = [];
  for (const r of rows) {
    const probes = await db.all(sql`SELECT * FROM life_probes WHERE creature_id = ${r.id} ORDER BY step LIMIT 10`);
    const state = n(r.gone) ? '🗑' : n(r.dies_at) <= now ? '🪨' : '🌱';
    const marks = probes.map((p) => `${PROBES[n(p.step)].label} ${p.done_at === null ? '⏳' : n(p.ok) ? '✅' : '❌'}`);
    out.push(`<b>#${r.id}</b> ${state} ${c.t(`kind_${r.lab}`)} · 🫳 ${c.num(n(r.touches))} · 🥚 ${c.num(n(r.kids))}\n${marks.join(' · ')}`);
    const errs = [...new Set(probes.filter((p) => p.err && p.err !== 'skipped').map((p) => p.err))];
    if (errs.length) out.push(`<code>${c.esc(errs.join(' | '))}</code>`);
  }
  return out;
}

export async function show(c) {
  await onTheSide(c);
  const now = nowSec();
  const lines = await creatureLines(c, now);
  const ran = n(await kvGet('life:tick_ran'));
  const chosenAt = n(await kvGet('life:chosen_at'));
  const err = await kvGet('life:tick_err');
  const ago = (at) => (at ? c.t('ago', { t: span(c.lang, now - at) }) : c.t('lab_never'));
  const foot = [`${c.t('lab_timer')} ${ago(ran)}${!ran && err ? ` <code>${c.esc(err)}</code>` : ''}`, `${c.t('lab_chosen')} ${ago(chosenAt)}`];
  const s = await db.get(sql`SELECT * FROM life_speed ORDER BY id DESC LIMIT 1`);
  if (s) {
    const sec = s.ended_at === null ? '…' : String(Math.round((n(s.ended_at) - n(s.started_at)) / 100) / 10);
    foot.push(`${c.t('lab_speed', { n: c.num(n(s.sent)), sec: c.num(sec) })}${s.err ? ` <code>${c.esc(s.err)}</code>` : ''}`);
  }
  const text = [c.t('lab_title'), c.t('lab_how'), lines.length ? lines.join('\n') : c.t('lab_none'), foot.join('\n'), c.t('lab_legend')].join('\n\n');
  return c.show('lab', c.dir(text), buttons(c));
}

/** Inline mode and its feedback through the Bot API (10.5); if Telegram refuses, BotFather does the same by hand. */
export async function setup(c, on) {
  await ensurePlanet(c.callbackId);
  try {
    await c.call('setMySettings', { supports_inline_queries: true, inline_query_placeholder: '🧬', inline_feedback_share_denominator: on ? 1 : 0 }, 'setup');
    return await c.answer(c.t(on ? 'setup_on' : 'setup_off'), true);
  } catch (err) {
    return c.answer(c.t('setup_failed', { err: describeError(err).slice(0, 70) }), true);
  }
}

// ---------- sample bodies: which characters stay aligned on Android, iOS and desktop ----------

const LRM = '\u200E';
const NBSP = '\u00A0';
const UNICODE_BODY = [
  '╭─────╮',
  '│ ◕ ◕ │',
  '│  ▽  │',
  '╰┬───┬╯',
  ' ╵   ╵',
];
const BLOCK_BODY = [
  '▄█████▄',
  '█ ● ● █',
  '█  ω  █',
  '▀█▀ ▀█▀',
];
const random = randomFrom('samples');
const SAMPLE = () => Array.from({ length: 13 }, () => Math.floor(random() * 36).toString(36)).join('');

export async function shapes(c) {
  const samples = [
    ['A', pre(draw(SAMPLE(), 'adult'))],
    ['A2', pre(draw(SAMPLE(), 'adult'))],
    ['A3', pre(draw(SAMPLE(), 'old'))],
    ['B', pre(UNICODE_BODY)],
    ['C', pre(BLOCK_BODY)],
    ['D', c.esc(UNICODE_BODY.map((l) => LRM + l.replace(/ /g, NBSP)).join('\n'))],
  ];
  for (const [name, body] of samples) await c.send(`shape_${name}`, `${body}\n${c.dir(`${name}) ${c.t('shape_ask')}`)}`);
  return c.answer();
}

// ---------- edit speed ----------

export async function startSpeed(c) {
  const row = await db.get(sql`SELECT id FROM life_creatures WHERE parent_id = 0 AND lab IN (1, 2, 3, 5) AND gone = 0 AND dies_at > ${nowSec()} ORDER BY id DESC LIMIT 1`);
  if (!row) return c.answer(c.t('lab_none'), true);
  await tasks.enqueue('speed', { id: n(row.id) });
  return c.answer(c.t('speed_started'), true);
}

/** Edits one message until Telegram says stop, at most SPEED_EDITS times; a second run notes when it ended. */
export async function speedRun(ctx, input) {
  if (input.run) {
    await db.run(sql`UPDATE life_speed SET ended_at = ${Date.now()} WHERE id = ${input.run}`);
    await onTheSide(ctx);
    return;
  }
  const cr = await byId(n(input.id));
  if (!cr) return;
  const run = await db.run(sql`INSERT INTO life_speed (creature_id, started_at) VALUES (${cr.id}, ${Date.now()})`);
  const p = await planet();
  const look = render(cr, nowSec(), { query: p.ref(cr.id), me: p.me, thrifty: false });
  let sent = 0;
  let err = null;
  while (sent < SPEED_EDITS) {
    const r = await edit(ctx, cr.imid, `${look.text}\n⚡ ${sent + 1}`, look.kb, 'speed');
    if (!r.ok) {
      err = r.why;
      break;
    }
    sent += 1;
  }
  await db.run(sql`UPDATE life_speed SET sent = ${sent}, err = ${err} WHERE id = ${run.lastInsertRowid}`);
  await db.run(sql`UPDATE life_creatures SET drawn = NULL, next_at = ${nowSec()} WHERE id = ${cr.id}`);
  await tasks.enqueue('speed', { run: run.lastInsertRowid });
}
