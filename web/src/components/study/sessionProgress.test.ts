import { describe, expect, it } from 'vitest';
import { predictNextCombo } from '../../game/feedback';
import {
  SessionProgress,
  clearSessionProgressCache,
  getSessionProgress,
  resetSessionProgress,
} from './sessionProgress';

describe('session progress', () => {
  it('charges unique first answers, including Again, and follows matching inverse steps', () => {
    const session = new SessionProgress();
    session.record(7, true, 1);
    session.startNew(2, 1000, 3);
    expect(session.undo(1, 2)).toBe(7); // switching in place keeps the last review
    session.redo(2, 3);
    const id = '9007199254740993';
    session.record(8, false, 4, { newCardId: id, rating: 'again' });
    session.record(8, false, 5, { rating: 'again' }); // learning
    session.record(8, true, 6, { newCardId: id });
    expect(session.remainingNew(3, 900)).toBe(1);
    expect(session.undo(9, 10)).toBeUndefined();
    session.undo(6, 11);
    session.undo(5, 12);
    expect(session.remainingNew(3, 900)).toBe(1);
    session.undo(4, 13);
    expect(session.remainingNew(3, 900)).toBe(2);
    session.redo(13, 14);
    session.record(9, true, 15, { newCardId: '9007199254740992', rating: 'hard' });
    expect(session.remainingNew(3, 900)).toBe(0);
    session.undo(15, 16);
    expect(session.remainingNew(3, 900)).toBe(1);
    expect(session.remainingNew(3, 1000)).toBe(0);
    session.startNew(3, 2000, 3);
    expect(session.remainingNew(3, 1001)).toBe(3);
    expect(session.remainingNew(4, 1001)).toBe(0);
    session.record(10, true, undefined, { newCardId: '10' });
    expect(session.remainingNew(3, 1001)).toBe(0);
  });
  it('does not round a mean below 4 seconds up to the threshold', () => {
    const progress = new SessionProgress();
    progress.start(2);
    progress.record(1, true, 1, { rating: 'good', msTaken: 3999 });
    progress.record(2, false, 2, { rating: 'again', msTaken: 4000 });
    expect(progress.stats().avgMs).toBe(3999.5);
  });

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
    expect(progress.snapshot()).toEqual({ passed: 2, goal: 4 });
    progress.record(10, false, 6);
    expect(progress.snapshot()).toEqual({ passed: 1, goal: 4 });
  });

  it('undoes and redoes only the matching grade through intervening non-grade actions', () => {
    const progress = new SessionProgress();
    progress.start(2);
    progress.record(10, true, 1);
    progress.record(10, false, 2);
    expect(progress.undo(3, 4)).toBeUndefined(); // flag
    expect(progress.snapshot().passed).toBe(0);
    expect(progress.undo(2, 5)).toBe(10);
    expect(progress.undo(1, 6)).toBe(10);
    expect(progress.snapshot().passed).toBe(0);
    progress.redo(6, 7);
    expect(progress.snapshot()).toEqual({ passed: 1, goal: 2 });
    progress.redo(5, 8);
    expect(progress.snapshot().passed).toBe(0);
    expect(progress.undo(8, 9)).toBe(10);
    progress.record(20, true, 10);
    progress.redo(9, 11);
    expect(progress.snapshot().passed).toBe(2);
  });

  it('tracks combo (GOOD/EASY increment, HARD preserves, AGAIN resets), missed cards, and redemption across undo/redo', () => {
    const progress = new SessionProgress();
    progress.start(5);
    progress.record(1, true, 1, { rating: 'good', msTaken: 3000 });
    progress.record(2, true, 2, { rating: 'easy', msTaken: 2000 });
    // HARD preserves combo without incrementing
    progress.record(3, true, 3, { rating: 'hard', msTaken: 5000 });
    expect(progress.stats().combo).toBe(2);
    expect(progress.stats().maxCombo).toBe(2);
    expect(predictNextCombo(progress.stats().combo, 'good')).toBe(3);
    expect(predictNextCombo(progress.stats().combo, 'hard')).toBe(2);
    expect(predictNextCombo(progress.stats().combo, 'again')).toBe(0);

    // AGAIN resets combo and marks card 4 as missed + pending redemption
    progress.record(4, false, 4, { rating: 'again', msTaken: 6000 });
    expect(progress.stats().combo).toBe(0);
    expect(progress.stats().maxCombo).toBe(2);
    expect(progress.lastAnswerFailed(4)).toBe(true);
    expect(Array.from(progress.stats().missedCardIds)).toEqual([4]);

    // Passing card 4 clears pending redemption while keeping it in session missedCardIds for Congrats
    progress.record(4, true, 5, { rating: 'good', msTaken: 4000 });
    expect(progress.lastAnswerFailed(4)).toBe(false);
    expect(Array.from(progress.stats().missedCardIds)).toEqual([4]);
    expect(progress.stats().combo).toBe(1);
    expect(progress.stats().answered).toBe(5);
    expect(progress.stats().passedCount).toBe(4);
    expect(progress.stats().accuracy).toBe(80);
    expect(progress.stats().avgMs).toBe(4000);
    expect(progress.stats().rollingAvgMs).toBe(4000);

    // Undo restores pending redemption state cleanly
    progress.undo(5, 6);
    expect(progress.lastAnswerFailed(4)).toBe(true);
    expect(progress.stats().combo).toBe(0);
    progress.redo(6, 7);
    expect(progress.lastAnswerFailed(4)).toBe(false);
    expect(progress.stats().combo).toBe(1);
  });

  it('tracks focus-round stats independently and supports updateGoal/reset/deck cache', () => {
    clearSessionProgressCache();
    const s = getSessionProgress(42);
    s.start(3);
    s.record(1, true, 1, { rating: 'good', msTaken: 3000 });
    s.record(2, false, 2, { rating: 'again', msTaken: 4000 });
    expect(s.focusRoundStats()).toEqual({ answered: 2, passed: 1, accuracy: 50 });

    s.markFocusRoundStart();
    expect(s.focusRoundStats()).toEqual({ answered: 0, passed: 0, accuracy: 0 });
    s.record(2, true, 3, { rating: 'good', msTaken: 2500 });
    expect(s.focusRoundStats()).toEqual({ answered: 1, passed: 1, accuracy: 100 });

    // Survives remount lookup via deckId cache
    expect(getSessionProgress(42)).toBe(s);

    // Custom Study raising limits expands goal without losing passed count
    s.updateGoal(5);
    expect(s.snapshot()).toEqual({ passed: 2, goal: 7 });

    // Explicit reset clears deck session
    const fresh = resetSessionProgress(42);
    expect(fresh).not.toBe(s);
    expect(fresh.snapshot()).toEqual({ passed: 0, goal: 0 });
    expect(fresh.stats().answered).toBe(0);
    clearSessionProgressCache();
  });

  it('caches stats() across repeated reads and invalidates on record, undo, redo, and reset', () => {
    const progress = new SessionProgress();
    const initial = progress.stats();
    expect(progress.stats()).toBe(initial);

    progress.record(10, false, 1, { rating: 'again', msTaken: 3000 });
    const afterMiss = progress.stats();
    expect(afterMiss).not.toBe(initial);
    expect(progress.stats()).toBe(afterMiss);
    expect(progress.lastAnswerFailed(10)).toBe(true);
    expect(predictNextCombo(progress.stats().combo, 'good')).toBe(1);

    progress.undo(1, 2);
    const afterUndo = progress.stats();
    expect(afterUndo).not.toBe(afterMiss);
    expect(afterUndo.answered).toBe(0);
    expect(progress.lastAnswerFailed(10)).toBe(false);

    progress.redo(2, 3);
    const afterRedo = progress.stats();
    expect(afterRedo).not.toBe(afterUndo);
    expect(progress.lastAnswerFailed(10)).toBe(true);

    progress.reset();
    const afterReset = progress.stats();
    expect(afterReset).not.toBe(afterRedo);
    expect(afterReset.answered).toBe(0);
    expect(progress.stats()).toBe(afterReset);
  });
});
