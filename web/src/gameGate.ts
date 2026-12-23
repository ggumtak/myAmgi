import {
  createContext, useContext, useEffect, useMemo, useState,
  type Dispatch, type SetStateAction,
} from 'react';
import { host, watchHistory, type HistoryAction, type HostInfo, type HostPrefs } from './host';
import { restartAfterTransfer } from './transferSession';
import { canPass, within } from './syncPass';

export type StudyGame = ReturnType<typeof import('./game/ProGame').createGame>;

function loadProGame() {
  return import('./game/ProGame');
}

// Keep the desktop launcher and hosts without the current save protocol study-only.
export function studyGameLoader(info: Partial<Pick<HostInfo, 'flavor' | 'profileProtocol'>> | null) {
  return info?.flavor === 'pro' && info.profileProtocol === 2 ? loadProGame : null;
}

export const GameContext = createContext<StudyGame | null | undefined>(null);

// Undefined waits for the initial profile decision on a direct review link.
export function useReviewGame() { return useContext(GameContext); }
export function useStudyGame() { return useContext(GameContext) ?? null; }
export const isGamePref = (key: string) => /^(room|friends)\./.test(key);

// 설정 화면에서 늦게 돌아온 응답은 이미 정산한 기록을 덮어쓸 수 없다.
export function mergeSettings(previous: HostPrefs, fresh: HostPrefs) {
  if (!Object.keys(previous).some(isGamePref)) return fresh;
  return mergeProfile(fresh, previous);
}

function mergeProfile(previous: HostPrefs, source: HostPrefs) {
  const result = { ...previous };
  for (const key of Object.keys(previous)) if (isGamePref(key) && !(key in source)) delete result[key];
  for (const key of Object.keys(source)) if (isGamePref(key)) result[key] = source[key];
  return result;
}

/** A game that cannot be loaded, or not in time, holds back a normal sync no more than a failed check. */
export async function guardHistory<T>(kind: HistoryAction, run: () => Promise<T>,
  load: () => Promise<StudyGame | null>) {
  const loading = load();
  if (kind === 'sync') {
    let loaded = false;
    await within(loading.then(() => { loaded = true; }));
    if (!loaded && await canPass()) return run();
  }
  const game = await loading;
  return game ? game.collection(kind, run) : run();
}

export function useGameState(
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
    return guardHistory(kind, run, async () => {
      const loader = load ?? studyGameLoader(info ?? await host.info());
      return loader ? get(loader) : null;
    });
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
