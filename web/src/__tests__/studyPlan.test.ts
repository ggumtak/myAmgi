import { afterGrade, nextRed } from '../jlpt/TodayStudy';
import { expect, it } from 'vitest';
import { checklist } from '../jlpt/plan';
import { DEFAULT_DAILY, DEFAULT_GOAL } from '../jlpt/settings';
import { remaining, reviewCount, studyPlan } from '../jlpt/studyPlan';

it('counts local unfinished cards only, in fixed order, independent of the red clock', () => {
  const review = (deckId: number) => ({ due: 8, steps: [
    { label: 'x', deckId, due: 8, mixed: true, greens: 1, reds: [[deckId, 100]] as [number, number][], tomorrow: 2 },
  ] });
  const target = { deckId: 6, label: 'x', newCount: 2, uncapped: 2, available: 2 };
  const plan = checklist({
    reviews: { audio: review(5), grammar: review(4), book: review(3), basic: review(2), words: review(1) },
    words: { introduced: 0, target, targets: [target, { ...target, deckId: 7 }] }, grammar: { introduced: 0 },
  }, '2026-12-20', { ...DEFAULT_GOAL, examDate: '2027-07-04' }, { ...DEFAULT_DAILY, words: 3 }, 0,
  { days: 1, rows: [{ label: 'N5', course: 'words', remaining: 9, started: 0, introduced: 0,
    counts: { unseen: 9, suspended: 0, learning: 0, review: 0, mature: 0 } }] });
  const { stages } = studyPlan(plan);
  expect(stages.map(s => s.deckId)).toEqual([1, 2, 3, 4, 6, 7]);
  expect(remaining(stages)).toEqual({ reviews: 8, fresh: 3, learning: 0, total: 11 });
  stages[0].reds.set(1, 9999999999);
  expect(remaining(stages).reviews).toBe(reviewCount(plan.reviews));
});

it('the first grade spends one slot, repeated misses keep one card, earliest due wins', () => {
  const before = { deckId: 1, course: 'words' as const, greens: 0, label: 'A', reds: new Map([[1, 20]]), slots: 1 };
  const introduced = afterGrade(before, 2, 0, 10);
  expect(nextRed(introduced.reds)).toBe(2);
  const again = afterGrade(introduced, 2, 1, 30);
  expect(nextRed(again.reds)).toBe(1);
  expect(remaining([again])).toEqual({ reviews: 0, fresh: 0, learning: 2, total: 2 });
  expect(remaining([afterGrade(again, 1, 1)]).total).toBe(1);
  expect(before.slots).toBe(1);
});
