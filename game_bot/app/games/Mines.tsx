// Mine duel: one field for both players; a mine opened is a mine won.
import * as rules from '../../tgcloud/lib/games/mines.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { toast } from '../ui';
import { myTurn } from '../useRoom';
import { useEvents } from './common';

const Flag = () => (
  <svg viewBox="0 0 24 24"><path d="M7 21V4l11 4.5-9 4.5" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" /></svg>
);
const Bomb = () => (
  <svg viewBox="0 0 24 24"><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" /></g><circle cx="12" cy="12" r="6" fill="currentColor" /></svg>
);

export default function Mines({ room, busy, move }: BoardProps) {
  const s = room.state;
  const mine = myTurn(room);
  useEvents(room, (events) => {
    for (const e of events) {
      if (e.type === 'mine' && e.seat === room.you) {
        haptic.success();
        if (s.turn === room.you) toast(t('mines_found'), 'good');
      } else if (e.type === 'mine') haptic.warning();
      else if (e.type === 'open' && e.seat !== room.you) haptic.soft();
    }
  });

  async function open(i: number) {
    if (!mine || busy || s.open[i] !== '.') return;
    haptic.tap();
    await move({ type: 'open', cell: i });
  }

  return (
    <div class="mn">
      <div class="rv-count">
        <span class={`rv-chip${s.turn === 0 ? ' on' : ''}`}><i class="db-dot p0" /> {n(s.count[0])}</span>
        <span class="hint mn-need">{t('mines_need', { n: rules.NEED })} · {t('mines_left', { n: rules.MINES - s.count[0] - s.count[1] })}</span>
        <span class={`rv-chip${s.turn === 1 ? ' on' : ''}`}>{n(s.count[1])} <i class="db-dot p1" /></span>
      </div>
      <div class={`mn-board${mine ? ' live' : ''}`}>
        {Array.from(s.open as string).map((c, i) => {
          const num = /[0-8]/.test(c);
          return (
            <button key={i} class={`mn-cell${c === '.' ? '' : ' open'}${num ? ` n${c}` : ''}${c === 'a' ? ' p0' : c === 'b' ? ' p1' : c === '*' ? ' left' : ''}${s.last === i ? ' last' : ''}`} onClick={() => open(i)} aria-label={`cell ${i + 1}`}>
              {num ? (c === '0' ? '' : n(c)) : c === 'a' || c === 'b' ? <Flag /> : c === '*' ? <Bomb /> : ''}
            </button>
          );
        })}
      </div>
    </div>
  );
}
