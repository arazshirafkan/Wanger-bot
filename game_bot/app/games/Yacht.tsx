// Yacht: five dice to roll and keep, and the score sheet of every player. Tapping an open box enters
// the roll there; the points it would give are shown in it.
import { useEffect, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/yacht.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button, Die } from '../ui';
import { myTurn } from '../useRoom';
import { COLORS, nameOf, TablePlayers, useEvents, useSays } from './common';

const boxName = (b: string) => t(`yacht_${b}`);
const Face = ({ v }: { v: number }) => <span class="yt-face"><Die v={v} /></span>;

export default function Yacht({ room, busy, move }: BoardProps) {
  const s = room.state;
  const mine = myTurn(room);
  const [keep, setKeep] = useState<boolean[]>([false, false, false, false, false]);
  const [rollKey, setRollKey] = useState(0);
  const [moved, setMoved] = useState<boolean[]>([]);
  const [says, say] = useSays();
  useEffect(() => { if (!s.dice) setKeep([false, false, false, false, false]); }, [room.ver]);

  useEvents(room, (events) => {
    for (const e of events) {
      if (e.type === 'roll') {
        setMoved((e.keep as boolean[]).map((k) => !k));
        setRollKey((k) => k + 1);
        haptic.medium();
      }
      if (e.type === 'score' && e.seat !== room.you) say(e.seat, `${/^n/.test(e.box) ? `${n(e.box[1])}×` : boxName(e.box)} +${n(e.points)}`);
    }
  });

  /* between turns the dice of the last entry stay on the table */
  const lastScore = (s.log as { type: string; dice?: number[] }[]).filter((e) => e.type === 'score').pop();
  const dice: number[] | null = s.dice || (lastScore && lastScore.dice) || null;
  const left = rules.ROLLS - s.rolls;
  const canKeep = mine && s.dice && left > 0;

  const seats = s.active as number[];
  return (
    <div class="yt">
      <TablePlayers room={room} says={says} note={(seat) => `${t('yacht_total')}: ${n(rules.total(s.sheet[seat]))}`} />
      <div class={`yt-dice${s.dice ? '' : ' idle'}`} key={rollKey}>
        {(dice || [1, 2, 3, 4, 5]).map((v, i) => (
          <button key={i} class={`yt-die${keep[i] && canKeep ? ' keep' : ''}`} disabled={!canKeep || busy} onClick={() => { haptic.select(); setKeep(keep.map((k, j) => (j === i ? !k : k))); }} aria-label={`die ${i + 1}`}>
            <Die v={v} rolling={rollKey > 0 && !!s.dice && moved[i]} />
          </button>
        ))}
      </div>
      <div class="yt-controls">
        {mine && left > 0 && <Button block disabled={busy || keep.every(Boolean)} onClick={() => move({ type: 'roll', keep })}>🎲 {t('yacht_roll')} · {t('yacht_rolls_left', { n: left })}</Button>}
        {mine && s.dice && <p class="ludo-hint center">{left > 0 ? `${t('yacht_hold')} · ${t('yacht_pick')}` : t('yacht_pick')}</p>}
        {!mine && room.status === 'playing' && <p class="hint center">{t('turn_other', { name: nameOf(room, s.turn) })}</p>}
      </div>
      <div class="card yt-sheet" style={{ '--p': seats.length } as Record<string, number>}>
        {(rules.BOXES as string[]).map((b) => (
          <div key={b} class="yt-row">
            <span class="yt-box">{/^n/.test(b) ? <Face v={Number(b[1])} /> : boxName(b)}</span>
            {seats.map((seat) => {
              const v = s.sheet[seat][b];
              const open = v === undefined && seat === room.you && mine && !!s.dice;
              return open
                ? <button key={seat} class="yt-open" disabled={busy} onClick={() => { haptic.success(); move({ type: 'score', box: b }); }}>{n(rules.points(s.dice, b))}</button>
                : <span key={seat} class={v === undefined ? 'yt-none' : ''} style={{ color: v === undefined ? undefined : COLORS[seat] }}>{v === undefined ? '·' : n(v)}</span>;
            })}
          </div>
        ))}
        <div class="yt-row total">
          <span class="yt-box">{t('yacht_total')}</span>
          {seats.map((seat) => <b key={seat} style={{ color: COLORS[seat] }}>{n(rules.total(s.sheet[seat]))}</b>)}
        </div>
      </div>
    </div>
  );
}
