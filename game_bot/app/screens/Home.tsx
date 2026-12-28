// Home: profile header, today's Codeword, then every game as a cover, filtered by category. A tap on
// a multiplayer game opens a new room's lobby (invite friends there, or play against a bot).
import { useEffect, useState } from 'preact/hooks';
import { BEST_GAMES, CATEGORIES, GAMES, seatsText, SOLO_GAMES, useApp } from '../ctx';
import { n, t } from '../i18n';
import { call, haptic } from '../tg';
import { errorText } from '../useRoom';
import { Avatar, GameArt, GameCover, Icon, Spinner, toast } from '../ui';

export function Home() {
  const { me, go } = useApp();
  const [games, setGames] = useState<Record<string, { score: number; played: number }>>({});
  const [busy, setBusy] = useState('');
  const [cat, setCat] = useState('all');
  const shown = cat === 'all' ? GAMES : GAMES.filter((g) => CATEGORIES[cat].includes(g));

  useEffect(() => {
    call('profile').then((p) => setGames(p.games || {})).catch(() => {});
  }, []);

  const points = Object.entries(games).filter(([g]) => !BEST_GAMES.includes(g)).reduce((s, [, v]) => s + v.score, 0);

  async function open(game: string) {
    if (SOLO_GAMES.includes(game)) {
      go({ name: 'solo', game });
      return;
    }
    setBusy(game);
    try {
      const r = await call('createRoom', { game });
      go({ name: 'room', game, room: r.id });
    } catch (e) {
      toast(errorText(e), 'bad');
    } finally {
      setBusy('');
    }
  }

  return (
    <div class="screen-in">
      <header class="home-head">
        <Avatar name={me.name} seed={me.id} />
        <div class="ellipsis">
          <div class="hint">{t('app_name')}</div>
          <h2 class="ellipsis">{t('hello', { name: me.name })}</h2>
        </div>
        <div class="spacer" />
        <span class="chip gold">⭐ {t('points_short', { n: points })}</span>
      </header>

      <button class="hero" onClick={() => go({ name: 'solo', game: 'codeword' })}>
        <div class="hero-text">
          <span class="chip hero-chip">{t('daily_badge')}</span>
          <h1>{t('game_codeword')}</h1>
          <p>{t('desc_codeword')}</p>
          <span class="hero-cta">{t('play')} <Icon name="play" size={14} fill /></span>
        </div>
        <GameArt game="codeword" size={104} />
      </button>

      <div class="cats" role="tablist">
        {['all', ...Object.keys(CATEGORIES)].map((c) => (
          <button key={c} class={`cat${cat === c ? ' on' : ''}`} role="tab" aria-selected={cat === c} onClick={() => { haptic.select(); setCat(c); }}>{t(`cat_${c}`)}</button>
        ))}
      </div>
      <div class="covers" key={cat}>
        {shown.map((g, i) => {
          const solo = SOLO_GAMES.includes(g);
          const best = solo && games[g] && games[g].score > 0;
          return (
            <button key={g} class={`cover${busy === g ? ' busy' : ''}`} style={{ '--i': i } as Record<string, number>} disabled={!!busy} onClick={() => { haptic.tap(); open(g); }}>
              <GameCover game={g} />
              {CATEGORIES.new.includes(g) && <span class="cover-new">{t('new_badge')}</span>}
              {busy === g && <span class="cover-busy"><Spinner /></span>}
              <span class="cover-text">
                <b class="ellipsis">{t(`game_${g}`)}</b>
                <small class="ellipsis">{best ? (BEST_GAMES.includes(g) ? `${t('fu_best')} ${n(games[g].score)}` : t('points_short', { n: games[g].score })) : solo ? t('cat_solo') : seatsText(g, t)}</small>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
