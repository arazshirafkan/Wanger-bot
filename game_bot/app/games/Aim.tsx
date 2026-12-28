// The throwing games. Darts, archery and the penalty taker: hold, steady the swaying hand, let go. Hoops, cup
// toss and roll-up: pull the ball back like a sling and let go. The server decides where it lands.
import type { ComponentChildren, JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/aim.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button } from '../ui';
import { myTurn } from '../useRoom';
import { COLORS, TablePlayers, turnLine, useSays } from './common';
import { Banner, useReplay } from './kit';
import { Scene, useFlight, useSway } from './sim';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Pt = [number, number];
const Pop = ({ x, y, text, bad }: { x: number; y: number; text: string; bad?: boolean }) => <text x={x} y={y} class={`pop-n${bad ? ' bad' : ''}`}>{text}</text>;
const Mark = ({ at }: { at: Pt }) => <g transform={`translate(${at[0]} ${at[1]})`} class="mark"><circle r="11" /><path d="M-16 0H-6M6 0H16M0-16V-6M0 6V16" /><circle r="1.6" class="dot" /></g>;
const line = (room: any, mine: boolean, animating: boolean, hint: string) => <p class="hint center turn-line">{animating ? ' ' : mine ? hint : turnLine(room)}</p>;

/* ---------- darts and archery ---------- */

const C: Pt = [160, 158];
const DR = 128;
const polar = (deg: number, r: number): Pt => [C[0] + Math.sin((deg * Math.PI) / 180) * r, C[1] - Math.cos((deg * Math.PI) / 180) * r];
const wedge = (i: number, r0: number, r1: number) => {
  const [a, b, c, d] = [polar(i * 18 - 9, r1), polar(i * 18 + 9, r1), polar(i * 18 + 9, r0), polar(i * 18 - 9, r0)];
  return `M${a}A${r1} ${r1} 0 0 1 ${b}L${c}A${r0} ${r0} 0 0 0 ${d}Z`;
};
const DartBoard = () => (
  <>
    <circle cx={C[0]} cy={C[1]} r={DR + 24} fill="#15131c" />
    {(rules.WEDGE as number[]).map((v, i) => {
      const [tx, ty] = polar(i * 18, DR + 12);
      const [k0, k1] = i % 2 ? ['#f3ead7', '#1f9d55'] : ['#26232e', '#e23b4e'];
      return (
        <g key={v}>
          <path d={wedge(i, rules.RINGS.outer * DR, DR)} fill={k0} />
          <path d={wedge(i, rules.RINGS.treble[0] * DR, rules.RINGS.treble[1] * DR)} fill={k1} />
          <path d={wedge(i, rules.RINGS.double[0] * DR, DR)} fill={k1} />
          <text x={tx} y={ty + 4.5} class="dart-n">{v}</text>
        </g>
      );
    })}
    <circle cx={C[0]} cy={C[1]} r={rules.RINGS.outer * DR} fill="#1f9d55" /><circle cx={C[0]} cy={C[1]} r={rules.RINGS.bull * DR} fill="#e23b4e" />
  </>
);
const RINGS = ['#f6f3ea', '#f6f3ea', '#2b2a33', '#2b2a33', '#3a8ee6', '#3a8ee6', '#e5484d', '#e5484d', '#ffd447', '#ffd447'];
const Target = () => <>{RINGS.map((c, i) => <circle key={i} cx={C[0]} cy={C[1]} r={DR * (1 - i / 10)} fill={c} stroke={i === 2 || i === 3 ? '#666' : '#0003'} stroke-width=".8" />)}<circle cx={C[0]} cy={C[1]} r="2" fill="#0007" /></>;
const Dart = ({ x, y, c, fresh }: { x: number; y: number; c: string; fresh?: boolean }) => <g transform={`translate(${C[0] + x * DR} ${C[1] + y * DR})`}><g class={fresh ? 'dart fresh' : 'dart'}><path d="M0 0 7 15" stroke="#cfd3dc" stroke-width="2.4" /><path d="M6 13 3 25 11 30 14 18Z" fill={c} /><circle r="1.8" fill="#fff" /></g></g>;

function Board({ room, busy, move }: BoardProps) {
  const s = room.state;
  const arrows = room.game === 'archery';
  const [says, say] = useSays();
  const [thrown, setThrown] = useState<any[]>([]);
  const [banner, setBanner] = useState('');
  const animating = useReplay(room, (e) => {
    if (e.type === 'dart' || e.type === 'throw') {
      setThrown((list) => (list.length && (list[0].seat !== e.seat || list.length >= 3) ? [e] : list.concat([e])));
      haptic.soft();
      say(e.seat, e.bust ? t('darts_bust') : `+${n(e.p)}`);
      if (e.bust) { setBanner(t('darts_bust')); return 1500; }
      return e.seat === room.you ? 500 : 850;
    }
    return 0;
  }, () => setBanner(''));
  const mine = myTurn(room) && !animating && !busy;
  const { mark, bind } = useSway(arrows ? 11 : 10, 44, (x, y) => { haptic.medium(); move({ type: 'throw', x: (x - C[0]) / DR, y: (y - C[1]) / DR }); });
  const last = thrown[thrown.length - 1];
  const done = arrows ? s.thrown : null;
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(x) => (arrows ? <>🎯 {n(s.pts[x])} · {n(done[x])}/{n(rules.archery.EACH)}</> : <>{t('darts_left', { n: s.pts[x] })}</>)} />
      <div class={`cloth cloth-${room.game}`}>
        <Scene w={320} h={320} {...(mine ? bind : {})}>
          {arrows ? <Target /> : <DartBoard />}
          {thrown.map((e, i) => <Dart key={e.n} x={e.x} y={e.y} c={COLORS[e.seat]} fresh={i === thrown.length - 1} />)}
          {last && <Pop key={last.n} x={C[0] + last.x * DR} y={C[1] + last.y * DR - 14} text={!arrows && last.k > 1 && last.p !== 50 ? `×${n(last.k)} = ${n(last.p)}` : n(last.p)} bad={!last.p} />}
          {mark && <Mark at={mark} />}
          {arrows && <g transform="translate(160 14)" class="wind"><rect x="-52" y="-11" width="104" height="22" rx="11" /><text y="4.6">{s.wind === 0 ? '·' : s.wind > 0 ? '→'.repeat(Math.ceil(s.wind * 3)) : '←'.repeat(Math.ceil(-s.wind * 3))} {n(Math.abs(Math.round(s.wind * 10)))}</text></g>}
        </Scene>
        <Banner text={banner} />
      </div>
      {line(room, mine, animating, t(arrows ? 'archery_hint' : 'throw_hint'))}
      {!arrows && s.turn >= 0 && <div class="dart-turn">{[0, 1, 2].map((i) => <span key={i}>{s.thrown[i] ? n(s.thrown[i][2]) : '·'}</span>)}</div>}
    </div>
  );
}

/* ---------- pull back and let go ---------- */

type Cfg = {
  h: number;
  ball: (place: number) => [number, number, number];
  land: (pull: Pt, ball: number[]) => Pt;
  screen: (x: number, y: number) => [number, number, number];
  arc: number;
  back: (s: any, seat: number) => JSX.Element;
  front?: () => JSX.Element;
  draw: (r: number) => JSX.Element;
  per: number;
};
const BasketBall = (r: number) => <><circle r={r} fill="#ef7d22" /><path d={`M${-r} 0H${r}M0 ${-r}V${r}M${-r * 0.7} ${-r * 0.7}Q0 0 ${-r * 0.7} ${r * 0.7}M${r * 0.7} ${-r * 0.7}Q0 0 ${r * 0.7} ${r * 0.7}`} stroke="#7c3307" stroke-width={r * 0.1} fill="none" /></>;
const WhiteBall = (r: number) => <><circle r={r} fill="#fff" /><circle cx={-r * 0.3} cy={-r * 0.35} r={r * 0.35} fill="#e6ecff" /></>;
const WoodBall = (r: number) => <><circle r={r} fill="#b0682f" /><circle cx={-r * 0.3} cy={-r * 0.35} r={r * 0.35} fill="#e2a468" /></>;
const cupAt = (x: number, y: number): [number, number, number] => { const k = 0.86 + y * 0.22; return [160 + x * 190 * k, 210 + y * 150, k]; };
const rampAt = (x: number, y: number): [number, number, number] => [160 + x * 122, 152 + y * 118, 1];

const CFG: Record<string, Cfg> = {
  hoops: {
    h: 380, arc: 120, per: 2, draw: BasketBall,
    ball: (k) => { const [far, side] = rules.PLACES[Math.min(4, k)]; return [160 + side * 150, 330 - far * 52, 25 - far * 8]; },
    land: ([a, b], ball) => [(a - (160 - ball[0]) * 0.35) / 34, (b - (ball[1] - 112) * 0.46) / 44],
    screen: (x, y) => [160 + x * 74, 112 + (y > 0 ? -y * 26 : -y * 66), 0.62],
    back: () => (
      <>
        <rect width="320" height="380" fill="#241a52" /><rect y="250" width="320" height="130" fill="#c98144" /><path d="M0 250H320M40 380 100 250M280 380 220 250" stroke="#fff" stroke-opacity=".5" stroke-width="2" fill="none" />
        <rect x="155" y="118" width="10" height="134" fill="#3b3470" /><rect x="100" y="34" width="120" height="82" rx="6" fill="#fff" /><rect x="136" y="66" width="48" height="36" fill="none" stroke="#e23b4e" stroke-width="4" />
        <ellipse cx="160" cy="112" rx="27" ry="8" fill="none" stroke="#e8542a" stroke-width="4.5" />
      </>
    ),
    front: () => <><path d="M133 113 141 146H179L187 113M145 118 150 146M160 120V146M175 118 170 146M136 126H184M139 137H181" stroke="#fff" stroke-width="1.6" fill="none" opacity=".85" /><path d="M133 112A27 8 0 0 0 187 112" fill="none" stroke="#e8542a" stroke-width="4.5" /></>,
  },
  cups: {
    h: 380, arc: 110, per: 2, draw: WhiteBall,
    ball: () => [160, 342, 13],
    land: ([a, b]) => [a / 62, 1.05 - b / 68],
    screen: cupAt,
    back: (s, seat) => (
      <>
        <rect width="320" height="380" fill="#1c1a3c" /><polygon points="62,96 258,96 306,380 14,380" fill="#2f7d5b" stroke="#fff" stroke-opacity=".6" stroke-width="3" /><path d="M160 96V380" stroke="#fff" stroke-opacity=".35" stroke-width="2" />
        {(s.cups[seat] as number[]).slice().sort((a, b) => rules.CUPS[a][1] - rules.CUPS[b][1]).map((i) => { const [x, y, k] = cupAt(rules.CUPS[i][0], rules.CUPS[i][1]); return <g key={i} transform={`translate(${x} ${y}) scale(${k * 1.2})`}><path d="M-25-2-18 40Q0 47 18 40L25-2Z" fill="#e23b4e" /><path d="M-22 14Q0 21 22 14L21 21Q0 28-21 21Z" fill="#fff" opacity=".85" /><ellipse rx="25" ry="9" fill="#fff" /><ellipse rx="21.5" ry="7" fill="#5a1420" /></g>; })}
      </>
    ),
  },
  skee: {
    h: 380, arc: 26, per: 3, draw: WoodBall,
    ball: () => [160, 350, 12],
    land: ([a, b]) => [a / 78, 1.12 - b / 58],
    screen: rampAt,
    back: () => (
      <>
        <rect width="320" height="380" fill="#1b1140" /><rect x="26" y="20" width="268" height="260" rx="18" fill="#7b3fe4" /><rect x="34" y="28" width="252" height="244" rx="14" fill="#4c22a0" /><path d="M70 280H250L230 380H90Z" fill="#d6964f" /><path d="M70 280H250V288H70Z" fill="#8a5325" />
        {(rules.RAMP as number[][]).slice().reverse().map(([x, y, r, p]) => { const [a, b] = rampAt(x, y); return <g key={`${x}${y}`}><ellipse cx={a} cy={b} rx={r * 122 + 5} ry={r * 118 + 5} fill={p === 100 ? '#ffd447' : '#fff'} /><ellipse cx={a} cy={b} rx={r * 122} ry={r * 118} fill="#1b0b45" /><text x={a} y={b + (p === 20 ? 40 : 6)} class="skee-n">{n(p)}</text></g>; })}
      </>
    ),
  },
};

function Thrower({ room, busy, move }: BoardProps) {
  const s = room.state;
  const g = room.game as string;
  const c = CFG[g];
  const me = Math.max(room.you, 0);
  const [says, say] = useSays();
  const [ev, setEv] = useState<any>(null);
  const [landed, setLanded] = useState(false);
  const [banner, setBanner] = useState('');
  const fly = useFlight();
  const timer = useRef(0);
  const animating = useReplay(room, (e) => {
    if (e.type === 'throw' || e.type === 'toss') {
      setEv(e);
      setLanded(false);
      const time = fly.go(e.seat === room.you ? 720 : 800);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        setLanded(true);
        const p = e.type === 'toss' ? (e.cup >= 0 ? 1 : 0) : e.p;
        if (p) haptic.success(); else haptic.warning();
        say(e.seat, p ? `+${n(p)}` : t('missed'));
      }, time);
      return time + 700;
    }
    if (e.type === 'again') { setBanner(t('cups_again')); return 1200; }
    return 0;
  }, () => { setEv(null); fly.clear(); setBanner(''); });
  const mine = myTurn(room) && !animating && !busy;
  const seat = ev ? ev.seat : s.turn >= 0 ? s.turn : me;
  const place = g === 'hoops' ? (ev ? ev.place : Math.floor((s.thrown[seat] || 0) / 2)) : 0;
  const [bx, by, br] = c.ball(place);
  const [pull, setPull] = useState<Pt | null>(null);
  const from = useRef<Pt>([0, 0]);
  const bind = {
    onDown: (x: number, y: number) => { from.current = [x, y]; setPull([0, 0]); haptic.tap(); },
    onMove: (x: number, y: number) => setPull([from.current[0] - x, y - from.current[1]]),
    onUp: () => {
      const p = pull;
      setPull(null);
      if (!p || p[1] < 18) return;
      const [x, y] = c.land(p, [bx, by]);
      haptic.medium();
      move({ type: 'throw', x, y });
    },
  };
  const path = (x: number, y: number, k: number): [number, number, number] => {
    const [ex, ey, size] = c.screen(x, y);
    const top = Math.min(by, ey) - c.arc;
    const q = (a: number, b: number, d: number) => (1 - k) * (1 - k) * a + 2 * (1 - k) * k * b + k * k * d;
    return [q(bx, (bx + ex) / 2, ex), q(by, top, ey), 1 + (size - 1) * k];
  };
  const now = ev && fly.k >= 0 ? path(ev.x, ev.y, fly.k) : null;
  const scored = ev && (ev.type === 'toss' ? ev.cup >= 0 : ev.p > 0);
  const [lx, ly] = ev ? c.screen(ev.x, ev.y) : [0, 0];
  /* the cup that is being hit stays until the ball is in */
  const shown = ev && ev.type === 'toss' && ev.cup >= 0 && !landed ? { ...s, cups: s.cups.map((q: number[], i: number) => (i === ev.seat && !q.includes(ev.cup) ? q.concat([ev.cup]) : q)) } : s;
  const Ball = ({ x, y, k }: { x: number; y: number; k: number }) => <g transform={`translate(${x} ${y}) scale(${k})`} class="thrown">{c.draw(br)}</g>;
  const preview = pull && pull[1] > 18 ? c.land(pull, [bx, by]) : null;
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(x) => (g === 'cups' ? <>🥤 {t('cups_left', { n: s.cups[x].length })}</> : <>⭐ {n(s.pts[x])} · {n(s.thrown[x])}/{n((rules as any)[g].EACH)}{s.streak[x] >= 2 ? ' 🔥' : ''}</>)} />
      <div class={`cloth cloth-${g}`}>
        <Scene w={320} h={c.h} {...(mine ? bind : {})}>
          {c.back(shown, seat)}
          {now && !landed && c.front && fly.k < 0.9 && c.front()}
          {now && !(landed && scored) && <Ball x={now[0]} y={now[1]} k={now[2]} />}
          {landed && scored && <g class="drop"><Ball x={lx} y={ly} k={c.screen(ev.x, ev.y)[2]} /></g>}
          {c.front && !(now && !landed && fly.k < 0.9) && c.front()}
          {landed && ev && <Pop key={ev.n} x={lx} y={ly - 22} text={ev.type === 'toss' ? (scored ? '🎉' : t('missed')) : ev.p ? `+${n(ev.p)}` : t('missed')} bad={!scored} />}
          {!ev && room.status === 'playing' && <Ball x={bx - (pull ? pull[0] * 0.22 : 0)} y={by + (pull ? Math.max(0, pull[1]) * 0.22 : 0)} k={1} />}
          {preview && [1, 2, 3, 4, 5, 6].map((i) => { const [x, y] = path(preview[0], preview[1], i * 0.075); return <circle key={i} cx={x} cy={y} r={3.4 - i * 0.3} class="trace" />; })}
          {pull && <line x1={bx} y1={by} x2={bx - pull[0]} y2={by + pull[1]} class="sling" />}
        </Scene>
        <Banner text={banner} />
        {g === 'cups' && room.status === 'playing' && <span class="corner-tag">{'●'.repeat(s.balls)}</span>}
      </div>
      {line(room, mine, animating, t('pull_hint'))}
    </div>
  );
}

/* ---------- penalties ---------- */

const GX = (x: number) => 160 + x * 118;
const GY = (y: number) => 152 - y * 102;
function Keeper({ x, y, lean }: { x: number; y: number; lean: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${lean})`} class="keeper">
      <rect x="-11" y="-14" width="22" height="28" rx="7" fill="#ffd447" /><circle cy="-23" r="8.5" fill="#f2c199" /><path d="M-8-26Q0-36 8-26Z" fill="#3a2a1c" />
      <path d="M-9-10-22-30M9-10 22-30" stroke="#ffd447" stroke-width="7" stroke-linecap="round" /><circle cx="-23" cy="-32" r="5.5" fill="#fff" /><circle cx="23" cy="-32" r="5.5" fill="#fff" />
      <path d="M-5 13-7 32M5 13 7 32" stroke="#26315c" stroke-width="8" stroke-linecap="round" />
    </g>
  );
}
function Penalty({ room, busy, move }: BoardProps) {
  const s = room.state;
  const [says, say] = useSays();
  const [ev, setEv] = useState<any>(null);
  const [banner, setBanner] = useState('');
  const fly = useFlight();
  const animating = useReplay(room, (e) => {
    if (e.type !== 'kick') return 0;
    setEv(e);
    setBanner('');
    const time = fly.go(620);
    window.setTimeout(() => {
      setBanner(t(`pen_${e.how}`));
      say(e.seat, e.how === 'goal' ? '⚽' : '✖');
      if ((e.how === 'goal') === (e.seat === room.you)) haptic.success(); else haptic.warning();
    }, time);
    return time + 1500;
  }, () => { setEv(null); fly.clear(); setBanner(''); });
  const mine = myTurn(room) && !animating && !busy;
  const kicks = mine && s.shooter === room.you;
  const saves = mine && !kicks;
  const [pick, setPick] = useState<number | null>(null);
  const { mark, bind } = useSway(11, 46, (x, y) => { haptic.medium(); move({ type: 'throw', x: (x - 160) / 118, y: (152 - y) / 102 }); });
  const k = ev ? Math.max(0, fly.k) : 0;
  const end: Pt = ev ? [GX(ev.x), GY(ev.y)] : [160, 262];
  const ball: Pt = [160 + (end[0] - 160) * k, 262 + (end[1] - 262) * k - Math.sin(k * Math.PI) * 14];
  const dive: Pt = ev ? [GX(rules.DIVES[ev.dive][0]), GY(rules.DIVES[ev.dive][1])] : [160, 118];
  const kk = Math.min(1, k * 1.25);
  const waits = room.you >= 0 && room.status === 'playing' && !animating && !mine;
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(x) => <span class="pens">{Array.from({ length: Math.max(5, s.shots[x].length) }, (_, i) => <i key={i} class={s.shots[x][i] === undefined ? '' : s.shots[x][i] ? 'in' : 'out'} />)}</span>} />
      <div class={`cloth cloth-penalty${kicks ? ' live' : ''}`}>
        <Scene w={320} h={290} {...(kicks ? bind : {})}>
          <rect width="320" height="290" fill="#2c9a4b" /><rect width="320" height="120" fill="#17244f" />
          {Array.from({ length: 40 }, (_, i) => <circle key={i} cx={(i * 47) % 320} cy={10 + ((i * 31) % 44)} r="4.4" fill={['#ff8fa3', '#8ecbff', '#ffe08a', '#c6b3ff'][i % 4]} opacity=".5" />)}
          <path d="M0 152H320M22 152 0 205M298 152 320 205" stroke="#fff" stroke-width="2.4" fill="none" opacity=".8" />
          <g stroke="#fff" stroke-opacity=".35" stroke-width=".8">{Array.from({ length: 16 }, (_, i) => <line key={i} x1={42 + i * 15.7} x2={42 + i * 15.7} y1="50" y2="152" />)}{Array.from({ length: 7 }, (_, i) => <line key={`h${i}`} x1="42" x2="278" y1={50 + i * 15} y2={50 + i * 15} />)}</g>
          <path d="M42 153V49H278V153" fill="none" stroke="#fff" stroke-width="5.5" />
          <Keeper x={160 + (dive[0] - 160) * kk} y={118 + (dive[1] - 104) * kk * 0.8} lean={ev ? rules.DIVES[ev.dive][0] * 88 * kk : 0} />
          {saves && (rules.DIVES as number[][]).map(([x, y], i) => <g key={i} class={`dive${pick === i ? ' on' : ''}`} onClick={() => { haptic.select(); setPick(i); }}><circle cx={GX(x)} cy={GY(y)} r="22" /><text x={GX(x)} y={GY(y) + 6}>🧤</text></g>)}
          <ellipse cx="160" cy="272" rx="7" ry="2.4" fill="#fff" opacity=".8" />
          <g transform={`translate(${ball[0]} ${ball[1]}) scale(${1 - k * 0.42})`}><circle r="12" fill="#fff" stroke="#222" stroke-width="1" /><path d="M0-5 4.8-1.5 3 4H-3L-4.8-1.5Z" fill="#222" /></g>
          {mark && <Mark at={mark} />}
        </Scene>
        <Banner text={banner} />
      </div>
      <p class="hint center turn-line">{kicks ? t('pen_shoot') : saves ? t('pen_save') : waits ? t('pen_wait') : ' '}</p>
      {saves && <div class="acts"><Button block disabled={busy || pick === null} onClick={() => { haptic.medium(); move({ type: 'dive', i: pick }); setPick(null); }}>{t('pen_dive')}</Button></div>}
    </div>
  );
}

export default function Aim(p: BoardProps): ComponentChildren {
  const g = p.room.game;
  if (g === 'darts' || g === 'archery') return <Board {...p} />;
  if (g === 'penalty') return <Penalty {...p} />;
  return <Thrower {...p} />;
}
