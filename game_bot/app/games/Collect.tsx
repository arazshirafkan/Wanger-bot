// Gin Rummy, Pasur, Cribbage and Truco: collecting, counting and calling.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/collect.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button } from '../ui';
import { myTurn } from '../useRoom';
import { Card, nameOf, turnLine, sortHand, TablePlayers, useSays } from './common';
import { Back, Banner, Hand, signed, useReplay } from './kit';

/* eslint-disable @typescript-eslint/no-explicit-any */
const rankOf = (c: string) => Number(c.slice(1));
const Row = ({ cards, small = true }: { cards: string[]; small?: boolean }) => <span class={`mini-row${small ? '' : ' big'}`}>{cards.map((c) => <Card key={c} card={c} />)}</span>;

function Gin({ room, busy, move }: BoardProps) {
  const s = room.state;
  const [sel, setSel] = useState('');
  const [end, setEnd] = useState<any>(null);
  const [says, say] = useSays();
  const animating = useReplay(room, (e) => {
    if (e.type === 'draw' && e.seat !== room.you) { say(e.seat, t(e.from === 'pile' ? 'gin_took' : 'gin_drew')); return 500; }
    if (e.type === 'discard' && e.seat !== room.you) { haptic.soft(); return 200; }
    if (e.type === 'void') { say(s.turn, t('gin_void')); return 600; }
    if (e.type === 'hand') { setEnd(e); if (e.w === room.you) haptic.success(); else haptic.warning(); return 5200; }
    return 0;
  }, () => setEnd(null));
  const mine = myTurn(room) && !animating;
  const me = Math.max(room.you, 0);
  const hand: string[] = s.hands[room.you] || [];
  const best = rules.bestMelds(hand);
  const melded = (best.melds as string[][]).flat();
  const order = melded.concat(sortHand(best.rest).sort((a, b) => rankOf(a) - rankOf(b)));
  useEffect(() => { setSel(''); }, [room.ver]);
  const draw = mine && s.phase === 'draw';
  const drop = mine && s.phase === 'discard';
  const after = sel ? rules.bestMelds(hand.filter((c) => c !== sel)).dead : 99;
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(x) => `⭐ ${n(s.pts[x])} / ${n(rules.gin.TARGET)}`} />
      <div class="table kit-table tall">
        {end ? (
          <div class="gin-end" key={end.n}>
            <b>{end.gin ? 'GIN!' : end.undercut ? t('gin_undercut') : t('gin_knocked', { name: nameOf(room, end.seat) })} · {nameOf(room, end.w)} +{n(end.add)}</b>
            {[0, 1].map((i) => (
              <div key={i}><small>{nameOf(room, i === 0 ? end.seat : 1 - end.seat)}</small>
                <div class="gin-row">{(end.melds[i] as string[][]).map((m) => <Row key={m[0] + m.length} cards={m} />)}{end.rest[i].length > 0 && <em><Row cards={end.rest[i]} /></em>}</div>
              </div>
            ))}
          </div>
        ) : (
          <>
            <div class="gin-opp">{Array.from({ length: s.counts[1 - me] }, (_, i) => <Back key={i} />)}</div>
            <div class="hf-mid gin-mid">
              <button class={`hf-stock${draw ? ' can' : ''}`} disabled={!draw || busy} onClick={() => { haptic.tap(); move({ type: 'draw', from: 'stock' }); }} aria-label="stock"><i /><i /><i /><b>{n(s.stock)}</b></button>
              <button class={`gin-pile${draw ? ' can' : ''}`} disabled={!draw || busy} onClick={() => { haptic.tap(); move({ type: 'draw', from: 'pile' }); }} aria-label="pile">
                {(s.pile as string[]).map((c) => <Card key={c} card={c} />)}
              </button>
            </div>
            <div class="hf-turn">{draw ? t('gin_draw') : drop ? t('gin_discard') : turnLine(room)}</div>
          </>
        )}
      </div>
      <div class="acts row">
        {drop && <Button kind={after <= 10 ? 'secondary' : 'primary'} disabled={busy || !sel} onClick={() => { haptic.medium(); move({ type: 'discard', card: sel }); }}>{t('gin_discard_do')}</Button>}
        {drop && sel && after <= 10 && <Button disabled={busy} onClick={() => { haptic.medium(); move({ type: 'knock', card: sel }); }}>{after === 0 ? 'Gin!' : t('gin_knock', { n: after })}</Button>}
        {!drop && room.you >= 0 && <p class="hint">{t('gin_dead', { n: best.dead })}</p>}
      </div>
      {room.you >= 0 && <Hand cards={order} sel={sel ? [sel] : []} live={drop} dim={(c) => c === s.took} onTap={(c) => { if (drop && c !== s.took) { haptic.select(); setSel(c); } }} />}
    </div>
  );
}

function Pasur({ room, busy, move }: BoardProps) {
  const s = room.state;
  const [card, setCard] = useState('');
  const [take, setTake] = useState<string[]>([]);
  const [banner, setBanner] = useState<ComponentChildren>('');
  const [says, say] = useSays();
  const [played, setPlayed] = useState<any>(null);
  const animating = useReplay(room, (e) => {
    if (e.type === 'take' || e.type === 'lay') {
      setPlayed(e);
      haptic.soft();
      if (e.sur) { say(e.seat, `${t('pasur_sur')} +${n(5)}`); haptic.success(); }
      return e.seat === room.you ? (e.type === 'take' ? 700 : 100) : 1300;
    }
    if (e.type === 'hand') { setPlayed(null); setBanner(`${t('hand_over')} · ${(s.active as number[]).map((x) => `${nameOf(room, x)} ${signed(e.add[x])}`).join(' · ')}`); return 3200; }
    return 0;
  }, () => { setPlayed(null); setBanner(''); });
  const mine = myTurn(room) && !animating;
  const options: string[][] = card ? rules.takes(s.table, card) : [];
  useEffect(() => { setCard(''); setTake([]); }, [room.ver]);
  const pick = (c: string) => {
    if (!mine) return;
    if (c === card && ok) { play(); return; }
    haptic.select();
    setCard(c);
    setTake(rules.takes(s.table, c)[0] || []);
  };
  const ok = card && (!options.length || options.some((o) => o.length === take.length && o.every((c) => take.includes(c))));
  const play = () => { haptic.medium(); move({ type: 'play', card, take }); };
  const table: string[] = played?.type === 'take' ? played.take.concat(s.table) : s.table;
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(x) => <>⭐ {n(s.pts[x])} · ♣ {n(s.clubs[x])}</>} />
      <div class="table kit-table tall">
        <div class="pasur-table">
          {table.map((c) => <Card key={c} card={c} cls={`${take.includes(c) ? 'taken' : ''}${played?.type === 'take' && played.take.includes(c) ? ' taken going' : ''}`}
            onClick={options.length > 1 ? () => { haptic.select(); setTake((x) => (x.includes(c) ? x.filter((y) => y !== c) : x.concat([c]))); } : undefined} />)}
        </div>
        {played && played.type === 'take' && <div class="pasur-played" key={played.n}><Card card={played.card} /></div>}
        <Banner text={banner} />
        {mine && !banner && <div class="your-turn">{t('turn_you')}</div>}
        {!mine && !banner && room.status === 'playing' && <div class="hf-turn">{turnLine(room)}</div>}
      </div>
      <div class="acts">
        {mine && card && <Button block disabled={busy || !ok} onClick={play}>{!options.length ? t('pasur_lay') : ok ? t('pasur_take', { n: take.length }) : t('pasur_choose')}</Button>}
        {mine && !card && <p class="hint">{t('pasur_pick')}</p>}
        {!mine && room.status === 'playing' && <p class="hint">{t('pasur_left', { n: s.stock })}</p>}
      </div>
      {room.you >= 0 && <Hand cards={sortHand(s.hands[room.you] || [])} sel={card ? [card] : []} live={mine} onTap={pick} dealKey={`${s.hand}${s.stock}`} />}
    </div>
  );
}

function Crib({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = Math.max(room.you, 0);
  const [sel, setSel] = useState<string[]>([]);
  const [says, say] = useSays();
  const [show, setShow] = useState<any>(null);
  const [line, setLine] = useState<string[]>((s.line as any[]).map((x) => x.card));
  const why = (e: any) => (e.why === 'show' ? '' : e.why === 'last' ? t('crib_last') : e.why === 'heels' ? t('crib_heels') : e.why === '15' || e.why === '31' ? n(e.why) : '');
  const animating = useReplay(room, (e) => {
    if (e.type === 'play') { setLine((x) => x.concat([e.card])); haptic.soft(); return e.seat === room.you ? 200 : 700; }
    if (e.type === 'peg' && e.why !== 'show') { say(e.seat, `+${n(e.p)} ${why(e)}`); return 700; }
    if (e.type === 'go') { say(e.seat, t('crib_go')); return 600; }
    if (e.type === 'fresh') { setLine([]); return 100; }
    if (e.type === 'show') { setLine([]); setShow(e); return 3600; }
    if (e.type === 'deal') { setShow(null); setLine([]); }
    return 0;
  }, () => { setShow(null); setLine((s.line as any[]).map((x) => x.card)); });
  const mine = myTurn(room) && !animating;
  const hand: string[] = s.hands[room.you] || [];
  useEffect(() => { setSel((x) => x.filter((c) => hand.includes(c))); }, [room.ver]);
  const choosing = mine && s.phase === 'crib';
  const fits = (c: string) => rules.pip(c) + s.count <= 31;
  const tap = (c: string) => {
    if (choosing) { haptic.select(); setSel((x) => (x.includes(c) ? x.filter((y) => y !== c) : x.concat([c]).slice(-2))); return; }
    if (!mine || !fits(c)) return;
    if (sel[0] !== c) { haptic.select(); setSel([c]); return; }
    haptic.medium();
    move({ type: 'play', card: c });
  };
  const count = line.reduce((x, c) => x + rules.pip(c), 0);
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(x) => <>⭐ {n(s.pts[x])} / {n(rules.crib.TARGET)}{x === s.dealer ? ` · ${t('crib_dealer')}` : ''}</>} />
      <div class="crib-track">{[me, 1 - me].map((x) => <i key={x} style={{ width: `${(s.pts[x] / rules.crib.TARGET) * 100}%` }} class={x === me ? 'me' : ''} />)}</div>
      <div class="table kit-table tall">
        {show ? (
          <div class="gin-end" key={show.n}>
            <b>{show.crib ? t('crib_of', { name: nameOf(room, show.seat) }) : nameOf(room, show.seat)} +{n(show.p)}</b>
            <div class="gin-row"><Row cards={show.cards} small={false} /><em><Row cards={[show.starter]} small={false} /></em></div>
            <small>{(show.list as any[]).map((x) => `${x.type === '15' ? n(15) : t(`crib_${x.type}`)} ${n(x.p)}`).join(' · ') || t('crib_nothing')}</small>
          </div>
        ) : (
          <>
            <div class="crib-top"><div>{s.starter ? <Card card={s.starter} /> : <Back />}<small>{t('crib_starter')}</small></div><b class="crib-count">{n(count)}</b><div><Back /><small>{t('crib_crib')} {n(s.crib)}</small></div></div>
            <div class="crib-line">{line.map((c, i) => <Card key={c} card={c} style={{ '--i': i }} cls="fly" />)}</div>
            <div class="hf-turn">{choosing ? t(s.dealer === room.you ? 'crib_put_mine' : 'crib_put_theirs') : mine ? t('turn_you') : room.status === 'playing' ? (s.phase === 'crib' ? t('crib_wait') : turnLine(room)) : ''}</div>
          </>
        )}
      </div>
      <div class="acts">{choosing && <Button block disabled={busy || sel.length !== 2} onClick={() => { haptic.medium(); move({ type: 'crib', cards: sel }); setSel([]); }}>{t('crib_do')} · {n(sel.length)}/{n(2)}</Button>}</div>
      {room.you >= 0 && <Hand cards={hand} sel={sel} live={mine} dim={(c) => mine && s.phase === 'play' && !fits(c)} onTap={tap} />}
    </div>
  );
}

/* ---------- Truco, with its Spanish cards ---------- */

const SPAIN: Record<string, { c: string; d: string }> = {
  E: { c: '#2f6fd0', d: 'M12 1.5 14 6v9h3.5v2.4H13.2V22h-2.4v-4.6H6.5V15H10V6Z' },
  B: { c: '#2d8a4a', d: 'M8 22 9.6 9C7.6 7 8 2.5 12 2s5 4 2.4 7L16 22ZM10.6 6.2a1 1 0 1 0 0-.1Z' },
  O: { c: '#d99a16', d: 'M12 2a10 10 0 1 0 .1 0ZM12 6a6 6 0 1 1-.1 0ZM12 9a3 3 0 1 0 .1 0Z' },
  C: { c: '#d0393f', d: 'M5 3h14c0 6-2 9.5-5.6 10.6V18H17v3H7v-3h3.6v-4.4C7 12.5 5 9 5 3Z' },
};
function SpanishCard({ card, cls = '', style, onClick }: { card: string; cls?: string; style?: Record<string, string | number>; onClick?: () => void }) {
  const s = SPAIN[card[0]];
  const Suit = ({ size }: { size: number }) => <svg viewBox="0 0 24 24" width={size} height={size}><path d={s.d} fill={s.c} fill-rule="evenodd" /></svg>;
  return (
    <div class={`pcard spanish ${cls}`} style={style} onClick={onClick}>
      <span class="pc-corner">{card.slice(1)}<br /><Suit size={11} /></span>
      <span class="pc-mid">{Number(card.slice(1)) > 9 ? <i style={{ color: s.c }}>{({ 10: '♞', 11: '♜', 12: '♚' } as Record<string, string>)[card.slice(1)]}</i> : <Suit size={28} />}</span>
      <span class="pc-corner flip">{card.slice(1)}<br /><Suit size={11} /></span>
    </div>
  );
}

const CALLS: Record<string, string> = { envido: 'Envido', real: 'Real envido', falta: 'Falta envido', truco: 'Truco!', retruco: 'Retruco!', vale4: 'Vale cuatro!' };
function Truco({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = Math.max(room.you, 0);
  const [sel, setSel] = useState('');
  const [says, say] = useSays();
  const [banner, setBanner] = useState('');
  const [board, setBoard] = useState<string[][]>(s.board);
  const animating = useReplay(room, (e) => {
    if (e.type === 'play') { setBoard((b) => b.map((x, i) => (i === e.seat ? x.concat([e.card]) : x))); haptic.soft(); return e.seat === room.you ? 200 : 700; }
    if (e.type === 'trick') return 500;
    if (e.type === 'call') { say(e.seat, CALLS[e.what]); if (e.seat !== room.you) haptic.warning(); return e.seat === room.you ? 0 : 800; }
    if (e.type === 'yes' || e.type === 'no') { say(e.seat, t(e.type === 'yes' ? 'truco_yes' : 'truco_no')); return 700; }
    if (e.type === 'envido') { setBanner(`Envido: ${nameOf(room, e.w)} +${n(e.p)}${e.e ? ` (${n(e.e[e.w])}–${n(e.e[1 - e.w])})` : ''}`); return 2000; }
    if (e.type === 'hand') { setBanner(`${nameOf(room, e.w)} +${n(e.p)}`); return 1900; }
    if (e.type === 'deal') { setBanner(''); setBoard([[], []]); }
    return 0;
  }, () => { setBanner(''); setBoard(s.board); });
  const mine = myTurn(room) && !animating;
  const ask = mine ? s.ask : null;
  useEffect(() => { setSel(''); }, [room.ver]);
  const tap = (c: string) => {
    if (!mine || ask || busy) return;
    if (sel !== c) { haptic.select(); setSel(c); return; }
    haptic.medium();
    move({ type: 'play', card: c });
  };
  const call = (type: string) => () => { haptic.medium(); move({ type }); };
  const canRaise = ask && (ask.type === 'truco' ? ask.stake < 4 : ask.stake < 7);
  const raiseName = ask && (ask.type === 'truco' ? (ask.stake === 2 ? CALLS.retruco : CALLS.vale4) : ask.stake === 2 ? CALLS.real : CALLS.falta);
  const Line = ({ seat }: { seat: number }) => <div class="truco-line">{[0, 1, 2].map((i) => <span key={i} class={s.won[i] === seat && board[seat][i] ? 'win' : ''}>{board[seat][i] && <SpanishCard card={board[seat][i]} cls="fly" />}</span>)}</div>;
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(x) => <>⭐ {n(s.pts[x])} / {n(rules.truco.TARGET)}{x === s.mano ? ' · mano' : ''}</>} />
      <div class="table kit-table tall">
        <Line seat={1 - me} />
        <Line seat={me} />
        <div class="truco-stake">×{n(s.stake)}</div>
        <Banner text={banner} />
        {!banner && <div class="hf-turn">{ask ? t('truco_asks', { name: nameOf(room, ask.by), what: CALLS[ask.type === 'truco' ? ['truco', 'retruco', 'vale4'][ask.stake - 2] : ({ 2: 'envido', 5: 'real', 7: 'falta' } as Record<number, string>)[ask.stake]] }) : mine ? t('turn_you') : turnLine(room)}</div>}
      </div>
      <div class="acts row">
        {ask && <Button kind="secondary" disabled={busy} onClick={call('no')}>{t('truco_no')}</Button>}
        {ask && canRaise && <Button kind="secondary" disabled={busy} onClick={call('raise')}>{raiseName}</Button>}
        {ask && <Button disabled={busy} onClick={call('yes')}>{t('truco_yes')}</Button>}
        {mine && !ask && rules.truco.canEnvido(s, room.you) && <Button kind="secondary" disabled={busy} onClick={call('envido')}>Envido · {n(s.mine)}</Button>}
        {mine && !ask && rules.truco.canRaise(s, room.you) && <Button kind="secondary" disabled={busy} onClick={call('truco')}>{[CALLS.truco, CALLS.retruco, CALLS.vale4][s.stake - 1]}</Button>}
        {mine && !ask && <Button kind="ghost" disabled={busy} onClick={call('fold')}>{t('poker_fold')}</Button>}
      </div>
      {room.you >= 0 && <Hand cards={s.hands[room.you] || []} sel={sel ? [sel] : []} live={mine && !ask} onTap={tap} face={SpanishCard} dealKey={s.hand} />}
    </div>
  );
}

export default function Collect(p: BoardProps) {
  const B = ({ gin: Gin, pasur: Pasur, crib: Crib, truco: Truco } as Record<string, typeof Gin>)[p.room.game];
  return <B {...p} />;
}
