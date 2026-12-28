// Sea battle: first the fleet is placed (drag a ship to move it, tap it to turn it, or shuffle), then
// the big board is the enemy's waters to fire at and the small one your own fleet.
import { useRef, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/sea.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button, Icon, toast } from '../ui';
import { myTurn, type RoomView } from '../useRoom';
import { useEvents } from './common';

const SIZE: number = rules.SIZE;
type Ship = { cells: number[]; sunk: boolean };
type Placed = { r: number; c: number; len: number; down: boolean };

const cellsOf = (s: Placed): number[] => rules.shipCells(s.r, s.c, s.len, s.down) || [];
const toPlaced = (cells: number[]): Placed => ({ r: Math.floor(cells[0] / SIZE), c: cells[0] % SIZE, len: cells.length, down: cells.length > 1 && cells[1] - cells[0] === SIZE });
const shuffled = () => (rules.randomFleet(Math.random) as number[][]).map(toPlaced);

/* A ship drawn over the grid, in cell units. */
function ShipShape({ s, cls = '' }: { s: Placed; cls?: string }) {
  const long = s.len - 0.24;
  return (
    <g class={`sb-ship ${cls}`} transform={`translate(${s.c + 0.5} ${s.r + 0.5})${s.down ? ' rotate(90)' : ''}`}>
      <path d={`M-0.38-0.3H${long - 0.62}Q${long - 0.3}-0.24 ${long - 0.36} 0Q${long - 0.3} 0.24 ${long - 0.62} 0.3H-0.38Q-0.46 0-0.38-0.3Z`} />
      {Array.from({ length: s.len }, (_, k) => <circle key={k} cx={k} cy="0" r="0.13" />)}
    </g>
  );
}

function Grid({ shots, ships, onTap, target = false, last = -1 }: { shots: string; ships: Ship[]; onTap?: (i: number) => void; target?: boolean; last?: number }) {
  return (
    <svg class={`sb-grid${target ? ' target' : ''}`} viewBox={`-0.1 -0.1 ${SIZE + 0.2} ${SIZE + 0.2}`}>
      <rect x="-0.1" y="-0.1" width={SIZE + 0.2} height={SIZE + 0.2} rx="0.45" class="sb-water" />
      {Array.from({ length: SIZE * SIZE }, (_, i) => (
        <rect key={i} x={(i % SIZE) + 0.04} y={Math.floor(i / SIZE) + 0.04} width="0.92" height="0.92" rx="0.14" class={`sb-cell${shots[i] === '.' ? '' : ' shot'}`} onClick={onTap ? () => onTap(i) : undefined} />
      ))}
      {ships.map((s) => <ShipShape key={s.cells[0]} s={toPlaced(s.cells)} cls={s.sunk ? 'sunk' : ''} />)}
      {Array.from(shots).map((c, i) => {
        if (c === '.') return null;
        const x = (i % SIZE) + 0.5;
        const y = Math.floor(i / SIZE) + 0.5;
        if (c === 'o') return <circle key={`s${i}`} cx={x} cy={y} r="0.11" class="sb-miss" />;
        return <path key={`s${i}${c}`} transform={`translate(${x} ${y})`} d="M-0.2-0.2 0.2 0.2M0.2-0.2-0.2 0.2" class={`sb-hit${c === '#' ? ' sunk' : ''}`} />;
      })}
      {last >= 0 && <rect x={(last % SIZE) + 0.04} y={Math.floor(last / SIZE) + 0.04} width="0.92" height="0.92" rx="0.14" class="sb-last" />}
    </svg>
  );
}

function Place({ room, busy, move }: BoardProps) {
  const [ships, setShips] = useState<Placed[]>(shuffled);
  const [drag, setDrag] = useState<{ i: number; dr: number; dc: number; moved: boolean } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const clash = (i: number) => {
    const mine = cellsOf(ships[i]);
    const near = mine.concat(rules.around(mine));
    return ships.some((o, k) => k !== i && cellsOf(o).some((x) => near.includes(x)));
  };
  const clamp = (s: Placed): Placed => ({ ...s, r: Math.max(0, Math.min(SIZE - (s.down ? s.len : 1), s.r)), c: Math.max(0, Math.min(SIZE - (s.down ? 1 : s.len), s.c)) });
  const at = (e: PointerEvent) => {
    const b = svg.current!.getBoundingClientRect();
    return { r: Math.floor(((e.clientY - b.top) / b.height) * SIZE), c: Math.floor(((e.clientX - b.left) / b.width) * SIZE) };
  };
  const put = (i: number, s: Placed) => setShips((list) => list.map((x, k) => (k === i ? clamp(s) : x)));

  const down = (e: PointerEvent) => {
    const p = at(e);
    const cell = p.r * SIZE + p.c;
    const i = ships.findIndex((s) => cellsOf(s).includes(cell));
    if (i < 0) return;
    svg.current!.setPointerCapture(e.pointerId);
    setDrag({ i, dr: p.r - ships[i].r, dc: p.c - ships[i].c, moved: false });
  };
  const slide = (e: PointerEvent) => {
    if (!drag) return;
    const p = at(e);
    const s = clamp({ ...ships[drag.i], r: p.r - drag.dr, c: p.c - drag.dc });
    if (s.r === ships[drag.i].r && s.c === ships[drag.i].c) return;
    haptic.select();
    put(drag.i, s);
    if (!drag.moved) setDrag({ ...drag, moved: true });
  };
  const up = () => {
    if (drag && !drag.moved && ships[drag.i].len > 1) {
      haptic.tap();
      put(drag.i, { ...ships[drag.i], down: !ships[drag.i].down });
    }
    setDrag(null);
  };
  const bad = ships.map((_, i) => clash(i));

  return (
    <div class="sb">
      <p class="hint center sb-how">{t('sea_place_how')}</p>
      <svg ref={svg} class="sb-grid placing" viewBox={`0 0 ${SIZE} ${SIZE}`} onPointerDown={down} onPointerMove={slide} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
        <rect width={SIZE} height={SIZE} rx="0.45" class="sb-water" />
        {Array.from({ length: SIZE * SIZE }, (_, i) => <rect key={i} x={(i % SIZE) + 0.04} y={Math.floor(i / SIZE) + 0.04} width="0.92" height="0.92" rx="0.14" class="sb-cell" />)}
        {ships.map((s, i) => <ShipShape key={i} s={s} cls={`${bad[i] ? 'bad' : ''}${drag?.i === i ? ' lift' : ''}`} />)}
      </svg>
      <div class="sb-actions">
        <Button kind="secondary" onClick={() => setShips(shuffled())}><Icon name="refresh" size={18} />{t('sea_shuffle')}</Button>
        <Button disabled={busy || bad.some(Boolean)} onClick={() => move({ type: 'place', ships: ships.map(cellsOf) })}><Icon name="check" size={18} />{t('sea_ready')}</Button>
      </div>
      <span class="sr-only">{room.id}</span>
    </div>
  );
}

function Left({ lens }: { lens: number[] }) {
  return <div class="sb-left">{lens.map((len, i) => <span key={i}>{Array.from({ length: len }, (_, k) => <i key={k} />)}</span>)}</div>;
}

export default function Sea({ room, busy, move }: BoardProps) {
  const s = room.state as RoomView;
  const mine = myTurn(room);
  useEvents(room, (events) => {
    for (const e of events) {
      if (e.type !== 'fire') continue;
      const own = e.seat === room.you;
      if (e.sunk) {
        toast(t('sea_sunk'), own ? 'good' : 'bad');
        haptic[own ? 'success' : 'error']();
      } else haptic[e.hit ? 'heavy' : 'soft']();
    }
  });

  if (s.phase === 'place' && room.you >= 0 && !s.ready[room.you]) return <Place key={s.round} room={room} busy={busy} move={move} />;
  const me = Math.max(room.you, 0);
  const foe = 1 - me;
  const last = (seat: number) => (s.last && s.last.seat !== seat ? s.last.cell : -1);
  const fire = async (i: number) => {
    if (!mine || busy || s.phase !== 'fire' || s.shots[foe][i] !== '.') return;
    haptic.medium();
    await move({ type: 'fire', cell: i });
  };
  return (
    <div class="sb">
      {s.phase !== 'place' && (
        <>
          <div class="sb-label"><b>{t('sea_their')}</b><Left lens={s.left[foe]} /></div>
          <Grid shots={s.shots[foe]} ships={s.fleet[foe] || []} onTap={fire} target={mine} last={last(foe)} />
        </>
      )}
      <div class="sb-label"><b>{t('sea_mine')}</b><Left lens={s.left[me]} /></div>
      <div class={s.phase === 'place' ? '' : 'sb-own'}><Grid shots={s.shots[me]} ships={s.fleet[me] || []} last={last(me)} /></div>
      <span class="sr-only">{n(s.round)}</span>
    </div>
  );
}
