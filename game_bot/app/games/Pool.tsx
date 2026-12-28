// Eight-ball pool, carrom and glow discs: point where to shoot, set the power, let go. Every shot — yours and
// the others' — is the server's simulation shown again from the log.
import { useEffect, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/pool.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { myTurn } from '../useRoom';
import { COLORS, nameOf, TablePlayers, turnLine, useSays } from './common';
import { Banner, signed, useReplay } from './kit';
import { Scene, Slide, type Spot, Trigger, useShots } from './sim';

/* eslint-disable @typescript-eslint/no-explicit-any */
const BALL = ['#fdfdf8', '#f4c20d', '#1f5fd6', '#e5383b', '#6b3fa0', '#f3722c', '#1f9d55', '#8d2b2b', '#17171c'];
const colorOf = (id: number) => BALL[id > 8 ? id - 8 : id];

/* Where a ball going from (x, y) in direction (ux, uy) first touches something: { d, ball }. */
function cast(spots: Spot[], skip: number, x: number, y: number, ux: number, uy: number, reach: (id: number) => number, w: number, h: number, r: number) {
  let d = Math.min(ux > 0 ? (w - r - x) / ux : ux < 0 ? (r - x) / ux : 1e9, uy > 0 ? (h - r - y) / uy : uy < 0 ? (r - y) / uy : 1e9);
  let ball: Spot | null = null;
  for (const b of spots) {
    if (b[0] === skip) continue;
    const dx = b[1] - x;
    const dy = b[2] - y;
    const along = dx * ux + dy * uy;
    const off2 = dx * dx + dy * dy - along * along;
    const q = reach(b[0]) ** 2 - off2;
    if (along <= 0 || q <= 0) continue;
    const at = along - Math.sqrt(q);
    if (at < d) { d = at; ball = b; }
  }
  return { d: Math.max(0, d), ball };
}

export default function Pool({ room, busy, move }: BoardProps) {
  const s = room.state;
  const g = room.game as 'pool' | 'carrom' | 'slide';
  const me = Math.max(room.you, 0);
  const W: any = g === 'pool' ? rules.POOL : g === 'carrom' ? rules.CARROM : rules.SLIDE;
  const radius = (id: number) => (g === 'carrom' ? (id === 0 ? W.sr : W.r) : W.r);
  const mass = (id: number) => (g === 'carrom' && id === 0 ? 2.2 : 1);
  /* pool stands upright (the rack on top); in carrom your own line is below */
  const flip = g === 'carrom' && me === 1;
  const [vw, vh] = g === 'pool' ? [W.h, W.w] : [W.w, W.h];
  const view = (x: number, y: number): [number, number] => (g === 'pool' ? [y, vh - x] : flip ? [W.w - x, W.h - y] : [x, y]);
  const world = (a: number, b: number): [number, number] => (g === 'pool' ? [vh - b, a] : flip ? [W.w - a, W.h - b] : [a, b]);

  const [says, say] = useSays();
  const [banner, setBanner] = useState('');
  const { spots, play, clear } = useShots((e) => { if (e.t === 'hit' && e.v > 0.8) haptic.soft(); if (e.t === 'in') haptic.medium(); });
  const animating = useReplay(room, (e) => {
    if (e.type === 'shot') {
      const from = (e.from as Spot[]).map(([id, x, y]) => ({ id, x, y, r: radius(id), m: mass(id) } as any));
      const b = from.find((q) => q.id === e.ball);
      [b.vx, b.vy] = e.v;
      return play(W, from);
    }
    if (e.type === 'group') { say(e.seat, t(`pool_${e.g}`)); return 0; }
    if (e.type === 'end' && g !== 'slide') {
      if (e.foul) { setBanner(t(`foul_${e.foul}`)); haptic.warning(); return 1300; }
      if (e.down.length) say(e.seat, `+${n(e.down.filter((id: number) => id).length)}`);
      return 250;
    }
    if (e.type === 'score') { setBanner(`${t('round_n', { n: e.round })}: ${nameOf(room, 0)} ${signed(e.add[0])} · ${nameOf(room, 1)} ${signed(e.add[1])}`); return 2200; }
    return 0;
  }, () => { clear(); setBanner(''); });
  const mine = myTurn(room) && !animating;

  /* aiming */
  const home: [number, number] = g === 'pool' ? [50, 50] : g === 'carrom' ? [50, rules.LINE[me]] : [30, 118];
  const [aim, setAim] = useState<number | null>(null);
  const [power, setPower] = useState(0.6);
  const [x, setX] = useState(g === 'slide' ? 30 : 50);
  const [cue, setCue] = useState<[number, number] | null>(null);
  const [placing, setPlacing] = useState(false);
  useEffect(() => {
    setCue(null);
    setPlacing(g === 'pool' && !!s.hand && s.turn === room.you);
    setAim(null);
  }, [room.ver]);
  const balls: Spot[] = spots || s.balls;
  const cueBall = g === 'pool' ? s.balls[0] : null;
  const start: [number, number] = g === 'pool' ? cue || [cueBall[1], cueBall[2]] : [x, home[1]];
  const own = g === 'pool' ? rules.targets(s, me) : [];
  const first = own.length ? own.reduce((a: Spot, b: Spot) => ((b[1] - start[0]) ** 2 + (b[2] - start[1]) ** 2 < (a[1] - start[0]) ** 2 + (a[2] - start[1]) ** 2 ? b : a)) : null;
  const angle = aim ?? (g === 'pool' ? (s.breaking || !first ? 0 : Math.atan2(first[2] - start[1], first[1] - start[0])) : g === 'carrom' ? Math.atan2(50 - start[1], 50 - start[0]) : -Math.PI / 2);
  const free = g === 'carrom' ? rules.carrom.free(s, x, me) : true;
  const turn = (d: number) => setAim(angle + (d * Math.PI) / 360);
  const point = (a: number, b: number) => {
    const [px, py] = world(a, b);
    if (placing) {
      if (rules.pool.free(s, px, py)) setCue([px, py]);
      return;
    }
    if ((px - start[0]) ** 2 + (py - start[1]) ** 2 > 9) setAim(Math.atan2(py - start[1], px - start[0]));
  };
  const shoot = () => {
    haptic.medium();
    move({ type: 'shot', a: angle, p: power, ...(g === 'pool' ? (cue ? { x: cue[0], y: cue[1] } : {}) : { x }) });
  };
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const rr = g === 'carrom' ? W.sr : W.r;
  const ray = mine && !placing ? cast(s.balls, g === 'pool' ? 0 : -1, start[0], start[1], ux, uy, (id) => rr + radius(id), W.w, W.h, rr) : null;
  const lines = [] as preact.JSX.Element[];
  if (ray) {
    const reach = g === 'slide' ? Math.min(ray.d, 40 + power * 50) : ray.d;
    const [ex, ey] = [start[0] + ux * reach, start[1] + uy * reach];
    const [a0, b0] = view(...start);
    const [a1, b1] = view(ex, ey);
    lines.push(<line key="l" x1={a0} y1={b0} x2={a1} y2={b1} class="aim-line" />, <circle key="g" cx={a1} cy={b1} r={rr} class="aim-ghost" />);
    if (ray.ball && g !== 'slide') {
      const d = Math.sqrt((ray.ball[1] - ex) ** 2 + (ray.ball[2] - ey) ** 2);
      const [a2, b2] = view(ray.ball[1], ray.ball[2]);
      const [a3, b3] = view(ray.ball[1] + ((ray.ball[1] - ex) / d) * 16, ray.ball[2] + ((ray.ball[2] - ey) / d) * 16);
      lines.push(<line key="t" x1={a2} y1={b2} x2={a3} y2={b3} class="aim-line target" />);
    }
  }
  const shown: Spot[] = balls.filter((b) => !(g === 'pool' && b[0] === 0 && mine && cue)).concat(mine && !spots ? (g === 'pool' ? (cue ? [[0, cue[0], cue[1]]] : []) : g === 'carrom' ? [[0, x, home[1]]] : [[me * 10 + s.thrown[me], x, 118]]) : []);

  const note = (seat: number) => {
    if (g === 'slide') return `⭐ ${n(s.pts[seat])}${s.balls.length ? ` ${signed(rules.slide.now(s)[seat])}` : ''} · ${'●'.repeat(rules.slide.DISCS - s.thrown[seat])}`;
    if (g === 'carrom') return `${seat ? '⚫' : '⚪'} ${n(s.left[seat])}${s.queen === seat ? ' · 👑' : ''}`;
    return s.group[seat] ? `${t(`pool_${s.group[seat]}`)} · ${n(s.left[seat])}` : t('pool_open');
  };

  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={note} />
      <div class={`cloth cloth-${g}`}>
        <Scene w={vw} h={vh} cls={`tbl-${g}`} onDown={mine ? point : undefined} onMove={mine ? point : undefined}>
          {g === 'pool' && (
            <>
              <rect width={vw} height={vh} rx="3" class="p-cloth" />
              <line x1="0" x2={vw} y1={vh - 50} y2={vh - 50} class="p-line" />
              {(W.pockets as number[][]).map(([a, b, r]) => { const [p, q] = view(a, b); return <circle key={`${a}${b}`} cx={p} cy={q} r={r - 0.6} fill="#0b0f16" />; })}
            </>
          )}
          {g === 'carrom' && (
            <>
              <rect width="100" height="100" rx="2" fill="#e8c78c" />
              <rect x="14" y="14" width="72" height="72" fill="none" stroke="#a5672f" stroke-width=".5" />
              <circle cx="50" cy="50" r="13" fill="none" stroke="#a5672f" stroke-width=".6" /><circle cx="50" cy="50" r="2.6" fill="#c0392b" opacity=".5" />
              {rules.LINE.map((y: number) => <g key={y} stroke="#8c4a1f" stroke-width=".5"><line x1="20" x2="80" y1={y - 2.6} y2={y - 2.6} /><line x1="20" x2="80" y1={y + 2.6} y2={y + 2.6} /></g>)}
              {(W.pockets as number[][]).map(([a, b, r]) => <circle key={`${a}${b}`} cx={a} cy={b} r={r} fill="#2a1609" />)}
            </>
          )}
          {g === 'slide' && (
            <>
              <rect width={vw} height={vh} fill="#120b33" />
              {(W.rings as number[][]).slice().reverse().map(([r, p], i) => <circle key={r} cx={W.cx} cy={W.cy} r={r} fill={['#23175c', '#34207f', '#5a2bb0', '#ff4fb0'][i]} stroke="#8c6bff" stroke-width=".35" data-p={p} />)}
              {(W.rings as number[][]).map(([r, p]) => <text key={r} x={W.cx} y={W.cy + r - 1.6} class="ring-n">{n(p)}</text>)}
              <line x1="0" x2={vw} y1="96" y2="96" stroke="#8c6bff" stroke-width=".5" stroke-dasharray="2 2" />
            </>
          )}
          {lines}
          {shown.map(([id, bx, by]) => {
            const [a, b] = view(bx, by);
            const r = radius(id);
            if (g === 'pool') {
              return (
                <g key={id} transform={`translate(${a} ${b})`}>
                  <circle r={r} fill={id > 8 ? '#fdfdf8' : colorOf(id)} class="ball" />
                  {id > 8 && <path d={`M${-r * 0.92} ${-r * 0.4}H${r * 0.92}V${r * 0.4}H${-r * 0.92}Z`} fill={colorOf(id)} />}
                  {id > 0 && <><circle r={r * 0.5} fill="#fff" /><text y={r * 0.27} class="ball-n">{id}</text></>}
                  <circle cx={-r * 0.32} cy={-r * 0.38} r={r * 0.24} fill="#fff" opacity=".55" />
                </g>
              );
            }
            if (g === 'carrom') return <g key={id} transform={`translate(${a} ${b})`}><circle r={r} fill={id === 0 ? '#3aa7ff' : id === 10 ? '#d62839' : id < 10 ? '#fbf6ea' : '#26232e'} class="ball" stroke={id === 0 ? '#fff' : 'rgba(0,0,0,.25)'} stroke-width=".4" /><circle r={r * 0.58} fill="none" stroke={id > 10 ? '#fff' : '#000'} stroke-opacity=".28" stroke-width=".35" /></g>;
            const c = COLORS[rules.discSeat(id) ? 3 : 0];
            return <g key={id} transform={`translate(${a} ${b})`}><circle r={r + 1} fill={c} opacity=".28" /><circle r={r} fill={c} class="ball" /><circle r={r * 0.5} fill="#fff" opacity=".75" /></g>;
          })}
        </Scene>
        <Banner text={banner} />
      </div>
      <p class="hint center turn-line">{placing && mine ? t('pool_place') : animating ? ' ' : mine ? t(g === 'slide' ? 'slide_hint' : 'aim_hint') : turnLine(room)}</p>
      {mine && placing && <div class="acts row"><button class="btn primary" onClick={() => { haptic.tap(); setPlacing(false); }}>{t('pool_place_ok')}</button></div>}
      {mine && !placing && (
        <Trigger power={power} setPower={setPower} turn={turn} onShoot={shoot} busy={busy || !free} label={t('shoot')}>
          {g !== 'pool' && <Slide label={t('position')} value={flip ? W.w - x : x} min={g === 'carrom' ? 20 : 8} max={g === 'carrom' ? 80 : 52} step={0.5} show="" onInput={(v) => { setX(flip ? W.w - v : v); }} />}
        </Trigger>
      )}
    </div>
  );
}
