import { useSyncExternalStore } from 'react';

/**
 * Home top-bar streak chip (UI_SPEC §3). The deck list computes the streak and
 * publishes it here; the shell's top bar reads it. 0 hides the chip.
 *
 *   setHomeStreak(days)   // number of consecutive study days, 0 = none
 *   setHomeStreak(days, { capped: true })  // render as "N+" (history window exceeded)
 */
export interface HomeStreak {
  days: number;
  capped: boolean;
}

let current: HomeStreak = { days: 0, capped: false };
const listeners = new Set<() => void>();

export function setHomeStreak(days: number, opts?: { capped?: boolean }): void {
  const next: HomeStreak = {
    days: Number.isFinite(days) && days > 0 ? Math.floor(days) : 0,
    capped: Boolean(opts?.capped),
  };
  if (next.days === current.days && next.capped === current.capped) return;
  current = next;
  listeners.forEach((l) => l());
}

export function getHomeStreak(): HomeStreak {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHomeStreak(): HomeStreak {
  return useSyncExternalStore(subscribe, getHomeStreak, getHomeStreak);
}
