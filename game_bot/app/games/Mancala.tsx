// Mancala board: your pits at the bottom, your store on the right. Sowing is replayed stone by stone.
import { useEffect, useRef, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/mancala.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { toast } from '../ui';
import { myTurn } from '../useRoom';
import { nameOf, useEvents } from './common';

const STONE = ['#ff5d6c', '#3aa7ff', '#ffc24b', '#27c08a', '#a77bff', '#ff8f4a', '#f4f6ff'];
/* Where stone k of pit i lies: a spiral with a little deterministic scatter. */
function spot(i: number, k: number) {
  const a = k * 2.4 + i * 1.7;
  const r = k === 0 ? 0 : 9 + Math.min(20, 4.6 * Math.sqrt(k) + ((i * 7 + k * 5) % 3));
  return { left: `${50 + Math.cos(a) * r}%`, top: `${50 + Math.sin(a) * r}%`, background: STONE[(i * 3 + k * 5) % STONE.length] };
}

function Stones({ i, count }: { i: number; count: number }) {
  return <>{Array.from({ length: Math.min(count, 18) }, (_, k) => <i key={k} class="mc-stone" style={spot(i, k)} />)}</>;
}

export default function Mancala({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you === 1 ? 1 : 0;
  const [pits, setPits] = useState<number[]>(s.pits);
  const [hot, setHot] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const timers = useRef<number[]>([]);
  const mine = myTurn(room) && !playing;
  const legal: number[] = mine ? rules.legalPits(s.pits, room.you) : [];

  useEffect(() => () => timers.current.forEach((x) => window.clearTimeout(x)), []);
  useEvents(room, (events) => {
    timers.current.forEach((x) => window.clearTimeout(x));
    timers.current = [];
    let d = 0;
    const at = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));
    setPlaying(true);
    for (const e of events) {
      if (e.type !== 'sow') continue;
      const board = (e.before as number[]).slice();
      const start = board.slice();
      at(d, () => { setPits(start); setHot(e.pit); });
      d += 200;
      board[e.pit] = 0;
      for (const p of e.path as number[]) {
        board[p] += 1;
        const snap = board.slice();
        at(d, () => { setPits(snap); setHot(p); haptic.select(); });
        d += 170;
      }
      if (e.captured) {
        board[e.end] = 0;
        board[rules.opposite(e.end)] = 0;
        board[rules.STORE[e.seat]] += e.captured;
        const snap = board.slice();
        at(d + 150, () => { setPits(snap); toast(t('mancala_captured', { name: nameOf(room, e.seat), n: e.captured }), e.seat === room.you ? 'good' : ''); });
        d += 450;
      } else if (e.again && e.seat === room.you && s.turn === room.you) {
        at(d, () => toast(t('mancala_again'), 'good'));
      }
      d += 260;
    }
    at(d, () => { setPits(s.pits); setHot(-1); setPlaying(false); });
  });
  /* nothing to replay (the first view, a rematch): show the board as it is */
  useEffect(() => { if (!playing) setPits(s.pits); }, [s.round]);

  async function sow(p: number) {
    if (!mine || busy) return;
    if (!legal.includes(p)) {
      haptic.warning();
      return;
    }
    haptic.medium();
    await move({ type: 'sow', pit: p });
  }

  const bottom: number[] = rules.pitsOf(me);
  const top: number[] = rules.pitsOf(1 - me).slice().reverse();
  const pit = (p: number, own: boolean) => (
    <button key={p} class={`mc-pit${legal.includes(p) ? ' can' : ''}${hot === p ? ' hot' : ''}`} onClick={() => own && sow(p)} aria-label={`pit ${p}`}>
      <Stones i={p} count={pits[p]} />
      <b>{n(pits[p])}</b>
    </button>
  );
  const store = (seat: number) => (
    <div class={`mc-store${hot === rules.STORE[seat] ? ' hot' : ''}${seat === me ? ' own' : ''}`}>
      <Stones i={rules.STORE[seat]} count={pits[rules.STORE[seat]]} />
      <b>{n(pits[rules.STORE[seat]])}</b>
    </div>
  );
  return (
    <div class="mc">
      <div class={`mc-board${mine ? ' live' : ''}`}>
        {store(1 - me)}
        <div class="mc-rows">
          <div class="mc-row">{top.map((p) => pit(p, false))}</div>
          <div class="mc-row own">{bottom.map((p) => pit(p, room.you >= 0))}</div>
        </div>
        {store(me)}
      </div>
    </div>
  );
}
