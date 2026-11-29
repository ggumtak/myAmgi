import { describe, expect, it } from 'vitest';
import { SessionProgress } from './sessionProgress';

describe('session progress', () => {
  it('counts unique cards by their latest grade and keeps the starting goal', () => {
    const progress = new SessionProgress();
    progress.start(4);
    progress.record(10, false, 1);
    progress.record(10, false, 2);
    expect(progress.snapshot().passed).toBe(0);
    progress.start(3);
    progress.record(10, true, 3);
    progress.record(10, true, 4);
    progress.record(20, true, 5);
    expect(progress.snapshot()).toEqual({ passed: 2, goal: 4, combo: 3 });
    progress.record(10, false, 6);
    expect(progress.snapshot()).toEqual({ passed: 1, goal: 4, combo: 0 });
  });

  it('undoes and redoes only the matching grade through intervening non-grade actions', () => {
    const progress = new SessionProgress();
    progress.start(2);
    progress.record(10, true, 1);
    progress.record(10, false, 2);
    progress.undo(3, 4); // flag
    expect(progress.snapshot().passed).toBe(0);
    progress.undo(2, 5);
    progress.undo(1, 6);
    expect(progress.snapshot().passed).toBe(0);
    progress.redo(6, 7);
    expect(progress.snapshot()).toEqual({ passed: 1, goal: 2, combo: 1 });
    progress.redo(5, 8);
    expect(progress.snapshot().passed).toBe(0);
    progress.undo(8, 9);
    progress.record(20, true, 10);
    progress.redo(9, 11);
    expect(progress.snapshot().passed).toBe(2);
  });
});
