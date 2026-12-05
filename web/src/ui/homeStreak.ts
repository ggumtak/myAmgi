import { useSyncExternalStore } from 'react';

/**
 * Home top-bar streak chip & Streak Hub store (UI_SPEC §3).
 * The deck list computes streak + recent 7-day attendance from Anki revlog graphs
 * and publishes it here; the shell's top bar and Congrats view read it.
 */
export interface StreakDayPoint {
  /** Short Korean weekday label ('월'..'일'). */
  label: string;
  /** Number of reviews on that day. */
  count: number;
  /** True for Anki's current study day. */
  isToday: boolean;
}

export interface HomeStreak {
  days: number;
  capped: boolean;
  studiedToday: boolean;
  bestDays: number;
  todayCount: number;
  weekDays: StreakDayPoint[];
}

let current: HomeStreak = {
  days: 0,
  capped: false,
  studiedToday: false,
  bestDays: 0,
  todayCount: 0,
  weekDays: [],
};

const listeners = new Set<() => void>();

function weekDaysEqual(a: StreakDayPoint[], b: StreakDayPoint[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i].label !== b[i].label ||
      a[i].count !== b[i].count ||
      a[i].isToday !== b[i].isToday
    ) {
      return false;
    }
  }
  return true;
}

export function setHomeStreak(
  days: number,
  opts?: {
    capped?: boolean;
    studiedToday?: boolean;
    bestDays?: number;
    todayCount?: number;
    weekDays?: StreakDayPoint[];
  }
): void {
  const safeDays = Number.isFinite(days) && days > 0 ? Math.floor(days) : 0;
  const safeBest =
    typeof opts?.bestDays === 'number' && Number.isFinite(opts.bestDays) && opts.bestDays > 0
      ? Math.max(safeDays, Math.floor(opts.bestDays))
      : safeDays;
  const safeTodayCount =
    typeof opts?.todayCount === 'number' && Number.isFinite(opts.todayCount) && opts.todayCount > 0
      ? Math.floor(opts.todayCount)
      : 0;
  const next: HomeStreak = {
    days: safeDays,
    capped: Boolean(opts?.capped),
    studiedToday: opts?.studiedToday ?? safeTodayCount > 0,
    bestDays: safeBest,
    todayCount: safeTodayCount,
    weekDays: opts?.weekDays ? [...opts.weekDays] : [],
  };
  if (
    next.days === current.days &&
    next.capped === current.capped &&
    next.studiedToday === current.studiedToday &&
    next.bestDays === current.bestDays &&
    next.todayCount === current.todayCount &&
    weekDaysEqual(next.weekDays, current.weekDays)
  ) {
    return;
  }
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
