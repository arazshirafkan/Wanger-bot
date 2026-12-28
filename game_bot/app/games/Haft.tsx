// Haft Khabis table: the pile and the stock in the middle, the others around, your hand below.
// Tap a card to lift it, tap again to play it; a jack asks for the suit.
import { useEffect, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/haft.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button, Icon } from '../ui';
import { myTurn } from '../useRoom';
import { Card, nameOf, RED, sortHand, SUIT, TablePlayers, useEvents, useSays } from './common';

export default function Haft({ room, busy, move }: BoardProps) {
  const s = room.state;
  const mine = myTurn(room);
  const hand = sortHand(s.hands[room.you] || []);
  const legal: string[] = mine ? rules.legalCards(s, room.you) : [];
  const [sel, setSel] = useState('');
  const [jack, setJack] = useState('');
  const [says, say] = useSays();
  useEffect(() => { setSel(''); setJack(''); }, [room.ver]);

  useEvents(room, (events) => {
    for (const e of events) {
      if (e.type === 'draw' && e.count) {
        say(e.seat, `+${n(e.count)}`);
        if (e.penalty && e.seat === room.you) haptic.error();
      }
      if (e.type !== 'play') continue;
      if (e.seat !== room.you) haptic.soft();
      const r = Number(e.card.slice(1));
      if (s.w !== null) continue;
      if (r === 8) say(e.seat, t('say_again'));
      if (r === 10 && s.active.length > 2) say(e.seat, t('say_reverse'));
      if (r === 14) say(s.active[(s.active.indexOf(e.seat) + s.dir + s.active.length) % s.active.length], t('say_skipped'));
      if (s.counts[e.seat] === 1) say(e.seat, t('say_last'));
    }
  });

  async function tap(card: string) {
    if (!mine || busy) return;
    if (!legal.includes(card)) {
      haptic.warning();
      return;
    }
    if (sel !== card) {
      haptic.select();
      setSel(card);
      return;
    }
    haptic.medium();
    if (rules.rankOf(card) === 11) setJack(card);
    else await move({ type: 'play', card });
  }

  const top = s.pile[s.pile.length - 1];
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(seat) => <><Icon name="cards" size={13} /> {n(s.counts[seat])}</>} />
      <div class="table hf-table">
        <div class="hf-mid">
          <button class={`hf-stock${mine && !s.drew ? ' can' : ''}`} disabled={!mine || busy || !!s.drew} onClick={() => { haptic.tap(); move({ type: 'draw' }); }} aria-label="stock">
            <i /><i /><i /><b>{n(s.stock)}</b>
          </button>
          <div class="hf-pile">
            {(s.pile as string[]).map((c, i) => <Card key={`${c}${s.pile.length > 2 ? '' : i}`} card={c} cls={i === s.pile.length - 1 ? 'hf-top' : 'hf-under'} style={{ '--k': c.charCodeAt(0) + Number(c.slice(1)) } as Record<string, number>} />)}
          </div>
          <div class={`hf-suit${RED(s.suit) ? ' red' : ''}${s.suit !== top[0] ? ' named' : ''}`}>{SUIT[s.suit]}</div>
        </div>
        {s.active.length > 2 && <span class="dm-info">{s.dir > 0 ? '↻' : '↺'}</span>}
        {s.penalty > 0 && <div class="hf-penalty">+{n(s.penalty)}</div>}
        {!mine && room.status === 'playing' && <div class="hf-turn">{t('turn_other', { name: nameOf(room, s.turn) })}</div>}
        {mine && <div class="your-turn">{s.penalty > 0 ? t('haft_penalty', { n: s.penalty }) : t('turn_you')}</div>}
      </div>
      <div class="hf-actions">
        {mine && !s.drew && (s.penalty > 0 || !legal.length) && <Button block disabled={busy} onClick={() => move({ type: 'draw' })}>{s.penalty > 0 ? t('haft_draw_n', { n: s.penalty }) : t('haft_draw')}</Button>}
        {mine && s.drew && <Button kind="secondary" block disabled={busy} onClick={() => move({ type: 'keep' })}>{t('haft_keep')}</Button>}
      </div>
      {room.you >= 0 && (
        <div class={`hand${mine ? ' live' : ''}`} style={{ '--n': hand.length } as Record<string, number>}>
          {hand.map((c, i) => <Card key={c} card={c} cls={`${sel === c ? 'sel' : ''}${mine && !legal.includes(c) ? ' dim' : ''}`} style={{ '--i': i }} onClick={() => tap(c)} />)}
        </div>
      )}
      {jack && (
        <div class="overlay" onClick={() => setJack('')}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <h2>{t('haft_suit')}</h2>
            <div class="trump-pick" style={{ marginTop: '14px' }}>
              {rules.SUITS.map((x: string) => (
                <button key={x} class={`suit-btn${RED(x) ? ' red' : ''}`} disabled={busy} onClick={() => { haptic.medium(); move({ type: 'play', card: jack, suit: x }); }}>{SUIT[x]}</button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
