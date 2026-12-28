// Solo games, loaded on demand.
import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Spinner } from '../ui';

const solitaire = () => import('../games/Solitaire');
const SOLO: Record<string, () => Promise<{ default: ComponentType<{ game: string }> }>> = {
  codeword: () => import('../games/Codeword'),
  fusion: () => import('../games/Fusion'),
  tiles: solitaire,
  bubble: solitaire,
  burst: solitaire,
  hop: solitaire,
  dungeon: solitaire,
};

export function Solo({ game }: { game: string }) {
  const [Game, setGame] = useState<ComponentType<{ game: string }> | null>(null);
  useEffect(() => {
    SOLO[game]().then((m) => setGame(() => m.default));
  }, [game]);
  return Game ? <Game game={game} key={game} /> : <div class="center-screen"><Spinner /></div>;
}
