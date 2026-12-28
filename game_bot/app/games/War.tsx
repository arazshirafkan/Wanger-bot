// Realms (a map of hexagons), legions (figures on squares) and the gem duel.
import { useEffect, useMemo, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/war.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button } from '../ui';
import { myTurn } from '../useRoom';
import { COLORS, nameOf, TablePlayers, turnLine, useSays } from './common';
import { Banner, useReplay } from './kit';
import { Scene, Slide } from './sim';

/* eslint-disable @typescript-eslint/no-explicit-any */

/* ---------- realms ---------- */

const HW = rules.MAP.w;
const R = 5;
const DX = R * Math.sqrt(3);
const VW = DX * (HW + 0.5) + 2;
const VH = R * 1.5 * rules.MAP.h + R * 0.5 + 2;
const mid = (i: number): [number, number] => { const x = i % HW; const y = Math.floor(i / HW); return [1 + DX * (x + 0.5 + (y % 2) / 2), 1 + R + y * R * 1.5]; };
const corner = (cx: number, cy: number, k: number): [number, number] => { const a = (Math.PI / 180) * (60 * k - 90); return [cx + R * Math.cos(a), cy + R * Math.sin(a)]; };
/* the neighbour across each side: up right, right, down right, down left, left, up left */
const across = (i: number, k: number) => {
  const x = i % HW;
  const y = Math.floor(i / HW);
  const o = y % 2;
  const [dx, dy] = [[o, -1], [1, 0], [o, 1], [o - 1, 1], [-1, 0], [o - 1, -1]][k];
  const [a, b] = [x + dx, y + dy];
  return a < 0 || b < 0 || a >= HW || b >= rules.MAP.h ? -1 : b * HW + a;
};
const LANDS = ['#ffffff', '#ffe08a', '#ffb4a2', '#a0e7ff', '#d0b8ff'];

function Realm({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const [owner, setOwner] = useState<number[]>(s.owner);
  const [men, setMen] = useState<number[]>(s.men);
  const [hot, setHot] = useState<number[]>([]);
  const [says, say] = useSays();
  const [banner, setBanner] = useState('');
  const animating = useReplay(room, (e) => {
    const mine = e.seat === me;
    if (e.type === 'turn') { say(e.seat, `+${n(e.count)} 🪖`); return mine ? 0 : 250; }
    if (e.type === 'place') { setMen((m) => m.map((v, i) => (i === e.at ? v + e.count : v))); setHot([e.at]); return mine ? 0 : 420; }
    if (e.type === 'move') { setMen((m) => m.map((v, i) => (i === e.from ? v - e.count : i === e.to ? v + e.count : v))); setHot([e.from, e.to]); return 550; }
    if (e.type === 'attack') {
      setHot([e.from, e.to]);
      haptic.soft();
      window.setTimeout(() => {
        setMen((m) => { const c = m.slice(); c[e.from] -= e.lost[0]; c[e.to] -= e.lost[1]; if (e.won) { c[e.to] = c[e.from] - 1; c[e.from] = 1; } return c; });
        if (e.won) { setOwner((q) => q.map((v, i) => (i === e.to ? e.seat : v))); haptic.medium(); }
        say(e.seat, e.won ? '⚔️ ✓' : `⚔️ −${n(e.lost[0])}`);
      }, 260);
      return mine ? 480 : 780;
    }
    if (e.type === 'gone') { setBanner(t('realm_gone', { name: nameOf(room, e.seat) })); return 1400; }
    return 0;
  }, () => { setOwner(s.owner); setMen(s.men); setHot([]); setBanner(''); });
  const mine = myTurn(room) && !animating;
  const near = useMemo(() => rules.borders(s.map) as number[][], [s.map]);
  /* the outline of every region and the place of its number */
  const shapes = useMemo(() => Array.from({ length: s.land.length }, (_, r) => {
    const cells = Array.from(s.map as string).map((c, i) => (c.charCodeAt(0) - 65 === r ? i : -1)).filter((i) => i >= 0);
    const fill = cells.map((i) => { const [x, y] = mid(i); return `M${[0, 1, 2, 3, 4, 5].map((k) => corner(x, y, k).map((v) => v.toFixed(2)).join(' ')).join('L')}Z`; }).join('');
    const edge = cells.flatMap((i) => [0, 1, 2, 3, 4, 5].filter((k) => { const c = across(i, k); return c < 0 || s.map[c] !== s.map[i]; }).map((k) => { const [x, y] = mid(i); return `M${corner(x, y, k).map((v) => v.toFixed(2)).join(' ')}L${corner(x, y, k + 1).map((v) => v.toFixed(2)).join(' ')}`; })).join('');
    const [ax, ay] = [cells.reduce((a, i) => a + mid(i)[0], 0) / cells.length, cells.reduce((a, i) => a + mid(i)[1], 0) / cells.length];
    const best = cells.slice().sort((a, b) => (mid(a)[0] - ax) ** 2 + (mid(a)[1] - ay) ** 2 - (mid(b)[0] - ax) ** 2 - (mid(b)[1] - ay) ** 2)[0];
    return { fill, edge, at: mid(best) };
  }), [s.map]);
  const [from, setFrom] = useState(-1);
  const [mode, setMode] = useState<'attack' | 'move'>('attack');
  const [to, setTo] = useState(-1);
  const [count, setCount] = useState(1);
  useEffect(() => { setFrom(-1); setTo(-1); setMode('attack'); }, [s.turn, s.phase]);
  useEffect(() => { if (from >= 0 && (s.owner[from] !== me || s.men[from] < 2)) setFrom(-1); setTo(-1); }, [room.ver]);
  const own = (r: number) => s.owner[r] === me;
  const reach = useMemo(() => {
    if (from < 0) return [];
    if (mode === 'attack') return near[from].filter((r) => !own(r));
    const list = [from];
    for (let k = 0; k < list.length; k += 1) for (const r of near[list[k]]) if (own(r) && !list.includes(r)) list.push(r);
    return list.slice(1);
  }, [from, mode, room.ver]);
  const tap = (r: number) => {
    if (!mine || busy) return;
    haptic.tap();
    if (s.phase === 'place') { if (own(r)) move({ type: 'place', at: r, n: Math.min(count, s.fresh) }); return; }
    if (from >= 0 && reach.includes(r)) {
      if (mode === 'attack') { move({ type: 'attack', from, to: r, all: true }); return; }
      setTo(r);
      setCount(s.men[from] - 1);
      return;
    }
    setTo(-1);
    setFrom(own(r) && s.men[r] > 1 && r !== from ? r : -1);
  };
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} mark={(x) => (s.pts[x] ? '' : 'gone')} note={(x) => <>🚩 {n(s.pts[x])} · 🪖 {n(s.men.reduce((a: number, m: number, i: number) => a + (s.owner[i] === x ? m : 0), 0))}</>} />
      <div class="cloth cloth-realm">
        <Scene w={VW} h={VH}>
          <rect width={VW} height={VH} fill="#1b4f8f" />
          {shapes.map((q, r) => (
            <g key={r} class={`region${hot.includes(r) ? ' hot' : ''}${mine && (from === r || reach.includes(r) || (s.phase === 'place' && own(r))) ? ' can' : ''}`} data-r={r} onClick={() => tap(r)}>
              <path d={q.fill} fill={COLORS[owner[r]]} stroke={COLORS[owner[r]]} stroke-width=".3" />
              <path d={q.fill} fill={LANDS[s.land[r]]} opacity=".2" />
              <path d={q.edge} stroke="#fff" stroke-width={from === r || to === r ? 1.3 : 0.55} stroke-opacity={from === r || to === r ? 1 : 0.75} stroke-linecap="round" fill="none" />
            </g>
          ))}
          {shapes.map((q, r) => <g key={r} class="troops" transform={`translate(${q.at[0]} ${q.at[1]})`}><circle r="3.5" /><text y="1.6">{n(men[r])}</text></g>)}
        </Scene>
        <Banner text={banner} />
        <span class="corner-tag">{t('round_n', { n: Math.min(s.round, rules.realm.LAST_ROUND) })} / {n(rules.realm.LAST_ROUND)}</span>
      </div>
      <p class="hint center turn-line">{animating ? ' ' : !mine ? turnLine(room) : s.phase === 'place' ? t('realm_place', { n: s.fresh }) : mode === 'move' ? (from < 0 ? t('realm_move_from') : t('realm_move_to')) : from < 0 ? t('realm_from') : t('realm_to')}</p>
      {mine && s.phase === 'place' && s.fresh > 1 && <div class="acts row">{[1, 3, 100].filter((x) => x === 100 || x < s.fresh).map((x) => <Button key={x} kind={count === x ? 'primary' : 'secondary'} onClick={() => setCount(x)}>{x === 100 ? t('all_n', { n: s.fresh }) : n(x)}</Button>)}</div>}
      {mine && s.phase === 'fight' && (
        <div class="acts">
          {mode === 'move' && to >= 0 && <Slide label={t('realm_troops')} value={count} min={1} max={Math.max(1, s.men[from] - 1)} step={1} show={n(count)} onInput={setCount} />}
          <div class="acts row">
            <Button kind="secondary" onClick={() => { setMode(mode === 'attack' ? 'move' : 'attack'); setFrom(-1); setTo(-1); }}>{t(mode === 'attack' ? 'realm_move' : 'realm_attack')}</Button>
            {mode === 'move' && to >= 0 ? <Button disabled={busy} onClick={() => move({ type: 'move', from, to, n: count })}>{t('realm_go')}</Button> : <Button disabled={busy} onClick={() => move({ type: 'end' })}>{t('end_turn')}</Button>}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- legions ---------- */

const FW = rules.FIELD.w;
const FH = rules.FIELD.h;
const FACE: Record<string, string> = { leader: '👑', guard: '🛡️', archer: '🏹', rider: '🐎', healer: '✨' };

function Legion({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const flip = me === 1;
  const spot = (c: number) => { const q = flip ? FW * FH - 1 - c : c; return { left: `${((q % FW) * 100) / FW}%`, top: `${(Math.floor(q / FW) * 100) / FH}%` }; };
  const [units, setUnits] = useState<any[]>(s.units);
  const [pop, setPop] = useState<{ c: number; text: string; id: string }[]>([]);
  const [hit, setHit] = useState(-1);
  const animating = useReplay(room, (e) => {
    if (e.type !== 'go') return 0;
    haptic.soft();
    setUnits((q) => q.map((u, i) => (i === e.u ? { ...u, at: e.to } : u)));
    if (e.hit < 0) return 480;
    window.setTimeout(() => {
      setHit(e.hit);
      haptic.medium();
      setUnits((q) => q.map((u, i) => (i === e.hit ? { ...u, hp: u.hp - e.n1 } : i === e.u ? { ...u, hp: u.hp - e.back } : u)));
      setPop([{ c: s.units[e.hit].at, text: e.n1 < 0 ? `+${n(-e.n1)}` : `−${n(e.n1)}`, id: `${e.n}a` }].concat(e.back ? [{ c: e.to, text: `−${n(e.back)}`, id: `${e.n}b` }] : []));
    }, 430);
    return 1250;
  }, () => { setUnits(s.units); setPop([]); setHit(-1); });
  const mine = myTurn(room) && !animating;
  const [u, setU] = useState(-1);
  const [to, setTo] = useState(-1);
  useEffect(() => { setU(-1); setTo(-1); }, [room.ver]);
  const steps: number[] = mine && u >= 0 ? rules.stepsOf(s, u) : [];
  const here = to >= 0 ? to : u >= 0 ? s.units[u].at : -1;
  const aims: number[] = mine && u >= 0 ? rules.marks(s, u, here) : [];
  const tapUnit = (i: number) => {
    if (!mine || busy) return;
    if (u >= 0 && aims.includes(i)) { haptic.medium(); move({ type: 'go', u, to: here, hit: i }); return; }
    if (s.units[i].seat === me && !s.used.includes(i)) { haptic.select(); setU(u === i ? -1 : i); setTo(-1); }
  };
  const shown = units.map((q, i) => (i === u && to >= 0 ? { ...q, at: to } : q));
  return (
    <div class="hf">
      <TablePlayers room={room} note={(x) => <>👑 {n(Math.max(0, s.units.find((q: any) => q.seat === x && q.k === 'leader').hp))} · ♟ {n(s.units.filter((q: any) => q.seat === x && q.hp > 0).length)}</>} />
      <div class="legion" style={{ '--w': FW, '--h': FH } as any}>
        {Array.from({ length: FW * FH }, (_, i) => { const c = flip ? FW * FH - 1 - i : i; return <button key={c} data-c={c} class={`${(c % FW + Math.floor(c / FW)) % 2 ? 'odd ' : ''}${s.ground[c] === 'w' ? 'wood' : s.ground[c] === 'r' ? 'rock' : ''}${steps.includes(c) ? ' can' : ''}${c === to ? ' to' : ''}`} onClick={() => { if (steps.includes(c)) { haptic.tap(); setTo(c === s.units[u].at ? -1 : c); } }}>{s.ground[c] === 'w' ? '🌲' : s.ground[c] === 'r' ? '🪨' : ''}</button>; })}
        {shown.map((q, i) => (q.hp > 0 || hit === i ? (
          <button key={i} data-u={i} class={`unit s${q.seat === Math.max(me, 0) ? 'me' : 'foe'}${i === u ? ' on' : ''}${aims.includes(i) ? ' aim' : ''}${s.used.includes(i) && s.turn === q.seat ? ' used' : ''}${hit === i ? ' hit' : ''}`} style={{ ...spot(q.at), '--c': COLORS[q.seat ? 3 : 0] } as any} onClick={() => tapUnit(i)}>
            <span>{FACE[q.k]}</span><i><b style={{ width: `${(Math.max(0, q.hp) / rules.KIND[q.k as 'guard'].hp) * 100}%` }} /></i>
          </button>
        ) : null))}
        {pop.map((q) => <em key={q.id} class={q.text[0] === '+' ? 'good' : ''} style={spot(q.c)}>{q.text}</em>)}
      </div>
      <p class="hint center turn-line">{animating ? ' ' : !mine ? turnLine(room) : u < 0 ? t('legion_pick', { n: 2 - s.used.length }) : `${t(`legion_${s.units[u].k}`)} — ${aims.length ? t('legion_strike') : t('legion_step')}`}</p>
      {mine && (
        <div class="acts row">
          {to >= 0 ? <Button disabled={busy} onClick={() => move({ type: 'go', u, to })}>{t('legion_stay')}</Button> : <Button kind="secondary" disabled={busy} onClick={() => move({ type: 'end' })}>{t('end_turn')}</Button>}
        </div>
      )}
    </div>
  );
}

/* ---------- gem duel ---------- */

const S = rules.S;
const GEM: Record<string, [string, string]> = { a: ['#ff4d63', 'M50 8 90 40 50 94 10 40Z'], b: ['#2f9bff', 'M50 6C70 34 84 50 84 66A34 30 0 0 1 16 66C16 50 30 34 50 6Z'], c: ['#1fc37a', 'M50 8 86 29V71L50 92 14 71V29Z'], d: ['#ffc42e', 'M50 6 61 37 94 38 68 58 77 91 50 72 23 91 32 58 6 38 39 37Z'], e: ['#a653ff', 'M28 12H72L94 50 72 88H28L6 50Z'] };
const Gem = ({ c }: { c: string }) => <svg viewBox="0 0 100 100"><path d={GEM[c][1]} fill={GEM[c][0]} stroke="rgba(0,0,0,.18)" stroke-width="4" /><path d={GEM[c][1]} fill="#fff" opacity=".28" transform="translate(21 17) scale(.42)" /></svg>;
/* our own spirits: a drop, a flame, a leaf … with a face */
const LOOK: Record<string, [string, string]> = {
  ember: ['a', 'M50 6C58 26 82 40 82 64A32 30 0 0 1 18 64C18 48 32 44 36 26 42 30 48 22 50 6Z'], flint: ['a', 'M50 10 88 34 80 82 50 94 20 82 12 34Z'],
  tide: ['b', 'M50 6C70 34 84 48 84 64A34 30 0 0 1 16 64C16 48 30 34 50 6Z'], frost: ['b', 'M50 6 64 24 86 22 82 44 96 58 78 70 74 92 50 84 26 92 22 70 4 58 18 44 14 22 36 24Z'],
  moss: ['c', 'M14 70C8 40 30 14 50 14S92 40 86 70C80 94 20 94 14 70Z'], thorn: ['c', 'M50 4 62 28 90 26 76 50 92 74 64 74 50 96 36 74 8 74 24 50 10 26 38 28Z'],
  spark: ['d', 'M58 4 22 54H44L34 96 80 40H56L70 4Z'], sunny: ['d', 'M50 4 60 22 80 14 80 36 96 50 80 64 80 86 60 78 50 96 40 78 20 86 20 64 4 50 20 36 20 14 40 22Z'],
  dusk: ['e', 'M66 8A44 44 0 1 0 92 66 36 36 0 0 1 66 8Z'], echo: ['e', 'M16 54C16 22 34 8 50 8S84 22 84 54V92L72 82 61 92 50 82 39 92 28 82 16 92Z'],
};
export const Spirit = ({ id }: { id: string }) => <svg viewBox="0 0 100 100"><path d={LOOK[id][1]} fill={GEM[LOOK[id][0]][0]} stroke="#fff" stroke-width="3" stroke-linejoin="round" /><g transform={id === 'dusk' ? 'translate(-12 12)' : ''}><circle cx="39" cy="56" r="7.5" fill="#fff" /><circle cx="61" cy="56" r="7.5" fill="#fff" /><circle cx="41" cy="57" r="3.8" fill="#1a1433" /><circle cx="63" cy="57" r="3.8" fill="#1a1433" /><path d="M42 70Q50 77 58 70" stroke="#1a1433" stroke-width="3.4" fill="none" stroke-linecap="round" /></g></svg>;

function Gems({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = Math.max(room.you, 0);
  const [board, setBoard] = useState<string>(s.board);
  const [gone, setGone] = useState<number[]>([]);
  const [pts, setPts] = useState<number[]>(s.pts);
  const [says, say] = useSays();
  const [banner, setBanner] = useState('');
  const [sel, setSel] = useState(-1);
  const [step, setStep] = useState(0);
  const cascade = (steps: any[], wait: number) => {
    let at = wait;
    for (const q of steps) {
      window.setTimeout(() => { setGone(q.gone); if (q.gone.length) haptic.soft(); }, at);
      window.setTimeout(() => { setBoard(q.board); setGone([]); setStep((x) => x + 1); }, at + 300);
      at += 620;
    }
    return at;
  };
  const animating = useReplay(room, (e) => {
    const after = (time: number) => window.setTimeout(() => {
      if (e.dmg) { say(1 - e.seat, `−${n(e.dmg)}`); setPts((p) => p.map((v, i) => (i === 1 - e.seat ? Math.max(0, v - e.dmg) : v))); haptic.medium(); }
      if (e.heal) { say(e.seat, `+${n(e.heal)}`); setPts((p) => p.map((v, i) => (i === e.seat ? v + e.heal : v))); }
    }, time);
    if (e.type === 'swap') {
      setBoard((b) => { const c = Array.from(b); [c[e.a], c[e.b]] = [c[e.b], c[e.a]]; return c.join(''); });
      const time = cascade(e.steps, 260);
      after(time - 200);
      if (e.again) window.setTimeout(() => say(e.seat, t('gems_again')), time - 150);
      return time + 350;
    }
    if (e.type === 'spirit') {
      setBanner(`${t(`spirit_${e.id}`)}: ${t(`spirit_${e.id}_does`)}`);
      const time = e.steps ? cascade(e.steps, 700) : 700;
      after(time);
      window.setTimeout(() => setBanner(''), 1500);
      return Math.max(1500, time + 400);
    }
    if (e.type === 'poison') { say(e.seat, `☠️ −${n(e.dmg)}`); return 700; }
    if (e.type === 'mix') { setBanner(t('gems_mix')); setBoard(e.board); return 900; }
    return 0;
  }, () => { setBoard(s.board); setGone([]); setPts(s.pts); setBanner(''); });
  const mine = myTurn(room) && !animating;
  useEffect(() => setSel(-1), [room.ver]);
  const swap = (a: number, b: number) => { setSel(-1); haptic.tap(); move({ type: 'swap', a, b }); };
  const beside = (a: number, b: number) => Math.abs(a - b) === S || (Math.abs(a - b) === 1 && Math.floor(a / S) === Math.floor(b / S));
  const tap = (c: number) => {
    if (!mine || busy) return;
    if (sel >= 0 && beside(sel, c)) swap(sel, c);
    else { haptic.select(); setSel(sel === c ? -1 : c); }
  };
  /* a flick from one gem towards its neighbour does the same */
  const [grab, setGrab] = useState<[number, number, number] | null>(null);
  const flick = (e: PointerEvent) => {
    if (!grab || !mine || busy) return;
    const [dx, dy] = [e.clientX - grab[1], e.clientY - grab[2]];
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 18) return;
    const c = grab[0] + (Math.abs(dx) > Math.abs(dy) ? Math.sign(dx) : Math.sign(dy) * S);
    setGrab(null);
    if (c >= 0 && c < S * S && beside(grab[0], c)) swap(grab[0], c);
  };
  const Team = ({ seat }: { seat: number }) => (
    <div class={`team${seat === me ? ' own' : ''}`}>
      <div class="life"><i style={{ width: `${(pts[seat] / rules.gems.HP) * 100}%`, background: COLORS[seat ? 3 : 0] }} /><b>❤️ {n(pts[seat])}{s.shield[seat] ? ` · 🛡 ${n(s.shield[seat])}` : ''}{s.poison[seat] ? ' · ☠️' : ''}</b></div>
      {(s.teams[seat] as any[]).map((p, i) => {
        const full = p.charge >= rules.SPIRITS[p.id as 'ember'].need;
        return <button key={p.id} title={t(`spirit_${p.id}_does`)} class={full ? 'full' : ''} disabled={!(seat === me && mine && full) || busy} onClick={() => { haptic.medium(); move({ type: 'spirit', i }); }}><Spirit id={p.id} /><span class="ellipsis">{t(`spirit_${p.id}`)}</span><i><b style={{ width: `${(p.charge / rules.SPIRITS[p.id as 'ember'].need) * 100}%` }} /></i></button>;
      })}
    </div>
  );
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} note={(x) => <>❤️ {n(pts[x])}</>} />
      <Team seat={1 - me} />
      <div class="gems-wrap">
        <div class={`gems${mine ? ' live' : ''}`} onPointerMove={flick} onPointerUp={() => setGrab(null)}>
          {Array.from(board).map((c, i) => <button key={`${i}-${c}-${step}`} data-c={i} class={`${gone.includes(i) ? 'gone' : ''}${sel === i ? ' on' : ''}`} onPointerDown={(e) => setGrab([i, e.clientX, e.clientY])} onClick={() => tap(i)}><Gem c={c} /></button>)}
        </div>
        <Banner text={banner} />
      </div>
      <Team seat={me} />
      <p class="hint center turn-line">{animating ? ' ' : mine ? t('gems_hint') : turnLine(room)}</p>
    </div>
  );
}

export default function War(p: BoardProps) {
  return p.room.game === 'realm' ? <Realm {...p} /> : p.room.game === 'legion' ? <Legion {...p} /> : <Gems {...p} />;
}
