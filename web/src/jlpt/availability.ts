import { useEffect, useState } from 'react';
import { lazyRoute } from '../ErrorBoundary';
import { invalidateHome } from '../home/snapshot';
import { loadOnce } from '../studyCode';
import { detectMaterial } from './scope';

let ready: typeof import('./JlptView').default | undefined;
export const prepareToday = loadOnce(async () => {
  const view = await import('./JlptView');
  ready = view.default;
  return view;
});
const lazyView = lazyRoute(prepareToday);
export function useTodayView() {
  return useState(() => ready ?? lazyView)[0];
}

let detection: { version: number; result: Promise<boolean> } | undefined;

export function hasMaterial(version: number, signal?: AbortSignal) {
  if (detection?.version !== version) {
    const result = detectMaterial(signal);
    detection = { version, result };
    void result.catch(() => {
      if (detection?.result === result) detection = undefined;
    });
  }
  return detection.result;
}

// Ratings and intraday learning deadlines don't bump collectionVersion.
export let planRevision = 0;
export function invalidatePlan() {
  invalidateHome();
  planRevision++;
}

/** Undefined until the decks have been checked. */
export function useMaterialState(version: number, enabled: boolean): boolean | undefined {
  const [state, setState] = useState<{ version: number; found: boolean }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const detect = () => {
      void hasMaterial(version, controller.signal).then(present => {
        if (!controller.signal.aborted) setState({ version, found: present });
      }).catch(() => {
        // A failed optional card must not block the deck list.
        if (!controller.signal.aborted) setState({ version, found: false });
      });
    };
    const idle = typeof window.requestIdleCallback === 'function';
    const id = idle ? window.requestIdleCallback(detect, { timeout: 1500 }) : window.setTimeout(detect, 0);
    return () => {
      controller.abort();
      if (idle) window.cancelIdleCallback(id);
      else window.clearTimeout(id);
    };
  }, [enabled, version]);
  return enabled && state?.version === version ? state.found : undefined;
}

export const useMaterial = (version: number, enabled: boolean) => !!useMaterialState(version, enabled);
