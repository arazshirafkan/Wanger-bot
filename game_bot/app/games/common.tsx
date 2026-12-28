// Pieces shared by the boards: the event replay, playing cards, and the header for games with more
// than two seats (players with their colour, a note and the turn's timer).
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { seatName } from '../ctx';
import { n, t } from '../i18n';
import { Avatar, TimerRing } from '../ui';
import type { RoomView } from '../useRoom';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const COLORS = ['#ef4444', '#22c55e', '#f59e0b', '#3b82f6', '#a855f7', '#06b6d4', '#ec4899', '#84cc16'];

/* Runs `handle` for the events of the game's log this player hasn't seen yet, each time it changes. */
export function useEvents(room: RoomView, handle: (events: any[]) => void) {
  const seen = useRef<number>(room.state.seq);
  useEffect(() => {
    const fresh = (room.state.log as any[]).filter((e) => e.n > seen.current);
    /* a rematch starts a new log */
    if (room.state.seq < seen.current) seen.current = 0;
    if (fresh.length) handle(fresh);
    seen.current = room.state.seq;
  }, [room.ver]);
}

export const nameOf = (room: RoomView, seat: number) => (seat === room.you ? t('lobby_you') : seatName(room.seats[seat], t, n));

/* Whose turn it is, in words; nothing once the game is over. */
export const turnLine = (room: RoomView) => (room.status !== 'playing' || room.state.turn < 0 ? '' : room.state.turn === room.you ? t('turn_you') : t('turn_other', { name: nameOf(room, room.state.turn) }));

/* Short remarks shown on a player's own chip for a moment ("+2", "Pass"): say(seat, text). */
export function useSays(): [Record<number, string>, (seat: number, text: string) => void] {
  const [says, setSays] = useState<Record<number, string>>({});
  const timers = useRef<Record<number, number>>({});
  useEffect(() => () => Object.values(timers.current).forEach((x) => window.clearTimeout(x)), []);
  const say = (seat: number, text: string) => {
    window.clearTimeout(timers.current[seat]);
    setSays((s) => ({ ...s, [seat]: text }));
    timers.current[seat] = window.setTimeout(() => setSays((s) => ({ ...s, [seat]: '' })), 2600);
  };
  return [says, say];
}

/* `calm`: no timers on the players (one clock for all is shown elsewhere).
   `pick`: the players are buttons (choose one of them); `mark`: extra class per seat (out, chosen …). */
export function TablePlayers({ room, note, says = {}, pick, mark, calm }: { room: RoomView; calm?: boolean; note: (seat: number) => ComponentChildren; says?: Record<number, string>; pick?: (seat: number) => void; mark?: (seat: number) => string }) {
  const st = room.state;
  const me = Math.max(room.you, 0);
  const max = room.seats.length;
  const order = (st.active as number[]).slice().sort((a, b) => ((a - me + max) % max) - ((b - me + max) % max));
  return (
    <div class={`ludo-players${order.length > 4 ? ' many' : ''}`}>
      {order.map((seat) => {
        const s = room.seats[seat];
        const on = room.status === 'playing' && (st.turn === seat || !!room.open?.includes(seat));
        return (
          <div key={seat} class={`ludo-player${on && !calm ? ' on' : ''} ${mark?.(seat) || ''}${pick ? ' can' : ''}`} data-seat={seat} onClick={pick && (() => pick(seat))} style={{ '--c': COLORS[seat] } as Record<string, string>}>
            <Avatar name={s?.name || '?'} size="sm" bot={s?.bot} seed={(s?.name || '') + seat} />
            <div class="player-name">
              <b class="ellipsis">{s?.me ? t('lobby_you') : seatName(s, t, n)}</b>
              {says[seat] ? <span class="says">{says[seat]}</span> : <span class="note">{note(seat)}</span>}
            </div>
            {on && !calm && <TimerRing key={room.ver} left={room.left} total={room.turnSec} size={order.length > 4 ? 22 : 28} />}
          </div>
        );
      })}
    </div>
  );
}

/* ---------- playing cards ---------- */

export const SUIT: Record<string, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
const ORDER = ['S', 'H', 'C', 'D'];
export const RED = (s: string) => s === 'H' || s === 'D';
export const RANK = (r: number) => (r === 14 ? 'A' : r === 13 ? 'K' : r === 12 ? 'Q' : r === 11 ? 'J' : String(r));
export const sortHand = (hand: string[]) => hand.slice().sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]) || Number(b.slice(1)) - Number(a.slice(1)));

export function Card({ card, cls = '', style, onClick }: { card: string; cls?: string; style?: Record<string, string | number>; onClick?: () => void }) {
  const s = card[0];
  const r = RANK(Number(card.slice(1)));
  return (
    <div class={`pcard${RED(s) ? ' red' : ''} ${cls}`} style={style} onClick={onClick}>
      <span class="pc-corner">{r}<br />{SUIT[s]}</span>
      <span class="pc-mid">{SUIT[s]}</span>
      <span class="pc-corner flip">{r}<br />{SUIT[s]}</span>
    </div>
  );
}
