import { useEffect, useMemo, useState } from 'preact/hooks';
import { ROOM_GAMES, seatsText, SOLO_GAMES, useApp } from '../ctx';
import { n, t } from '../i18n';
import { call, haptic } from '../tg';
import { errorText } from '../useRoom';
import { Avatar, GameArt, Icon, toast } from '../ui';

type GameStats = { score: number; played: number };

export function Home() {
  const { me, go } = useApp();
  const [games, setGames] = useState<Record<string, GameStats>>({});
  const [busy, setBusy] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let alive = true;
    call('profile').then((p) => { if (alive) setGames(p.games || {}); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const points = useMemo(() => Object.entries(games).filter(([g]) => g !== 'fusion').reduce((sum, [, v]) => sum + v.score, 0), [games]);
  const played = useMemo(() => Object.values(games).reduce((sum, v) => sum + v.played, 0), [games]);
  const matches = (game: string) => !query.trim() || t(`game_${game}`).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());

  async function openRoom(game: string) {
    if (busy) return;
    haptic.medium();
    setBusy(game);
    try {
      const room = await call('createRoom', { game });
      go({ name: 'room', game, room: room.id });
    } catch (error) {
      toast(errorText(error), 'bad');
    } finally {
      setBusy('');
    }
  }

  return (
    <main class="screen-in home-premium">
      <header class="home-topbar">
        <div class="brand-lockup">
          <div class="brand-mark"><span>W</span><i /></div>
          <div class="brand-copy"><strong>WANGER</strong><small>{t('app_name')}</small></div>
        </div>
        <div class="home-user">
          <div class="home-user-copy"><span>{t('hello', { name: me.name })}</span><small>{t('app_name')}</small></div>
          <Avatar name={me.name} seed={me.id} />
        </div>
      </header>

      <section class="welcome-strip">
        <div class="welcome-copy">
          <span class="eyebrow"><i /> {t('app_name')}</span>
          <h1>{t('hello', { name: me.name })}</h1>
          <p>{t('section_friends')} · {t('section_solo')}</p>
        </div>
        <div class="welcome-stats">
          <div class="welcome-stat"><span class="stat-icon"><Icon name="trophy" size={17} /></span><strong>{n(points)}</strong><small>{t('points_short', { n: '' }).trim()}</small></div>
          <div class="welcome-stat"><span class="stat-icon"><Icon name="gamepad" size={17} /></span><strong>{n(played)}</strong><small>{t('pr_played')}</small></div>
        </div>
      </section>

      <section class="featured-stage">
        <button class="featured-card featured-codeword" onClick={() => { haptic.tap(); go({ name: 'codeword' }); }}>
          <div class="featured-orbit orbit-one" /><div class="featured-orbit orbit-two" />
          <div class="featured-copy">
            <span class="featured-kicker"><span class="live-dot" /> {t('daily_badge')}</span>
            <h2>{t('game_codeword')}</h2>
            <p>{t('desc_codeword')}</p>
            <span class="featured-action">{t('play')} <Icon name="arrow-right" size={17} /></span>
          </div>
          <div class="featured-art"><GameArt game="codeword" size={180} /></div>
          <span class="featured-index">01 / DAILY</span>
        </button>
        <button class="featured-card featured-fusion" onClick={() => { haptic.tap(); go({ name: 'fusion' }); }}>
          <div class="fusion-art"><GameArt game="fusion" size={112} /></div>
          <div class="fusion-copy"><span class="featured-kicker">{t('section_solo')}</span><h3>{t('game_fusion')}</h3><p>{t('desc_fusion')}</p><span class="text-action">{t('play')} <Icon name="arrow-right" size={15} /></span></div>
        </button>
      </section>

      <section class="library-section">
        <div class="library-heading">
          <div><span class="eyebrow">{t('section_friends')}</span><h2>{t('section_friends')}</h2><p>{t('lobby_invite')}</p></div>
          <label class="game-search"><Icon name="search" size={17} /><input value={query} onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)} placeholder={t('game_search_placeholder')} aria-label={t('game_search_placeholder')} /><kbd>⌕</kbd></label>
        </div>
        <div class="premium-game-grid">
          {ROOM_GAMES.filter(matches).map((game, index) => (
            <button key={game} class={`premium-game-card game-card game-${game}${busy === game ? ' is-busy' : ''}`} disabled={!!busy} onClick={() => openRoom(game)}>
              <span class="game-card-number">{String(index + 1).padStart(2, '0')}</span>
              <span class="game-card-art"><GameArt game={game} size={112} /></span>
              <span class="game-card-info"><strong>{t(`game_${game}`)}</strong><small>{seatsText(game, t)}</small></span>
              <span class="game-card-play"><Icon name="arrow-up-right" size={18} /></span>
            </button>
          ))}
        </div>
        {!ROOM_GAMES.some(matches) && <div class="empty-search"><Icon name="search" size={22} /><span>{t('lb_empty')}</span></div>}
      </section>

      <section class="solo-section">
        <div class="library-heading">
          <div><span class="eyebrow">{t('section_solo')}</span><h2>{t('section_solo')}</h2><p>{t('desc_codeword')}</p></div>
        </div>
        <div class="solo-premium-grid">
          {SOLO_GAMES.map((game) => (
            <button key={game} class={`solo-premium-card solo-card solo-${game}`} onClick={() => { haptic.tap(); go({ name: game } as { name: 'codeword' | 'fusion' }); }}>
              <span class="solo-art"><GameArt game={game} size={88} /></span>
              <span class="solo-copy"><strong>{t(`game_${game}`)}</strong><small>{t(`desc_${game}`)}</small></span>
              {games[game] && <span class="solo-score">{game === 'fusion' ? t('fu_best') : t('points_short', { n: games[game].score })} {game === 'fusion' ? n(games[game].score) : ''}</span>}
              <span class="solo-arrow"><Icon name="arrow-up-right" size={17} /></span>
            </button>
          ))}
        </div>
      </section>

      <footer class="home-footer"><span>WANGER GAME</span><i /> <span>{t('app_name')}</span><span class="footer-version">PLAY · CONNECT · COMPETE</span></footer>
    </main>
  );
}
