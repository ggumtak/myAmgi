import {
  createContext, useContext, useEffect, useMemo, useState,
  type Dispatch, type SetStateAction,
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
export function studyGameLoader(info: Partial<Pick<HostInfo, 'eink' | 'flavor' | 'profileProtocol'>> | null) {
  if (comet || info?.eink !== false || info.flavor !== 'pro' || info.profileProtocol !== 2) return null;
  return loadProGame;
}

export const GameContext = createContext<StudyGame | null | undefined>(null);

// These hooks are fixed at build time. Rollup drops both the provider logic and
// the optional branches at call sites from the Comet bundle.
// Undefined waits for the initial profile decision on a direct review link.
export const useReviewGame = comet
  ? (): StudyGame | null => null
  : function useReviewGame() { return useContext(GameContext); };
export const useStudyGame = comet
  ? (): StudyGame | null => null
  : function useStudyGame() { return useContext(GameContext) ?? null; };
export const useGameState = comet ? () => null : useProGameState;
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
  info: HostInfo | null | undefined,
  setPrefs: Dispatch<SetStateAction<HostPrefs>>,
): StudyGame | null | undefined {
  const load = studyGameLoader(info ?? null);
  const [game, setGame] = useState<StudyGame | null>();
  const get = useMemo(() => {
    let pending: Promise<StudyGame> | undefined;
    return (loader: typeof loadProGame) => pending ??= loader().then(({ createGame }) =>
      createGame(fresh => setPrefs(prev => mergeProfile(prev, fresh)), restartAfterTransfer)
    ).catch(error => { pending = undefined; throw error; });
  }, [setPrefs]);

  useEffect(() => watchHistory(async (kind, run) => {
    if (window.location.hash.startsWith('#/study/') && kind === 'sync') return run();
    const loader = load ?? studyGameLoader(info ?? await host.info());
    if (!loader) return run();
    const profile = await get(loader);
    return profile.collection(kind, run);
  }), [get, load, info]);

  useEffect(() => {
    if (!load) {
      setGame(undefined);
      return;
    }
    let cancelled = false;
    get(load).then(profile => { if (!cancelled) setGame(profile); }).catch(() => {
      if (!cancelled) setGame(null);
    });
    return () => { cancelled = true; };
  }, [load, get]);

  return info === undefined ? undefined : load ? game : null;
}
