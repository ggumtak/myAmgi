import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * Pomodoro for the reviewer (owner's request, 2026-11-30): study for a set time, then a
 * break, then again. It stays out of the way: one faint "N분" next to the deck name while
 * studying, and a calm panel instead of the card during the break.
 *
 * - Focus time is time actually spent on a card (reviewer open, app visible), not wall-clock
 *   time, so a phone call does not eat the round.
 * - The break is offered at the next question, never in the middle of an answer.
 * - The break itself runs on the wall clock (the owner is away from the screen) and ends
 *   with a button, so the next round starts when the owner is back.
 * - The round lives in this module, not in the reviewer component: finishing one deck and
 *   opening the next continues the same round.
 */

export const POMODORO_ENABLED_PREF = 'pomodoro.enabled';
export const POMODORO_FOCUS_PREF = 'pomodoro.focusMin';
export const POMODORO_BREAK_PREF = 'pomodoro.breakMin';

export const DEFAULT_FOCUS_MIN = 25;
export const DEFAULT_BREAK_MIN = 5;
export const FOCUS_MIN_CHOICES: readonly number[] = [10, 15, 20, 25, 30, 40, 50, 60];
export const BREAK_MIN_CHOICES: readonly number[] = [3, 5, 10, 15, 20, 30];

export interface PomodoroSettings {
  enabled: boolean;
  focusMin: number;
  breakMin: number;
}

function minutes(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

export function pomodoroSettings(prefs: Record<string, unknown>): PomodoroSettings {
  return {
    enabled: prefs[POMODORO_ENABLED_PREF] === true,
    focusMin: minutes(prefs[POMODORO_FOCUS_PREF], DEFAULT_FOCUS_MIN, 1, 180),
    breakMin: minutes(prefs[POMODORO_BREAK_PREF], DEFAULT_BREAK_MIN, 1, 120),
  };
}

/**
 * `focus`: studying. `breakDue`: the focus time is used up, the break starts at the next
 * question. `break`: resting. `breakOver`: the break time passed, waiting for the owner.
 */
export type PomodoroPhase = 'focus' | 'breakDue' | 'break' | 'breakOver';

export interface PomodoroRound {
  phase: PomodoroPhase;
  /** Time studied in this round. */
  focusMs: number;
  /** Wall-clock end of the running break. */
  breakEndsAt: number | null;
  /** Extra focus time granted in this round via "+5분 더 집중". */
  extraFocusMs?: number;
}

export const newRound = (): PomodoroRound => ({ phase: 'focus', focusMs: 0, breakEndsAt: null });

/** A longer gap between two ticks is not study time (app hidden, device asleep). */
export const MAX_TICK_MS = 5000;

function targetFocusMs(round: PomodoroRound, s: Pick<PomodoroSettings, 'focusMin'>): number {
  return s.focusMin * 60_000 + (round.extraFocusMs ?? 0);
}

/** Adds study time; `studying` = a card is on screen and the app is visible. */
export function tick(
  round: PomodoroRound,
  elapsedMs: number,
  now: number,
  studying: boolean,
  s: Pick<PomodoroSettings, 'focusMin'>
): PomodoroRound {
  if (round.phase === 'break') {
    return round.breakEndsAt !== null && now >= round.breakEndsAt
      ? { ...round, phase: 'breakOver' }
      : round;
  }
  if (round.phase === 'breakOver') return round;
  const focusMs = studying
    ? round.focusMs + Math.min(Math.max(elapsedMs, 0), MAX_TICK_MS)
    : round.focusMs;
  const due = focusMs >= targetFocusMs(round, s);
  if (focusMs === round.focusMs && (round.phase === 'breakDue') === due) return round;
  return { ...round, focusMs, phase: due ? 'breakDue' : 'focus' };
}

export function startBreak(
  round: PomodoroRound,
  now: number,
  s: Pick<PomodoroSettings, 'breakMin'>
): PomodoroRound {
  if (round.phase !== 'breakDue') return round;
  return { ...round, phase: 'break', breakEndsAt: now + s.breakMin * 60_000 };
}

/** Immediately begins a break from any phase (manual "지금 쉬기"). */
export function startBreakNow(
  round: PomodoroRound,
  now: number,
  s: Pick<PomodoroSettings, 'breakMin'>
): PomodoroRound {
  return { ...round, phase: 'break', breakEndsAt: now + s.breakMin * 60_000 };
}

/**
 * Adds extra focus minutes to the current round. When called from `break`, `breakOver`,
 * or `breakDue`, resumes focusing immediately with `extraMin` minutes remaining.
 */
export function extendFocus(
  round: PomodoroRound,
  extraMin: number,
  s: Pick<PomodoroSettings, 'focusMin'>
): PomodoroRound {
  const extraMs = Math.max(1, Math.round(extraMin)) * 60_000;
  const baseTarget = s.focusMin * 60_000;
  if (round.phase === 'focus') {
    return {
      ...round,
      extraFocusMs: (round.extraFocusMs ?? 0) + extraMs,
    };
  }
  const nextTarget = Math.max(round.focusMs, targetFocusMs(round, s)) + extraMs;
  return {
    ...round,
    phase: 'focus',
    breakEndsAt: null,
    extraFocusMs: Math.max(extraMs, nextTarget - baseTarget),
  };
}

/** Whole minutes left, rounded up: "25분" at the start, "1분" in the last minute. */
export function focusMinutesLeft(round: PomodoroRound, s: Pick<PomodoroSettings, 'focusMin'>): number {
  return Math.max(0, Math.ceil((targetFocusMs(round, s) - round.focusMs) / 60_000));
}

export function breakMinutesLeft(round: PomodoroRound, now: number): number {
  if (round.breakEndsAt === null) return 0;
  return Math.max(0, Math.ceil((round.breakEndsAt - now) / 60_000));
}

// --- The one round of this app session -----------------------------------------------

let current: PomodoroRound = newRound();

export interface PomodoroView {
  phase: PomodoroPhase;
  /** Minutes of focus left (`focus`), or of break left (`break`). */
  minutesLeft: number;
  /** Skip or end the break: a new focus round starts now. */
  restart: () => void;
  /** Add extra focus minutes (default 5) and resume studying immediately if on break. */
  extendFocus: (extraMin?: number) => void;
  /** Start a break immediately. */
  takeBreakNow: () => void;
}

/**
 * Drives the round while the reviewer is mounted. `studying`: a card is on screen;
 * `atQuestion`: its question side is showing (a due break may start).
 * Re-renders only when the phase or the minute shown changes.
 */
export function usePomodoro(
  settings: PomodoroSettings,
  studying: boolean,
  atQuestion: boolean
): PomodoroView | null {
  const { enabled, focusMin, breakMin } = settings;
  const [, setShown] = useState('');
  const liveRef = useRef({ studying, atQuestion, focusMin, breakMin });
  liveRef.current = { studying, atQuestion, focusMin, breakMin };

  const publish = useCallback(() => {
    const now = Date.now();
    const left =
      current.phase === 'break'
        ? breakMinutesLeft(current, now)
        : focusMinutesLeft(current, liveRef.current);
    setShown(`${current.phase}:${left}`);
  }, []);

  // Turning it on starts a fresh round.
  const wasEnabledRef = useRef(enabled);
  useEffect(() => {
    if (enabled && !wasEnabledRef.current) current = newRound();
    wasEnabledRef.current = enabled;
    publish();
  }, [enabled, publish]);

  useEffect(() => {
    if (!enabled) return;
    let last = Date.now();
    const step = () => {
      const visible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
      if (!visible) {
        last = Date.now();
        return;
      }
      const now = Date.now();
      const live = liveRef.current;
      current = tick(current, now - last, now, live.studying, live);
      last = now;
      if (current.phase === 'breakDue' && live.studying && live.atQuestion) {
        current = startBreak(current, now, live);
      }
      publish();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'hidden') {
        last = Date.now();
        step();
      }
    };
    step();
    const id = window.setInterval(step, 1000);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
      window.clearInterval(id);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [enabled, publish]);

  // A due break starts the moment the next question appears, without waiting for a tick.
  useEffect(() => {
    if (!enabled || !studying || !atQuestion || current.phase !== 'breakDue') return;
    current = startBreak(current, Date.now(), liveRef.current);
    publish();
  }, [enabled, studying, atQuestion, publish]);

  const restart = useCallback(() => {
    current = newRound();
    publish();
  }, [publish]);

  const extendFocusBy = useCallback(
    (extraMin = 5) => {
      current = extendFocus(current, extraMin, liveRef.current);
      publish();
    },
    [publish]
  );

  const takeBreakNow = useCallback(() => {
    current = startBreakNow(current, Date.now(), liveRef.current);
    publish();
  }, [publish]);

  const phase = current.phase;
  const minutesLeft = enabled
    ? phase === 'break'
      ? breakMinutesLeft(current, Date.now())
      : focusMinutesLeft(current, settings)
    : 0;

  return useMemo<PomodoroView | null>(() => {
    if (!enabled) return null;
    return {
      phase,
      minutesLeft,
      restart,
      extendFocus: extendFocusBy,
      takeBreakNow,
    };
  }, [enabled, phase, minutesLeft, restart, extendFocusBy, takeBreakNow]);
}

/** Test hook: the module-level round. */
export function resetPomodoroForTests(round: PomodoroRound = newRound()): void {
  current = round;
}
