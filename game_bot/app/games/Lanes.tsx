// Bowling (the lane in perspective) and mini golf (from above).
import { useEffect, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/lanes.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { myTurn } from '../useRoom';
import { COLORS, nameOf, TablePlayers, turnLine, useSays } from './common';
import { Banner, useReplay } from './kit';
import { Scene, Slide, type Spot, Trigger, useShots } from './sim';

/* eslint-disable @typescript-eslint/no-explicit-any */

/* the lane's perspective: y 144 (near) … 0 (far) */
const eye = (y: number) => 1 / (1 + (150 - y) * 0.0115);
const px = (x: number, y: number) => 100 + (x - 21) * 4.1 * eye(y);
const py = (y: number) => 40 + 196 * (eye(y) - eye(0)) / (1 - eye(0));

function Bowling({ room, busy, move }: BoardProps) {
  const s = room.state;
  const [says, say] = useSays();
  const [banner, setBanner] = useState('');
  const [standing, setStanding] = useState<number[]>(s.standing);
  const { spots, play, clear } = useShots((e) => { if (e.t === 'hit') haptic.soft(); });
  const animating = useReplay(room, (e) => {
    if (e.type === 'shot') {
      setStanding(e.standing);
      const time = play(rules.LANE, rules.bowl(e.standing, e.x, e.v[0], e.v[1], e.curve), 1.4);
      window.setTimeout(() => say(e.seat, n(e.down)), time - 100);
      return Math.min(2600, time) + 500;
    }
    if (e.type === 'strike' || e.type === 'spare') { setBanner(t(`bowl_${e.type}`)); haptic.success(); return 1300; }
    return 0;
  }, () => { clear(); setBanner(''); setStanding(s.standing); });
  const mine = myTurn(room) && !animating;
  const [x, setX] = useState(21);
  const [to, setTo] = useState(24);
  const [curve, setCurve] = useState(0);
  const at: Spot[] = spots || (standing.map((i) => [i + 1, rules.PINS[i][0], rules.PINS[i][1] + 6]) as Spot[]);
  const a = (to - x) / (144 - 40);
  const pins = at.filter(([id]) => id > 0).sort((p, q) => p[2] - q[2]);
  const ball = at.find(([id]) => id === 0) || (mine ? [0, x, 140] as Spot : null);
  /* the path the ball would take, bend included */
  const path = Array.from({ length: 12 }, (_, i) => { const y = 140 - i * 9; const k = (140 - y) / 100; return `${px(x + a * (140 - y) + curve * 15 * k * k, y)},${py(y)}`; }).join(' ');
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(seat) => <>🎳 {n(s.pts[seat])}</>} />
      <div class="bowl-card">{(s.active as number[]).map((seat) => {
        const r = s.rolls[seat] as number[];
        const sums = rules.bowlingScore(r)[0] as (number | null)[];
        const cells: string[] = [];
        for (let f = 0, i = 0; f < rules.bowling.FRAMES; f += 1) {
          const last = f === rules.bowling.FRAMES - 1;
          const own = last ? r.slice(i) : r[i] === 10 ? [10] : r.slice(i, i + 2);
          i += r[i] === 10 ? 1 : 2;
          cells.push(own.map((v, k) => (v === 10 && (k === 0 || last) ? 'X' : k > 0 && v + own[k - 1] === 10 && own[k - 1] !== 10 ? '/' : v === 0 ? '–' : n(v))).join(' '));
        }
        return <div key={seat} class={seat === s.turn ? 'on' : ''}><i style={{ background: COLORS[seat] }} />{cells.map((c, f) => <span key={f}>{c || ' '}<b>{sums[f] === null ? '' : n(sums[f] as number)}</b></span>)}</div>;
      })}</div>
      <div class="cloth cloth-bowling">
        <Scene w={200} h={240} onDown={mine ? (sx) => setTo(Math.max(4, Math.min(38, 21 + (sx - 100) / (4.1 * eye(40) * 1)))) : undefined} onMove={mine ? (sx) => setTo(Math.max(4, Math.min(38, 21 + (sx - 100) / (4.1 * eye(40) * 1)))) : undefined}>
          <defs><linearGradient id="lane" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a9713a" /><stop offset="1" stop-color="#f0c58a" /></linearGradient></defs>
          <rect width="200" height="240" fill="#1a1240" />
          <rect y="0" width="200" height="34" fill="#2b1d66" /><text x="100" y="22" class="neon">★ {t('game_bowling')} ★</text>
          <polygon points={`${px(-3, 0)},${py(0)} ${px(45, 0)},${py(0)} ${px(45, 150)},${py(150)} ${px(-3, 150)},${py(150)}`} fill="#0d0826" />
          <polygon points={`${px(0, 0)},${py(0)} ${px(42, 0)},${py(0)} ${px(42, 150)},${py(150)} ${px(0, 150)},${py(150)}`} fill="url(#lane)" />
          {[7, 14, 21, 28, 35].map((q) => <line key={q} x1={px(q, 0)} y1={py(0)} x2={px(q, 150)} y2={py(150)} stroke="#7a4a1e" stroke-opacity=".28" stroke-width=".6" />)}
          {[9, 15, 21, 27, 33].map((q, i) => <polygon key={q} points={`${px(q, 96 - Math.abs(i - 2) * -4)},${py(94 + Math.abs(i - 2) * 4)} ${px(q - 1, 100)},${py(100 + Math.abs(i - 2) * 4)} ${px(q + 1, 100)},${py(100 + Math.abs(i - 2) * 4)}`} fill="#7a3a12" opacity=".7" />)}
          {mine && !spots && <polyline points={path} class="aim-line" />}
          {pins.map(([id, bx, by]) => {
            const k = eye(by) * 1.55;
            const home = rules.PINS[id - 1];
            const moved = Math.abs(bx - home[0]) + Math.abs(by - home[1] - 6) > 0.6;
            return <g key={id} transform={`translate(${px(bx, by)} ${py(by)}) scale(${k}) rotate(${moved ? (bx > home[0] ? 78 : -78) : 0})`} class="pin"><path d="M-3.6 0C-5-5-3-9-2-13-3-17-2-20 0-20S3-17 2-13C3-9 5-5 3.6 0Z" fill="#fffdf6" stroke="#c9bfae" stroke-width=".4" /><path d="M-2.2-13.4H2.2M-2.3-12H2.3" stroke="#e23b4e" stroke-width=".9" /></g>;
          })}
          {ball && <g transform={`translate(${px(ball[1], ball[2])} ${py(ball[2]) - 8 * eye(ball[2]) * 1.6}) scale(${eye(ball[2]) * 1.6})`}><circle r="10" fill="#6d3bff" /><circle cx="-3" cy="-4" r="1.5" fill="#1a0d4a" /><circle cx="1.4" cy="-4.6" r="1.5" fill="#1a0d4a" /><circle cx="-.6" cy="-.6" r="1.5" fill="#1a0d4a" /><circle cx="-4" cy="-5" r="3" fill="#fff" opacity=".35" /></g>}
        </Scene>
        <Banner text={banner} />
      </div>
      <p class="hint center turn-line">{animating ? ' ' : mine ? t('bowl_hint') : turnLine(room)}</p>
      {mine && (
        <Trigger onShoot={() => { haptic.medium(); move({ type: 'roll', x, a, c: curve }); }} busy={busy} label={t('bowl_roll')}>
          <Slide label={t('position')} value={x} min={5} max={37} step={0.5} show="" onInput={setX} />
          <Slide label={t('bowl_curve')} value={curve} min={-1} max={1} step={0.05} show="" onInput={setCurve} />
        </Trigger>
      )}
    </div>
  );
}

function Golf({ room, busy, move }: BoardProps) {
  const s = room.state;
  const [says, say] = useSays();
  const [banner, setBanner] = useState('');
  const [course, setCourse] = useState(s.course[s.hole]);
  const { spots, play, clear } = useShots((e) => { if (e.t === 'wall') haptic.soft(); if (e.t === 'in') haptic.success(); });
  const [who, setWho] = useState(-1);
  const animating = useReplay(room, (e) => {
    if (e.type === 'shot') {
      setCourse(e.i);
      setWho(e.seat);
      const time = play(rules.greenOf(e.i), [{ id: 0, x: e.from[0], y: e.from[1], vx: e.v[0], vy: e.v[1], r: rules.GREEN.r }]);
      window.setTimeout(() => { if (e.in) say(e.seat, `⛳ ${t('golf_in')}`); if (e.wet) say(e.seat, `💦 ${t('golf_wet')}`); }, time - 80);
      return time + 300;
    }
    if (e.type === 'holed') { setBanner((s.active as number[]).map((x) => `${nameOf(room, x)} ${n(e.card[x])}`).join(' · ')); return 2000; }
    if (e.type === 'tee') { setBanner(t('golf_hole', { n: e.hole + 1 })); setCourse(s.course[e.hole]); return 900; }
    return 0;
  }, () => { clear(); setWho(-1); setBanner(''); setCourse(s.course[s.hole]); });
  const mine = myTurn(room) && !animating;
  const h: any = rules.HOLES[course];
  const [bx, by] = s.at[Math.max(room.you, 0)] || h.tee;
  const [aim, setAim] = useState<number | null>(null);
  const [power, setPower] = useState(0.55);
  useEffect(() => setAim(null), [room.ver]);
  const angle = aim ?? Math.atan2(h.hole[1] - by, h.hole[0] - bx);
  const point = (x: number, y: number) => { if ((x - bx) ** 2 + (y - by) ** 2 > 16) setAim(Math.atan2(y - by, x - bx)); };
  const R = rules.GREEN.r;
  const box = ([x0, y0, x1, y1]: number[]) => ({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(seat) => <>⛳ {n(s.pts[seat])} · {t('golf_strokes', { n: s.strokes[seat] })}</>} mark={(x) => (s.done[x] ? 'gone' : '')} />
      <div class="cloth cloth-golf">
        <Scene w={100} h={150} onDown={mine ? point : undefined} onMove={mine ? point : undefined}>
          <defs><pattern id="grass" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="#3fae58" /><rect width="10" height="20" fill="#49bb63" /></pattern></defs>
          <rect width="100" height="150" fill="url(#grass)" />
          {(h.sand || []).map((q: number[], i: number) => <rect key={i} {...box(q)} rx="5" fill="#ecd69a" />)}
          {(h.water || []).map((q: number[], i: number) => <rect key={i} {...box(q)} rx="5" fill="#3aa0e8" stroke="#bfe6ff" stroke-width=".8" />)}
          {h.walls.map((q: number[], i: number) => <g key={i}><rect {...box(q)} y={q[1] + 1.4} fill="#000" opacity=".25" /><rect {...box(q)} rx="1" fill="#a86a3a" /><rect x={q[0]} y={q[1]} width={q[2] - q[0]} height="1.4" fill="#d79a62" /></g>)}
          <rect x={h.tee[0] - 6} y={h.tee[1] - 4} width="12" height="8" rx="2" fill="#2c8a43" />
          <circle cx={h.hole[0]} cy={h.hole[1]} r={rules.GREEN.hole} fill="#10261a" />
          <g><line x1={h.hole[0]} x2={h.hole[0]} y1={h.hole[1]} y2={h.hole[1] - 15} stroke="#fff" stroke-width=".9" /><path d={`M${h.hole[0]} ${h.hole[1] - 15}l9 3.4-9 3.4Z`} fill="#e23b4e" /></g>
          {mine && <line x1={bx} y1={by} x2={bx + Math.cos(angle) * (10 + power * 46)} y2={by + Math.sin(angle) * (10 + power * 46)} class="aim-line" />}
          {(s.active as number[]).filter((x) => !s.done[x] && !(spots && x === who) && s.at[x]).map((x) => <g key={x} transform={`translate(${s.at[x][0]} ${s.at[x][1]})`}><circle r={R + 0.9} fill={COLORS[x]} /><circle r={R - 0.3} fill="#fff" /></g>)}
          {spots && spots.map(([id, x, y]) => <g key={id} transform={`translate(${x} ${y})`}><circle r={R + 0.9} fill={COLORS[who]} /><circle r={R - 0.3} fill="#fff" /></g>)}
        </Scene>
        <Banner text={banner} />
        <span class="corner-tag">{t('golf_hole', { n: s.hole + 1 })} / {n(rules.golf.PLAYED)}</span>
      </div>
      <p class="hint center turn-line">{animating ? ' ' : mine ? t('aim_hint') : turnLine(room)}</p>
      {mine && <Trigger power={power} setPower={setPower} turn={(d) => setAim(angle + (d * Math.PI) / 180)} onShoot={() => { haptic.medium(); move({ type: 'shot', a: angle, p: power }); }} busy={busy} label={t('golf_putt')} />}
    </div>
  );
}

export default function Lanes(p: BoardProps) {
  return p.room.game === 'golf' ? <Golf {...p} /> : <Bowling {...p} />;
}
