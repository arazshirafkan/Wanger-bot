// The town of the city trader: a ring of 24 squares, the dice and the offers in the middle.
import { useEffect, useRef, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/estate.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button, Die } from '../ui';
import { myTurn } from '../useRoom';
import { COLORS, nameOf, TablePlayers, turnLine, useSays } from './common';
import { useReplay } from './kit';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const SHOP: Record<string, string> = { kiosk: '🥨', flowers: '💐', bakery: '🥐', cafe: '☕', books: '📚', toys: '🧸', barber: '💈', cinema: '🎬', gym: '🏋️', garage: '🔧', diner: '🍽️', hotel: '🏨', museum: '🏛️', stadium: '🏟️', airport: '✈️', tower: '🏙️' };
const KIND: Record<string, string> = { start: '🏁', luck: '🍀', tax: '🧾', jam: '🚧', festival: '🎡', park: '🌳' };
const GROUP = ['#c98b5e', '#6ec6ff', '#ff8ad4', '#ffa94d', '#ff6b6b', '#ffe066', '#51cf66', '#5c7cfa'];
/* where square i stands on the 7 × 7 ring: the start at the bottom right, then to the left, as one walks */
const place = (i: number) => (i <= 6 ? [6 - i, 6] : i <= 12 ? [0, 12 - i] : i <= 18 ? [i - 12, 0] : [6, i - 18]);
const wait = (ms: number, f: () => void) => window.setTimeout(f, ms);

export default function Estate({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const [at, setAt] = useState<number[]>(s.at);
  const [dice, setDice] = useState<number[] | null>(s.dice);
  const [rolling, setRolling] = useState(0);
  const [news, setNews] = useState('');
  const [says, say] = useSays();
  const [look, setLook] = useState(-1);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((x) => window.clearTimeout(x)), []);
  const money = (x: number) => `${n(x)}🪙`;
  const animating = useReplay(room, (e) => {
    const who = e.seat === undefined ? '' : nameOf(room, e.seat);
    if (e.type === 'roll') {
      setDice(e.d);
      setRolling((x) => x + 1);
      setNews('');
      haptic.soft();
      const steps = e.d[0] + e.d[1];
      for (let k = 1; k <= steps; k += 1) timers.current.push(wait(450 + k * 95, () => setAt((q) => q.map((v, i) => (i === e.seat ? (e.from + k) % rules.TOWN.length : v)))));
      return 650 + steps * 95;
    }
    if (e.type === 'walk') { setAt((q) => q.map((v, i) => (i === e.seat ? e.to : v))); return 500; }
    if (e.type === 'pay') { say(e.seat, `+${money(e.count)}`); return 350; }
    if (e.type === 'rent') { setNews(t('estate_rent', { name: who, to: nameOf(room, e.to), n: money(e.count) })); say(e.seat, `−${money(e.count)}`); say(e.to, `+${money(e.count)}`); haptic.medium(); return 1300; }
    if (e.type === 'tax') { setNews(t('estate_tax', { name: who, n: money(e.count) })); return 1100; }
    if (e.type === 'festival') { setNews(t('estate_festival', { name: who, n: money(e.count) })); haptic.success(); return 1300; }
    if (e.type === 'park') { setNews(t('estate_park', { name: who, n: money(e.count) })); return 900; }
    if (e.type === 'jam') { setNews(t('estate_jam', { name: who })); return 1100; }
    if (e.type === 'wait') { setNews(t('estate_wait', { name: who })); return 900; }
    if (e.type === 'luck') { setNews(`🍀 ${who}: ${t(`luck_${e.id}`)}`); return 1700; }
    if (e.type === 'sold') { setNews(t('estate_sold', { name: who, n: e.list.length })); return 1300; }
    if (e.type === 'broke') { setNews(t('estate_broke', { name: who })); haptic.error(); return 1600; }
    if (e.type === 'buy' || e.type === 'take' || e.type === 'build') { setNews(t(`estate_did_${e.type}`, { name: who, what: t(`shop_${rules.TOWN[e.at].id}`) })); haptic.soft(); return e.seat === me ? 500 : 1000; }
    return 0;
  }, () => { setAt(s.at); });
  const mine = myTurn(room) && !animating;
  const offer = mine ? s.offer : null;
  const card = look >= 0 ? look : offer ? offer.at : -1;
  const shop: any = card >= 0 ? rules.TOWN[card] : null;
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} mark={(x) => (s.out[x] ? 'gone' : '')} note={(x) => <>🪙 {n(s.cash[x])} · 🏠 {n(Math.max(0, s.pts[x] - s.cash[x]))}</>} />
      <div class="town">
        {(rules.TOWN as any[]).map((q, i) => {
          const [x, y] = place(i);
          const o = s.owner[i];
          return (
            <button key={i} data-i={i} class={`plot${offer?.at === i ? ' now' : ''}`} style={{ gridColumn: x + 1, gridRow: y + 1, '--g': q.k === 'shop' ? GROUP[q.g] : 'transparent', '--o': o >= 0 ? COLORS[o] : 'transparent' } as any} onClick={() => { if (q.k === 'shop') { haptic.select(); setLook(look === i ? -1 : i); } }}>
              <span>{q.k === 'shop' ? SHOP[q.id] : KIND[q.k]}</span>
              {q.k === 'shop' && <small>{o >= 0 ? '★'.repeat(s.level[i]) || n(rules.rentOf(s, i)) : n(q.price)}</small>}
              {q.k === 'festival' && <small>{n(s.pot)}</small>}
            </button>
          );
        })}
        {(s.active as number[]).filter((i) => !s.out[i]).map((i, k) => { const [x, y] = place(at[i]); return <i key={i} class={`pawn${s.turn === i ? ' on' : ''}`} style={{ left: `${((x + 0.28 + (k % 2) * 0.44) * 100) / 7}%`, top: `${((y + 0.3 + Math.floor(k / 2) * 0.4) * 100) / 7}%`, '--c': COLORS[i] } as any} />; })}
        <div class="town-mid">
          {shop ? (
            <div class="deed" style={{ '--g': GROUP[shop.g] } as any}>
              <h4>{SHOP[shop.id]} {t(`shop_${shop.id}`)}</h4>
              <p>{s.owner[card] >= 0 ? nameOf(room, s.owner[card]) : t('estate_free')} · {t('estate_price', { n: shop.price })}</p>
              <p>{t('estate_rent_now', { n: rules.rentOf(s.owner[card] >= 0 ? s : { ...s, owner: s.owner.map((v: number, i: number) => (i === card ? Math.max(0, s.turn) : v)) }, card) })} {'★'.repeat(s.level[card])}</p>
              {offer && look < 0 && (
                <>
                  <b>{t(`estate_${offer.kind}`, { n: offer.price })}</b>
                  <div class="acts row"><Button small kind="secondary" disabled={busy} onClick={() => move({ type: 'no' })}>{t('no')}</Button><Button small disabled={busy} onClick={() => { haptic.medium(); move({ type: 'yes' }); }}>{t('yes')}</Button></div>
                </>
              )}
              {look >= 0 && <Button small kind="secondary" onClick={() => setLook(-1)}>{t('close')}</Button>}
            </div>
          ) : (
            <>
              <span class="town-round">{t('round_n', { n: Math.min(s.round, rules.estate.ROUNDS) })} / {n(rules.estate.ROUNDS)}</span>
              {dice && <div class="town-dice" key={rolling}><Die v={dice[0]} rolling={!!rolling} /><Die v={dice[1]} rolling={!!rolling} /></div>}
              <p class="town-news">{news || (mine ? '' : turnLine(room))}</p>
              {mine && !s.offer && <Button disabled={busy} onClick={() => { haptic.medium(); move({ type: 'roll' }); }}>{t('roll')}</Button>}
            </>
          )}
        </div>
      </div>
      <p class="hint center turn-line">{mine ? (offer ? '' : t('estate_hint')) : room.status === 'playing' ? turnLine(room) : ''}</p>
    </div>
  );
}
