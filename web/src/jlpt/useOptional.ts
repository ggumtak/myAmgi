import { useEffect, useSyncExternalStore } from 'react';
import type { optionalRead, ReadState } from './optionalRead';

const noSubscription = () => () => {};
const empty = () => undefined;

export function useOptional<T>(source?: ReturnType<typeof optionalRead<T>>, idle = false) {
  const state = useSyncExternalStore<ReadState<T> | undefined>(source?.subscribe ?? noSubscription, source?.get ?? empty, empty);
  useEffect(() => {
    if (!source?.get().pending) return;
    const start = () => { void source.load(); };
    if (idle && typeof window.requestIdleCallback === 'function' && typeof window.cancelIdleCallback === 'function') {
      const id = window.requestIdleCallback(start, { timeout: 500 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(start, 0);
    return () => window.clearTimeout(timer);
  }, [source, idle]);
  return state;
}
