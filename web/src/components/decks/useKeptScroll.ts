import { useLayoutEffect } from 'react';

const CARRIED = 'amgi.keptScroll';
/** Last scroll position per key, for this app session (the screen is unmounted while away). */
const kept = new Map<string, number>(carried());

function carried(): [string, number][] {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(CARRIED) ?? '[]');
    window.sessionStorage.removeItem(CARRIED);
    return saved;
  } catch {
    return [];
  }
}
/** Keeps the positions across the reload of an automatic update. */
export function carryScroll() {
  try {
    window.sessionStorage.setItem(CARRIED, JSON.stringify([...kept]));
  } catch { /* The list opens at its top. */ }
}

/** How long a restore waits for content that is still growing before it gives up. */
const RESTORE_WAIT_MS = 2000;

/**
 * Keeps a screen's scroll position across unmounts: opening a deck from the deck list and
 * coming back with the back key shows the list where it was left, not at its top.
 *
 * The position is tracked while the screen is mounted and put back once `ready` (its content
 * is rendered). If the content is not tall enough yet, the restore is retried as it grows; a
 * touch, wheel or key press hands the scroll position back to the user at once.
 */
export function useKeptScroll(
  key: string,
  getContainer: () => HTMLElement | null,
  ready: boolean
): void {
  useLayoutEffect(() => {
    if (!ready) return;
    const container = getContainer();
    if (!container) return;

    const target = kept.get(key) ?? 0;
    // A newly mounted container starts at the top. Even a redundant scrollTop
    // assignment forces layout of the entire list before the browser can paint.
    let tracking = target === 0;
    let observer: ResizeObserver | null = null;
    let timer: number | undefined;

    const startTracking = () => {
      if (tracking) return;
      tracking = true;
      observer?.disconnect();
      observer = null;
      if (timer !== undefined) window.clearTimeout(timer);
      for (const type of USER_INPUT) container.removeEventListener(type, startTracking);
    };
    const restore = () => {
      if (tracking) return;
      container.scrollTop = target;
      if (container.scrollTop >= target - 1) startTracking();
    };
    const onScroll = () => {
      if (tracking && container.isConnected) kept.set(key, container.scrollTop);
    };

    container.addEventListener('scroll', onScroll, { passive: true });
    restore();
    if (!tracking) {
      for (const type of USER_INPUT) {
        container.addEventListener(type, startTracking, { passive: true });
      }
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(restore);
        for (const child of Array.from(container.children)) observer.observe(child);
      }
      timer = window.setTimeout(startTracking, RESTORE_WAIT_MS);
    }

    return () => {
      startTracking();
      container.removeEventListener('scroll', onScroll);
    };
  }, [key, ready]); // eslint-disable-line react-hooks/exhaustive-deps
}

const USER_INPUT = ['touchstart', 'wheel', 'pointerdown', 'keydown'] as const;
