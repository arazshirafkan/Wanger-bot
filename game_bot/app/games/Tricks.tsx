// The trick-taking tables: Hearts, Spades and Shelem. One board, with each game's own scores and choices.
import { useEffect, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/tricks.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button, toast } from '../ui';
import { myTurn } from '../useRoom';
import { nameOf, turnLine, RED, sortHand, SUIT } from './common';
import { Banner, FourTable, Hand, MyLine, signed, type Trick, useReplay } from './kit';

/* eslint-disable @typescript-eslint/no-explicit-any */
const MODS: Record<string, any> = { hearts: rules.hearts, spades: rules.spades, shelem: rules.shelem };

export default function Tricks({ room, busy, move }: BoardProps) {
  const s = room.state;
  const g = room.game as string;
  const mod = MODS[g];
  const me = Math.max(room.you, 0);
  const team = me % 2;
  const [shown, setShown] = useState<Trick>({ trick: s.trick, to: -1 });
  const [sel, setSel] = useState<string[]>([]);
  const [banner, setBanner] = useState('');
  const [bid, setBid] = useState(3);
  const [dealKey, setDealKey] = useState(0);
  const who = (seat: number) => nameOf(room, seat);
  const pair = (x: number) => t(x === team ? 'hokm_us' : 'hokm_them');

  const animating = useReplay(room, (e) => {
    if (e.type === 'play') {
      setBanner('');
      setShown((x) => ({ trick: x.to >= 0 ? [{ seat: e.seat, card: e.card }] : x.trick.concat([{ seat: e.seat, card: e.card }]), to: -1 }));
      haptic.soft();
      return e.seat === room.you ? 160 : 480;
    }
    if (e.type === 'trick') {
      window.setTimeout(() => setShown((x) => ({ ...x, to: e.seat })), 420);
      return 900;
    }
    if (e.type === 'deal') {
      setShown({ trick: [], to: -1 });
      setDealKey((k) => k + 1);
      return 0;
    }
    if (e.type === 'passed') { setBanner(t('hearts_passed')); return 900; }
    if (e.type === 'bid') { setBanner(`${who(e.seat)}: ${n(e.bid)}`); return e.seat === room.you ? 0 : 700; }
    if (e.type === 'pass') { setBanner(`${who(e.seat)}: ${t('say_pass')}`); return e.seat === room.you ? 0 : 600; }
    if (e.type === 'taker') { setBanner(t('shelem_taker', { name: who(e.seat), n: e.bid })); return 1300; }
    if (e.type === 'trump') { setBanner(`${t('hokm_trump')}: ${SUIT[e.suit]}`); return 900; }
    if (e.type === 'hand') {
      setShown({ trick: [], to: -1 });
      if (g === 'hearts') setBanner(e.moon >= 0 ? t('hearts_moon', { name: who(e.moon) }) : `${t('hand_over')} · ${t('lobby_you')} ${signed(e.add[me])}`);
      else setBanner(`${pair(team)} ${signed(e.add[team])} · ${pair(1 - team)} ${signed(e.add[1 - team])}`);
      return 2200;
    }
    return 0;
  }, () => { setShown((x) => (x.trick.length === s.trick.length && x.to < 0 ? x : { trick: s.trick, to: -1 })); setBanner(''); });

  const mine = myTurn(room) && !animating;
  const hand = sortHand(s.hands[room.you] || []);
  const playing = mine && s.phase === 'play';
  const legal: string[] = playing ? mod.legal(s, room.you) : [];
  const many = mine && s.phase === 'pass' ? 3 : mine && s.phase === 'floor' ? 4 : 0;
  useEffect(() => { setSel((x) => x.filter((c) => hand.includes(c))); }, [room.ver]);
  const least = Math.max(rules.BID_MIN, (s.bid || 0) + 5);
  useEffect(() => { if (g === 'shelem') setBid(least); }, [least, s.phase]);

  async function tap(card: string) {
    if (!mine || busy) return;
    if (many) {
      haptic.select();
      setSel((x) => (x.includes(card) ? x.filter((c) => c !== card) : x.length < many ? x.concat([card]) : x));
      return;
    }
    if (!playing) return;
    if (!legal.includes(card)) {
      const led = s.trick.length && hand.some((c) => c[0] === s.trick[0].card[0]);
      toast(t(led ? 'hokm_follow' : g === 'spades' ? 'err_spades_closed' : g === 'hearts' && !s.trick.length && !s.first ? 'err_hearts_closed' : 'err_not_now'), 'bad');
      return;
    }
    if (sel[0] !== card) {
      haptic.select();
      setSel([card]);
      return;
    }
    haptic.medium();
    setSel([]);
    await move({ type: 'play', card });
  }

  const tricksOf = (seat: number) => (g === 'hearts' ? `${n(s.pts[seat])}${s.got[seat] ? ` ${signed(s.got[seat])}` : ''} ♥`
    : g === 'spades' ? (s.bids[seat] === null ? '—' : `${n(s.tricks[seat])} / ${n(s.bids[seat])}`)
      : s.phase === 'bid' ? (s.bids[seat] === null ? '—' : s.bids[seat] ? n(s.bids[seat]) : t('say_pass')) : seat === s.bidder ? `${n(s.bid)}` : '');

  const waiting = !animating && room.status === 'playing' && !mine && (s.phase === 'pass' ? t('hearts_wait') : s.phase !== 'play' ? turnLine(room) : '');
  return (
    <div class={`hokm tricks tricks-${g}`}>
      {g !== 'hearts' && (
        <div class="hokm-score">
          <div class="team-score us"><span>{t('hokm_us')}</span><b>{n(s.score[team])}</b><em class="txt">{g === 'spades' ? t('spades_bags', { n: s.bags[team] }) : n(s.took[team])}</em></div>
          <div class="trump-badge">
            <span class="hint">{g === 'shelem' ? (s.trump ? t('hokm_trump') : s.bid ? n(s.bid) : t('shelem_bid')) : t('hokm_trump')}</span>
            <b class={s.trump && RED(s.trump) ? 'red' : ''}>{g === 'spades' ? '♠' : s.trump ? SUIT[s.trump] : '?'}</b>
          </div>
          <div class="team-score them"><span>{t('hokm_them')}</span><b>{n(s.score[1 - team])}</b><em class="txt">{g === 'spades' ? t('spades_bags', { n: s.bags[1 - team] }) : n(s.took[1 - team])}</em></div>
        </div>
      )}
      <FourTable room={room} shown={shown} animating={animating} note={tricksOf} crown={g === 'shelem' && s.phase !== 'bid' ? s.bidder : -1}>
        <Banner text={banner || waiting} soft={!banner} />
        {playing && <div class="your-turn">{t('turn_you')}</div>}
      </FourTable>
      <MyLine room={room} on={mine}>{t('lobby_you')} · {tricksOf(me) || n(s.took?.[team] ?? 0)}</MyLine>
      {many > 0 && (
        <div class="acts">
          <p class="hint">{s.phase === 'pass' ? t(`hearts_pass_${s.dir}`) : t('shelem_bury')}</p>
          <Button block disabled={busy || sel.length !== many} onClick={() => { haptic.medium(); move(s.phase === 'pass' ? { type: 'pass', cards: sel } : { type: 'bury', cards: sel }); setSel([]); }}>
            {t(s.phase === 'pass' ? 'hearts_pass' : 'shelem_bury_do')} · {n(sel.length)}/{n(many)}
          </Button>
        </div>
      )}
      {mine && g === 'spades' && s.phase === 'bid' && (
        <div class="acts">
          <p class="hint">{t('spades_ask')}</p>
          <div class="bid-grid">{Array.from({ length: 14 }, (_, i) => <button key={i} disabled={busy} onClick={() => { haptic.medium(); move({ type: 'bid', bid: i }); }}>{n(i)}</button>)}</div>
        </div>
      )}
      {mine && g === 'shelem' && s.phase === 'bid' && (
        <div class="acts row">
          <Button kind="secondary" disabled={busy} onClick={() => move({ type: 'pass' })}>{t('say_pass')}</Button>
          {least <= rules.BID_MAX && (
            <>
              <button class="step" disabled={bid <= least} onClick={() => setBid(bid - 5)}>−</button>
              <b class="step-n">{n(bid)}</b>
              <button class="step" disabled={bid >= rules.BID_MAX} onClick={() => setBid(bid + 5)}>+</button>
              <Button disabled={busy} onClick={() => { haptic.medium(); move({ type: 'bid', bid: Math.max(bid, least) }); }}>{t('shelem_bid_do')}</Button>
            </>
          )}
        </div>
      )}
      {room.you >= 0 && <Hand cards={hand} sel={sel} live={mine} dealKey={dealKey} dim={(c) => playing && !legal.includes(c)} onTap={tap} />}
    </div>
  );
}
