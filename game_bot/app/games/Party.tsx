// Four games for a group: bingo, a quiz, fill the gap, and the walk over the lost island.
import { useEffect, useRef, useState } from 'preact/hooks';
import { ANSWERS, COUNTRIES, FACTS, PROMPTS, say as inLang } from '../../tgcloud/lib/games/content.js';
import { lang, n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button, TimerRing } from '../ui';
import { nameOf, TablePlayers, useSays } from './common';
import { Banner, useReplay } from './kit';

/* eslint-disable @typescript-eslint/no-explicit-any */

/* ---------- bingo ---------- */

const HUES = ['#4f7cff', '#e5383b', '#8d56f5', '#2f9e44', '#f08c00'];
const hue = (x: number) => HUES[Math.floor((x - 1) / 12)];
const LINES = [0, 1, 2, 3, 4].flatMap((k) => [[0, 1, 2, 3, 4].map((i) => k * 5 + i), [0, 1, 2, 3, 4].map((i) => i * 5 + k)]).concat([[0, 6, 12, 18, 24], [4, 8, 12, 16, 20]]);

function Bingo({ room, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const [says, say] = useSays();
  const [wrong, setWrong] = useState(-1);
  const [mine, setMine] = useState<number[]>([]); /* tapped, on its way to the server */
  const q = useRef<{ list: number[]; on: boolean }>({ list: [], on: false });
  const go = useRef(move);
  go.current = move;
  useReplay(room, (e) => { if (e.type === 'line') { say(e.seat, `${n(e.lines)} ✕ ▬`); if (e.seat === me) haptic.success(); else haptic.soft(); } });
  useEffect(() => setMine([]), [s.cards[me]?.join()]);
  const card: number[] = me >= 0 ? s.cards[me] : s.cards.find((c: any) => c) || [];
  const marked = (c: number) => c === 12 || (me >= 0 && (s.marks[me].includes(c) || mine.includes(c)));
  const done = LINES.filter((l) => l.every(marked)).flat();
  const pump = async () => {
    if (q.current.on) return;
    q.current.on = true;
    while (q.current.list.length) await go.current({ type: 'mark', n: q.current.list.shift() });
    q.current.on = false;
  };
  const tap = (c: number) => {
    if (me < 0 || room.status !== 'playing' || marked(c)) return;
    if (!s.order.includes(card[c])) { setWrong(c); haptic.warning(); window.setTimeout(() => setWrong(-1), 400); return; }
    haptic.medium();
    setMine((m) => m.concat([c]));
    q.current.list.push(card[c]);
    pump();
  };
  const last = s.order.slice(-6).reverse();
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} calm note={(x) => <span class="lines3">{[1, 2, 3].map((k) => <i key={k} class={s.pts[x] >= k ? 'on' : ''} />)}</span>} />
      <div class="balls" dir="ltr">
        {last.map((x: number, i: number) => <span key={x} class={`ball${i ? '' : ' now'}`} style={{ '--b': hue(x) } as any}><b>{n(x)}</b></span>)}
        <span class="balls-left">{n(s.called)}/{n(60)}</span>
      </div>
      {card.length > 0 && (
        <div class="bingo" dir="ltr">
          {HUES.map((h, i) => <span key={h} class="bingo-head" style={{ background: h }}>{'★♥●▲■'[i]}</span>)}
          {card.map((x, c) => (
            <button key={c} data-n={x} class={`${marked(c) ? 'on' : ''}${done.includes(c) ? ' line' : ''}${wrong === c ? ' shake' : ''}`} style={{ '--b': c === 12 ? '#f5b301' : hue(x) } as any} onClick={() => tap(c)}>
              {c === 12 ? '★' : n(x)}
            </button>
          ))}
        </div>
      )}
      <p class="hint center">{t('bingo_hint')}</p>
    </div>
  );
}

/* ---------- quiz ---------- */

const country = (i: number, what: 'name' | 'capital') => inLang(COUNTRIES[i][what], lang());

function Trivia({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const [picked, setPicked] = useState(-1);
  useEffect(() => { setPicked(-1); }, [s.i]);
  useEffect(() => { if (s.phase === 'show' && me >= 0) { if (s.add[me]) haptic.success(); else haptic.warning(); } }, [s.i, s.phase]);
  const q = s.q;
  if (!q) return null;
  const mine = me >= 0 && s.picks[me] !== null && s.picks[me] !== undefined ? s.picks[me] : picked;
  const show = s.phase !== 'ask';
  const text = (o: number) => (q.kind === 'fact' ? t(o ? 'quiz_true' : 'quiz_false') : q.kind === 'flag' || q.kind === 'area' ? country(o, 'name') : q.kind === 'capital' ? country(o, 'capital') : n(o));
  return (
    <div class="hf">
      <TablePlayers room={room} calm note={(x) => <>⭐ {n(s.pts[x])}{show && s.add ? (s.add[x] ? <b class="plus"> +{n(s.add[x])}</b> : '') : s.picks[x] !== null ? ' ✓' : ''}</>} />
      <div class="quiz-head">
        <div class="quiz-steps">{Array.from({ length: 10 }, (_, i) => <i key={i} class={i < s.i ? 'done' : i === s.i ? 'now' : ''} />)}</div>
        {!show && <TimerRing key={`${s.i}`} left={room.left} total={room.turnSec} size={40} />}
      </div>
      <div class="quiz-card" key={s.i}>
        <small>{t(`quiz_${q.kind}`, { name: q.kind === 'capital' ? country(q.c, 'name') : '' })}</small>
        {q.kind === 'flag' && <span class="quiz-flag">{q.flag}</span>}
        {q.kind === 'fact' && <b>{inLang(FACTS[q.i], lang())}</b>}
        {q.kind === 'sum' && <b dir="ltr" class="quiz-sum">{q.text.replace(/\d+/g, (x: string) => n(x))} = ?</b>}
        {q.kind === 'next' && <b dir="ltr" class="quiz-sum">{q.row.map((x: number) => n(x)).join(' , ')} , ?</b>}
        {q.kind === 'area' && <span class="quiz-flag">🗺️</span>}
        {q.kind === 'capital' && <span class="quiz-flag">{COUNTRIES[q.c].flag}</span>}
      </div>
      <div class={`quiz-opts${q.options.length === 2 ? ' two' : ''}`}>
        {q.options.map((o: number, i: number) => (
          <button key={`${s.i}-${i}`} disabled={show || mine >= 0 || me < 0 || busy} class={`${mine === i ? 'mine' : ''}${show ? (i === q.right ? ' right' : mine === i ? ' wrong' : ' rest') : ''}`} onClick={async () => { haptic.tap(); setPicked(i); if (!(await move({ type: 'answer', i }))) setPicked(-1); }}>
            <span>{text(o)}</span>
            {show && <small>{(s.active as number[]).filter((x) => s.picks[x] === i).map((x) => nameOf(room, x)).join(t('comma'))}</small>}
          </button>
        ))}
      </div>
      <p class="hint center">{show ? '' : mine >= 0 ? t('quiz_wait') : t('quiz_hint')}</p>
    </div>
  );
}

/* ---------- fill the gap ---------- */

/* The sentence with the card in its gap (or the gap itself). */
function Sentence({ prompt, card }: { prompt: number; card?: number }) {
  const [a, b] = inLang(PROMPTS[prompt], lang()).split('___');
  return <>{a}{card === undefined ? <u>　　　</u> : <em>{inLang(ANSWERS[card], lang())}</em>}{b}</>;
}

function Blanks({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const [sel, setSel] = useState(-1);
  const key = `${s.round}${s.phase}`;
  useEffect(() => { setSel(-1); if (s.phase === 'show') haptic.soft(); }, [key]);
  const judge = s.judge === me;
  const mine = me >= 0 && s.picks[me] !== null && s.picks[me] >= 0;
  const filling = s.phase === 'fill' && me >= 0 && !judge && !mine && room.status === 'playing';
  const judging = s.phase === 'judge' && judge && room.status === 'playing';
  const left = (s.active as number[]).filter((x) => x !== s.judge && s.picks[x] === null).length;
  return (
    <div class="hf">
      <TablePlayers room={room} calm mark={(x) => (x === s.judge ? 'target' : '')} note={(x) => <>{'⭐'.repeat(s.pts[x]) || '☆'}{x === s.judge ? ' ⚖️' : s.phase === 'fill' && s.picks[x] !== null ? ' ✓' : ''}</>} />
      <div class="gap-card" key={s.round}>
        <p><Sentence prompt={s.prompt} card={sel >= 0 ? sel : s.phase === 'show' ? s.best : undefined} /></p>
        {s.phase !== 'show' && <TimerRing key={key} left={room.left} total={room.turnSec} size={36} />}
      </div>
      <p class="hint center">
        {s.phase === 'show' ? t('gap_won', { name: nameOf(room, s.picks.indexOf(s.best)) })
          : judging ? t('gap_judge') : judge ? t('gap_you_judge', { n: left })
            : s.phase === 'judge' ? t('gap_judging', { name: nameOf(room, s.judge) }) : filling ? t('gap_choose', { name: nameOf(room, s.judge) }) : t('gap_wait', { n: left })}
      </p>
      {s.phase === 'fill' ? (
        me >= 0 && !judge && (
          <div class="gap-hand">
            {(s.hands[me] as number[]).map((c) => <button key={c} data-card={c} disabled={!filling} class={sel === c ? 'on' : ''} onClick={() => { haptic.select(); setSel(sel === c ? -1 : c); }}>{inLang(ANSWERS[c], lang())}</button>)}
          </div>
        )
      ) : (
        <div class="gap-hand laid">
          {(s.table as number[]).map((c, i) => (
            <button key={c} data-card={c} style={{ '--i': i } as any} disabled={!judging} class={`${sel === c ? 'on' : ''}${s.best === c ? ' best' : ''}`} onClick={() => { haptic.select(); setSel(sel === c ? -1 : c); }}>
              {inLang(ANSWERS[c], lang())}
              {s.phase === 'show' && <small>{nameOf(room, s.picks.indexOf(c))}</small>}
            </button>
          ))}
        </div>
      )}
      {(filling || judging) && (
        <div class="acts">
          <Button disabled={busy || sel < 0} onClick={() => { haptic.medium(); move({ type: judging ? 'best' : 'fill', card: sel }); }}>{t(judging ? 'gap_best' : 'gap_play')}</Button>
        </div>
      )}
    </div>
  );
}

/* ---------- lost island ---------- */

const DANGER: Record<string, string> = { snake: '🐍', storm: '🌪️', sand: '🏜️', crab: '🦀', smoke: '🌋' };

function Island({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const [says, say] = useSays();
  const [banner, setBanner] = useState('');
  const [path, setPath] = useState<any[] | null>(null);
  const trail = useRef<HTMLDivElement>(null);
  const animating = useReplay(room, (e) => {
    if (e.type === 'walk') { setPath([]); if (e.walk > 1) { setBanner(t('island_walk', { n: e.walk })); return 900; } return 0; }
    setBanner('');
    if (e.type === 'find') { setPath((p) => (p || s.path.slice(0, -1)).concat([e.c])); haptic.soft(); return 650; }
    if (e.type === 'danger') { setPath((p) => (p || s.path.slice(0, -1)).concat([e.c])); haptic.warning(); return 900; }
    if (e.type === 'home') { for (const x of e.seats) say(x, `🏕️ +${n(e.count)}`); return 900; }
    if (e.type === 'lost') { setPath(e.path); setBanner(`${DANGER[e.c]} ${t(`island_${e.c}`)}`); haptic.error(); return 2400; }
    return 0;
  }, () => { setPath(null); setBanner(''); });
  const shown: any[] = path || s.path;
  useEffect(() => { trail.current?.scrollTo({ left: 99999 * (document.dir === 'rtl' ? -1 : 1), behavior: 'smooth' }); }, [shown.length]);
  const inside = me >= 0 && s.in.includes(me);
  const mine = inside && s.picks[me] === null && room.status === 'playing' && !animating;
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} mark={(x) => (s.in.includes(x) || s.w ? '' : 'gone')} note={(x) => <>🏕️ {n(s.pts[x])} · {s.in.includes(x) ? (s.picks[x] !== null ? '✓' : '🥾') : '💤'}</>} />
      <div class="isle">
        <div class="isle-top"><span>{t('island_walk', { n: s.walk })}/{n(5)}</span><span>{Object.entries(DANGER).map(([k, v]) => <i key={k} class={shown.includes(k) ? 'seen' : ''}>{v}</i>)}</span></div>
        <div class="trail" ref={trail}>
          <span class="camp">🏕️</span>
          {shown.map((c, i) => <span key={i} class={`stone${typeof c === 'number' ? '' : ' danger'}${shown.indexOf(c) !== i && typeof c !== 'number' ? ' twice' : ''}`}>{typeof c === 'number' ? <><i>💎</i><b>{n(c)}</b></> : DANGER[c]}</span>)}
          <span class="stone fog">?</span>
        </div>
        <Banner text={banner} />
      </div>
      <div class="isle-bags">
        <div><small>{t('island_bag')}</small><b>💎 {n(inside ? s.bag : 0)}</b></div>
        <div><small>{t('island_left')}</small><b>✨ {n(s.left)}</b></div>
        <div><small>{t('island_walking')}</small><b>🥾 {n(s.in.length)}</b></div>
      </div>
      <p class="hint center turn-line">{animating || room.status !== 'playing' ? ' ' : mine ? t('island_hint') : inside ? t('island_wait') : t('island_home')}</p>
      {inside && (
        <div class="acts row">
          <Button kind="secondary" disabled={!mine || busy} onClick={() => { haptic.tap(); move({ type: 'home' }); }}>🏕️ {t('island_back')}</Button>
          <Button disabled={!mine || busy} onClick={() => { haptic.medium(); move({ type: 'go' }); }}>🥾 {t('island_go')}</Button>
        </div>
      )}
    </div>
  );
}

const GAME: Record<string, (p: BoardProps) => any> = { bingo: Bingo, trivia: Trivia, blanks: Blanks, island: Island };
export default function Party(p: BoardProps) {
  const Game = GAME[p.room.game];
  return <Game {...p} />;
}
