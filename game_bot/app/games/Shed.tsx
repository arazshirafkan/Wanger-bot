// Big Two, Bluff, Odd Queen and Go Fish: the other players on top, the table, your hand.
import { useEffect, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/shed.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button, Icon } from '../ui';
import { myTurn } from '../useRoom';
import { Card, nameOf, turnLine, RANK, sortHand, TablePlayers, useSays } from './common';
import { Back, Banner, Hand, useReplay } from './kit';

/* eslint-disable @typescript-eslint/no-explicit-any */
const rankOf = (c: string) => Number(c.slice(1));
const cardsNote = (s: any) => (seat: number) => <><Icon name="cards" size={13} /> {n(s.counts[seat])}</>;

function BigTwo({ room, busy, move }: BoardProps) {
  const s = room.state;
  const mine = myTurn(room);
  const hand: string[] = rules.sort2(s.hands[room.you] || []);
  const [sel, setSel] = useState<string[]>([]);
  const [says, say] = useSays();
  useEffect(() => { setSel((x) => x.filter((c) => hand.includes(c))); }, [room.ver]);
  useReplay(room, (e) => {
    if (e.type === 'pass') say(e.seat, t('say_pass'));
    if (e.type === 'play' && e.seat !== room.you) haptic.soft();
    return 0;
  });
  const k = sel.length ? rules.combo(sel) : null;
  const ok = k && rules.beats(k, s.table) && (!s.low || sel.includes(s.low));
  const can = mine && s.table ? (rules.plays(hand) as string[][]).some((c) => { const x = rules.combo(c); return x && rules.beats(x, s.table); }) : true;
  const tap = (c: string) => { haptic.select(); setSel((x) => (x.includes(c) ? x.filter((y) => y !== c) : x.concat([c]).slice(-5))); };
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={cardsNote(s)} mark={(x) => (s.passed.includes(x) ? 'gone' : '')} />
      <div class="table kit-table">
        {s.table ? (
          <div class="big-play" key={s.table.cards.join('')}>
            {(s.table.cards as string[]).map((c, i) => <Card key={c} card={c} style={{ '--i': i }} cls="fly" />)}
            <span>{nameOf(room, s.table.seat)} · {t(s.table.size === 5 ? `five_${s.table.kind}` : `kind_${s.table.size}`)}</span>
          </div>
        ) : <Banner soft text={s.turn === room.you ? (s.low ? t('big2_low') : t('big2_lead')) : turnLine(room)} />}
        {mine && s.table && <div class="your-turn">{t('turn_you')}</div>}
      </div>
      <div class="acts row">
        {mine && s.table && <Button kind="secondary" disabled={busy} onClick={() => { haptic.tap(); move({ type: 'pass' }); }}>{t('say_pass')}</Button>}
        {mine && <Button disabled={busy || !ok} onClick={() => { haptic.medium(); move({ type: 'play', cards: sel }); }}>{k ? `${t('play_do')} · ${t(k.size === 5 ? `five_${k.kind}` : `kind_${k.size}`)}` : can ? t('play_pick') : t('big2_none')}</Button>}
      </div>
      {room.you >= 0 && <Hand cards={hand} sel={sel} live onTap={tap} />}
    </div>
  );
}

function Bluff({ room, busy, move }: BoardProps) {
  const s = room.state;
  const [sel, setSel] = useState<string[]>([]);
  const [says, say] = useSays();
  const [open, setOpen] = useState<any>(null);
  const hand = (s.hands[room.you] || []).slice().sort((a: string, b: string) => rankOf(a) - rankOf(b));
  useEffect(() => { setSel((x) => x.filter((c) => hand.includes(c))); }, [room.ver]);
  const animating = useReplay(room, (e) => {
    if (e.type === 'play') {
      say(e.seat, `${n(e.count)} × ${RANK(e.rank)}`);
      if (e.seat !== room.you) haptic.soft();
      return e.seat === room.you ? 0 : 500;
    }
    if (e.type === 'call') {
      setOpen(e);
      if (e.taker === room.you) haptic.error(); else haptic.medium();
      return 2600;
    }
    return 0;
  }, () => setOpen(null));
  const mine = myTurn(room) && !animating;
  const canCall = room.you >= 0 && s.active.includes(room.you) && room.status === 'playing' && !animating && s.last && s.last.seat !== room.you;
  const last = s.last && !s.counts[s.last.seat]; /* someone is out of cards: call it or lose */
  const tap = (c: string) => { haptic.select(); setSel((x) => (x.includes(c) ? x.filter((y) => y !== c) : x.concat([c]).slice(-4))); };
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={cardsNote(s)} />
      <div class="table kit-table">
        {open ? (
          <div class="big-play">
            {(open.cards as string[]).map((c, i) => <Card key={c} card={c} style={{ '--i': i }} cls="fly" />)}
            <span>{open.honest ? t('bluff_true') : t('bluff_lie')} · {t('bluff_takes', { name: nameOf(room, open.taker), n: open.count })}</span>
          </div>
        ) : (
          <div class="bluff-mid">
            <div class="bluff-pile">{Array.from({ length: Math.min(s.pile, 8) }, (_, i) => <Back key={i} style={{ rotate: `${((i * 47) % 50) - 25}deg` }} />)}<b>{n(s.pile)}</b></div>
            <div class="bluff-due"><span>{t('bluff_due')}</span><b>{RANK(s.due)}</b></div>
          </div>
        )}
        {!open && s.last && <div class="hf-turn">{nameOf(room, s.last.seat)}: {n(s.last.count)} × {RANK(s.last.rank)}</div>}
      </div>
      <div class="acts row">
        {canCall && <Button kind="secondary" disabled={busy} onClick={() => { haptic.medium(); move({ type: 'call' }); }}>🤥 {t('bluff_call')}</Button>}
        {mine && (last ? <Button disabled={busy} onClick={() => move({ type: 'pass' })}>{t('bluff_let')}</Button>
          : <Button disabled={busy || !sel.length} onClick={() => { haptic.medium(); move({ type: 'play', cards: sel }); }}>{sel.length ? t('bluff_lay', { n: sel.length, r: RANK(s.due) }) : t('bluff_pick', { r: RANK(s.due) })}</Button>)}
        {!mine && !canCall && room.status === 'playing' && !open && <p class="hint">{turnLine(room)}</p>}
      </div>
      {room.you >= 0 && <Hand cards={hand} sel={sel} live onTap={tap} />}
    </div>
  );
}

function Maid({ room, busy, move }: BoardProps) {
  const s = room.state;
  const [says, say] = useSays();
  const [pair, setPair] = useState<string[]>(s.last || []);
  const animating = useReplay(room, (e) => {
    if (e.type === 'draw') {
      say(e.seat, e.pair.length ? t('maid_pair') : t('maid_drew'));
      if (e.pair.length) setPair(e.pair);
      haptic.soft();
      return e.seat === room.you ? 300 : 650;
    }
    if (e.type === 'safe') { say(e.seat, t('maid_safe')); return 300; }
    return 0;
  });
  const mine = myTurn(room) && !animating;
  const from = room.status === 'playing' ? rules.maid.target({ ...s, hands: s.counts.map((k: number) => Array(k).fill(0)) }) : -1;
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(x) => (s.counts[x] ? cardsNote(s)(x) : `✅ ${t('maid_safe')}`)} mark={(x) => (x === from ? 'target' : '')} />
      <div class="table kit-table tall">
        {room.status === 'playing' && (
          <>
            <div class="maid-from">{t(mine ? 'maid_choose' : 'maid_draws', { name: nameOf(room, s.turn), from: nameOf(room, from) })}</div>
            <div class={`maid-fan${mine ? ' can' : ''}`} style={{ '--n': s.counts[from] } as Record<string, number>}>
              {Array.from({ length: s.counts[from] }, (_, i) => <Back key={i} style={{ '--i': i }} onClick={mine && !busy ? () => { haptic.medium(); move({ type: 'draw', i }); } : undefined} />)}
            </div>
          </>
        )}
        {pair.length > 0 && <div class="maid-pair" key={pair.join('')}>{pair.map((c) => <Card key={c} card={c} />)}</div>}
        {s.w && s.queen && <Banner text={t('maid_end', { name: nameOf(room, s.loser) })} />}
      </div>
      {room.you >= 0 && <Hand cards={s.hands[room.you] || []} />}
    </div>
  );
}

function Fish({ room, busy, move }: BoardProps) {
  const s = room.state;
  const [says, say] = useSays();
  const [rank, setRank] = useState(0);
  const [to, setTo] = useState(-1);
  const [banner, setBanner] = useState('');
  const animating = useReplay(room, (e) => {
    if (e.type === 'ask') {
      setBanner(t(e.count ? 'fish_got' : 'fish_no', { a: nameOf(room, e.seat), b: nameOf(room, e.to), r: RANK(e.rank), n: e.count }));
      if (e.count && e.to === room.you) haptic.warning(); else haptic.soft();
      return 1500;
    }
    if (e.type === 'fish' && e.lucky) { setBanner(t('fish_lucky', { name: nameOf(room, e.seat) })); return 1000; }
    if (e.type === 'book') { say(e.seat, `📚 ${RANK(e.rank)}`); haptic.success(); return 500; }
    return 0;
  }, () => setBanner(''));
  const mine = myTurn(room) && !animating;
  const hand = sortHand(s.hands[room.you] || []).sort((a, b) => rankOf(b) - rankOf(a));
  const others = (s.active as number[]).filter((x) => x !== room.you);
  const target = others.length === 1 ? others[0] : to;
  useEffect(() => { if (!hand.some((c) => rankOf(c) === rank)) setRank(0); }, [room.ver]);
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(x) => <>📚 {n(s.pts[x])} · <Icon name="cards" size={13} /> {n(s.counts[x])}</>}
        pick={mine && others.length > 1 ? (x) => { if (x !== room.you) { haptic.select(); setTo(x); } } : undefined} mark={(x) => (mine && x === target ? 'target' : '')} />
      <div class="table kit-table">
        <div class="fish-pond">{Array.from({ length: Math.min(12, s.pond) }, (_, i) => <Back key={i} style={{ rotate: `${(i * 67) % 360}deg`, translate: `${Math.round(Math.cos(i * 2.4) * (18 + i * 5))}px ${Math.round(Math.sin(i * 2.4) * (10 + i * 2.6))}px` }} />)}<b>{n(s.pond)}</b></div>
        <Banner text={banner} />
        {mine && !banner && <div class="your-turn">{t('turn_you')}</div>}
        {!mine && !banner && room.status === 'playing' && <div class="hf-turn">{turnLine(room)}</div>}
      </div>
      <div class="fish-books">{(s.active as number[]).flatMap((x) => (s.books[x] as number[]).map((r) => <span key={`${x}${r}`} class={x === room.you ? 'me' : ''}>{RANK(r)}</span>))}</div>
      <div class="acts">
        {mine && <Button block disabled={busy || !rank || target < 0} onClick={() => { haptic.medium(); move({ type: 'ask', seat: target, rank }); }}>
          {!rank ? t('fish_pick') : target < 0 ? t('fish_who') : t('fish_ask', { name: nameOf(room, target), r: RANK(rank) })}
        </Button>}
      </div>
      {room.you >= 0 && <Hand cards={hand} sel={hand.filter((c) => rankOf(c) === rank)} live={mine} onTap={(c) => { haptic.select(); setRank(rankOf(c)); }} />}
    </div>
  );
}

export default function Shed(p: BoardProps) {
  const B = ({ big2: BigTwo, bluff: Bluff, maid: Maid, fish: Fish } as Record<string, typeof BigTwo>)[p.room.game];
  return <B {...p} />;
}
