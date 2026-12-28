// Draw and guess: a sheet of 64 by 64 points; whoever draws sends each line when the finger leaves the sheet.
import { useEffect, useRef, useState } from 'preact/hooks';
import { DRAWN, say as inLang } from '../../tgcloud/lib/games/content.js';
import { COLOURS, dec, GRID, WIDTHS } from '../../tgcloud/lib/games/draw.js';
import { lang, n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button, Icon, TimerRing } from '../ui';
import { COLORS, nameOf, TablePlayers, useSays } from './common';
import { useReplay } from './kit';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Line = { c: number; w: number; p: string };
const MOST = 118; /* points a line may have; a longer one goes on as the next */
const word = (id: number) => inLang(DRAWN[id], lang()).split('/')[0].trim();

/* A smooth curve through the points. */
function curve(p: string) {
  const q = dec(p).map(([x, y]) => [x + 0.5, y + 0.5]);
  if (q.length === 1) return `M${q[0]}l0.01 0`;
  let d = `M${q[0]}`;
  for (let i = 1; i < q.length - 1; i += 1) d += `Q${q[i]} ${(q[i][0] + q[i + 1][0]) / 2},${(q[i][1] + q[i + 1][1]) / 2}`;
  return `${d}L${q[q.length - 1]}`;
}
const Path = ({ l, fresh }: { l: Line; fresh?: boolean }) => <path d={curve(l.p)} stroke={COLOURS[l.c]} stroke-width={WIDTHS[l.w]} class={fresh ? 'fresh' : ''} pathLength={fresh ? 1 : undefined} />;

export default function Draw({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const mine = s.drawer === me;
  const drawing = mine && s.phase === 'draw' && room.status === 'playing';
  const [says, say] = useSays();
  const [tool, setTool] = useState({ c: 0, w: 1 });
  const [wait, setWait] = useState<Line[]>([]); /* drawn here, on their way */
  const [now, setNow] = useState('');
  const [text, setText] = useState('');
  const pad = useRef<HTMLDivElement>(null);
  const q = useRef<{ list: Line[]; on: boolean; p: string }>({ list: [], on: false, p: '' });
  const go = useRef(move);
  go.current = move;
  useEffect(() => { setWait([]); setNow(''); setText(''); q.current.list = []; }, [s.i, s.phase]);
  useReplay(room, (e) => {
    if (e.type === 'guess') say(e.seat, e.text ?? word(e.id));
    if (e.type === 'right') { say(e.seat, `✓ +${n(e.p)}`); if (e.seat === me) haptic.success(); else haptic.soft(); }
    if (e.type === 'draw' || e.type === 'show') haptic.tap();
  });
  const pump = async () => {
    if (q.current.on) return;
    q.current.on = true;
    while (q.current.list.length) {
      await go.current({ type: 'stroke', ...q.current.list[0] });
      q.current.list.shift();
      setWait(q.current.list.slice());
    }
    q.current.on = false;
  };
  const send = (p: string) => {
    if (!p) return;
    q.current.list.push({ ...tool, p });
    setWait(q.current.list.slice());
    pump();
  };
  const at = (e: PointerEvent) => {
    const b = pad.current!.getBoundingClientRect();
    const g = (v: number) => GRID[Math.max(0, Math.min(63, Math.floor(v * 64)))];
    return g((e.clientX - b.left) / b.width) + g((e.clientY - b.top) / b.height);
  };
  const down = (e: PointerEvent) => { if (!drawing) return; pad.current!.setPointerCapture(e.pointerId); q.current.p = at(e); setNow(q.current.p); };
  const over = (e: PointerEvent) => {
    if (!q.current.p) return;
    const x = at(e);
    if (q.current.p.endsWith(x)) return;
    q.current.p += x;
    if (q.current.p.length >= MOST * 2) { send(q.current.p); q.current.p = x; }
    setNow(q.current.p);
  };
  const up = () => { send(q.current.p); q.current.p = ''; setNow(''); };
  const guessing = s.phase === 'draw' && me >= 0 && !mine && !s.got.includes(me) && room.status === 'playing';
  const guess = async (e: Event) => {
    e.preventDefault();
    const x = text.trim();
    if (!x || busy) return;
    setText('');
    await move({ type: 'guess', text: x });
  };
  const shape = s.shape ? inLang(s.shape, lang()) : '';
  const talk = (s.log as any[]).filter((e) => e.type === 'guess' || e.type === 'right').slice(-5);
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} calm mark={(x) => (x === s.drawer ? 'target' : '')} note={(x) => <>⭐ {n(s.pts[x])}{x === s.drawer ? ' ✏️' : s.got.includes(x) ? ' ✓' : ''}</>} />
      <div class="draw-head">
        <b dir="auto">{s.word >= 0 && s.phase !== 'pick' ? word(s.word) : s.phase === 'pick' ? '✏️' : <span class="shape">{Array.from(shape as string).map((c, i) => <i key={i} class={c === ' ' ? 'gap' : ''}>{c === '_' ? '' : c}</i>)}</span>}</b>
        <TimerRing key={`${s.i}${s.phase}`} left={room.left} total={room.turnSec} size={36} />
      </div>
      <div ref={pad} class={`pad${drawing ? ' live' : ''}`} onPointerDown={down} onPointerMove={over} onPointerUp={up} onPointerCancel={up}>
        <svg viewBox="0 0 64 64">
          {(s.lines as Line[]).map((l, i) => <Path key={i} l={l} fresh={!mine && i === s.lines.length - 1} />)}
          {/* a line that has arrived is dropped from the waiting ones by the answer to it */}
          {wait.filter((l) => !(s.lines as Line[]).some((x) => x.p === l.p && x.c === l.c)).map((l, i) => <Path key={`w${i}`} l={l} />)}
          {now && <Path l={{ ...tool, p: now }} />}
        </svg>
        {s.phase === 'pick' && (
          <div class="pad-over">
            {mine ? (
              <>
                <p>{t('draw_choose')}</p>
                {(s.words as number[]).map((id) => <Button key={id} disabled={busy} onClick={() => { haptic.medium(); move({ type: 'choose', id }); }}>{word(id)}</Button>)}
              </>
            ) : <p>{t('draw_chooses', { name: nameOf(room, s.drawer) })}</p>}
          </div>
        )}
        {s.phase === 'show' && <div class="pad-word">{word(s.word)} · {s.got.length ? t('draw_got', { n: s.got.length }) : t('draw_nobody')}</div>}
      </div>
      {drawing && (
        <div class="pens" dir="ltr">
          {COLOURS.map((c, i) => <button key={c} data-c={i} aria-label={`colour ${i + 1}`} class={tool.c === i ? 'on' : ''} style={{ background: c }} onClick={() => { haptic.select(); setTool({ ...tool, c: i }); }} />)}
          <span class="pens-gap" />
          {WIDTHS.map((w, i) => <button key={w} aria-label={`width ${i + 1}`} class={`nib${tool.w === i ? ' on' : ''}`} onClick={() => { haptic.select(); setTool({ ...tool, w: i }); }}><i style={{ width: 4 + w * 3, height: 4 + w * 3 }} /></button>)}
          <button class="nib" aria-label={t('draw_undo')} disabled={busy || !s.lines.length} onClick={() => move({ type: 'undo' })}>↶</button>
          <button class="nib" aria-label={t('draw_clear')} disabled={busy || !s.lines.length} onClick={() => { haptic.tap(); move({ type: 'clear' }); }}>🗑</button>
        </div>
      )}
      {guessing && (
        <form class="guess" onSubmit={guess}>
          <input value={text} maxLength={30} dir="auto" enterkeyhint="send" autocomplete="off" placeholder={t('draw_guess')} onInput={(e) => setText((e.target as HTMLInputElement).value)} />
          <button type="submit" disabled={busy || !text.trim()} aria-label={t('chat_send')}><Icon name="send" size={20} /></button>
        </form>
      )}
      {!drawing && s.phase === 'draw' && <div class="guesses">{talk.map((e) => <span key={e.n} class={e.type === 'right' ? 'right' : ''} style={{ '--c': COLORS[e.seat] } as any}><b>{nameOf(room, e.seat)}</b> {e.type === 'right' ? t('draw_right') : e.text ?? word(e.id)}</span>)}</div>}
      <p class="hint center">{drawing ? t('draw_hint') : guessing ? '' : s.phase === 'draw' && me >= 0 ? t('draw_yes') : ''}</p>
    </div>
  );
}
