import { useEffect, useMemo, useState } from 'preact/hooks';
import { DRAW_GAMES, GAMES, useApp } from '../ctx';
import { n, t } from '../i18n';
import { call } from '../tg';
import { Avatar, GameArt, Spinner } from '../ui';
type Stat = { played: number; wins: number; losses: number; draws: number; score: number };
export function Profile() {
  const { me } = useApp();
  const [games, setGames] = useState<Record<string, Stat> | null>(null);
  useEffect(() => { let alive = true; call('profile').then((p) => { if (alive) setGames(p.games || {}); }).catch(() => { if (alive) setGames({}); }); return () => { alive = false; }; }, []);
  const summary = useMemo(() => {
    const values = Object.values(games || {});
    const competitive = Object.entries(games || {}).filter(([game]) => game !== 'fusion');
    const rankedPlayed = competitive.reduce((sum, [, value]) => sum + value.played, 0);
    const wins = competitive.reduce((sum, [, value]) => sum + value.wins, 0);
    return { played: values.reduce((sum, value) => sum + value.played, 0), wins, score: competitive.reduce((sum, [, value]) => sum + value.score, 0), rate: rankedPlayed ? Math.round(wins / rankedPlayed * 100) : 0 };
  }, [games]);
  return (
    <main class="screen-in profile-page">
      <div class="profile-heading"><span class="eyebrow">{t('tab_profile')}</span><h1 class="page-title">{t('tab_profile')}</h1></div>
      <section class="profile-hero"><div class="profile-hero-glow" /><div class="profile-identity"><div class="profile-avatar-frame"><Avatar name={me.name} size="lg" seed={me.id} /></div><div class="profile-name"><span class="eyebrow">{t('app_name')}</span><h2>{me.name}</h2><p>{t('hello', { name: me.name })}</p></div></div><div class="profile-score"><span>{t('pr_points')}</span><strong>{n(summary.score)}</strong><small>✦ {t('tab_ranks')}</small></div></section>
      {!games && <div class="center-pad"><Spinner /></div>}
      <section class="profile-metrics">
        <div class="profile-metric"><span class="metric-symbol">◈</span><strong>{n(summary.played)}</strong><small>{t('pr_played')}</small></div>
        <div class="profile-metric"><span class="metric-symbol">✦</span><strong>{n(summary.wins)}</strong><small>{t('pr_wins')}</small></div>
        <div class="profile-metric"><span class="metric-symbol">◎</span><strong>{n(summary.rate)}%</strong><small>{t('result_win')}</small></div>
      </section>
      <div class="profile-section-heading"><div><span class="eyebrow">{t('tab_profile')}</span><h2>{t('section_friends')}</h2></div></div>
      <div class="profile-game-list">
        {games && !GAMES.some((game) => games[game]) && <div class="profile-empty"><span>◇</span><p>{t('lb_empty')}</p></div>}
        {games && GAMES.filter((game) => games[game]).map((game) => {
          const stat = games[game];
          const cells = game === 'fusion' ? [['pr_played', stat.played], ['pr_best', stat.score]] : game === 'codeword' ? [['pr_played', stat.played], ['pr_wins', stat.wins], ['pr_points', stat.score]] : [['pr_played', stat.played], ['pr_wins', stat.wins], ['pr_losses', stat.losses], ...(DRAW_GAMES.includes(game) ? [['pr_draws', stat.draws]] : []), ['pr_points', stat.score]];
          return <article key={game} class="profile-game-card"><div class="profile-game-top"><GameArt game={game} size={52} /><div class="profile-game-title"><h3>{t(`game_${game}`)}</h3><span>{t(`desc_${game}`)}</span></div><b class="profile-game-score">{n(stat.score)}</b></div><div class="profile-game-stats">{cells.map(([key, value]) => <div key={key as string}><strong>{n(value as number)}</strong><small>{t(key as string)}</small></div>)}</div></article>;
        })}
      </div>
    </main>
  );
}
