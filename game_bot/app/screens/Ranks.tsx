import { useEffect, useState } from 'preact/hooks';
import { GAMES } from '../ctx';
import { n, t } from '../i18n';
import { call } from '../tg';
import { Avatar, Segmented, Spinner } from '../ui';
type Player = { name: string; score: number; me: boolean };
type Board = { scope: string; hasChat: boolean; rank: number; me: number; top: Player[] };
export function Ranks() {
  const [game, setGame] = useState(GAMES[0]);
  const [scope, setScope] = useState<'global' | 'chat'>('global');
  const [data, setData] = useState<Board | null>(null);
  useEffect(() => { let alive = true; setData(null); call<Board>('leaderboard', { game, scope }).then((result) => { if (alive) setData(result); }).catch(() => { if (alive) setData({ scope, hasChat: false, rank: 0, me: 0, top: [] }); }); return () => { alive = false; }; }, [game, scope]);
  const podium = data?.top.slice(0, 3) || [];
  const rest = data?.top.slice(3) || [];
  const places = [{ player: podium[1], position: 2 }, { player: podium[0], position: 1 }, { player: podium[2], position: 3 }].filter((entry) => !!entry.player);
  return (
    <main class="screen-in ranks-page">
      <header class="ranks-heading"><span class="eyebrow">{t('tab_ranks')}</span><h1 class="page-title">{t('lb_title')}</h1><p>{t('section_friends')}</p></header>
      <div class="rank-game-picker"><div class="scroller">{GAMES.map((g) => <button key={g} class={`chip${g === game ? ' on' : ''}`} onClick={() => setGame(g)}>{t(`game_${g}`)}</button>)}</div></div>
      {data?.hasChat && <div class="rank-scope"><Segmented value={scope} options={[{ value: 'global', label: t('lb_global') }, { value: 'chat', label: t('lb_chat') }]} onChange={setScope} /></div>}
      {!data && <div class="rank-loading"><Spinner /></div>}
      {data && !data.top.length && <div class="rank-empty"><span>♛</span><h2>{t('lb_empty')}</h2></div>}
      {data && places.length > 0 && <section class="rank-podium" aria-label={t('lb_title')}>
        {places.map(({ player, position }) => <article key={player!.name + position} class={`podium-player podium-${position}${player!.me ? ' is-me' : ''}`}>
          <span class="podium-medal">{position === 1 ? '♛' : position === 2 ? 'Ⅱ' : 'Ⅲ'}</span><div class="podium-avatar"><Avatar name={player!.name} size="lg" seed={player!.name + position} /></div>
          <strong class="podium-name">{player!.me ? t('lobby_you') : player!.name}</strong><span class="podium-points">{n(player!.score)} <small>{t('pr_points')}</small></span><div class="podium-base"><span>{n(position)}</span></div>
        </article>)}
      </section>}
      {data && rest.length > 0 && <section class="rank-list-wrap"><div class="rank-list-heading"><h2>{t('lb_title')}</h2><span>{n(data.top.length)}</span></div><div class="rank-list">{rest.map((player, index) => <div key={player.name + index} class={`rank-row${player.me ? ' me' : ''}`}>
        <span class="rank-position">{n(index + 4)}</span><Avatar name={player.name} size="sm" seed={player.name + index} /><strong class="rank-player-name">{player.me ? t('lobby_you') : player.name}</strong><b class="rank-player-score">{n(player.score)}</b>
      </div>)}</div></section>}
      {data && data.rank > 0 && <div class="rank-self"><span>♙</span><div><small>{t('lb_you', { rank: data.rank })}</small><strong>{n(data.me)} <small>{t('pr_points')}</small></strong></div></div>}
    </main>
  );
}
