// Checkers board: tap a piece, then where it goes. Each player sees their own side at the bottom.
import { useEffect, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/checkers.js';
import { t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { toast } from '../ui';
import { myTurn } from '../useRoom';
import { useEvents } from './common';

type Move = { from: number; to: number; over: number };

export default function Checkers({ room, busy, move }: BoardProps) {
  const s = room.state;
  const mine = myTurn(room);
  const flip = room.you === 1;
  const legal: Move[] = mine ? rules.legalMoves(s.b, room.you, s.chain) : [];
  const [sel, setSel] = useState(-1);
  const from = s.chain >= 0 && mine ? s.chain : sel;
  const targets = legal.filter((m) => m.from === from).map((m) => m.to);

  useEffect(() => setSel(-1), [room.ver]);
  useEvents(room, (events) => {
    for (const e of events) {
      if (e.type === 'move' && e.seat !== room.you) (e.over >= 0 ? haptic.medium : haptic.soft)();
    }
    if (mine && s.chain >= 0) toast(t('checkers_go_on'));
  });

  async function tap(i: number) {
    if (!mine || busy) return;
    if (targets.includes(i)) {
      haptic.medium();
      await move({ type: 'move', from, to: i });
      return;
    }
    if (rules.ownerOf(s.b[i]) !== room.you) return;
    if (!legal.some((m) => m.from === i)) {
      if (legal.length && legal[0].over >= 0) toast(t('checkers_jump'), 'bad');
      else haptic.warning();
      return;
    }
    haptic.select();
    setSel(i);
  }

  const cells = Array.from({ length: 64 }, (_, i) => (flip ? 63 - i : i));
  return (
    <div class="ck-wrap">
      <div class={`ck-board${mine ? ' live' : ''}`}>
        {cells.map((i) => {
          const p = s.b[i] as string;
          const dark = (Math.floor(i / 8) + (i % 8)) % 2 === 1;
          const owner = rules.ownerOf(p);
          const can = legal.some((m) => m.from === i);
          const last = s.last && (s.last.from === i || s.last.to === i);
          return (
            <button key={i} class={`ck-sq${dark ? ' dark' : ''}${last ? ' last' : ''}${targets.includes(i) ? ' to' : ''}`} onClick={() => tap(i)} aria-label={`square ${i}`}>
              {owner >= 0 && (
                <i key={`${s.round}${p}`} class={`man p${owner}${can ? ' can' : ''}${from === i ? ' sel' : ''}`}>
                  {rules.isKing(p) && <svg viewBox="0 0 24 24"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" /></svg>}
                </i>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
