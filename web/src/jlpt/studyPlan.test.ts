import { expect, it } from 'vitest';
import { checklist, dailyPortion, type CourseDay, type ProgressRow, type Today } from './plan';
import { DEFAULT_DAILY, DEFAULT_GOAL, liftPatch, readDaily } from './settings';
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

const step = (deckId: number, greens: number, rated = 0, reds: [number, number][] = []) =>
  ({ deckId, label: 'D' + deckId, greens, rated, reds, due: greens + reds.length });
const row = (...steps: ReturnType<typeof step>[]) => ({ steps, due: steps.reduce((n, s) => n + s.due, 0) });
const greens = (split: ReturnType<typeof dailyPortion>) =>
  Object.values(split!.rows).flatMap(r => r!.steps!.map(s => s.greens));
const today = '2026-12-29';
const planned = (reviews: Today['reviews'], daily = {}) => checklist({ reviews, words: { introduced: 0, target: deck(9, 'N5', 50), available: 50 },
  grammar: { introduced: 0 } }, today, DEFAULT_GOAL, { ...DEFAULT_DAILY, ...daily }, 0, { days: 7, rows: [{ course: 'words', label: 'N5',
  remaining: 50, started: 1, introduced: 0, counts: { unseen: 0, learning: 0, review: 1, mature: 0, suspended: 0 } }] });

it('gives 100 of 592 reviews, shared by the decks, and no new cards', () => {
  const plan = planned({ words: row(step(1, 392), step(2, 100)), basic: row(step(3, 100)) });
  expect(plan.portion).toEqual({ size: 100, goal: 100, done: 0, rest: 492, limited: 0, held: [1, 2, 3] });
  expect(plan.reviews.total).toBe(100);
  const work = studyPlan(plan);
  expect(work.stages.map(s => [s.course, s.deckId, s.greens])).toEqual([['review', 1, 66], ['review', 2, 17], ['review', 3, 17]]);
  expect(work.portion).toEqual(plan.portion);
  expect(work.limits).toEqual([]);
});

it('leaves a day of 100 reviews and its new cards alone, and turns off at zero', () => {
  const day = planned({ words: row(step(1, 60, 40)) });
  expect(day.portion).toBeUndefined();
  expect(studyPlan(day).stages.map(s => s.course)).toEqual(['review', 'words']);
  const off = planned({ words: row(step(1, 592)) }, { reviewCap: 0 });
  expect(off.reviews.total).toBe(592);
  expect(studyPlan(off).stages.map(s => s.course)).toEqual(['review', 'words']);
});

it('counts the answers of the day and keeps the shares after a new read', () => {
  // A lapse is answered too, though its next step is still to come.
  const split = dailyPortion({ words: row(step(1, 340, 52, [[7, 1]]), step(2, 100)), basic: row(step(3, 100)) }, 100);
  expect(split!.portion).toEqual({ size: 100, goal: 100, done: 52, rest: 492, limited: 0, held: [1, 2, 3] });
  expect(greens(split)).toEqual([14, 17, 17]);
  const done = dailyPortion({ words: row(step(1, 326, 66), step(2, 83, 17)), basic: row(step(3, 83, 17)) }, 100);
  expect(greens(done)).toEqual([0, 0, 0]);
  expect(done!.portion).toEqual({ size: 100, goal: 100, done: 100, rest: 492, limited: 0, held: [1, 2, 3] });
  expect(done!.rows.words).toMatchObject({ due: 0, target: undefined });
});

it('adds 100 more today only, until every review is done and new cards return', () => {
  const rows = { words: row(step(1, 492, 100)) };
  expect(studyPlan(planned(rows)).stages).toEqual([]);
  expect(planned(rows, { more: { day: today, cards: 100 } }).portion).toEqual({ size: 100, goal: 200, done: 100, rest: 392, limited: 0, held: [1] });
  expect(planned(rows, { more: { day: '2026-12-28', cards: 100 } }).reviews.total).toBe(0);
  expect(planned({ words: row(step(1, 92, 500)) }, { more: { day: today, cards: 500 } }).portion).toMatchObject({ goal: 600, rest: 0 });
  const cleared = planned({ words: row(step(1, 0, 592)) }, { more: { day: today, cards: 500 } });
  expect(cleared.portion).toBeUndefined();
  expect(studyPlan(cleared).stages.map(s => s.course)).toEqual(['words']);
});

it('keeps new kanji coming after the portion, with the reviews in front of them first', () => {
  const kanji = (targets: ReturnType<typeof deck>[], introduced = 0) => ({ introduced, target: targets[0], targets, available: targets[0].available,
    stats: { basic: 500, basicStarted: 0, bookRemaining: 0 }, history: { counts: [introduced, ...Array(13).fill(0)], carried: 0, oldest: 9 },
    related: [], upcoming: 0, query: '' }) as unknown as NonNullable<Today['kanji']>;
  const read = (reviews: Today['reviews'], day: NonNullable<Today['kanji']>, daily = {}) => checklist({ reviews, kanji: day,
    words: { introduced: 0, target: deck(9, 'N5', 50), available: 50 }, grammar: { introduced: 0 } }, today, DEFAULT_GOAL,
  { ...DEFAULT_DAILY, ...daily }, 0, { days: 7, rows: [] });
  const rows = { words: row(step(1, 400)), basic: row(step(3, 150)), book: row(step(4, 40)) };
  const plan = read(rows, kanji([deck(4, '상용', 900, 40)]));
  expect(plan.portion).toMatchObject({ rest: 490, held: [1, 3] });
  expect(plan.reviews.total).toBe(100);
  expect(plan.next).toBe('오늘 복습');
  // No new words, and the 40 reviews of the kanji deck are all there.
  const { stages } = studyPlan(plan);
  expect(stages.find(s => s.deckId === 4 && s.course === 'review')!.greens).toBe(40);
  expect(stages.filter(s => s.course !== 'review').map(s => [s.course, s.deckId, s.slots])).toEqual([['kanji', 4, 30]]);
  // More reviews than the portion stand in front of them: the 100 hold, and the kanji wait.
  const deep = read({ ...rows, book: row(step(4, 130)) }, kanji([deck(4, '상용', 900, 40)]));
  expect(deep.portion).toMatchObject({ held: expect.arrayContaining([4]) });
  expect(studyPlan(deep).stages.some(s => s.course === 'kanji')).toBe(false);
  // Cards outside JLPT stand in front of them too, and the portion never gives those.
  const mixed = read(rows, kanji([Object.assign(deck(4, '상용', 900, 40), { before: { ids: [4], due: 46 } })]));
  expect(mixed.portion!.held).toContain(4);
  expect(studyPlan(mixed).stages.some(s => s.course === 'kanji')).toBe(false);
  // On a day without a sitting every deck gets its share.
  const rest = read(rows, kanji([deck(4, '상용', 900, 40)], 30));
  expect(rest.reviews.rows.book!.steps![0].greens).toBeLessThan(40);
});

it('gives every review on a lifted day, and the portion again the day after', () => {
  const rows = { words: row(step(1, 392), step(2, 200)) };
  const daily = readDaily(liftPatch(today));
  const plan = planned(rows, daily);
  expect(plan.reviews.total).toBe(592);
  expect(plan).toMatchObject({ lifted: true, portion: { rest: 0, held: [] } });
  expect(studyPlan(plan).stages.map(s => s.course)).toEqual(['review', 'review']);
  expect(planned(rows, { more: { ...daily.more!, day: '2026-12-28' } })).toMatchObject({ lifted: false, reviews: { total: 100 } });
  expect(planned(rows, readDaily({ ...liftPatch(today), ...liftPatch(today, false) })).reviews.total).toBe(100);
});

it('keeps every review when a preset holds some behind new cards', () => {
  const plan = planned({ words: { due: 200, steps: [{ ...step(1, 200), blocked: 50 }] } });
  expect(plan.portion).toBeUndefined();
  expect(plan.reviews.total).toBe(200);
});
