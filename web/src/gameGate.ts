import {
  createContext, useContext, useEffect, useMemo, useRef, useState,
  type Dispatch, type ReactNode, type SetStateAction,
} from 'react';
import { host, watchHistory, type HostInfo, type HostPrefs } from './host';
import { restartAfterTransfer } from './transferSession';

export type StudyGame = ReturnType<typeof import('./game/ProGame').createGame>;
const comet = import.meta.env.MODE === 'comet';

function loadProGame() {
  if (import.meta.env.MODE === 'comet') throw new Error();
  return import('./game/ProGame');
}

// The only entry to the game. Even the shared OTA on older APKs must wait for a
// confirmed non-e-ink display. The user-selected theme never identifies hardware.
export function studyGameLoader(info: Partial<Pick<HostInfo, 'eink' | 'flavor'>> | null) {
  if (comet || info?.eink !== false || info.flavor === 'comet') return null;
  return loadProGame;
}

export const GameContext = createContext<StudyGame | null>(null);

// These hooks are fixed at build time. Rollup drops both the provider logic and
// the optional branches at call sites from the Comet bundle.
export const useStudyGame = comet
  ? (): StudyGame | null => null
  : function useStudyGame() { return useContext(GameContext); };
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

export const isGamePref = comet ? () => false : (key: string) => /^(room|friends)\./.test(key);

// 설정 화면에서 늦게 돌아온 응답은 이미 정산한 기록을 덮어쓸 수 없다.
export function mergeSettings(previous: HostPrefs, fresh: HostPrefs) {
  if (comet || !Object.keys(previous).some(isGamePref)) return fresh;
  return mergeProfile(fresh, previous);
}

function mergeProfile(previous: HostPrefs, source: HostPrefs) {
  const result = { ...previous };
  for (const key of Object.keys(previous)) if (isGamePref(key) && !(key in source)) delete result[key];
  for (const key of Object.keys(source)) if (isGamePref(key)) result[key] = source[key];
  return result;
}

function useProGameState(
  info: HostInfo | null,
  writePrefs: (patch: HostPrefs) => Promise<HostPrefs>,
  setPrefs: Dispatch<SetStateAction<HostPrefs>>,
): StudyGame | null {
  const load = studyGameLoader(info);
  const [game, setGame] = useState<StudyGame | null>(null);
  const get = useMemo(() => {
    let pending: Promise<StudyGame> | undefined;
    return (loader: typeof loadProGame) => pending ??= loader().then(({ createGame }) =>
      createGame(writePrefs, fresh => setPrefs(prev => mergeProfile(prev, fresh)), restartAfterTransfer)
    ).catch(error => { pending = undefined; throw error; });
  }, [writePrefs, setPrefs]);

  useEffect(() => watchHistory(async (kind, run) => {
    const loader = load ?? studyGameLoader(info ?? await host.info());
    if (!loader) return run();
    const profile = await get(loader);
    return profile.collection(kind, run);
  }), [get, load, info]);

  useEffect(() => {
    if (!load) {
      setGame(null);
      return;
    }
    let cancelled = false;
    get(load).then(profile => { if (!cancelled) setGame(profile); }).catch(console.error);
    return () => { cancelled = true; };
  }, [load, get]);

  return load ? game : null;
}
