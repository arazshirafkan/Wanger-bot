// Hold'em with play chips: the players with their stacks and bets, the board and the pot, your two cards.
import { useEffect, useState } from 'preact/hooks';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button } from '../ui';
import { myTurn } from '../useRoom';
import { Card, nameOf, turnLine, TablePlayers, useSays } from './common';
import { Back, useReplay } from './kit';

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function Poker({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const [says, say] = useSays();
  const [end, setEnd] = useState<any>(null);
  const [board, setBoard] = useState<string[]>(s.board);
  const [to, setTo] = useState(0);
  const animating = useReplay(room, (e) => {
    const own = e.seat === me;
    if (e.type === 'fold' || e.type === 'check') { say(e.seat, t(`poker_${e.type}`)); return own ? 0 : 550; }
    if (e.type === 'call') { say(e.seat, `${t(e.all ? 'poker_allin' : 'poker_call')} ${n(e.n)}`); if (!own) haptic.soft(); return own ? 0 : 650; }
    if (e.type === 'raise') { say(e.seat, `${t(e.all ? 'poker_allin' : 'poker_raise')} ${n(e.to)}`); if (!own) haptic.medium(); return own ? 0 : 750; }
    if (e.type === 'board') { setBoard(e.cards); haptic.tap(); return 700; }
    if (e.type === 'win') { setBoard(e.board); setEnd(e); if (e.wins.some((w: any) => w.seat === me)) haptic.success(); return e.shown ? 4600 : 1900; }
    if (e.type === 'deal') { setEnd(null); setBoard([]); return 200; }
    return 0;
  }, () => { setEnd(null); setBoard(s.board); });
  const mine = myTurn(room) && !animating;
  const chips = me >= 0 ? s.chips[me] || 0 : 0;
  const bet = me >= 0 ? s.bets[me] || 0 : 0;
  const owed = Math.min(chips, s.top - bet);
  const max = bet + chips;
  const least = Math.min(max, s.top + s.raise);
  const others = (s.active as number[]).some((x) => x !== me && !s.folded[x] && s.chips[x] > 0);
  useEffect(() => { setTo(least); }, [room.ver]);
  const amount = Math.max(least, Math.min(max, to));
  const step = Math.max(10, s.blind / 2);
  const wonBy = (seat: number) => end?.wins.find((w: any) => w.seat === seat);
  const mineCards: string[] = me >= 0 && s.hands[me] ? s.hands[me] : [];
  return (
    <div class="hf poker">
      <TablePlayers room={room} says={end ? {} : says} mark={(x) => (s.out.includes(x) || (s.folded[x] && !end) ? 'gone' : wonBy(x) ? 'target' : '')}
        note={(x) => (wonBy(x) ? `🏆 +${n(wonBy(x).n)}` : <>🪙 {n(s.chips[x])}{s.bets[x] > 0 && !end && <em class="bet">{n(s.bets[x])}</em>}{x === s.button && ' Ⓓ'}</>)} />
      <div class="table kit-table tall poker-table">
        <div class="poker-pot">{end ? '' : <>🪙 {n(s.pot)}</>}<small>{t('poker_blinds', { a: s.blind / 2, b: s.blind })} · {t('poker_hand_n', { n: s.hand })}</small></div>
        <div class="poker-board">{[0, 1, 2, 3, 4].map((i) => (board[i] ? <Card key={board[i]} card={board[i]} cls="fly" style={{ '--i': i % 3 }} /> : <span key={i} class="slot" />))}</div>
        {end && (
          <div class="poker-end">
            {(end.shown || []).map((x: any) => (
              <div key={x.seat} class={wonBy(x.seat) ? 'win' : ''}><small class="ellipsis">{nameOf(room, x.seat)}</small><span class="mini-row">{x.cards.map((c: string) => <Card key={c} card={c} />)}</span><small>{t(`hand_${x.kind}`)}</small></div>
            ))}
            {!end.shown && <b>{t('poker_wins', { name: nameOf(room, end.wins[0].seat), n: end.wins[0].n })}</b>}
          </div>
        )}
        {!end && mine && <div class="your-turn">{t('turn_you')}</div>}
        {!end && !mine && room.status === 'playing' && <div class="hf-turn">{turnLine(room)}</div>}
      </div>
      {mine && others && max > s.top && (
        <div class="poker-raise">
          <button class="step" onClick={() => setTo(Math.max(least, amount - step))}>−</button>
          <input type="range" min={least} max={max} step={step} value={amount} onInput={(e) => setTo(Number((e.target as HTMLInputElement).value))} />
          <button class="step" onClick={() => setTo(Math.min(max, amount + step))}>+</button>
        </div>
      )}
      <div class="acts row">
        {mine && owed > 0 && <Button kind="secondary" disabled={busy} onClick={() => { haptic.tap(); move({ type: 'fold' }); }}>{t('poker_fold')}</Button>}
        {mine && <Button kind="secondary" disabled={busy} onClick={() => { haptic.tap(); move({ type: 'call' }); }}>{owed > 0 ? `${t('poker_call')} ${n(owed)}` : t('poker_check')}</Button>}
        {mine && others && max > s.top && <Button disabled={busy} onClick={() => { haptic.medium(); move({ type: 'raise', to: amount }); }}>{amount === max ? t('poker_allin') : t('poker_raise')} {n(amount)}</Button>}
      </div>
      {me >= 0 && (
        <div class="poker-mine">
          {mineCards.length ? mineCards.map((c, i) => <Card key={c} card={c} cls={s.folded[me] ? 'dim' : ''} style={{ '--i': i }} />) : <><Back /><Back /></>}
          <span>{s.kind !== null && !end ? t(`hand_${s.kind}`) : ''}</span>
        </div>
      )}
    </div>
  );
}
