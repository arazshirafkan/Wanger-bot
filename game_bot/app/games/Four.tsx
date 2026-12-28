// Four in a row: tap a column and the disc drops into it.
import * as rules from '../../tgcloud/lib/games/four.js';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { myTurn } from '../useRoom';
import { useEvents } from './common';

export default function Four({ room, busy, move }: BoardProps) {
  const s = room.state;
  const mine = myTurn(room);
  useEvents(room, (events) => {
    for (const e of events) if (e.type === 'drop' && e.seat !== room.you) haptic.soft();
  });

  async function drop(col: number) {
    if (!mine || busy) return;
    if (rules.landing(s.b, col) < 0) {
      haptic.warning();
      return;
    }
    haptic.medium();
    await move({ type: 'drop', col });
  }

  return (
    <div class="fr">
      <div class={`fr-board${mine ? ` live p${room.you}` : ''}`}>
        {Array.from({ length: rules.COLS }, (_, c) => (
          <button key={c} class="fr-col" onClick={() => drop(c)} aria-label={`column ${c + 1}`}>
            {Array.from({ length: rules.ROWS }, (_x, r) => {
              const i = r * rules.COLS + c;
              const v = s.b[i];
              return (
                <span key={r} class="fr-cell">
                  {v !== '.' && (
                    <i key={s.round} class={`fr-disc p${v}${s.last === i ? ' last' : ''}${s.line && s.line.includes(i) ? ' win' : ''}`} style={{ '--r': r + 1 } as Record<string, number>} />
                  )}
                </span>
              );
            })}
          </button>
        ))}
      </div>
    </div>
  );
}
