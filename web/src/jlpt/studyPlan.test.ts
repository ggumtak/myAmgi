import { expect, it } from 'vitest';
import { checklist, type CourseDay, type ProgressRow, type Today } from './plan';
import { DEFAULT_DAILY, DEFAULT_GOAL } from './settings';
import { offer, studyPlan } from './studyPlan';

const deck = (deckId: number, label: string, available: number, newCount = available) =>
  ({ deckId, label, newCount, uncapped: available, available });
const make = (words: ReturnType<typeof deck>[], grammar = [deck(9, 'N5', 50)]) => {
  const day = (targets: ReturnType<typeof deck>[]): CourseDay =>
    ({ introduced: 0, target: targets.find(t => t.newCount) ?? targets[0], targets, available: targets[0]?.available });
  const row = (course: ProgressRow['course'], targets: ReturnType<typeof deck>[]): ProgressRow => ({ course, label: 'N5',
    remaining: targets.reduce((n, t) => n + t.available, 0), started: 1, introduced: 0,
    counts: { unseen: 0, learning: 0, review: 1, mature: 0, suspended: 0 } });
  const today: Today = { reviews: {}, words: day(words), grammar: day(grammar) };
  const plan = checklist(today, '2026-12-19', DEFAULT_GOAL, { ...DEFAULT_DAILY, words: 30, grammar: 2 }, 0,
    { days: 7, rows: [row('words', words), row('grammar', grammar)] });
  const work = studyPlan(plan);
  return { plan, words: offer(plan, work, 'words'), grammar: offer(plan, work, 'grammar') };
};

it('names the later deck whose limit leaves the session short, and how far to raise it', () => {
  // The first deck runs out, not its limit.
  const { plan, words, grammar } = make([deck(1, 'N5', 5), deck(2, 'N4', 40, 20)]);
  expect(plan.words.remaining).toBe(30);
  expect(words).toEqual({ given: 25, missing: 5, limited: { deckId: 2, label: 'N4', more: 5 } });
  expect(grammar).toEqual({ given: 2, missing: 0, limited: undefined });
  expect(make([deck(1, 'N5', 5), deck(2, 'N4', 40, 25)]).words).toMatchObject({ given: 30, missing: 0, limited: undefined });
});

it('stays quiet when a later deck makes up for a limited one', () => {
  expect(make([deck(1, 'N5', 40, 20), deck(2, 'N4', 40)]).words).toEqual({ given: 30, missing: 0, limited: undefined });
});

it('offers no raise beyond the cards a deck has, and still names a deck at zero', () => {
  expect(make([deck(1, 'N5', 8, 5)]).words).toMatchObject({ given: 5, limited: { deckId: 1, more: 3 } });
  expect(make([deck(1, 'N5', 40, 0)]).words).toMatchObject({ given: 0, missing: 30, limited: { deckId: 1, more: 30 } });
  expect(make([deck(1, 'N5', 5)], [deck(9, 'N5', 5, 1)]).grammar).toMatchObject({ given: 1, limited: { deckId: 9, more: 1 } });
});
