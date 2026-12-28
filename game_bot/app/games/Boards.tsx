// Go on nine lines, and the corner pieces.
import { useEffect, useMemo, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/boards.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button } from '../ui';
import { myTurn } from '../useRoom';
import { COLORS, TablePlayers, turnLine, useSays } from './common';
import { Banner, useReplay } from './kit';
import { Scene } from './sim';

/* eslint-disable @typescript-eslint/no-explicit-any */
const W = rules.W;
const at = (c: number) => [(c % W) * 10 + 10, Math.floor(c / W) * 10 + 10];

function Go({ room, busy, move }: BoardProps) {
  const s = room.state;
  const [says, say] = useSays();
  const [banner, setBanner] = useState('');
  const [pick, setPick] = useState(-1);
  const animating = useReplay(room, (e) => {
    if (e.type === 'put') { if (e.taken) { say(e.seat, `+${n(e.taken)}`); haptic.medium(); } else haptic.soft(); return e.seat === room.you ? 0 : 350; }
    if (e.type === 'pass') { say(e.seat, t('passed')); if (e.seat !== room.you) setBanner(t('go_passed')); return 900; }
    return 0;
  }, () => setBanner(''));
  useEffect(() => setPick(-1), [s.board]);
  const mine = myTurn(room) && !animating;
  const over = !!s.owner;
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(x) => <>{x === s.black ? '⚫' : '⚪'} {over ? n(s.pts[x]) : `+${n(s.taken[x] + (x === s.black ? 0 : 6.5))}`}</>} />
      <div class="cloth cloth-go">
        <Scene w={100} h={100} onDown={mine ? (x, y) => {
          const c = Math.round((y - 10) / 10) * W + Math.round((x - 10) / 10);
          if (x < 5 || y < 5 || x > 95 || y > 95 || s.board[c] !== '.') return;
          haptic.tap();
          setPick(c);
        } : undefined}>
          <rect width="100" height="100" fill="#e6b968" />
          {Array.from({ length: W }, (_, i) => <path key={i} d={`M10 ${i * 10 + 10}H90M${i * 10 + 10} 10V90`} stroke="#6b4417" stroke-width=".45" />)}
          {[20, 24, 40, 56, 60].map((c) => <circle key={c} cx={at(c)[0]} cy={at(c)[1]} r="1" fill="#6b4417" />)}
          {Array.from(s.board as string).map((c, i) => {
            const [x, y] = at(i);
            const dead = over && s.dead.includes(i);
            const own = over && s.owner[i] !== '.' && (s.board[i] === '.' || dead) ? Number(s.owner[i]) : -1;
            return (
              <g key={i}>
                {c !== '.' && <g opacity={dead ? 0.35 : 1} class="stone"><circle cx={x + 0.4} cy={y + 0.7} r="4.5" fill="#000" opacity=".22" /><circle cx={x} cy={y} r="4.5" fill={Number(c) === s.black ? '#1d1c22' : '#fbfaf5'} /><circle cx={x - 1.4} cy={y - 1.6} r="1.4" fill="#fff" opacity={Number(c) === s.black ? 0.28 : 0.95} />{s.last === i && <circle cx={x} cy={y} r="1.7" fill="none" stroke={Number(c) === s.black ? '#fff' : '#e23b4e'} stroke-width=".8" />}</g>}
                {own >= 0 && <rect x={x - 1.5} y={y - 1.5} width="3" height="3" rx=".5" fill={own === s.black ? '#1d1c22' : '#fbfaf5'} />}
              </g>
            );
          })}
          {pick >= 0 && <circle cx={at(pick)[0]} cy={at(pick)[1]} r="4.5" fill={room.you === s.black ? '#1d1c22' : '#fbfaf5'} opacity=".62" stroke="#7b5cff" stroke-width=".9" />}
        </Scene>
        <Banner text={banner} />
      </div>
      <p class="hint center turn-line">{over ? '' : animating ? ' ' : mine ? t('go_hint') : turnLine(room)}</p>
      {mine && (
        <div class="acts row">
          <Button kind="secondary" disabled={busy} onClick={() => move({ type: 'pass' })}>{t('pass')}</Button>
          <Button disabled={busy || pick < 0} onClick={() => { haptic.medium(); move({ type: 'put', at: pick }); }}>{t('go_put')}</Button>
        </div>
      )}
    </div>
  );
}

/* ---------- corners ---------- */

const Piece = ({ p, o, color }: { p: number; o: number; color: string }) => {
  const c = rules.shape(p, o) as number[][];
  const [w, h] = [Math.max(...c.map((q) => q[0])) + 1, Math.max(...c.map((q) => q[1])) + 1];
  return <svg viewBox={`-0.1 -0.1 ${w + 0.2} ${h + 0.2}`} style={{ width: w * 13, height: h * 13 }}>{c.map(([x, y]) => <rect key={`${x}${y}`} x={x + 0.04} y={y + 0.04} width=".92" height=".92" rx=".18" fill={color} />)}</svg>;
};

function Corners({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const [says, say] = useSays();
  const [fresh, setFresh] = useState<number[]>(s.last);
  const animating = useReplay(room, (e) => {
    if (e.type === 'lay') { setFresh(e.cells); say(e.seat, `+${n(e.cells.length)}`); haptic.soft(); return e.seat === me ? 200 : 700; }
    if (e.type === 'out') { say(e.seat, t('polys_out')); return 700; }
    return 0;
  });
  const mine = myTurn(room) && !animating;
  const hand: number[] = me >= 0 ? s.hands[me] : [];
  const [p, setP] = useState(-1);
  const [o, setO] = useState(0);
  const [pos, setPos] = useState<[number, number] | null>(null);
  useEffect(() => { setP(-1); setPos(null); setO(0); }, [hand.length]);
  /* which pieces still have a place */
  const can = useMemo(() => new Set(me >= 0 && room.status === 'playing' ? hand.filter((x) => rules.placings(s, me, 1, [x] as any).length) : []), [s.board, me]);
  const marks = useMemo(() => (me >= 0 && room.status === 'playing' && !s.out[me] ? (rules.anchors(s, me) as number[][]) : []), [s.board, me]);
  const cells = p >= 0 ? (rules.shape(p, o) as number[][]) : [];
  const w = cells.length ? Math.max(...cells.map((c) => c[0])) + 1 : 0;
  const h = cells.length ? Math.max(...cells.map((c) => c[1])) + 1 : 0;
  const keep = (x: number, y: number, ww = w, hh = h): [number, number] => [Math.max(0, Math.min(s.size - ww, x)), Math.max(0, Math.min(s.size - hh, y))];
  const drag = (x: number, y: number) => { if (p >= 0) setPos(keep(Math.round(x - w / 2), Math.round(y - h / 2))); };
  const why = p >= 0 && pos ? rules.fits(s, me, p, o, pos[0], pos[1]) : 'x';
  const spin = (next: number) => {
    haptic.select();
    const c = rules.shape(p, next) as number[][];
    setO(next);
    if (pos) setPos(keep(pos[0], pos[1], Math.max(...c.map((q) => q[0])) + 1, Math.max(...c.map((q) => q[1])) + 1));
  };
  const show = () => {
    /* the first way this piece fits, so that nobody has to search for ever */
    const q = (rules.placings(s, me, 1, [p] as any) as any[])[0];
    if (q) { setO(q.o); setPos([q.x, q.y]); haptic.tap(); }
  };
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} mark={(x) => (s.out[x] ? 'gone' : '')} note={(x) => <>⭐ {n(s.pts[x])} · 🧩 {n(s.hands[x].length)}</>} />
      <div class="cloth cloth-polys">
        <Scene w={s.size} h={s.size} onDown={mine ? drag : undefined} onMove={mine ? drag : undefined}>
          <rect width={s.size} height={s.size} fill="#f2efe9" class="polys-bg" />
          <path d={Array.from({ length: s.size + 1 }, (_, i) => `M0 ${i}H${s.size}M${i} 0V${s.size}`).join('')} stroke="#000" stroke-opacity=".09" stroke-width=".05" />
          {(s.active as number[]).map((i) => { const [x, y] = rules.startOf(s, i); return <circle key={i} cx={x + 0.5} cy={y + 0.5} r=".28" fill={COLORS[i]} opacity=".5" />; })}
          {Array.from(s.board as string).map((c, i) => (c === '.' ? null : <rect key={i} x={(i % s.size) + 0.04} y={Math.floor(i / s.size) + 0.04} width=".92" height=".92" rx=".16" fill={COLORS[Number(c)]} class={fresh.includes(i) ? 'laid' : ''} />))}
          {mine && marks.map(([x, y]) => <circle key={`${x}-${y}`} cx={x + 0.5} cy={y + 0.5} r=".16" fill={COLORS[me]} />)}
          {pos && cells.map(([x, y]) => <rect key={`${x}${y}`} x={x + pos[0] + 0.03} y={y + pos[1] + 0.03} width=".94" height=".94" rx=".16" fill={COLORS[me]} opacity={why ? 0.4 : 0.85} stroke={why ? '#ff3b57' : '#fff'} stroke-width=".1" />)}
        </Scene>
      </div>
      <p class="hint center turn-line">{animating ? ' ' : mine ? (p < 0 ? t('polys_pick') : pos && why ? t(`err_${why.toLowerCase()}`) : t('polys_hint')) : me >= 0 && s.out[me] ? t('polys_out') : turnLine(room)}</p>
      {p >= 0 && mine && (
        <div class="acts row">
          <button class="step" aria-label="rotate" onClick={() => spin(o >= 4 ? 4 + ((o + 1) % 4) : (o + 1) % 4)}>↻</button>
          <button class="step" aria-label="flip" onClick={() => spin((o + 4) % 8)}>⇋</button>
          <button class="step" aria-label="show" onClick={show}>💡</button>
          <Button disabled={busy || !!why} onClick={() => { haptic.medium(); move({ type: 'lay', p, o, x: pos![0], y: pos![1] }); }}>{t('polys_lay')}</Button>
        </div>
      )}
      {me >= 0 && <div class="pieces">{hand.slice().reverse().map((x) => <button key={x} data-p={x} disabled={!mine || !can.has(x)} class={p === x ? 'on' : ''} onClick={() => { haptic.select(); setP(x); setO(0); setPos(null); }}><Piece p={x} o={p === x ? o : 0} color={COLORS[me]} /></button>)}</div>}
    </div>
  );
}

export default function Boards(p: BoardProps) {
  return p.room.game === 'go' ? <Go {...p} /> : <Corners {...p} />;
}
