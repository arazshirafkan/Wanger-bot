// Dominoes: the line snakes away from the tile that opened it, in both directions; your tiles are at
// the bottom. A tile that fits both ends asks for the side.
import { useEffect, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/domino.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button, Icon } from '../ui';
import { myTurn } from '../useRoom';
import { nameOf, TablePlayers, useEvents, useSays } from './common';

const PIP: Record<string, number[][]> = {
  0: [], 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};

/* One tile, 2×1, centred on the origin, the first half on the left. */
function Tile({ tile }: { tile: string }) {
  return (
    <>
      <rect x="-0.97" y="-0.47" width="1.94" height="0.94" rx="0.16" class="dm-body" />
      <path d="M0-0.34V0.34" class="dm-mid" />
      {[0, 1].map((h) => PIP[tile[h]].map(([x, y], k) => <circle key={`${h}${k}`} cx={(h ? 0.5 : -0.5) + y * 0.24} cy={x * 0.24} r="0.085" class="dm-pip" />))}
    </>
  );
}

type Spot = { tile: string; x: number; y: number; a: number };
const HALF = 5.6; /* half of the table's width, in tile heights */

/* Lays `tiles` (each with its near half first) from (side, 0) outwards, turning at the table's edge. */
function lay(tiles: string[], side: 1 | -1): Spot[] {
  const out: Spot[] = [];
  let edge = side;
  let dir: number = side;
  let y = 0;
  for (const tile of tiles) {
    if (Math.abs(edge + dir * 2) <= HALF) {
      out.push({ tile, x: edge + dir, y, a: dir > 0 ? 0 : 180 });
      edge += dir * 2;
    } else {
      out.push({ tile, x: edge - dir * 0.5, y: y + side * 1.5, a: side * 90 });
      y += side * 2;
      edge -= dir;
      dir = -dir;
    }
  }
  return out;
}

export default function Domino({ room, busy, move }: BoardProps) {
  const s = room.state;
  const mine = myTurn(room);
  const hand: string[] = s.hands[room.you] || [];
  const [sel, setSel] = useState('');
  const [banner, setBanner] = useState('');
  const [says, say] = useSays();
  useEffect(() => setSel(''), [room.ver]);

  useEvents(room, (events) => {
    for (const e of events) {
      if (e.type === 'play' && e.seat !== room.you) haptic.soft();
      if (e.type === 'draw') say(e.seat, [e.count ? `+${n(e.count)}` : '', e.pass ? t('say_pass') : ''].filter(Boolean).join(' · '));
      if (e.type === 'hand') {
        const text = e.seat < 0 ? t('domino_tie') : `${e.blocked ? `${t('domino_blocked')} · ` : ''}${t('domino_hand_won', { name: nameOf(room, e.seat), p: e.points })}`;
        setBanner(text);
        haptic[e.seat === room.you ? 'success' : 'warning']();
        window.setTimeout(() => setBanner(''), 2600);
      }
    }
  });

  const line: string[] = s.line;
  const right = line.slice(s.mid + 1);
  const left = line.slice(0, s.mid).reverse().map((x) => x[1] + x[0]);
  const spots: Spot[] = line.length ? [{ tile: line[s.mid], x: 0, y: 0, a: 0 }, ...lay(right, 1), ...lay(left, -1)] : [];
  const ys = spots.map((p) => p.y);
  const top = Math.min(-2, ...ys) - 1.2;
  const bottom = Math.max(2, ...ys) + 1.2;

  const canPlay = (x: string) => mine && rules.fits(s, x).length > 0;
  const stuck = mine && hand.length > 0 && !hand.some(canPlay);

  async function tap(x: string) {
    if (!mine || busy) return;
    const ends: string[] = rules.fits(s, x);
    if (!ends.length) {
      haptic.warning();
      return;
    }
    if (ends.length === 2 && s.ends[0] !== s.ends[1]) {
      haptic.select();
      setSel(sel === x ? '' : x);
      return;
    }
    haptic.medium();
    await move({ type: 'play', tile: x, end: ends[ends.length - 1] });
  }
  const side = (end: 'l' | 'r') => {
    haptic.medium();
    move({ type: 'play', tile: sel, end });
  };

  return (
    <div class="dm">
      <TablePlayers room={room} says={says} note={(seat) => <>⭐ {n(s.score[seat])} <Icon name="tiles" size={13} /> {n(s.counts[seat])}</>} />
      <div class="dm-table">
        <svg viewBox={`${-HALF - 0.6} ${top} ${HALF * 2 + 1.2} ${bottom - top}`} class="dm-line">
          {spots.map((p) => (
            <g key={`${s.hand}${p.tile[0] < p.tile[1] ? p.tile : p.tile[1] + p.tile[0]}`} transform={`translate(${p.x} ${p.y}) rotate(${p.a})`}>
              <g class="dm-in"><Tile tile={p.tile} /></g>
            </g>
          ))}
        </svg>
        <span class="dm-info">{t('domino_stock', { n: s.stock })}</span>
        <span class="dm-info end">{t('domino_to', { n: s.target })}</span>
        {banner && <div class="table-banner soft">{banner}</div>}
      </div>
      {sel && (
        <div class="dm-sides">
          <Button small onClick={() => side('l')}>{n(s.ends[0])} ◂ {t('domino_left')}</Button>
          <Button small onClick={() => side('r')}>{t('domino_right')} ▸ {n(s.ends[1])}</Button>
        </div>
      )}
      {stuck && <Button block disabled={busy} onClick={() => move({ type: 'draw' })}>{s.stock ? t('domino_draw') : t('say_pass')}</Button>}
      <div class="dm-hand">
        {hand.map((x) => (
          <button key={`${s.hand}${x}`} class={`dm-tile${canPlay(x) ? ' can' : ''}${sel === x ? ' sel' : ''}`} onClick={() => tap(x)} aria-label={`tile ${x}`}>
            <svg viewBox="-0.5 -1 1 2"><g transform="rotate(90)"><Tile tile={x} /></g></svg>
          </button>
        ))}
      </div>
      {!mine && room.status === 'playing' && s.turn >= 0 && <p class="hint center">{t('turn_other', { name: nameOf(room, s.turn) })}</p>}
      {mine && !stuck && !sel && <p class="ludo-hint center">{t('turn_you')}</p>}
    </div>
  );
}
