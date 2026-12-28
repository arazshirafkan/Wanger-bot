// The games of hidden roles: the wolf in the village, and the council with its plotters.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { seatName } from '../ctx';
import { n, t } from '../i18n';
import type { BoardProps } from '../screens/Room';
import { haptic } from '../tg';
import { Button, TimerRing } from '../ui';
import type { RoomView } from '../useRoom';
import { TablePlayers } from './common';

/* eslint-disable @typescript-eslint/no-explicit-any */

/* What has happened, as lines of a story; the newest is always in sight. */
function Story({ lines, id }: { lines: ComponentChildren[]; id: number }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollTo({ top: 99999, behavior: 'smooth' }); }, [id]);
  return <div class="story" ref={box}>{lines.map((l, i) => <p key={i} class={i === lines.length - 1 ? 'last' : ''}>{l}</p>)}</div>;
}
/* In a story I am called by my name too ("You is a wolf" would be odd). */
const nameOf = (room: RoomView, seat: number) => seatName(room.seats[seat], t, n);
const names = (room: RoomView, l: number[]) => l.map((i) => nameOf(room, i)).join(t('comma'));

/* ---------- wolf in the village ---------- */

const ROLE: Record<string, string> = { wolf: '🐺', seer: '🔮', healer: '💊', villager: '🧑‍🌾' };
const NIGHT: Record<string, string> = { wolf: 'wolf_take', seer: 'wolf_look', healer: 'wolf_guard', villager: 'wolf_suspect' };

function Wolf({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const role = me >= 0 ? s.roles[me] : '';
  const [sel, setSel] = useState(-1);
  const key = `${s.day}${s.phase}`;
  useEffect(() => { setSel(-1); haptic.soft(); }, [key]);
  const live = me >= 0 && !!s.alive[me] && room.status === 'playing';
  const chose = live && s.picks[me] !== null;
  const can = (x: number) => live && !chose && !!s.alive[x] && !(s.phase === 'night' && role === 'wolf' && s.roles[x] === 'wolf') && !(s.phase === 'night' && role === 'healer' && s.guarded === x) && (x !== me || (s.phase === 'night' && role === 'healer'));
  const seen = (x: number) => (me >= 0 && s.seen[me] ? s.seen[me].find((q: number[]) => q[0] === x) : null);
  const said = (s.log as any[]).filter((e) => e.type === 'say' && e.seat === me && e.day === s.day).length;
  const tell = (what: string) => { haptic.tap(); move({ type: 'say', tell: what, seat: sel }).then((ok) => ok && setSel(-1)); };
  const line = (e: any) => {
    if (e.type === 'night') return <b>🌙 {t('wolf_night', { n: e.day })}</b>;
    if (e.type === 'dawn') return <>☀️ {e.dead >= 0 ? t('wolf_dead', { name: nameOf(room, e.dead), role: `${ROLE[e.role]} ${t(`role_${e.role}`)}` }) : t(e.saved ? 'wolf_saved' : 'wolf_quiet')}{e.dream >= 0 && s.alive[e.dream] ? ` ${t('wolf_dream', { name: nameOf(room, e.dream) })}` : ''}</>;
    if (e.type === 'say') return <>💬 <b>{nameOf(room, e.seat)}</b>: {t(`say_${e.tell}`, { name: nameOf(room, e.about) })}</>;
    if (e.type === 'out') {
      const by = (x: number) => (s.active as number[]).filter((i) => e.votes[i] === x);
      const list = [...new Set<number>(e.votes.filter((x: number) => x >= 0))];
      return <>🗳️ {e.seat >= 0 ? t('wolf_out', { name: nameOf(room, e.seat), role: `${ROLE[e.role]} ${t(`role_${e.role}`)}` }) : t('wolf_nobody')}{list.length ? <small>{list.map((x) => `${nameOf(room, x)} ← ${names(room, by(x))}`).join(' · ')}</small> : null}</>;
    }
    return <b>{t(e.side === 'wolf' ? 'wolf_won' : 'village_won')}</b>;
  };
  const hint = room.status !== 'playing' ? '' : !live ? t('wolf_you_out') : chose ? t('wolf_wait') : s.phase === 'night' ? t(`${NIGHT[role]}_hint`) : s.phase === 'day' ? t('wolf_day_hint') : t('wolf_vote_hint');
  return (
    <div class={`hf secret ${s.phase}${s.w ? ' over' : ''}`}>
      <div class="phase">
        <b>{s.phase === 'night' ? '🌙' : s.phase === 'day' ? '☀️' : '🗳️'} {t(`phase_${s.phase}`)} {n(s.day)}</b>
        {room.status === 'playing' && <TimerRing key={key} left={room.left} total={room.turnSec} size={34} />}
      </div>
      <TablePlayers room={room} calm pick={live && !chose ? (x) => { if (can(x)) { haptic.select(); setSel(sel === x ? -1 : x); } } : undefined}
        mark={(x) => `${s.alive[x] ? '' : 'gone'}${sel === x ? ' target' : ''}`}
        note={(x) => <>{s.alive[x] ? '' : '🪦 '}{s.roles[x] !== '?' ? `${ROLE[s.roles[x]]} ${t(`role_${s.roles[x]}`)}` : seen(x) ? (seen(x)[1] ? `🐺 ${t('role_wolf')}` : `🙂 ${t('wolf_good')}`) : '·  ·  ·'}{s.alive[x] && s.picks[x] !== null ? ' ✓' : ''}</>} />
      <Story id={s.seq} lines={(s.log as any[]).map(line)} />
      {me >= 0 && <div class={`role-card ${role}`}><span>{ROLE[role]}</span><div><b>{t(`role_${role}`)}</b><small>{t(`role_${role}_do`)}</small></div></div>}
      <p class="hint center">{hint}</p>
      {live && !chose && s.phase === 'night' && <div class="acts"><Button disabled={busy || sel < 0} onClick={() => { haptic.medium(); move({ type: 'pick', seat: sel }); }}>{sel < 0 ? t('wolf_choose') : t(NIGHT[role], { name: nameOf(room, sel) })}</Button></div>}
      {live && !chose && s.phase === 'day' && (
        <div class="acts">
          {sel >= 0 && said < 3 && (
            <div class="tells">{['suspect', 'trust', 'seer_wolf', 'seer_good'].map((x) => <button key={x} disabled={busy} onClick={() => tell(x)}>{t(`say_${x}`, { name: nameOf(room, sel) })}</button>)}</div>
          )}
          <Button disabled={busy} onClick={() => { haptic.medium(); move({ type: 'ready' }); }}>{t('wolf_ready')}</Button>
        </div>
      )}
      {live && !chose && s.phase === 'vote' && (
        <div class="acts row">
          <Button kind="secondary" disabled={busy} onClick={() => move({ type: 'vote', seat: -1 })}>{t('wolf_spare')}</Button>
          <Button disabled={busy || sel < 0} onClick={() => { haptic.medium(); move({ type: 'vote', seat: sel }); }}>{sel < 0 ? t('wolf_choose') : t('wolf_vote', { name: nameOf(room, sel) })}</Button>
        </div>
      )}
    </div>
  );
}

/* ---------- council ---------- */

const TEAMS: Record<number, number[]> = { 5: [2, 3, 2, 3, 3], 6: [2, 3, 4, 3, 4], 7: [2, 3, 3, 4, 4], 8: [3, 4, 4, 5, 5] };

function Council({ room, busy, move }: BoardProps) {
  const s = room.state;
  const me = room.you;
  const [team, setTeam] = useState<number[]>([]);
  const key = `${s.works.length}${s.refused}${s.phase}`;
  useEffect(() => { setTeam([]); haptic.soft(); }, [key]);
  const sizes = TEAMS[s.active.length];
  const size = sizes[Math.min(4, s.works.length)];
  const mine = room.status === 'playing' && !!room.open?.includes(me);
  const picking = mine && s.phase === 'team';
  const spy = me >= 0 && s.spies[me] === 1;
  const line = (e: any) => {
    if (e.type === 'leader') return <b>👑 {t('council_leader', { name: nameOf(room, e.seat) })}</b>;
    if (e.type === 'team') return <>👥 {t('council_team', { name: nameOf(room, e.seat), list: names(room, e.team) })}</>;
    if (e.type === 'votes') return <>🗳️ {t(e.ok ? 'council_accepted' : 'council_refused')} <small>👍 {names(room, e.yes) || '—'} · 👎 {names(room, (s.active as number[]).filter((x) => !e.yes.includes(x))) || '—'}</small></>;
    if (e.type === 'work') return <>{e.failed ? '💥' : '✅'} {e.bad ? t('council_spoiled', { n: e.bad }) : t('council_good')}<small>{names(room, e.team)}</small></>;
    return <b>{t(e.side === 'plot' ? 'council_plot_won' : 'council_loyal_won')}</b>;
  };
  const shown = s.phase === 'team' ? team : s.team;
  const hint = room.status !== 'playing' ? '' : s.phase === 'team' ? (picking ? t('council_pick', { n: size }) : t('council_picks', { name: nameOf(room, s.leader), n: size }))
    : s.phase === 'vote' ? (mine ? t('council_vote', { list: names(room, s.team) }) : t('council_votes')) : mine ? t(spy ? 'council_work_spy' : 'council_work') : t('council_works', { list: names(room, s.team) });
  return (
    <div class="hf secret council">
      <div class="phase">
        <div class="works">{sizes.map((k, i) => <span key={i} class={s.works[i] ? (s.works[i].failed ? 'bad' : 'good') : i === s.works.length ? 'now' : ''}>{s.works[i] ? (s.works[i].failed ? '✕' : '✓') : n(k)}</span>)}</div>
        <div class="refused" title={t('council_refused')}>{[0, 1, 2, 3, 4].map((i) => <i key={i} class={i < s.refused ? 'on' : ''} />)}</div>
        {room.status === 'playing' && <TimerRing key={key} left={room.left} total={room.turnSec} size={34} />}
      </div>
      <TablePlayers room={room} calm pick={picking ? (x) => { haptic.select(); setTeam(team.includes(x) ? team.filter((i) => i !== x) : team.length < size ? team.concat([x]) : team); } : undefined}
        mark={(x) => (shown.includes(x) ? 'target' : '')}
        note={(x) => <>{x === s.leader ? '👑 ' : ''}{shown.includes(x) ? '⚒️ ' : ''}{s.spies[x] === 1 ? `🗡️ ${t('role_plotter')}` : s.spies[x] === 0 ? `🛡️ ${t('role_loyal')}` : '·  ·  ·'}{s.picks[x] !== null ? ' ✓' : ''}</>} />
      <Story id={s.seq} lines={(s.log as any[]).map(line)} />
      {me >= 0 && <div class={`role-card ${spy ? 'wolf' : 'healer'}`}><span>{spy ? '🗡️' : '🛡️'}</span><div><b>{t(spy ? 'role_plotter' : 'role_loyal')}</b><small>{t(spy ? 'role_plotter_do' : 'role_loyal_do')}</small></div></div>}
      <p class="hint center">{hint}{s.phase !== 'team' || s.active.length < 7 || s.works.length !== 3 ? '' : ` ${t('council_two')}`}</p>
      {picking && <div class="acts"><Button disabled={busy || team.length !== size} onClick={() => { haptic.medium(); move({ type: 'team', seats: team }); }}>{t('council_propose')} {n(team.length)}/{n(size)}</Button></div>}
      {mine && s.phase === 'vote' && (
        <div class="acts row">
          <Button kind="secondary" disabled={busy} onClick={() => { haptic.medium(); move({ type: 'vote', yes: false }); }}>👎 {t('council_no')}</Button>
          <Button disabled={busy} onClick={() => { haptic.medium(); move({ type: 'vote', yes: true }); }}>👍 {t('council_yes')}</Button>
        </div>
      )}
      {mine && s.phase === 'work' && (
        <div class="acts row">
          {spy && <Button kind="danger" disabled={busy} onClick={() => { haptic.medium(); move({ type: 'work', ok: false }); }}>💥 {t('council_spoil')}</Button>}
          <Button disabled={busy} onClick={() => { haptic.medium(); move({ type: 'work', ok: true }); }}>⚒️ {t('council_help')}</Button>
        </div>
      )}
    </div>
  );
}

const GAME: Record<string, (p: BoardProps) => any> = { wolf: Wolf, council: Council };
export default function Secret(p: BoardProps) {
  const Game = GAME[p.room.game];
  return <Game {...p} />;
}
