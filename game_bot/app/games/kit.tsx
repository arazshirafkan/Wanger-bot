// What the newer boards are built from: the replay of a game's events with pauses, a hand of cards, the
// table of a trick-taking game, banners, and a row of actions.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { seatName } from '../ctx';
import { n, t } from '../i18n';
import { Avatar, TimerRing } from '../ui';
import type { RoomView } from '../useRoom';
import { Card } from './common';

/* eslint-disable @typescript-eslint/no-explicit-any */

/*
 * Plays the events this player hasn't seen yet one after another: step(e) shows one and says how many
 * milliseconds it takes; done() follows the last. Returns true while events are still being shown.
 * A long queue (after a pause, or many bots) is played faster.
 */
export function useReplay(room: RoomView, step: (e: any) => number | void, done?: () => void): boolean {
  const q = useRef<{ list: any[]; seen: number; timer: number; on: boolean }>({ list: [], seen: room.state.seq, timer: 0, on: false });
  const fns = useRef({ step, done });
  fns.current = { step, done };
  const [busy, setBusy] = useState(false);
  useEffect(() => () => window.clearTimeout(q.current.timer), []);
  useEffect(() => {
    const s = q.current;
    if (room.state.seq < s.seen) { s.seen = 0; s.list = []; }
    const fresh = (room.state.log as any[]).filter((e) => e.n > s.seen);
    s.seen = room.state.seq;
    s.list.push(...fresh);
    if (s.on) return;
    const run = () => {
      const e = s.list.shift();
      if (!e) {
        s.on = false;
        setBusy(false);
        fns.current.done?.();
        return;
      }
      const ms = fns.current.step(e) || 0;
      if (!ms) run();
      else s.timer = window.setTimeout(run, s.list.length > 14 ? ms / 3 : ms);
    };
    if (!fresh.length) { fns.current.done?.(); return; }
    s.on = true;
    setBusy(true);
    run();
  }, [room.ver]);
  return busy;
}

/* A hand of cards. Tapping is up to the board; `sel` cards are lifted, `dim` ones can't be played now. */
export function Hand({ cards, sel = [], dim, live, onTap, dealKey = 0, face = Card }: { cards: string[]; sel?: string[]; dim?: (c: string) => boolean; live?: boolean; onTap?: (c: string) => void; dealKey?: number | string; face?: typeof Card }) {
  const Face = face;
  return (
    <div class={`hand${live ? ' live' : ''}`} key={dealKey} style={{ '--n': cards.length } as Record<string, number>}>
      {cards.map((c, i) => <Face key={c} card={c} cls={`${sel.includes(c) ? 'sel' : ''}${dim?.(c) ? ' dim' : ''}`} style={{ '--i': i }} onClick={onTap && (() => onTap(c))} />)}
    </div>
  );
}

export const Back = ({ cls = '', style, onClick }: { cls?: string; style?: Record<string, string | number>; onClick?: () => void }) => <div class={`pcard pback ${cls}`} style={style} onClick={onClick} />;

/* The trick on the table, as the replay shows it. */
export type Trick = { trick: { seat: number; card: string }[]; to: number };
const SPOT = ['bottom', 'right', 'top', 'left'];

/* A table for four: the others around it, the trick in the middle, `children` on top. */
export function FourTable({ room, shown, note, crown = -1, animating, children }: { room: RoomView; shown: Trick; note: (seat: number) => ComponentChildren; crown?: number; animating: boolean; children?: ComponentChildren }) {
  const st = room.state;
  const me = Math.max(room.you, 0);
  const rel = (seat: number) => (seat - me + 4) % 4;
  const on = (seat: number) => room.status === 'playing' && (st.turn === seat || !!room.open?.includes(seat));
  return (
    <div class="table">
      {[1, 2, 3].map((r) => {
        const seat = (me + r) % 4;
        const s = room.seats[seat];
        return (
          <div key={r} class={`opp opp-${SPOT[r]}${on(seat) ? ' turn' : ''}`}>
            <div class="opp-avatar">
              <Avatar name={s?.name || '?'} size="sm" bot={s?.bot} seed={(s?.name || '') + seat} />
              {crown === seat && <span class="crown">👑</span>}
              {on(seat) && !animating && <span class="opp-timer"><TimerRing key={room.ver} left={room.left} total={room.turnSec} size={26} /></span>}
            </div>
            <span class="opp-name ellipsis">{seatName(s, t, n)}</span>
            <span class="opp-note">{note(seat)}</span>
          </div>
        );
      })}
      <div class={`trick${shown.to >= 0 ? ` collect-${SPOT[rel(shown.to)]}` : ''}`}>
        {shown.trick.map((p) => <Card key={p.card} card={p.card} cls={`played from-${SPOT[rel(p.seat)]}`} />)}
      </div>
      {children}
    </div>
  );
}

export function Banner({ text, soft }: { text: ComponentChildren; soft?: boolean }) {
  return text ? <div class={`table-banner${soft ? ' soft' : ''}`} key={String(text)}>{text}</div> : null;
}

/* My own line under the table: my name's note and my timer. */
export function MyLine({ room, on, children }: { room: RoomView; on: boolean; children?: ComponentChildren }) {
  if (room.you < 0) return null;
  return (
    <div class={`my-line${on ? ' on' : ''}`}>
      <span>{children}</span>
      {on && <TimerRing key={room.ver} left={room.left} total={room.turnSec} size={28} />}
    </div>
  );
}

/* Signed number: +5, −3. */
export const signed = (x: number) => (x > 0 ? `+${n(x)}` : x < 0 ? `−${n(-x)}` : n(0));
