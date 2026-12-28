// Home: profile header, today's Codeword, the games played last on this device, then
// every game as a cover, filtered by category or by name. A tap on a multiplayer game opens a new room's lobby (invite
// friends there, or play against a bot).
import { useEffect, useState } from 'preact/hooks';
import { BEST_GAMES, CATEGORIES, GAMES, seatsText, SOLO_GAMES, useApp } from '../ctx';
import { n, t } from '../i18n';
import { call, haptic } from '../tg';
import { errorText } from '../useRoom';
import { Avatar, GameArt, GameCover, Icon, Spinner, toast } from '../ui';

const RECENT = 'recent';
const recent = (): string[] => {
  try { return (JSON.parse(localStorage.getItem(RECENT) || '[]') as string[]).filter((g) => GAMES.includes(g)); } catch { return []; }
};
const plain = (s: string) => s.toLowerCase().replace(/[\u200c\s]+/g, ' ').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ё/g, 'е').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function Home() {
  const { me, go } = useApp();
  const [games, setGames] = useState<Record<string, { score: number; played: number }>>({});
  const [busy, setBusy] = useState('');
  const [cat, setCat] = useState('all');
  const [query, setQuery] = useState('');
  const [last] = useState(recent);
  const q = plain(query).trim();
  const inCat = cat === 'all' ? GAMES : GAMES.filter((g) => CATEGORIES[cat].includes(g));
  /* names first, then descriptions */
  const shown = q ? GAMES.filter((g) => plain(t(`game_${g}`)).includes(q)).concat(GAMES.filter((g) => !plain(t(`game_${g}`)).includes(q) && plain(t(`desc_${g}`)).includes(q))) : inCat;

  useEffect(() => {
    call('profile').then((p) => setGames(p.games || {})).catch(() => {});
  }, []);

  const points = Object.entries(games).filter(([g]) => !BEST_GAMES.includes(g)).reduce((s, [, v]) => s + v.score, 0);

  async function open(game: string) {
    try { localStorage.setItem(RECENT, JSON.stringify([game, ...recent().filter((g) => g !== game)].slice(0, 8))); } catch { /* storage blocked */ }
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

      <label class="search">
        <Icon name="search" size={18} />
        <input type="search" value={query} placeholder={t('search_ph', { n: GAMES.length })} aria-label={t('search_ph', { n: GAMES.length })} enterkeyhint="search" onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
        {query && <button class="search-x" aria-label={t('close')} onClick={() => setQuery('')}>✕</button>}
      </label>

      {!q && cat === 'all' && last.length > 0 && (
        <div class="recent">
          {last.map((g) => <button key={g} disabled={!!busy} onClick={() => { haptic.tap(); open(g); }}><GameArt game={g} size={54} /><span class="ellipsis">{t(`game_${g}`)}</span></button>)}
        </div>
      )}

      {!q && <div class="cats" role="tablist">
        {['all', ...Object.keys(CATEGORIES)].map((c) => (
          <button key={c} class={`cat${cat === c ? ' on' : ''}`} role="tab" aria-selected={cat === c} onClick={() => { haptic.select(); setCat(c); }}>{t(`cat_${c}`)}</button>
        ))}
      </div>}
      {!shown.length && <p class="hint center">{t('search_none')}</p>}
      <div class={`covers${q ? ' found' : ''}`} key={q ? 'found' : cat}>
        {shown.map((g, i) => {
          const solo = SOLO_GAMES.includes(g);
          const best = solo && games[g] && games[g].score > 0;
          return (
            <button key={g} class={`cover${busy === g ? ' busy' : ''}`} style={{ '--i': i } as Record<string, number>} disabled={!!busy} onClick={() => { haptic.tap(); open(g); }}>
              <GameCover game={g} />
              {CATEGORIES.new.includes(g) && !q && <span class="cover-new">{t('new_badge')}</span>}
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
