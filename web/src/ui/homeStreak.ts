import { useSyncExternalStore } from 'react';

export interface StreakDayPoint {
  label: string;
  count: number;
  isToday: boolean;
}

/** An all-deck snapshot from Anki, shared by the home screen and the reviewer. */
export interface HomeStreak {
  days: number;
  capped: boolean;
  bestDays: number;
  bestCapped: boolean;
  studiedToday: boolean;
  todayCount: number;
  weekDays: StreakDayPoint[];
  dayKey: string;
  rolloverHour: number;
}

let current: HomeStreak | null = null;
const listeners = new Set<() => void>();

export function setHomeStreak(value: HomeStreak | null): void {
  current = value;
  listeners.forEach((listener) => listener());
}

export function getHomeStreak() {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHomeStreak() {
  return useSyncExternalStore(subscribe, getHomeStreak, getHomeStreak);
}
