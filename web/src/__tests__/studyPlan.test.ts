import { afterGrade, nextRed } from '../jlpt/TodayStudy';
import { expect, it } from 'vitest';
import anki from '../anki/generated';
import { SessionProgress } from '../components/study/sessionProgress';
import { checklist } from '../jlpt/plan';
import { DEFAULT_DAILY, DEFAULT_GOAL } from '../jlpt/settings';
import { refill, remaining, studyPlan, todayProgress, type Stage } from '../jlpt/studyPlan';

it.each([2, 0])('counts Again and repeated answers through undo/redo for queue %i', queue => {
  const session = new SessionProgress();
  const review: Stage = { deckId: 1, label: 'A', course: 'review', greens: 24, slots: 0, reds: new Map() };
  const fresh: Stage = { ...review, course: 'words', greens: 0, slots: 20 };
  const [active, other] = queue === 2 ? [review, fresh] : [fresh, review];
  const progress = (stage: Stage) => todayProgress(session.stats().answered, remaining([stage, other]).total);
  expect(progress(active)).toEqual({ done: 0, goal: 44 });
  const missed = afterGrade(active, 7, queue, 10);
  session.record(7, false, 1);
  expect(progress(missed)).toEqual({ done: 1, goal: 45 });
  session.undo(1, 2);
  expect(progress(active)).toEqual({ done: 0, goal: 44 });
  session.redo(2, 3);
  expect(progress(missed)).toEqual({ done: 1, goal: 45 });
  const repeated = afterGrade(missed, 7, 1, 20);
  session.record(7, false, 4);
  expect(progress(repeated)).toEqual({ done: 2, goal: 46 });
  session.record(7, true, 5);
  expect(progress(afterGrade(repeated, 7, 1))).toEqual({ done: 3, goal: 46 });
});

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
  expect(remaining(stages)).toEqual({ reviews: 4, fresh: 3, learning: 4, total: 11 });
  stages[0].reds.set(1, 9999999999);
  expect(remaining(stages).reviews + remaining(stages).learning).toBe(plan.reviews.total);
});

it('passes spare slots through capped targets without borrowing from grammar or double-counting a deck', () => {
  const target = (deckId: number, slots: number, spare: number): Stage =>
    ({ course: 'words', label: 'x', greens: 0, reds: new Map(), deckId, slots, spare, standby: !slots });
  const stages: Stage[] = [target(1, 4, 0), target(2, 0, 2), target(2, 0, 2), target(3, 0, 1),
    { ...target(4, 1, 3), course: 'grammar' }];
  const tree = anki.decks.DeckTreeNode.create({ children: [0, 2, 5, 4].map((newCount, i) =>
    anki.decks.DeckTreeNode.create({ deckId: i + 1, newCount, newUncapped: i ? 5 : 0 })) });
  expect(refill(stages, tree)).toBe(1);
  expect(stages.map(s => s.slots)).toEqual([0, 2, 0, 1, 1]);
  expect(refill(stages, tree)).toBe(0);
  expect(remaining(stages).fresh).toBe(4);
});

it('the first grade spends one slot, repeated misses keep one card, earliest due wins', () => {
  const before = { deckId: 1, course: 'words' as const, greens: 0, label: 'A', reds: new Map([[1, 20]]), slots: 1 };
  const introduced = afterGrade(before, 2, 0, 10);
  expect(nextRed(introduced.reds)).toBe(2);
  expect(nextRed(introduced.reds, 2, 19)).toBeUndefined();
  expect(nextRed(introduced.reds, 2, 20)).toBe(1);
  const again = afterGrade(introduced, 2, 1, 30);
  expect(nextRed(again.reds)).toBe(1);
  expect(remaining([again])).toEqual({ reviews: 0, fresh: 0, learning: 2, total: 2 });
  expect(remaining([afterGrade(again, 1, 1)]).total).toBe(1);
  expect(before.slots).toBe(1);
});

it('distributes an external loss across shared rows once, after accounting for a hidden card', () => {
  const stock = { remaining: 12 };
  const stages = [2, 5, 3].map((slots, row) => ({
    course: 'words' as const, deckId: 1, label: 'A', greens: 0, reds: new Map(), row, slots, stock,
  }));
  const tree = anki.decks.DeckTreeNode.create({ deckId: 1, newCount: 8, newUncapped: 8 });
  expect(refill(stages, tree, { hidden: [[12, 1, 0]] })).toBe(0);
  expect(stages.map(s => s.slots)).toEqual([0, 4, 3]);
  expect(stock.remaining).toBe(8);
  expect(refill(stages, tree, {})).toBe(0);
  expect(stages.map(s => s.slots)).toEqual([0, 4, 3]);
});
