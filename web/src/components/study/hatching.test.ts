import { describe, expect, it } from 'vitest';
import { eggProgress, friendsToday, FRIENDS, HATCH_AT } from './hatching';
import { computeHomeStreakMetrics } from '../decks/deckListLogic';
import { addDailyReview } from './dailyReviews';
import { getHomeStreak, setHomeStreak } from '../../ui/homeStreak';

describe('daily friends', () => {
  it('gives a first egg for a single review and never requires a passing grade', () => {
    expect(eggProgress(0, 0)).toMatchObject({ ready: 0, remaining: 1 });
    expect(eggProgress(1, 0)).toMatchObject({ ready: 1, remaining: 4 });
    expect(eggProgress(4, 1)).toMatchObject({ ready: 0, remaining: 1, steps: 4, filled: 3 });
    expect(eggProgress(5, 1)).toMatchObject({ ready: 1, remaining: 5 });
    expect(eggProgress(500, 6)).toMatchObject({ ready: 0, remaining: 0, hatched: 6 });
  });

  it('withdraws unearned eggs on undo and protects against corrupted local progress', () => {
    expect(eggProgress(4, 2)).toMatchObject({ hatched: 1, ready: 0 });
    expect(eggProgress(0, 1)).toMatchObject({ hatched: 0, ready: 0 });
    expect(eggProgress(5, 'bad')).toMatchObject({ hatched: 0, ready: 2 });
  });

  it('keeps one predictable order per day without duplicates', () => {
    const order = friendsToday('2026-12-11');
    expect(order).toEqual(friendsToday('2026-12-11'));
    expect(order).not.toEqual(friendsToday('2026-12-12'));
    expect(new Set(order)).toEqual(new Set(FRIENDS));
    expect(order.length).toBe(HATCH_AT.length);
  });

  it('updates progress across reviews in one day and advances the streak once', () => {
    setHomeStreak(computeHomeStreakMetrics({ '-1': { learn: 1 } }, 4, 0));
    addDailyReview();
    addDailyReview();
    expect(getHomeStreak()).toMatchObject({ todayCount: 2, days: 2, bestDays: 2, studiedToday: true });
    expect(getHomeStreak()?.weekDays.at(-1)?.count).toBe(2);
    setHomeStreak(null);
  });
});
