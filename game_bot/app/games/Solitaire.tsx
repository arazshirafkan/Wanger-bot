// The solo games that run here from the server's seed (tgcloud/lib/games/solitaire.js): three alike, bubbles,
// burst, hop, and the dungeon. The moves are kept on this device, so an unfinished game goes on next time; at
// the end they are sent, and the server plays them again to get the score.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { allowed, B, covered, flight, FOES, H, hopTick, ledgeX, SOLO, spotOf, TRAY, U } from '../../tgcloud/lib/games/solitaire.js';
import { n, t } from '../i18n';
import { ApiError, call, haptic } from '../tg';
import { Button, GameArt, Overlay, Spinner, toast } from '../ui';
import { useFlight } from './sim';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Saved = { run: number; seed: number; moves: any[] };
type Result = { score: number; best: number; rank: number };
const REFUSED = ['NO_RUN', 'ILLEGAL_MOVE', 'BAD_MOVES', 'TOO_FAST'];
type Run = { g: any; play: (m: any) => any; note: (moves: any[]) => void; finish: (ms?: number) => void; full: () => boolean; id: number };
const RULES = SOLO as Record<string, { start: (seed: number) => any; play: (g: any, m: any) => any }>;

function useRun(game: string) {
  const key = `solo:${game}`;
  const ref = useRef<{ g: any; saved: Saved | null; timer: number }>({ g: null, saved: null, timer: 0 });
  const [id, setId] = useState(0); /* a new game: everything on the screen starts afresh */
  const [over, setOver] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [failed, setFailed] = useState(false); /* the score didn't reach the server: it can be sent again */
  const keep = () => {
    try {
      if (ref.current.saved) localStorage.setItem(key, JSON.stringify(ref.current.saved));
      else localStorage.removeItem(key);
    } catch { /* storage blocked */ }
  };
  const submit = async () => {
    const s = ref.current.saved;
    if (!s) return;
    setFailed(false);
    try {
      setResult(await call<Result>('fusion', { action: 'submit', run: s.run, moves: s.moves }));
      haptic.success();
    } catch (e) {
      if (!(e instanceof ApiError && REFUSED.includes(e.code))) {
        toast(t('error_network'), 'bad');
        setFailed(true);
        return; /* the moves stay on the device; the next visit sends them too */
      }
      if (e.code !== 'NO_RUN') toast(t('error_generic'), 'bad');
      setResult({ score: ref.current.g.score, best: 0, rank: 0 });
    }
    ref.current.saved = null;
    keep();
  };
  const finish = (ms = 700) => { ref.current.timer = window.setTimeout(() => { setOver(true); submit(); }, ms); };
  const fresh = async () => {
    setOver(false);
    setResult(null);
    setId(0);
    try {
      const r = await call<{ run: number; seed: number }>('fusion', { action: 'start', game });
      ref.current.g = RULES[game].start(r.seed);
      ref.current.saved = { ...r, moves: [] };
      keep();
      setId(r.run);
    } catch {
      toast(t('error_generic'), 'bad');
    }
  };
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(key) || 'null') as Saved | null;
      if (s && Number.isInteger(s.run) && Array.isArray(s.moves)) {
        const g = RULES[game].start(s.seed);
        if (s.moves.every((m) => RULES[game].play(g, m) !== null)) {
          Object.assign(ref.current, { g, saved: s });
          setId(s.run);
          if (g.over) finish(0);
          return () => window.clearTimeout(ref.current.timer);
        }
      }
    } catch { /* nothing kept, or not readable */ }
    fresh();
    return () => window.clearTimeout(ref.current.timer);
  }, []);
  /* a move: what happened, or null if it isn't allowed */
  const play = (m: any) => {
    const e = RULES[game].play(ref.current.g, m);
    if (e && ref.current.saved) { ref.current.saved.moves.push(m); keep(); }
    return e;
  };
  /* moves that have been made already (hop runs by itself) */
  const note = (moves: any[]) => { if (moves.length) { ref.current.saved?.moves.push(...moves); keep(); } };
  const run: Run = { g: ref.current.g, play, note, finish, id, full: () => (ref.current.saved?.moves.length || 0) > 5900 };
  return { run, over, result, failed, submit, fresh };
}

const useTick = () => { const [, set] = useState(0); return () => set((x) => x + 1); };
const Stat = ({ k, v, soft }: { k: string; v: ComponentChildren; soft?: boolean }) => <div class="fu-stat"><span>{t(k)}</span><b class={soft ? 'soft' : ''}>{v}</b></div>;

/* ---------- three alike ---------- */

const FACE = ['🍓', '🌻', '🐟', '🍄', '⚓', '🎈', '🍋', '🐞', '🎧', '🌙', '🧊', '🔔', '🍇', '🚀', '🧦', '🥨', '🎲', '🐧'];

function Tiles({ run }: { run: Run }) {
  const { g } = run;
  const tick = useTick();
  const [three, setThree] = useState<{ tray: number[]; f: number } | null>(null); /* the tray with the three, before they go */
  const locked = useRef(false);
  const act = (m: number) => {
    if (locked.current || g.over) return;
    const before = g.tray.slice();
    const e = run.play(m);
    if (!e) { haptic.warning(); return; }
    if (e.gone) {
      const at = before.lastIndexOf(e.f);
      before.splice(at + 1, 0, e.f);
      locked.current = true;
      setThree({ tray: before, f: e.f });
      haptic.medium();
      window.setTimeout(() => { locked.current = false; setThree(null); if (e.level) { haptic.success(); toast(t('solo_level_n', { n: g.level }), 'good'); } }, 300);
    } else haptic.tap();
    tick();
    if (g.over) { haptic.error(); run.finish(); }
  };
  const tray = three ? three.tray : g.tray;
  return (
    <>
      <div class="fu-head"><Stat k="fu_score" v={n(g.score)} /><Stat k="solo_level" v={n(g.level)} /><Stat k="solo_left" v={n(g.tiles.filter((x: any) => x.on).length)} soft /></div>
      <div class="pile" key={g.level}>
        {(g.tiles as any[]).map((x, i) => x.on ? <button key={i} data-i={i} class={covered(g, i) ? 'under' : 'open'} style={{ left: `${(x.x / 14) * 100}%`, top: `${(x.y / 16) * 100}%`, zIndex: x.z + 1, '--z': x.z } as any} onClick={() => act(i)}>{FACE[x.f]}</button> : null)}
      </div>
      <div class={`tray${tray.length >= TRAY - 1 ? ' tight' : ''}`}>
        {Array.from({ length: TRAY }, (_, i) => <span key={i} class={three && tray[i] === three.f ? 'gone' : ''}>{tray[i] === undefined ? '' : <i key={`${tray[i]}`}>{FACE[tray[i]]}</i>}</span>)}
      </div>
      <div class="acts row">
        <Button kind="secondary" disabled={!g.back || !g.last.length || g.over} onClick={() => act(-1)}>↶ {t('tiles_back')} · {n(g.back)}</Button>
        <Button kind="secondary" disabled={!g.mix || g.over} onClick={() => act(-2)}>🔀 {t('tiles_mix')} · {n(g.mix)}</Button>
      </div>
    </>
  );
}

/* ---------- bubbles ---------- */

const HUE = ['', '#ff4d6d', '#3b9dff', '#ffc531', '#37c871', '#b35cff', '#ff8a34', '#27d3d3'];
const S = 1000;
const TALL = (B.Y + 1500) / S;

function Orb({ x, y, v, cls = '', r = 0.96 }: { x: number; y: number; v: number; cls?: string; r?: number }) {
  return <g class={cls} style={{ transformOrigin: `${x}px ${y}px` }}><circle cx={x} cy={y} r={r} fill={HUE[v]} /><circle cx={x - r * 0.32} cy={y - r * 0.36} r={r * 0.28} fill="#fff" opacity="0.65" /></g>;
}

function Bubbles({ run }: { run: Run }) {
  const { g } = run;
  const tick = useTick();
  const svg = useRef<SVGSVGElement>(null);
  const [aim, setAim] = useState(0);
  const [shot, setShot] = useState<{ e: any; board: number[][]; shift: number; stage: 'fly' | 'burst' } | null>(null);
  const fly = useFlight();
  const angle = (e: PointerEvent) => {
    const b = svg.current!.getBoundingClientRect();
    const [x, y] = [((e.clientX - b.left) / b.width) * 20 - B.X / S, B.Y / S - ((e.clientY - b.top) / b.height) * TALL];
    if (y < 0.5) return 0;
    return Math.max(20, Math.min(340, Math.round((Math.atan2(y, x) * 360) / Math.PI)));
  };
  const move = (e: PointerEvent) => { if (!shot && !g.over && (e.buttons || e.pointerType !== 'mouse')) setAim(angle(e)); };
  const shoot = (a: number) => {
    setAim(0);
    if (!a || shot || g.over) return;
    const [board, shift] = [g.board.map((r: number[]) => r.slice()), g.shift];
    const e = run.play(a);
    if (!e) return;
    haptic.tap();
    let long = 0;
    for (let i = 1; i < e.path.length; i += 1) long += Math.hypot(e.path[i][0] - e.path[i - 1][0], e.path[i][1] - e.path[i - 1][1]);
    setShot({ e, board, shift, stage: 'fly' });
    window.setTimeout(() => {
      board[e.at[0]][e.at[1]] = e.v;
      fly.clear();
      if (e.pop.length) haptic.medium(); else haptic.soft();
      setShot({ e, board, shift, stage: 'burst' });
      window.setTimeout(() => {
        setShot(null);
        tick();
        if (e.rows) haptic.warning();
        if (g.over) { haptic.error(); run.finish(); }
      }, e.pop.length ? 380 : 60);
    }, fly.go(Math.max(120, long / 70)));
  };
  const now = shot || { board: g.board, shift: g.shift };
  const way = aim && !shot ? flight(g, aim) : null;
  const dot = () => {
    const { path } = shot!.e;
    const legs = path.slice(1).map((p: number[], i: number) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1]));
    let d = legs.reduce((a: number, b: number) => a + b, 0) * Math.max(0, fly.k);
    let i = 0;
    while (i < legs.length - 1 && d > legs[i]) { d -= legs[i]; i += 1; }
    const k = legs[i] ? d / legs[i] : 1;
    return [(path[i][0] + (path[i + 1][0] - path[i][0]) * k) / S, (path[i][1] + (path[i + 1][1] - path[i][1]) * k) / S];
  };
  const pops = shot?.stage === 'burst' ? new Set(shot.e.pop.map((p: number[]) => p.join())) : new Set();
  const falls = shot?.stage === 'burst' ? new Set(shot.e.fall.map((p: number[]) => `${p[0]},${p[1]}`)) : new Set();
  const flying = shot?.stage === 'fly' ? dot() : null;
  return (
    <>
      <div class="fu-head"><Stat k="fu_score" v={n(g.score)} /><Stat k="bubble_row" v={<span class="pips">{Array.from({ length: allowed(g) }, (_, i) => <i key={i} class={i < g.miss ? 'off' : ''} />)}</span>} soft /></div>
      <svg ref={svg} class="bubbles" viewBox={`0 0 20 ${TALL}`} onPointerDown={(e) => { if (e.isPrimary) { svg.current!.setPointerCapture(e.pointerId); if (!shot && !g.over) setAim(angle(e)); } }} onPointerMove={move} onPointerUp={(e) => shoot(aim ? angle(e) : 0)} onPointerCancel={() => setAim(0)}>
        <line x1="0" x2="20" y1={(B.STEP * (B.ROWS - 1)) / S} y2={(B.STEP * (B.ROWS - 1)) / S} class="limit" />
        {way && <polyline class="aim" points={way.path.map((p) => `${p[0] / S},${p[1] / S}`).join(' ')} />}
        {way && <circle class="aim-end" cx={way.path[way.path.length - 1][0] / S} cy={way.path[way.path.length - 1][1] / S} r="0.9" />}
        {now.board.map((row: number[], r: number) => row.map((v, c) => { if (!v) return null; const [x, y] = spotOf(now, r, c); const k = `${r},${c}`; return <Orb key={k} x={x / S} y={y / S} v={v} cls={pops.has(k) ? 'popping' : falls.has(k) ? 'falling' : ''} />; }))}
        {flying && <Orb x={flying[0]} y={flying[1]} v={shot!.e.v} />}
        {!flying && !g.over && <Orb key={`n${g.score}${g.miss}${g.now}`} x={B.X / S} y={B.Y / S} v={g.now} cls="loaded" />}
        <g class="next" onPointerDown={(e) => { e.stopPropagation(); if (!shot && !g.over) { run.play(-1); haptic.select(); tick(); } }}><circle cx="4" cy={B.Y / S + 0.1} r="1.5" fill="transparent" /><Orb x={4} y={B.Y / S + 0.25} v={g.next} r={0.68} /><text x="5.2" y={B.Y / S + 0.6}>⇄</text></g>
      </svg>
    </>
  );
}

/* ---------- burst ---------- */

function Burst({ run }: { run: Run }) {
  const { g } = run;
  const tick = useTick();
  const ids = useRef<number[]>([]);
  const last = useRef(0);
  if (!ids.current.length) ids.current = g.board.map(() => (last.current += 1));
  const [gone, setGone] = useState<{ cells: number[]; gain: number; at: number; board: number[] } | null>(null);
  const tap = (i: number) => {
    if (gone || g.over) return;
    const board = g.board.slice();
    const e = run.play(i);
    if (!e) { haptic.warning(); return; }
    setGone({ cells: e.cells, gain: e.gain, at: i, board });
    if (e.cells.length > 5) haptic.heavy(); else haptic.medium();
    window.setTimeout(() => {
      const old = ids.current;
      if (e.level) { ids.current = g.board.map(() => (last.current += 1)); toast(t('solo_level_n', { n: g.level }), 'good'); haptic.success(); } else ids.current = e.from.map((j: number) => (j < 0 ? 0 : e.bomb && j === i ? (last.current += 1) : old[j]));
      setGone(null);
      tick();
      if (g.over) { haptic.error(); run.finish(900); }
    }, 190);
  };
  const board: number[] = gone ? gone.board : g.board;
  return (
    <>
      <div class="fu-head"><Stat k="fu_score" v={n(g.score)} /><Stat k="solo_level" v={n(g.level)} /><Stat k="burst_goal" v={n(g.goal)} soft /></div>
      <div class="goal"><i style={{ width: `${Math.min(100, (g.score / g.goal) * 100)}%` }} /></div>
      <div class="blocks">
        {board.map((v, i) => ({ v, i, id: ids.current[i] })).filter((x) => x.v).sort((a, b) => a.id - b.id).map(({ v, i, id }) => (
          <button key={id} data-i={i} class={`c${v}${gone?.cells.includes(i) ? ' gone' : ''}`} style={{ transform: `translate(${(i % U.W) * 100}%, ${Math.floor(i / U.W) * 100}%)` }} onClick={() => tap(i)}><i>{v === U.BOMB ? '💣' : ''}</i></button>
        ))}
        {gone && <b class="gain" style={{ left: `${((gone.at % U.W) + 0.5) * (100 / U.W)}%`, top: `${Math.floor(gone.at / U.W) * (100 / U.H)}%` }}>+{n(gone.gain)}</b>}
      </div>
    </>
  );
}

/* ---------- hop ---------- */

const VIEW = 1550;

function Hop({ run }: { run: Run }) {
  const { g } = run;
  const tick = useTick();
  const [on, setOn] = useState(false);
  const pad = useRef<SVGSVGElement>(null);
  const q = useRef({ raf: 0, from: 0, due: 0, sent: g.tick, want: -1, on: false, stars: g.stars });
  /* a change of direction is a move: how many ticks went by, and where to */
  const steer = () => {
    const s = q.current;
    if (s.want < 0 || g.tick - s.sent < 3 || run.full()) return;
    const to = Math.floor((s.want * H.W) / H.STEPS);
    if (to === g.to) return;
    g.to = to;
    record();
  };
  const moves = useRef<number[][]>([]);
  const record = () => { moves.current.push([g.tick - q.current.sent, Math.round((g.to * H.STEPS) / H.W)]); q.current.sent = g.tick; };
  const flush = () => run.note(moves.current.splice(0));
  const stop = () => { cancelAnimationFrame(q.current.raf); if (q.current.on) { q.current.on = false; if (!g.over) record(); flush(); setOn(false); } };
  const start = () => {
    if (g.over || q.current.on) return;
    q.current.on = true;
    q.current.from = 0;
    setOn(true);
    haptic.tap();
    const frame = (now: number) => {
      const s = q.current;
      if (!s.on) return;
      if (!s.from) { s.from = now; s.due = 0; }
      /* after a hiccup go on from here instead of leaping ahead */
      const ticks = Math.min(6, Math.floor(((now - s.from) * 60) / 1000) - s.due);
      if (((now - s.from) * 60) / 1000 - s.due > 6) { s.from = now; s.due = 0; } else s.due += ticks;
      for (let i = 0; i < ticks && !g.over; i += 1) {
        steer();
        hopTick(g);
        if (g.hit) { if (g.stars > s.stars) { s.stars = g.stars; haptic.medium(); } else if (g.hit.spring) haptic.heavy(); else haptic.soft(); }
      }
      if (g.tick % 60 < ticks) flush();
      tick();
      if (g.over) { s.on = false; flush(); setOn(false); haptic.error(); run.finish(500); return; }
      s.raf = requestAnimationFrame(frame);
    };
    q.current.raf = requestAnimationFrame(frame);
  };
  useEffect(() => {
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); stop(); };
  }, []);
  const at = (e: PointerEvent) => {
    const b = pad.current!.getBoundingClientRect();
    q.current.want = Math.max(0, Math.min(H.STEPS, Math.round(((e.clientX - b.left) / b.width) * H.STEPS)));
  };
  const Y = (y: number) => VIEW - 480 - (y - g.cam) / 10;
  const stretch = Math.max(-0.12, Math.min(0.16, g.v / 1700));
  return (
    <>
      <div class="fu-head"><Stat k="fu_score" v={n(g.score)} /><Stat k="hop_ledge" v={n(g.best)} /><Stat k="hop_stars" v={<>⭐ {n(g.stars)}</>} soft /></div>
      <svg ref={pad} class={`hop${on ? ' on' : ''}`} viewBox={`0 0 1000 ${VIEW}`} style={{ '--sky': (g.best * 2) % 360 } as any} onPointerDown={(e) => { pad.current!.setPointerCapture(e.pointerId); at(e); start(); }} onPointerMove={at}>
        {Array.from({ length: 16 }, (_, i) => { const y = ((i * 211 + g.cam / 30) % (VIEW + 60)) - 30; return <circle key={i} cx={(i * 337) % 1000} cy={y} r={3 + (i % 4) * 2} fill="#fff" opacity={0.15 + (i % 3) * 0.1} />; })}
        {(g.ledges as any[]).filter((l) => !l.gone || g.tick - l.gone < 14).map((l) => {
          const x = ledgeX(l, g.tick) / 10;
          const w = l.w / 10;
          return (
            <g key={l.i} opacity={l.gone ? 1 - (g.tick - l.gone) / 14 : 1} transform={`translate(${x} ${Y(l.y) + (l.gone ? (g.tick - l.gone) * 5 : 0)})`}>
              <rect x={-w / 2} y="0" width={w} height="30" rx="15" class={`ledge k${l.kind}`} />
              <rect x={-w / 2 + 8} y="5" width={w - 16} height="8" rx="4" fill="#fff" opacity="0.4" />
              {l.spring > 0 && <text x="0" y="0" class="hop-e">🌀</text>}
              {l.star > 0 && <text x="0" y="-26" class="hop-e">⭐</text>}
            </g>
          );
        })}
        <g transform={`translate(${g.x / 10} ${Y(g.y) - 38}) scale(${1 - stretch} ${1 + stretch})`}><circle r="38" class="hopper" /><circle cx="-12" cy="-13" r="10" fill="#fff" opacity="0.7" /><circle cx="-11" cy="4" r="5" /><circle cx="11" cy="4" r="5" /><path d="M-9 15Q0 22 9 15" fill="none" stroke="#1b1b24" stroke-width="4" stroke-linecap="round" /></g>
        {!on && !g.over && <g class="hop-start"><rect x="200" y="600" width="600" height="130" rx="65" /><text x="500" y="683">{t(g.tick ? 'hop_go_on' : 'hop_start')}</text></g>}
      </svg>
    </>
  );
}

/* ---------- dungeon ---------- */

const FOE: Record<string, string> = { rat: '🐀', bat: '🦇', slime: '👾', ghoul: '🧟', ogre: '👹', dragon: '🐉' };
const THING: Record<string, string> = { sword: '🗡️', potion: '🧪', gold: '🪙', chest: '🎁', trap: '💥' };
const iconOf = (c: any) => (c.k === 'foe' ? FOE[FOES[c.f]] : THING[c.k]);

function Dungeon({ run }: { run: Run }) {
  const { g } = run;
  const tick = useTick();
  const [says, setSays] = useState<{ key: number; at: number; list: [string, string][] } | null>(null);
  const near = (i: number) => Math.abs((i % 3) - (g.at % 3)) + Math.abs(Math.floor(i / 3) - Math.floor(g.at / 3)) === 1;
  const step = (i: number) => {
    if (g.over) return;
    const e = run.play(i);
    if (!e) { haptic.warning(); return; }
    const list: [string, string][] = [];
    if (e.opened) list.push(['', iconOf(e.opened)]);
    if (e.hurt) list.push(['bad', `−${n(e.hurt)} ❤️`]);
    if (e.heal) list.push(['ok', `+${n(e.heal)} ❤️`]);
    if (e.got) list.push(['', `🗡️ ${n(e.got)}`]);
    if (e.gold) list.push(['gold', `+${n(e.gold)} 🪙`]);
    if (e.up) list.push(['ok', `❤️ ${n(g.max)}`]);
    setSays({ key: g.steps, at: g.over ? e.from : i, list });
    if (e.hurt) haptic.heavy(); else if (e.gold || e.opened) haptic.medium(); else haptic.tap();
    tick();
    if (g.over) { haptic.error(); run.finish(900); }
  };
  const touch = useRef<[number, number] | null>(null);
  const swipe = (e: PointerEvent) => {
    const s = touch.current;
    touch.current = null;
    if (!s) return;
    const [dx, dy] = [e.clientX - s[0], e.clientY - s[1]];
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 34) return;
    const to = Math.abs(dx) > Math.abs(dy) ? g.at + Math.sign(dx) : g.at + 3 * Math.sign(dy);
    if (near(to) && to >= 0 && to < 9) step(to);
  };
  const place = (i: number) => ({ transform: `translate(${(i % 3) * 100}%, ${Math.floor(i / 3) * 100}%)` });
  return (
    <>
      <div class="fu-head"><Stat k="dungeon_gold" v={<>🪙 {n(g.score)}</>} /><Stat k="dungeon_depth" v={n(1 + Math.floor(g.steps / 11))} soft /></div>
      <div class="dungeon" onPointerDown={(e) => { touch.current = [e.clientX, e.clientY]; }} onPointerUp={swipe}>
        {(g.cards as any[]).map((c, i) => ({ c, i })).filter((x) => x.c).sort((a, b) => a.c.id - b.c.id).map(({ c, i }) => (
          <button key={c.id} data-i={i} class={`${c.k}${c.f === 5 ? ' boss' : ''}${near(i) && !g.over ? ' near' : ''}`} style={place(i)} onClick={() => near(i) && step(i)}>
            <i><span>{iconOf(c)}</span><b>{c.k === 'chest' ? '?' : n(c.v)}</b><small>{t(c.k === 'foe' ? `foe_${FOES[c.f]}` : `card_${c.k}`)}</small></i>
          </button>
        ))}
        <div class={`hero-card${g.over ? ' dead' : ''}`} style={place(g.at)}><i><span>{g.over ? '🪦' : '🧙'}</span><b>❤️ {n(g.hp)}/{n(g.max)}</b><b>🗡️ {n(g.sword)}</b></i></div>
        {says && <div class="floats" key={says.key} style={{ left: `${((says.at % 3) + 0.5) * 33.3}%`, top: `${Math.floor(says.at / 3) * 33.3 + 8}%` }}>{says.list.map(([c, x], i) => <span key={i} class={c} style={{ '--i': i } as any}>{x}</span>)}</div>}
      </div>
    </>
  );
}

const GAME: Record<string, (p: { run: Run }) => any> = { tiles: Tiles, bubble: Bubbles, burst: Burst, hop: Hop, dungeon: Dungeon };

export default function Solitaire({ game }: { game: string }) {
  const { run, over, result, failed, submit, fresh } = useRun(game);
  const Game = GAME[game];
  if (!run.id && !over) return <div class="center-screen"><Spinner /></div>;
  return (
    <div class={`solo screen-in solo-${game}`}>
      <Game key={run.id} run={run} />
      <p class="hint center">{t(`how_${game}`)}</p>
      {over && (
        <Overlay>
          <div class="result-emoji"><GameArt game={game} size={84} /></div>
          <h1>{t(`over_${game}`)}</h1>
          <div class="fu-final"><b>{n(result ? result.score : run.g.score)}</b><span>{t(game === 'dungeon' ? 'dungeon_gold' : 'fu_score')}</span></div>
          {!result && !failed && <p class="hint">{t('fu_saving')}</p>}
          {result && result.best > 0 && <p class="hint">{t('fu_saved')} · {t('fu_best')} {n(result.best)}{result.rank ? ` · #${n(result.rank)}` : ''}</p>}
          <div class="stack" style={{ marginTop: '16px' }}>{failed && <Button block onClick={submit}>{t('retry')}</Button>}<Button block kind={failed ? 'ghost' : 'primary'} disabled={!result && !failed} onClick={fresh}>{t('fu_new')}</Button></div>
        </Overlay>
      )}
    </div>
  );
}
