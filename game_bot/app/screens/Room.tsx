// A multiplayer room: the lobby while seats fill (invite, seats, options, bots), then the game's
// board (loaded on demand), the players' header with turn timers, and the result sheet (rematch).
import type { ComponentType } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { seatName, useApp } from '../ctx';
import { has, n, rtl, t } from '../i18n';
import { payloadFor } from '../../tgcloud/lib/payload.js';
import { call, canShare, copyText, haptic, logEvent, onSite, openLink, shareLink, shareMessage, siteLink, switchInline } from '../tg';
import { Avatar, Button, GameArt, Icon, Overlay, Segmented, Spinner, TimerRing, toast } from '../ui';
import { type ChatState, myTurn, type RoomView, useRoom } from '../useRoom';
import { ChatBar, ChatBubble, ChatPanel } from './Chat';

export type BoardProps = { room: RoomView; busy: boolean; move: (a: Record<string, unknown>) => Promise<boolean> };

type Load = () => Promise<{ default: ComponentType<BoardProps> }>;
const from = (games: string[], load: Load): Record<string, Load> => Object.fromEntries(games.map((g) => [g, load]));
/* games where the fewest points win */
const FEWEST = ['hearts', 'golf', 'darts'];
const BOARDS: Record<string, Load> = {
  ttt: () => import('../games/TicTacToe'),
  bg: () => import('../games/Backgammon'),
  hokm: () => import('../games/Hokm'),
  ludo: () => import('../games/Ludo'),
  chess: () => import('../games/Chess'),
  reversi: () => import('../games/Reversi'),
  dots: () => import('../games/Dots'),
  rps: () => import('../games/Rps'),
  haft: () => import('../games/Haft'),
  checkers: () => import('../games/Checkers'),
  domino: () => import('../games/Domino'),
  sea: () => import('../games/Sea'),
  four: () => import('../games/Four'),
  mancala: () => import('../games/Mancala'),
  yacht: () => import('../games/Yacht'),
  mines: () => import('../games/Mines'),
  ...from(['hearts', 'spades', 'shelem'], () => import('../games/Tricks')),
  ...from(['big2', 'bluff', 'maid', 'fish'], () => import('../games/Shed')),
  ...from(['gin', 'pasur', 'crib', 'truco'], () => import('../games/Collect')),
  poker: () => import('../games/Poker'),
  ...from(['pool', 'carrom', 'slide'], () => import('../games/Pool')),
  ...from(['bowling', 'golf'], () => import('../games/Lanes')),
  ...from(['darts', 'archery', 'hoops', 'cups', 'skee', 'penalty'], () => import('../games/Aim')),
  ...from(['tanks', 'arena'], () => import('../games/Battle')),
  ...from(['letters', 'wordhunt'], () => import('../games/Words')),
  ...from(['go', 'polys'], () => import('../games/Boards')),
  ...from(['realm', 'legion', 'gems'], () => import('../games/War')),
  ...from(['estate'], () => import('../games/Estate')),
  ...from(['draw'], () => import('../games/Draw')),
  ...from(['bingo', 'trivia', 'blanks', 'island'], () => import('../games/Party')),
  ...from(['wolf', 'council'], () => import('../games/Secret')),
};

/* The duels whose players stand in the shared header; every other board shows its players itself. */
const SHARED_HEADER = ['ttt', 'bg', 'chess', 'reversi', 'dots', 'rps', 'checkers', 'sea', 'four', 'mancala', 'mines'];
/* Partners sit opposite: the lobby shows two teams. */
const TEAMS = ['hokm', 'spades', 'shelem'];
const MARKS: Record<string, string[]> = {
  ttt: ['❌', '⭕'], bg: ['⚪', '⚫'], chess: ['⚪', '⚫'], reversi: ['⚫', '⚪'], dots: ['🔵', '🔴'], checkers: ['⚪', '⚫'], four: ['🔴', '🟡'], mines: ['🔵', '🔴'],
};
/* What stands under a player's name: their colour, or the points that matter in that game. */
function markOf(room: RoomView, i: number): string {
  if (MARKS[room.game]) return MARKS[room.game][i];
  if (room.game === 'mancala') return `🌱 ${n(room.state.pits[i * 7 + 6])}`;
  if (room.state.score) return `⭐ ${n(room.state.score[i])}`;
  return '';
}
function turnText(room: RoomView, mine: boolean): string {
  const name = seatName(room.seats[room.state.turn], t, n);
  if (room.game === 'rps') return mine ? t('rps_choose') : t('rps_waiting', { name });
  if (room.game === 'sea' && room.state.phase === 'place') return mine ? t('sea_place') : t('sea_wait', { name });
  return mine ? t('turn_you') : t('turn_other', { name });
}

function useBoard(game: string) {
  const [Board, setBoard] = useState<ComponentType<BoardProps> | null>(null);
  useEffect(() => {
    BOARDS[game]().then((m) => setBoard(() => m.default));
  }, [game]);
  return Board;
}

function Seat({ seat, i, room, onSit }: { seat: RoomView; i: number; room: RoomView; onSit: (i: number) => void }) {
  if (!seat) {
    const canSit = room.you >= 0 && room.status === 'waiting';
    return (
      <div class="seat empty">
        <div class="avatar seat-empty">+</div>
        <span class="hint">{t('lobby_empty_seat')}</span>
        {canSit && room.seats.length > 2 && <button class="chip brand" onClick={() => onSit(i)}>{t('lobby_sit')}</button>}
      </div>
    );
  }
  return (
    <div class={`seat${seat.me ? ' me' : ''}${seat.here === false ? ' away' : ''}`}>
      <Avatar name={seat.name} bot={seat.bot} seed={seat.name + i} />
      <span class="ellipsis">{seat.me ? t('lobby_you') : seatName(seat, t, n)}</span>
      {seat.here === false && <span class="away-note">⏳ {t('lobby_not_here')}</span>}
    </div>
  );
}

type Invite = { id: string | null; link: string; text: string };

/*
 * The invitation sheet: send it in a chat, or copy the link. "Send" tries Telegram's share dialog
 * with the bot's invitation card, then the inline-mode chat picker, then the plain share sheet —
 * and every step is reported (logEvent), so a client where one of them fails can be seen.
 */
function InviteSheet({ game, roomId, onClose }: { game: string; roomId: string; onClose: () => void }) {
  const [inv, setInv] = useState<Invite | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    /* on the website the invitation is the website's own address: it opens for anyone, with or without Telegram */
    if (onSite) setInv({ id: null, link: siteLink(payloadFor(game, roomId)), text: t('share_text', { game: t(`game_${game}`) }) });
    else call<Invite>('prepareInvite', { room: roomId }).then(setInv).catch(() => setFailed(true));
  }, []);

  const send = async () => {
    haptic.medium();
    if (onSite) {
      if (inv && (await shareLink(inv.link, inv.text))) {
        toast(t('lobby_invite_sent'), 'good');
        onClose();
      }
      return;
    }
    if (inv?.id) {
      try {
        const r = await shareMessage(inv.id);
        if (r.sent) {
          logEvent('invite', { step: 'sent' });
          toast(t('lobby_invite_sent'), 'good');
          onClose();
          return;
        }
        if (!r.error || r.error === 'USER_DECLINED') return;
        logEvent('invite', { step: 'share-failed', error: r.error });
      } catch (e) {
        logEvent('invite', { step: 'share-unavailable', error: String((e as Error)?.message || e) });
      }
    }
    try {
      switchInline(`room ${roomId}`);
      logEvent('invite', { step: 'inline' });
      return;
    } catch (e) {
      logEvent('invite', { step: 'inline-unavailable', error: String((e as Error)?.message || e) });
    }
    if (inv) openLink(`https://t.me/share/url?url=${encodeURIComponent(inv.link)}&text=${encodeURIComponent(inv.text)}`);
    else toast(t('error_generic'), 'bad');
  };

  const copy = async () => {
    if (!inv) return;
    const ok = await copyText(inv.link);
    if (ok) haptic.success();
    logEvent('invite', { step: ok ? 'copied' : 'copy-failed' });
    toast(t(ok ? 'invite_copied' : 'invite_copy_failed'), ok ? 'good' : 'bad');
  };

  return (
    <div class="overlay" onClick={onClose}>
      <div class="sheet invite-sheet" onClick={(e) => e.stopPropagation()}>
        <h2>{t('lobby_invite')}</h2>
        <p class="hint">{t('invite_how')}</p>
        <div class="stack">
          {(!onSite || canShare()) && <Button block disabled={!inv && !failed} onClick={send}><Icon name="share" size={18} />{t(onSite ? 'share_link' : 'invite_send')}</Button>}
          <Button kind={onSite && !canShare() ? 'primary' : 'secondary'} block disabled={!inv} onClick={copy}><Icon name="link" size={18} />{t('invite_copy')}</Button>
          {inv ? <div class="invite-link">{inv.link}</div> : !failed && <div class="invite-link"><Spinner /></div>}
          <Button kind="ghost" block onClick={onClose}>{t('close')}</Button>
        </div>
      </div>
    </div>
  );
}

function Lobby({ room, act, busy }: { room: RoomView; act: (i: Record<string, unknown>) => Promise<boolean>; busy: boolean }) {
  const { back } = useApp();
  const filled = room.seats.filter(Boolean).length;
  const away = room.seats.filter((s: RoomView) => s && s.here === false).map((s: RoomView) => s.name);
  const [botsIn, setBotsIn] = useState(room.botsIn ?? 0);
  const at = useRef(Date.now());
  useEffect(() => {
    at.current = Date.now();
    setBotsIn(room.botsIn ?? 0);
    if (!room.botsIn) return undefined;
    const id = window.setInterval(() => setBotsIn(Math.max(0, (room.botsIn as number) - Math.floor((Date.now() - at.current) / 1000))), 500);
    return () => window.clearInterval(id);
  }, [room.ver, room.botsIn]);

  const [inviting, setInviting] = useState(false);
  const sit = (i: number) => act({ action: 'seat', seat: i });

  return (
    <div class="lobby screen-in">
      <div class="lobby-head">
        <GameArt game={room.game} size={88} />
        <h1>{t(`game_${room.game}`)}</h1>
        <p class="hint waiting">
          {away.length && filled === room.seats.length ? t('lobby_waiting_for', { name: away.join(rtl() ? '، ' : ', ') }) : t('lobby_waiting', { n: filled, m: room.seats.length })}
          <span class="dots"><i /><i /><i /></span>
        </p>
      </div>

      {TEAMS.includes(room.game) ? (
        <div class="teams">
          {[0, 1].map((team) => (
            <div key={team} class={`card team team-${team}`}>
              <div class="team-label">{t('lobby_team', { n: team + 1 })}</div>
              {[team, team + 2].map((i) => <Seat key={i} seat={room.seats[i]} i={i} room={room} onSit={sit} />)}
            </div>
          ))}
        </div>
      ) : room.seats.length > 2 ? (
        <div class="seat-grid">
          {room.seats.map((s: RoomView, i: number) => (
            <div key={i} class={`seat-slot slot-${i}`}><Seat seat={s} i={i} room={room} onSit={sit} /></div>
          ))}
        </div>
      ) : (
        <div class="duel">
          <Seat seat={room.seats[0]} i={0} room={room} onSit={sit} />
          <div class="vs">VS</div>
          <Seat seat={room.seats[1]} i={1} room={room} onSit={sit} />
        </div>
      )}

      {room.you < 0 && <p class="hint center">{t('lobby_spectating')}</p>}

      {room.game === 'bg' && (
        <div class="card pad lobby-opt">
          <span class="hint">{t('lobby_match_to')}</span>
          {room.creator ? (
            <Segmented value={room.opts.target || 3} options={[3, 5].map((v) => ({ value: v, label: t('lobby_points', { n: v }) }))} onChange={(v) => act({ action: 'opts', target: v })} />
          ) : (
            <b>{t('lobby_points', { n: room.opts.target || 3 })}</b>
          )}
        </div>
      )}

      <div class="stack lobby-actions">
        {room.you >= 0 && (
          <Button block onClick={() => { haptic.medium(); setInviting(true); }}><Icon name="share" size={18} />{t('lobby_invite')}</Button>
        )}
        {room.canStart && room.creator && room.you >= 0 && (
          <Button kind="secondary" block disabled={busy} onClick={() => act({ action: 'start' })}>
            <Icon name="play" size={16} fill />
            {t('lobby_start_now', { n: room.seats.filter((s: RoomView) => s && s.here !== false).length })}
          </Button>
        )}
        {room.creator && room.you >= 0 && (
          <Button kind="secondary" block disabled={busy || botsIn > 0} onClick={() => act({ action: 'bots' })}>
            <Icon name="bot" size={18} />
            {botsIn > 0 ? t('lobby_fill_in', { s: botsIn }) : room.seats.length > 2 ? t('lobby_fill_bots') : t('lobby_play_bot')}
          </Button>
        )}
        {room.creator && room.you >= 0 && <p class="hint center bot-note">{t('lobby_bot_note')}</p>}
        {room.you >= 0 && (
          <Button kind="ghost" block onClick={async () => { if (await act({ action: 'leave' })) back(); }}>{t('lobby_leave')}</Button>
        )}
      </div>
      {inviting && <InviteSheet game={room.game} roomId={room.id} onClose={() => setInviting(false)} />}
    </div>
  );
}

/* The players across the top, with the turn highlighted and its timer. */
function Players({ room }: { room: RoomView }) {
  if (!SHARED_HEADER.includes(room.game)) return null;
  const turn = room.status === 'playing' ? room.state.turn : -1;
  return (
    <div class="players">
      {room.seats.map((s: RoomView, i: number) => (
        <div key={i} class={`player${turn === i ? ' active' : ''}${i === 1 ? ' end' : ''}`}>
          <Avatar name={s?.name || '?'} size="sm" bot={s?.bot} seed={(s?.name || '') + i} />
          <div class="player-name">
            <b class="ellipsis">{s?.me ? t('lobby_you') : seatName(s, t, n)}</b>
            <span>{markOf(room, i)}</span>
          </div>
          {turn === i && <TimerRing key={`${room.ver}`} left={room.left} total={room.turnSec} size={30} />}
        </div>
      ))}
    </div>
  );
}

/* Everyone's points at the end, best first (fewest first where points are bad). */
function Standings({ room, winners }: { room: RoomView; winners: number[] }) {
  const pts = room.state.pts as number[];
  const order = (room.state.active as number[]).slice().sort((a, b) => Number(winners.includes(b)) - Number(winners.includes(a)) || (FEWEST.includes(room.game) ? pts[a] - pts[b] : pts[b] - pts[a]));
  return (
    <div class="standings">
      {order.map((seat) => (
        <div key={seat} class={seat === room.you ? 'me' : ''}>
          <span>{winners.includes(seat) ? '🏆' : ''}</span>
          <b class="ellipsis">{seat === room.you ? t('lobby_you') : seatName(room.seats[seat], t, n)}</b>
          <em>{n(pts[seat])}</em>
        </div>
      ))}
    </div>
  );
}

/* What the game is about, for whoever hasn't played it. */
function Help({ game, onClose }: { game: string; onClose: () => void }) {
  return (
    <div class="overlay" onClick={onClose}>
      <div class="sheet" onClick={(e) => e.stopPropagation()}>
        <h2>{t(`game_${game}`)}</h2>
        <p class="help-text">{t(`help_${game}`)}</p>
        <Button block onClick={onClose}>{t('close')}</Button>
      </div>
    </div>
  );
}

function Result({ room, act, busy, chat, onChat }: { room: RoomView; act: (i: Record<string, unknown>) => Promise<boolean>; busy: boolean; chat: ChatState; onChat: () => void }) {
  const { back } = useApp();
  const res = room.result;
  const mine = room.you >= 0;
  const won = mine && res.winners.includes(room.you);
  useEffect(() => {
    if (!mine) return;
    if (won) haptic.success();
    else if (!res.draw) haptic.warning();
  }, [room.ver]);
  const names = res.winners.map((i: number) => seatName(room.seats[i], t, n)).filter(Boolean).join(' & ');
  let title = res.draw ? t('result_draw') : won ? t('result_win') : mine ? t('result_lose') : t('result_team_won', { names });
  if (!mine && !res.draw) title = t('result_team_won', { names });
  const emoji = res.draw ? '🤝' : won ? '🏆' : mine ? '😔' : '🏁';
  return (
    <Overlay>
      {won && <div class="confetti">{Array.from({ length: 28 }, (_, i) => <i key={i} style={{ '--i': i, '--x': `${(i * 37) % 100}%`, '--d': `${((i * 53) % 11) * 70}ms`, '--t': `${1.5 + (i % 5) * 0.28}s` } as Record<string, string | number>} />)}</div>}
      <div class="result-emoji">{emoji}</div>
      <h1>{title}</h1>
      {res.forfeit !== undefined && <p class="hint">{t('result_forfeit', { name: seatName(room.seats[res.forfeit], t, n) || '?' })}</p>}
      {room.game === 'ttt' && <p class="hint">{t('ttt_score', { a: room.state.score[0], d: room.state.score[2], b: room.state.score[1] })}</p>}
      {room.game === 'bg' && <p class="hint">{t('bg_score', { a: room.state.score[0], b: room.state.score[1], target: room.state.target })}</p>}
      {room.game === 'hokm' && <p class="hint">{t('hokm_hands', { a: room.state.score[0], b: room.state.score[1], target: room.state.target })}</p>}
      {room.game === 'reversi' && <p class="hint">⚫ {t('score_line', { a: room.state.count[0], b: room.state.count[1] })} ⚪</p>}
      {room.game === 'dots' && <p class="hint">🔵 {t('score_line', { a: room.state.count[0], b: room.state.count[1] })} 🔴</p>}
      {room.game === 'mancala' && <p class="hint">🌱 {t('score_line', { a: room.state.pits[6], b: room.state.pits[13] })}</p>}
      {room.game === 'mines' && <p class="hint">🔵 {t('score_line', { a: room.state.count[0], b: room.state.count[1] })} 🔴</p>}
      {room.game === 'checkers' && res.draw && <p class="hint">{t('checkers_quiet')}</p>}
      {['checkers', 'four', 'sea'].includes(room.game) && room.state.round > 1 && <p class="hint">{t('score_line', { a: room.state.score[0], b: room.state.score[1] })}</p>}
      {room.game === 'rps' && <p class="hint">{t('score_line', { a: room.state.score[0], b: room.state.score[1] })}</p>}
      {room.game === 'chess' && room.state.result && <p class="hint">{t(`chess_${room.state.result}`)}</p>}
      {['wolf', 'council'].includes(room.game) && <p class="hint">{room.game === 'wolf' ? '🐺' : '🗡️'} {room.seats.map((s: any, i: number) => (room.state.roles?.[i] === 'wolf' || room.state.spies?.[i] === 1 ? seatName(s, t, n) : '')).filter(Boolean).join(t('comma'))}</p>}
      {room.state.pts && <Standings room={room} winners={res.winners} />}
      {['spades', 'shelem'].includes(room.game) && <p class="hint">{t('score_line', { a: room.state.score[Math.max(room.you, 0) % 2], b: room.state.score[1 - (Math.max(room.you, 0) % 2)] })}</p>}
      <div class="stack" style={{ marginTop: '18px' }}>
        {mine && (
          <Button block disabled={busy || room.rematch.mine} onClick={() => act({ action: 'rematch' })}>
            <Icon name="refresh" size={18} />
            {room.rematch.votes ? t('rematch_votes', { n: room.rematch.votes, m: room.rematch.needed }) : t('rematch')}
          </Button>
        )}
        <Button kind="secondary" block onClick={onChat}><Icon name="chat" size={18} />{t('chat')}{chat.unread > 0 && <i class="badge">{n(chat.unread)}</i>}</Button>
        <Button kind="ghost" block onClick={back}>{t('back_home')}</Button>
      </div>
    </Overlay>
  );
}

export function Room({ game, roomId }: { game: string; roomId: string }) {
  const { room, fatal, busy, move, action, chat } = useRoom(game, roomId);
  const [chatting, setChatting] = useState(false);
  const [help, setHelp] = useState(false);
  const openChat = (on: boolean) => { setChatting(on); chat.setOpen(on); };
  const Board = useBoard(game);
  const turnRef = useRef(false);
  const mine = myTurn(room);
  useEffect(() => {
    if (mine && !turnRef.current) haptic.medium();
    turnRef.current = mine;
  }, [mine]);

  if (fatal) return <div class="center-screen"><div class="stack"><div style={{ fontSize: '40px' }}>⌛</div><p>{fatal}</p></div></div>;
  if (!room || !Board) return <div class="center-screen"><Spinner /></div>;
  const talk = (
    <>
      <ChatBubble chat={chat} open={chatting} />
      {chatting && <ChatPanel chat={chat} canWrite={room.you >= 0} onClose={() => openChat(false)} />}
      {help && <Help game={game} onClose={() => setHelp(false)} />}
    </>
  );
  const bar = (
    <div class="room-bar">
      {has(`help_${game}`) && <button class="help-btn" aria-label={t('how_to_play')} onClick={() => { haptic.tap(); setHelp(true); }}>?</button>}
      {(room.you >= 0 || chat.list.length > 0) && <ChatBar chat={chat} onOpen={() => openChat(true)} />}
    </div>
  );
  if (room.status === 'waiting') return <><Lobby room={room} act={action} busy={busy} />{bar}{talk}</>;
  if (room.status === 'expired') return <div class="center-screen"><div class="stack"><div style={{ fontSize: '40px' }}>⌛</div><p>{t('error_room')}</p></div></div>;
  return (
    <div class={`room room-${room.game} screen-in`}>
      <Players room={room} />
      {room.status === 'playing' && SHARED_HEADER.includes(room.game) && room.state.turn >= 0 && (
        <div class={`turn-banner${mine ? ' mine' : ''}`}>
          {turnText(room, mine)}
        </div>
      )}
      <Board room={room} busy={busy} move={move} />
      {bar}
      {room.status === 'finished' && room.result && <Result room={room} act={action} busy={busy} chat={chat} onChat={() => openChat(true)} />}
      {talk}
    </div>
  );
}
