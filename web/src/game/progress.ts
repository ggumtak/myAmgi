import { useSyncExternalStore } from 'react';
import type { GameStatus } from '../components/study/studyGame';
import type { StudyGame } from '../gameGate';

// 채점할 때는 알 표시만 갱신한다. 앱 전체에 전달하는 프로필은 정산 때 바뀐다.
export function createProgress() {
  const listeners = new Set<() => void>();
  let status: GameStatus = { pending: 0, unavailable: false };
  const read = () => status;
  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }
  function notify(next: GameStatus) {
    if (status.pending === next.pending && status.unavailable === next.unavailable) return;
    status = next;
    listeners.forEach(listener => listener());
  }
  return { notify, progress: { read, subscribe } };
}

const empty = createProgress().progress;
export function useProgress(game: StudyGame | null) {
  const { read, subscribe } = game?.progress ?? empty;
  return useSyncExternalStore(subscribe, read, read);
}
