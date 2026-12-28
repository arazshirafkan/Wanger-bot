// Letters (words crossing on a board) and the word hunt (joining neighbours in a grid against the clock).
import { useEffect, useRef, useState } from 'preact/hooks';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button, Icon, TimerRing } from '../ui';
import { myTurn } from '../useRoom';
import { COLORS, nameOf, TablePlayers, turnLine, useSays } from './common';
import { Banner, signed, useReplay } from './kit';

/* eslint-disable @typescript-eslint/no-explicit-any */
const N = 11;

function Letters({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const rtl = s.lang === 'fa';
  const [says, say] = useSays();
  const [banner, setBanner] = useState('');
  const [fresh, setFresh] = useState<number[]>(s.last);
  const animating = useReplay(room, (e) => {
    if (e.type === 'word') {
      setFresh(e.cells);
      say(e.seat, `+${n(e.p)}`);
      if (e.seat !== me) { setBanner(`${e.words[0]} · ${n(e.p)}`); haptic.soft(); return 1500; }
      return 300;
    }
    if (e.type === 'swap') { say(e.seat, `⇄ ${n(e.count)}`); return 500; }
    if (e.type === 'pass') { say(e.seat, t('passed')); return 500; }
    if (e.type === 'end') { setBanner((s.active as number[]).map((i) => `${nameOf(room, i)} −${n(e.left[i])}`).join(' · ')); return 1800; }
    return 0;
  }, () => setBanner(''));
  const mine = myTurn(room) && !animating;
  const hand: string[] = me >= 0 ? s.racks[me] || [] : [];
  const [order, setOrder] = useState<number[]>(hand.map((_, i) => i));
  const [put, setPut] = useState<Record<number, number>>({}); /* cell → index in the hand */
  const [sel, setSel] = useState(-1);
  const [swap, setSwap] = useState<number[] | null>(null);
  const key = hand.join('');
  useEffect(() => { setOrder(hand.map((_, i) => i)); setPut({}); setSel(-1); setSwap(null); }, [key, s.log[s.log.length - 1]?.type === 'word' && s.log[s.log.length - 1]?.seat === me ? s.seq : 0]);
  /* somebody laid a word where my letters were waiting */
  useEffect(() => { setPut((p) => Object.fromEntries(Object.entries(p).filter(([c]) => s.board[Number(c)] === '.'))); }, [s.board]);
  const used = Object.values(put);
  const tapCell = (c: number) => {
    if (put[c] !== undefined) { const { [c]: _, ...rest } = put; setPut(rest); haptic.select(); return; }
    if (sel < 0 || s.board[c] !== '.') return;
    haptic.tap();
    setPut({ ...put, [c]: sel });
    setSel(-1);
  };
  const tapLetter = (i: number) => {
    haptic.select();
    if (swap) setSwap(swap.includes(i) ? swap.filter((x) => x !== i) : swap.concat([i]));
    else setSel(sel === i ? -1 : i);
  };
  const tiles = Object.entries(put).map(([c, i]) => [Number(c), hand[i]]);
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(x) => <>⭐ {n(s.pts[x])} · {t('letters_held', { n: s.held[x] })}</>} />
      <div class="cloth cloth-letters">
        <div class="letters" dir={rtl ? 'rtl' : 'ltr'}>
          {Array.from({ length: N * N }, (_, c) => {
            const l = s.board[c] !== '.' ? s.board[c] : put[c] !== undefined ? hand[put[c]] : '';
            const b = s.bonus[c];
            return (
              <button key={c} data-c={c} onClick={() => tapCell(c)} class={l ? `tile${put[c] !== undefined ? ' mine' : ''}${fresh.includes(c) ? ' fresh' : ''}` : `sq b${b === '3' ? 'tw' : b === '2' ? 'dw' : b === 't' ? 'tl' : b === 'd' ? 'dl' : ''}`}>
                {l ? <>{l}<i>{n(s.value[l])}</i></> : b === '3' ? <small>{t('word_x', { n: 3 })}</small> : b === '2' ? (c === 60 ? '★' : <small>{t('word_x', { n: 2 })}</small>) : b === 't' ? <small>{t('letter_x', { n: 3 })}</small> : b === 'd' ? <small>{t('letter_x', { n: 2 })}</small> : ''}
              </button>
            );
          })}
        </div>
        <Banner text={banner} />
      </div>
      <p class="hint center turn-line">{animating ? ' ' : swap ? t('letters_swap_hint') : mine ? t('letters_hint') : turnLine(room)} · {t('letters_bag', { n: s.bag })}</p>
      {hand.length > 0 && (
        <div class="rack" dir={rtl ? 'rtl' : 'ltr'}>
          {order.filter((i) => i < hand.length && !used.includes(i)).map((i) => <button key={i} data-i={i} class={`tile${sel === i || swap?.includes(i) ? ' on' : ''}`} onClick={() => tapLetter(i)}>{hand[i]}<i>{n(s.value[hand[i]])}</i></button>)}
        </div>
      )}
      {room.status === 'playing' && me >= 0 && (
        <div class="acts row">
          {swap ? (
            <>
              <Button kind="ghost" onClick={() => setSwap(null)}>{t('cancel')}</Button>
              <Button disabled={busy || !mine || !swap.length} onClick={() => move({ type: 'swap', letters: swap.map((i) => hand[i]) })}>{t('letters_swap')}</Button>
            </>
          ) : tiles.length ? (
            <>
              <Button kind="ghost" onClick={() => { setPut({}); setSel(-1); }}>{t('letters_back')}</Button>
              <Button disabled={busy || !mine} onClick={() => { haptic.medium(); move({ type: 'play', tiles }); }}>{t('letters_play')}</Button>
            </>
          ) : (
            <>
              <button class="step" aria-label="shuffle" onClick={() => { haptic.tap(); setOrder(order.slice().sort(() => Math.random() - 0.5)); }}><Icon name="refresh" /></button>
              <Button kind="secondary" disabled={!mine || !s.bag} onClick={() => { setSwap([]); setSel(-1); }}>{t('letters_swap')}</Button>
              <Button kind="secondary" disabled={!mine || busy} onClick={() => move({ type: 'pass' })}>{t('pass')}</Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- word hunt ---------- */

const G = 4;
const nextTo = (a: number, b: number) => a !== b && Math.abs((a % G) - (b % G)) <= 1 && Math.abs(Math.floor(a / G) - Math.floor(b / G)) <= 1;
const WORTH = [0, 0, 0, 1, 2, 4, 6, 9, 12];

function Hunt({ room, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const [path, setPath] = useState<number[]>([]);
  const [flash, setFlash] = useState<{ word: string; kind: string } | null>(null);
  const q = useRef<{ list: number[][]; on: boolean; dragged: boolean; down: boolean }>({ list: [], on: false, dragged: false, down: false });
  const go = useRef(move);
  go.current = move;
  const grid = useRef<HTMLDivElement>(null);
  const mine: string[] = me >= 0 ? s.found[me] || [] : [];
  const playing = s.phase === 'hunt' && me >= 0 && !s.done[me] && room.status === 'playing';
  useEffect(() => { setPath([]); q.current.list = []; }, [s.round, s.phase]);
  const word = path.map((c) => s.grid[c]).join('');
  /* words are sent one after another, so that a quick finger loses none */
  const pump = async () => {
    if (q.current.on) return;
    q.current.on = true;
    while (q.current.list.length) {
      const p = q.current.list[0];
      const ok = await go.current({ type: 'word', path: p });
      q.current.list.shift();
      setFlash({ word: p.map((c) => s.grid[c]).join(''), kind: ok ? 'good' : 'bad' });
      if (ok) haptic.success();
    }
    q.current.on = false;
  };
  const submit = (p: number[]) => {
    setPath([]);
    const w = p.map((c) => s.grid[c]).join('');
    if (p.length < 3) return;
    if (mine.includes(w)) { setFlash({ word: w, kind: 'old' }); haptic.warning(); return; }
    q.current.list.push(p);
    pump();
  };
  const cellAt = (e: PointerEvent) => {
    const b = grid.current!.getBoundingClientRect();
    const [x, y] = [((e.clientX - b.left) / b.width) * G, ((e.clientY - b.top) / b.height) * G];
    const [cx, cy] = [Math.floor(x), Math.floor(y)];
    /* only the middle of a square counts, so that a finger can go along a diagonal */
    if (cx < 0 || cy < 0 || cx >= G || cy >= G || (x - cx - 0.5) ** 2 + (y - cy - 0.5) ** 2 > 0.17) return -1;
    return cy * G + cx;
  };
  const down = (e: PointerEvent) => {
    if (!playing) return;
    const c = cellAt(e);
    if (c < 0) return;
    grid.current!.setPointerCapture(e.pointerId);
    q.current.down = true;
    q.current.dragged = false;
    const last = path[path.length - 1];
    if (path.length >= 3 && c === last) { submit(path); q.current.down = false; return; }
    haptic.select();
    setPath(path.length && nextTo(last, c) && !path.includes(c) ? path.concat([c]) : [c]);
  };
  const over = (e: PointerEvent) => {
    if (!q.current.down) return;
    const c = cellAt(e);
    if (c < 0) return;
    setPath((p) => {
      if (p[p.length - 2] === c) { q.current.dragged = true; return p.slice(0, -1); }
      if (p.includes(c) || (p.length && !nextTo(p[p.length - 1], c))) return p;
      q.current.dragged = true;
      haptic.select();
      return p.concat([c]);
    });
  };
  const up = () => {
    if (!q.current.down) return;
    q.current.down = false;
    if (q.current.dragged) submit(path);
  };
  const mid = (c: number) => [((c % G) + 0.5) * 25, (Math.floor(c / G) + 0.5) * 25];
  const last = (s.log as any[]).filter((e) => e.type === 'score').pop();
  const shared: Record<string, number> = {};
  if (s.phase !== 'hunt') for (const i of s.active) for (const w of s.found[i]) shared[w] = (shared[w] || 0) + 1;
  return (
    <div class="hf">
      <TablePlayers room={room} note={(x) => <>⭐ {n(s.pts[x])}{s.phase === 'hunt' && s.done[x] ? ' ✓' : ''}</>} />
      {s.phase === 'hunt' ? (
        <>
          <div class="hunt-head">
            <span>{t('round_n', { n: s.round })}</span>
            <b class={`hunt-word${flash && !word ? ` ${flash.kind}` : ''}`}>{word || flash?.word || t('hunt_hint')}</b>
            <TimerRing key={`${s.round}`} left={room.left} total={room.turnSec} size={42} />
          </div>
          <div class="hunt" ref={grid} dir="ltr" onPointerDown={down} onPointerMove={over} onPointerUp={up} onPointerCancel={() => { q.current.down = false; setPath([]); }}>
            <svg viewBox="0 0 100 100"><polyline points={path.map((c) => mid(c).join(',')).join(' ')} /></svg>
            {(s.grid as string[]).map((l, c) => <span key={`${s.round}-${c}`} class={path.includes(c) ? 'on' : ''}><b>{l}</b></span>)}
          </div>
          <div class="hunt-found">{mine.slice().reverse().map((w) => <span key={w}>{w}<i>{n(WORTH[Math.min(8, Array.from(w).length)])}</i></span>)}</div>
          {me >= 0 && <div class="acts row"><Button kind="secondary" disabled={!playing} onClick={() => go.current({ type: 'done' })}>{playing ? t('hunt_done', { n: mine.length }) : t('hunt_wait')}</Button></div>}
        </>
      ) : (
        <>
          <div class="hunt-table">
            {(s.active as number[]).slice().sort((a, b) => (last?.add[b] || 0) - (last?.add[a] || 0)).map((i) => (
              <div key={i} style={{ '--c': COLORS[i] } as any}>
                <h4><span class="ellipsis">{nameOf(room, i)}</span><b>{signed(last?.add[i] || 0)}</b></h4>
                <p>{(s.found[i] as string[]).slice().sort((a, b) => b.length - a.length).slice(0, 14).map((w) => <span key={w} class={shared[w] === 1 ? 'only' : ''}>{w}</span>)}{s.found[i].length > 14 ? '…' : ''}</p>
              </div>
            ))}
          </div>
          {!!s.missed?.length && <p class="hint center">{t('hunt_missed')} {s.missed.join(' · ')}</p>}
          {me >= 0 && s.phase === 'show' && room.status === 'playing' && <div class="acts row"><Button disabled={!!s.done[me]} onClick={() => go.current({ type: 'done' })}>{s.done[me] ? t('arena_wait') : t('next_round')}</Button></div>}
        </>
      )}
    </div>
  );
}

export default function Words(p: BoardProps) {
  return p.room.game === 'letters' ? <Letters {...p} /> : <Hunt {...p} />;
}
