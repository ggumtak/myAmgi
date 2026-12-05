import { describe, expect, it } from 'vitest';
import {
  breakMinutesLeft,
  extendFocus,
  focusMinutesLeft,
  newRound,
  pomodoroSettings,
  startBreak,
  startBreakNow,
  tick,
} from './pomodoro';

const s = { focusMin: 25, breakMin: 5 };
const MIN = 60_000;

describe('pomodoro round', () => {
  it('reads settings with defaults and limits', () => {
    expect(pomodoroSettings({})).toEqual({ enabled: false, focusMin: 25, breakMin: 5 });
    expect(
      pomodoroSettings({ 'pomodoro.enabled': true, 'pomodoro.focusMin': 40, 'pomodoro.breakMin': 10 })
    ).toEqual({ enabled: true, focusMin: 40, breakMin: 10 });
    expect(pomodoroSettings({ 'pomodoro.focusMin': 0, 'pomodoro.breakMin': 9999 })).toMatchObject({
      focusMin: 1,
      breakMin: 120,
    });
    expect(pomodoroSettings({ 'pomodoro.enabled': 'yes' }).enabled).toBe(false);
  });

  it('counts only time spent studying, one tick at a time', () => {
    let r = newRound();
    r = tick(r, 1000, 1000, true, s);
    expect(r.focusMs).toBe(1000);
    // Not on a card (deck finished, app hidden): nothing is added.
    expect(tick(r, 1000, 2000, false, s)).toBe(r);
    // The device slept for ten minutes between two ticks: at most one tick's worth counts.
    expect(tick(r, 10 * MIN, 10 * MIN, true, s).focusMs).toBe(6000);
    expect(focusMinutesLeft(newRound(), s)).toBe(25);
    expect(focusMinutesLeft({ ...newRound(), focusMs: 24 * MIN + 1 }, s)).toBe(1);
  });

  it('offers the break when the focus time is used up and starts it only then', () => {
    let r = { ...newRound(), focusMs: 25 * MIN - 500 };
    expect(startBreak(r, 0, s)).toBe(r); // not due yet
    r = tick(r, 1000, 1000, true, s);
    expect(r.phase).toBe('breakDue');
    expect(focusMinutesLeft(r, s)).toBe(0);
    r = startBreak(r, 10_000, s);
    expect(r).toMatchObject({ phase: 'break', breakEndsAt: 10_000 + 5 * MIN });
    expect(breakMinutesLeft(r, 10_000)).toBe(5);
    expect(breakMinutesLeft(r, 10_000 + 4 * MIN + 1)).toBe(1);
  });

  it('ends the break on the wall clock and then waits for the owner', () => {
    let r = startBreak({ ...newRound(), phase: 'breakDue', focusMs: 25 * MIN }, 0, s);
    expect(tick(r, 1000, 5 * MIN - 1, false, s).phase).toBe('break');
    r = tick(r, 1000, 5 * MIN, false, s);
    expect(r.phase).toBe('breakOver');
    expect(tick(r, 1000, 99 * MIN, true, s)).toBe(r);
  });

  it('follows a focus time that is changed in the middle of a round', () => {
    const r = { ...newRound(), focusMs: 20 * MIN };
    expect(tick(r, 1000, 0, true, { focusMin: 15 }).phase).toBe('breakDue');
    const due = { ...r, phase: 'breakDue' as const };
    expect(tick(due, 0, 0, false, { focusMin: 30 }).phase).toBe('focus');
  });

  it('extends focus by +5 minutes from break, breakOver, or mid-focus and supports manual break', () => {
    // From break
    let r = startBreak({ ...newRound(), phase: 'breakDue', focusMs: 25 * MIN }, 0, s);
    r = extendFocus(r, 5, s);
    expect(r.phase).toBe('focus');
    expect(r.breakEndsAt).toBeNull();
    expect(focusMinutesLeft(r, s)).toBe(5);
    expect(tick(r, 1000, 1000, true, s).phase).toBe('focus');

    // Works even when focusMin < extraMin
    const shortFocus = { focusMin: 3, breakMin: 2 };
    const rShort = extendFocus(
      startBreak({ ...newRound(), phase: 'breakDue', focusMs: 3 * MIN }, 0, shortFocus),
      5,
      shortFocus
    );
    expect(rShort.phase).toBe('focus');
    expect(focusMinutesLeft(rShort, shortFocus)).toBe(5);

    // Extending during focus adds on top of remaining time
    const mid = extendFocus({ ...newRound(), focusMs: 20 * MIN }, 5, s);
    expect(mid.phase).toBe('focus');
    expect(focusMinutesLeft(mid, s)).toBe(10);

    // Manual "지금 쉬기" starts break immediately even before focus is finished
    const manual = startBreakNow(newRound(), 1000, s);
    expect(manual.phase).toBe('break');
    expect(breakMinutesLeft(manual, 1000)).toBe(5);
  });
});
