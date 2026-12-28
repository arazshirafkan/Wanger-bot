// Tanks on the hills, and the arena where everyone chooses in secret and all of it happens at once.
import { useEffect, useRef, useState } from 'preact/hooks';
import * as rules from '../../tgcloud/lib/games/tanks.js';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button } from '../ui';
import { myTurn } from '../useRoom';
import { COLORS, nameOf, TablePlayers, turnLine, useSays } from './common';
import { Banner, useReplay } from './kit';
import { Scene, Slide, Trigger } from './sim';

/* eslint-disable @typescript-eslint/no-explicit-any */
const F = rules.FIELD;
const Y = (y: number) => F.h + 14 - y;
const SPEED = 1.7;

function Tanks({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = Math.max(room.you, 0);
  const [land, setLand] = useState<number[]>(s.land);
  const [hp, setHp] = useState<number[]>(s.hp);
  const [shells, setShells] = useState<[number, number][]>([]);
  const [booms, setBooms] = useState<any[]>([]);
  const [banner, setBanner] = useState('');
  const [says, say] = useSays();
  const raf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const animating = useReplay(room, (e) => {
    if (e.type === 'shot') {
      const start = performance.now();
      const last = Math.max(...e.hits.map((h: any) => h.n));
      const done = new Set<number>();
      const frame = (now: number) => {
        const k = ((now - start) / 1000) * 60 * SPEED;
        const flying: [number, number][] = [];
        e.hits.forEach((h: any, i: number) => {
          if (k < h.n) { flying.push(rules.shellAt(e.x, e.y, h.v[0], h.v[1], e.wind * 0.006, k) as [number, number]); return; }
          if (done.has(i)) return;
          done.add(i);
          if (h.x === null) return;
          haptic.medium();
          setBooms((b) => b.concat([{ ...h, id: `${e.n}-${i}` }]));
          setLand((l) => rules.dig(l, h.x, h.y, rules.WEAPONS[e.w].id === 'digger' ? h.r : h.r * 0.8));
        });
        setShells(flying);
        if (k < last) raf.current = requestAnimationFrame(frame);
        else {
          setHp((q) => q.map((v, i) => (v === null ? v : Math.max(0, v - (e.dmg[i] || 0)))));
          (s.active as number[]).forEach((i) => { if (e.dmg[i]) say(i, `−${n(e.dmg[i])}`); });
        }
      };
      raf.current = requestAnimationFrame(frame);
      return (last / (60 * SPEED)) * 1000 + 950;
    }
    if (e.type === 'dead') { setBanner(`💥 ${nameOf(room, e.seat)}`); return 900; }
    return 0;
  }, () => { setLand(s.land); setHp(s.hp); setShells([]); setBooms([]); setBanner(''); });
  const mine = myTurn(room) && !animating;
  const foe = (s.active as number[]).filter((i) => i !== me && s.hp[i] > 0).sort((a, b) => Math.abs(s.x[a] - s.x[me]) - Math.abs(s.x[b] - s.x[me]))[0];
  const [angle, setAngle] = useState(foe !== undefined && s.x[foe] < s.x[me] ? 135 : 45);
  const [power, setPower] = useState(0.65);
  const [w, setW] = useState(0);
  useEffect(() => { if (s.ammo[me]?.[w] < 1) setW(0); }, [room.ver]);
  const rad = (angle * Math.PI) / 180;
  const ty = (i: number) => rules.groundAt(land, s.x[i]);
  const point = (px: number, py: number) => {
    const a = Math.atan2(ty(me) + 3 - (F.h + 14 - py), px - s.x[me]) * -1;
    const deg = Math.round((a * 180) / Math.PI);
    if (deg >= -10 && deg <= 190) setAngle(Math.max(0, Math.min(180, deg)));
  };
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} mark={(i) => (hp[i] <= 0 ? 'gone' : '')} note={(i) => <span class="hp"><i style={{ width: `${hp[i]}%`, background: hp[i] > 50 ? '#1fc37a' : hp[i] > 25 ? '#ffb23f' : '#ff4d63' }} /><b>{n(hp[i])}</b></span>} />
      <div class="cloth cloth-tanks">
        <Scene w={F.w} h={F.h + 14} onDown={mine ? point : undefined} onMove={mine ? point : undefined}>
          <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2d3f8f" /><stop offset="1" stop-color="#f59d7a" /></linearGradient><linearGradient id="hill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#58b368" /><stop offset=".25" stop-color="#7a5a3a" /><stop offset="1" stop-color="#3a2618" /></linearGradient></defs>
          <rect width={F.w} height={F.h + 14} fill="url(#sky)" /><circle cx="128" cy="24" r="9" fill="#ffe9b0" />
          <path d={`M0 ${F.h + 14}${land.map((h, i) => `L${i * 2} ${Y(h)}`).join('')}L${F.w} ${F.h + 14}Z`} fill="url(#hill)" />
          {(s.active as number[]).map((i) => (hp[i] > 0 ? (
            <g key={i} transform={`translate(${s.x[i]} ${Y(ty(i))})`}>
              <g transform={`translate(0 -3) rotate(${i === me && mine ? -angle : s.x[i] < 80 ? -40 : -140})`}><rect x="0" y="-.8" width="6.4" height="1.6" rx=".6" fill="#22252f" /></g>
              <path d="M-3-3.2A3 2.8 0 0 1 3-3.2Z" fill={COLORS[i]} /><rect x="-5" y="-3.2" width="10" height="2.4" rx="1" fill={COLORS[i]} /><rect x="-5.4" y="-1.4" width="10.8" height="2" rx="1" fill="#22252f" />
              {i === room.you && <path d="M-1.6-12h3.2L0-9.4Z" fill="#fff" />}
            </g>
          ) : null))}
          {mine && <line x1={s.x[me] + Math.cos(rad) * 8} y1={Y(ty(me) + 3 + Math.sin(rad) * 8)} x2={s.x[me] + Math.cos(rad) * (12 + power * 22)} y2={Y(ty(me) + 3 + Math.sin(rad) * (12 + power * 22))} class="aim-line" />}
          {shells.map(([x, y], i) => <circle key={i} cx={x} cy={Y(y)} r="1.3" fill="#fff" stroke="#ffb23f" stroke-width=".6" />)}
          {booms.map((b) => <circle key={b.id} cx={b.x} cy={Y(b.y)} r={b.r} class="boom" />)}
          <g transform="translate(80 7)" class="wind small"><rect x="-23" y="-4.6" width="46" height="9.2" rx="4.6" /><text y="2">{t('wind')} {s.wind > 0 ? '→' : s.wind < 0 ? '←' : ''} {n(Math.abs(Math.round(s.wind * 10)))}</text></g>
        </Scene>
        <Banner text={banner} />
      </div>
      <p class="hint center turn-line">{animating ? ' ' : mine ? t('tanks_hint') : turnLine(room)}</p>
      {mine && (
        <Trigger power={power} setPower={setPower} onShoot={() => { haptic.medium(); move({ type: 'fire', a: rad, p: power, w }); }} busy={busy} label={t('tanks_fire')}>
          <div class="weapons">{(rules.WEAPONS as any[]).map((q, i) => <button key={q.id} class={w === i ? 'on' : ''} disabled={s.ammo[me][i] < 1} onClick={() => { haptic.select(); setW(i); }}>{['💣', '🧨', '🔱', '🕳'][i]}<span>{t(`w_${q.id}`)}{q.n < 99 ? ` ${n(s.ammo[me][i])}` : ''}</span></button>)}</div>
          <Slide label={t('angle')} value={angle} min={0} max={180} step={1} show={`${n(angle)}°`} onInput={setAngle} />
        </Trigger>
      )}
    </div>
  );
}

/* ---------- arena ---------- */

const N = rules.SIZE;
const ARROWS = ['⬆', '➡', '⬇', '⬅'];
const xy = (c: number) => [c % N, Math.floor(c / N)];

function Arena({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const [pos, setPos] = useState<number[]>(s.pos);
  const [hp, setHp] = useState<number[]>(s.hp);
  const [round, setRound] = useState<any>(null); /* the round being shown, once the steps are done */
  const [did, setDid] = useState<any[]>([]);
  const [heart, setHeart] = useState<number | null>(s.heart);
  const [says, say] = useSays();
  const animating = useReplay(room, (e) => {
    if (e.type !== 'round') return 0;
    setPos(e.from);
    setRound(null);
    setDid(e.did);
    haptic.soft();
    window.setTimeout(() => setPos(e.to), 60);
    window.setTimeout(() => { setRound(e); if (e.shots.length) haptic.medium(); }, 560);
    window.setTimeout(() => {
      setHp((q) => q.map((v, i) => (v === null ? v : Math.max(0, v + (e.healed === i ? 1 : 0) - (e.hurt[i] || 0)))));
      if (e.healed >= 0) setHeart(null);
      (s.active as number[]).forEach((i) => { if (e.hurt[i]) { say(i, `−${n(e.hurt[i])} ❤️`); if (i === me) haptic.error(); } });
    }, 900);
    return 1750;
  }, () => { setPos(s.pos); setHp(s.hp); setRound(null); setDid([]); setHeart(s.heart); });
  const mine = myTurn(room) && !animating;
  const [to, setTo] = useState(-1);
  const [act, setAct] = useState('');
  useEffect(() => { setTo(-1); setAct(''); }, [s.round]);
  const steps: number[] = mine ? rules.arena.steps(s, me) : [];
  const here = to >= 0 ? to : me >= 0 ? s.pos[me] : -1;
  const dir = ARROWS.indexOf(act);
  const lit = new Set<number>();
  if (mine && dir >= 0) {
    let [x, y] = xy(here);
    for (x += rules.DIRS[dir][0], y += rules.DIRS[dir][1]; x >= 0 && y >= 0 && x < N && y < N && !(rules.arena.WALLS as number[]).includes(y * N + x); x += rules.DIRS[dir][0], y += rules.DIRS[dir][1]) lit.add(y * N + x);
  }
  const cell = 100 / N;
  const out = me >= 0 && s.hp[me] <= 0;
  return (
    <div class="hf">
      <TablePlayers room={room} says={says} mark={(i) => (hp[i] <= 0 ? 'gone' : '')} note={(i) => <>{'❤️'.repeat(Math.max(0, hp[i])) || '💀'}{s.power[i] ? ' ⚡' : ''}{s.pick[i] ? ' ✓' : ''}</>} />
      <div class="arena">
        {Array.from({ length: N * N }, (_, c) => (
          <button key={c} disabled={!steps.includes(c)} aria-label={`${xy(c)[0]},${xy(c)[1]}`} onClick={() => { haptic.select(); setTo(c); }}
            class={`${(rules.arena.WALLS as number[]).includes(c) ? 'wall' : ''}${rules.hot(c, s.round) ? ' hot' : rules.hot(c, s.round + 1) ? ' warm' : ''}${steps.includes(c) ? ' step' : ''}${c === to ? ' to' : ''}${lit.has(c) ? ' lit' : ''}`}>{heart === c ? '❤️' : ''}</button>
        ))}
        {round?.shots.map((q: any) => {
          const [x, y] = xy(round.to[q.seat]);
          const len = Math.abs(q.to[0] - x) + Math.abs(q.to[1] - y);
          return <i key={`${round.n}${q.seat}`} class={`beam${q.n > 1 ? ' strong' : ''}`} style={{ '--c': COLORS[q.seat], left: `${(x + 0.5) * cell}%`, top: `${(y + 0.5) * cell}%`, width: `${len * cell}%`, rotate: `${[-90, 0, 90, 180][q.dir]}deg` } as any} />;
        })}
        {(s.active as number[]).filter((i) => hp[i] > 0 || round?.hurt[i]).map((i) => {
          const [x, y] = xy(pos[i]);
          return (
            <div key={i} class={`fighter${round?.hurt[i] ? ' hurt' : ''}${i === me ? ' me' : ''}`} style={{ left: `${x * cell}%`, top: `${y * cell}%`, width: `${cell}%`, height: `${cell}%`, '--c': COLORS[i] } as any}>
              <svg viewBox="0 0 40 40"><circle cx="20" cy="21" r="14" fill={COLORS[i]} /><circle cx="20" cy="21" r="14" fill="none" stroke="#fff" stroke-width="2" /><rect x="10" y="15" width="20" height="8" rx="4" fill="#151a2c" /><circle cx="16" cy="19" r="2" fill="#7dfcff" /><circle cx="24" cy="19" r="2" fill="#7dfcff" /><path d="M20 7V2" stroke="#fff" stroke-width="2" /><circle cx="20" cy="2.4" r="2" fill="#ffd447" /></svg>
              {did[i] && did[i] !== 'shoot' && round && <b>{did[i] === 'shield' ? '🛡' : '⚡'}</b>}
            </div>
          );
        })}
        {s.round >= 1 && <span class="corner-tag">{t('round_n', { n: s.round })}</span>}
      </div>
      <p class="hint center turn-line">{animating ? ' ' : mine ? t('arena_hint') : room.status !== 'playing' ? '' : out ? t('arena_out') : t('arena_wait')}</p>
      {mine && (
        <div class="acts">
          <div class="arena-acts">{[...ARROWS, '🛡', '⚡'].map((a) => <button key={a} class={act === a ? 'on' : ''} onClick={() => { haptic.select(); setAct(a); }}>{a}</button>)}</div>
          <Button block disabled={busy || !act} onClick={() => { haptic.medium(); move({ type: 'plan', to: here, do: dir >= 0 ? 'shoot' : act === '🛡' ? 'shield' : 'charge', dir }); }}>{act ? t(dir >= 0 ? 'arena_shoot' : act === '🛡' ? 'arena_shield' : 'arena_charge') : t('arena_pick')}</Button>
        </div>
      )}
    </div>
  );
}

export default function Battle(p: BoardProps) {
  return p.room.game === 'tanks' ? <Tanks {...p} /> : <Arena {...p} />;
}
