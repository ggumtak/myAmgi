import {
  createContext, useContext, useEffect, useMemo, useRef, useState,
  type Dispatch, type ReactNode, type SetStateAction,
} from 'react';
import type { HostInfo, HostPrefs } from './host';
import type { GameStatus } from './components/study/studyGame';

export type StudyGame = ReturnType<typeof import('./game/ProGame').createGame>;
const comet = import.meta.env.MODE === 'comet';

const loadProGame = () => import('./game/ProGame');

// The only entry to the game. Even the shared OTA on older APKs must wait for a
// confirmed non-e-ink display. The user-selected theme never identifies hardware.
export function studyGameLoader(info: Partial<Pick<HostInfo, 'eink' | 'flavor'>> | null) {
  if (comet || info?.eink !== false || info.flavor === 'comet') return null;
  return loadProGame;
}

type GameState = { game: StudyGame; gameStatus: GameStatus };
export const GameContext = createContext<GameState | null>(null);

// These hooks are fixed at build time. Rollup drops both the provider logic and
// the optional branches at call sites from the Comet bundle.
export const useStudyGame = comet
  ? (): StudyGame | null => null
  : function useStudyGame() { return useContext(GameContext)?.game ?? null; };
export const useGameState = comet ? () => null : useProGameState;
export const useReviewFeedback = comet ? () => null : useProFeedback;

function useProFeedback(
  game: StudyGame | null,
  prefs: HostPrefs,
  isEink: boolean,
  setMessage: (node: ReactNode) => void,
) {
  const latest = useRef({ prefs, isEink });
  latest.current = { prefs, isEink };
  const feedback = useMemo(() => game && game.createFeedback(() => latest.current, setMessage), [game, setMessage]);
  useEffect(() => () => feedback?.dispose(), [feedback]);
  return feedback;
}

function useProGameState(
  info: HostInfo | null,
  writePrefs: (patch: HostPrefs) => Promise<HostPrefs>,
  setPrefs: Dispatch<SetStateAction<HostPrefs>>,
): GameState | null {
  const load = studyGameLoader(info);
  const [game, setGame] = useState<StudyGame | null>(null);
  const [gameStatus, setGameStatus] = useState<GameStatus>({ pending: 0, unavailable: false });
  useEffect(() => {
    if (!load) {
      setGame(null);
      return;
    }
    let cancelled = false;
    load().then(({ createGame }) => {
      if (cancelled) return;
      setGame(createGame(async patch => {
        // Merge rewards only after the atomic write, without disturbing other pending edits.
        if (cancelled || !await writePrefs(patch)) return false;
        setPrefs(prev => ({ ...prev, ...patch }));
        return true;
      }, setGameStatus));
    }).catch(console.error);
    return () => { cancelled = true; };
  }, [load, writePrefs, setPrefs]);

  return useMemo(() => load && game ? { game, gameStatus } : null, [load, game, gameStatus]);
}
