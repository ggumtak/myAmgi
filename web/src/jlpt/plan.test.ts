import { describe, expect, it } from 'vitest';
import { checklist, countRows, forecast, reviewPlan, stoppingPoint, timeline, totals, type ProgressRow, type Today } from './plan';
import { groupsFor } from './scope';
import { DEFAULT_DAILY, DEFAULT_GOAL } from './settings';
import { plannedNew, plannedPath } from './continuation';
import { clearSessionProgressCache, getSessionProgress } from '../components/study/sessionProgress';

const target = { deckId: 12, label: 'N4', newCount: 10, uncapped: 100 };
const review = (due: number, deckId = 12) => ({ due, target: due ? { deckId, label: 'Test', mixed: false } : undefined });
const sample: Today = {
  reviews: {},
  words: { introduced: 5, target },
  grammar: { introduced: 2, target },
};
const day = '2026-12-19';
function history(words = 1600, grammar = 200, days = 7) {
  const row = (course: ProgressRow['course'], remaining: number): ProgressRow => ({
    course, label: 'N4', remaining, started: 14, introduced: 14,
    counts: { unseen: remaining, learning: 0, review: 14, mature: 0, suspended: 0 },
  });
  return { days, rows: [row('words', words), row('grammar', grammar)] };
}

describe('JLPT review order', () => {
  it('resumes only pending reds without a new target, after other due reviews', () => {
    const reds = { count: 2, deckId: 15 };
    const dayData = { ...sample, words: { introduced: 16, reds }, grammar: { introduced: 2, reds } };
    const plan = checklist(dayData, day, DEFAULT_GOAL, DEFAULT_DAILY, 0, history());
    expect(plan.words).toMatchObject({ done: false, remaining: 0, limit: 16 });
    expect(plan.grammar).toMatchObject({ done: false, remaining: 0, limit: 2 });
    expect(plan.next).toBe('새 단어');
    const work = plannedNew(plan, 2000)!;
    expect(work).toEqual({ course: 'words', deckId: 15, cap: 0, cutoff: 2000 });
    expect(plannedNew({ ...plan, reviews: reviewPlan({ book: review(2) }) }, 2000)).toBeUndefined();
    expect(plannedPath(work, 1)).toBe('#/study/15?jlpt=1&loop=1');
    const session = getSessionProgress(15);
    expect(session.newCutoff).toBe(2000);
    expect(session.remainingNew(1, 100)).toBe(0);
    clearSessionProgressCache();
  });
  it('caps a pure leaf by remaining plan and stock, with no quota in the URL', () => {
    const leaf = { ...target, newCount: 60, leaf: true };
    const words = { introduced: 5, available: 100, target: leaf };
    const grammar = { introduced: 0, available: 100, target: { ...leaf, deckId: 13 } };
    const choose = (patch: Partial<Today['words']>) => plannedNew(checklist(
      { reviews: {}, words: { ...words, ...patch }, grammar }, day, DEFAULT_GOAL, DEFAULT_DAILY, 0, history()), 2000);
    const work = choose({})!;
    expect(work).toEqual({ course: 'words', deckId: 12, cap: 11, cutoff: 2000 });
    expect(choose({ target: { ...leaf, newCount: 3 } })?.cap).toBe(3);
    expect(choose({ introduced: 16 })).toMatchObject({ course: 'grammar', cap: 2 });
    expect(choose({ available: 99 })).toBeUndefined();
    expect(choose({ available: undefined })).toBeUndefined();
    expect(choose({ target: { ...leaf, leaf: false } })).toBeUndefined();
    expect(plannedPath(work, 3)).toBe('#/study/12?jlpt=1&loop=1');
    expect(getSessionProgress(12).remainingNew(3, 1000)).toBe(11);
    clearSessionProgressCache();
    expect(getSessionProgress(12).remainingNew(3, 1000)).toBe(0);
  });
  it('advances after each return, skipping completed rows and learning due later today', () => {
    const rows = { other: review(1, 8), questions: review(17, 7), reverse: review(20, 6), audio: review(50, 5),
      grammar: review(35, 4), book: review(65, 3), basic: review(100, 2), words: review(140, 1) };
    expect(reviewPlan(rows)).toMatchObject({ due: 305, grammar: 35, optional: 88 });
    for (const kind of ['words', 'basic', 'book', 'grammar'] as const) {
      expect(reviewPlan(rows)).toMatchObject({ current: kind, target: rows[kind].target });
      rows[kind] = review(0);
    }
    expect(reviewPlan({ audio: { due: 0, pending: true } }).current).toBeUndefined();
    expect(reviewPlan(rows).target).toBeUndefined();
    expect(reviewPlan({ words: { due: 8, later: 8 }, book: review(3) })).toMatchObject({ due: 11, current: 'book' });
  });

  it('counts only core towards completion and isolates optional work from time and pace', () => {
    const plan = (reviews: Today['reviews']) => checklist({ ...sample, reviews }, day,
      DEFAULT_GOAL, { ...DEFAULT_DAILY, minutes: 20 }, 0, history());
    const core = plan({ words: review(8) });
    const grammar = plan({ grammar: review(8) });
    expect(grammar.done).toBe(core.done + 1);
    expect(grammar.warning).toEqual(core.warning);
    const extra = plan({ grammar: review(8), audio: review(9000) });
    expect(extra.warning).toEqual(grammar.warning);
    expect(extra.pace).toEqual(core.pace);
    expect(extra.stop).toBeUndefined();
    expect(plan({ words: { due: 0, retry: () => {} }, grammar: review(8) }))
      .toMatchObject({ total: core.total - 1, done: core.done, reviews: { current: 'grammar' } });
  });

  it('keeps a daily stopping point across returns without reducing the due count or kanji', () => {
    expect(stoppingPoint(305, 0, 120, 30, 16)).toEqual({ limit: 112, finished: 0, days: 3 });
    expect(stoppingPoint(193, 112, 120, 30, 16)).toEqual({ limit: 112, finished: 112, days: 2 });
    expect(stoppingPoint(55, 240, 120, 30, 16)).toEqual({ limit: 112, finished: 240, days: 1 });
    expect(stoppingPoint(112, 0, 120, 30, 16)).toBeUndefined();
    expect(stoppingPoint(1, 0, 92, 30, 16)).toMatchObject({ limit: 0, days: null });
    expect(stoppingPoint(0, 999, 120, 30, 16)).toBeUndefined();
  });
});

describe('JLPT daily plan', () => {
  it('reserves exactly four weeks, using calendar dates across month and leap-year boundaries', () => {
    expect(timeline(day, '2027-07-04', 4)).toEqual({
      dDay: 'D-197', deadline: '2027-06-06', studyDays: 169, pause: '',
    });
    expect(timeline('2028-02-28', '2028-03-07', 1)).toMatchObject({
      deadline: '2028-02-29', studyDays: 1,
    });
    for (const date of ['2027-06-06', '2027-07-04', '2027-07-05']) {
      const plan = checklist(sample, date, DEFAULT_GOAL, DEFAULT_DAILY, 30, history());
      expect(plan.words.target).toBeUndefined();
      expect(plan.words.remaining).toBe(0);
      expect(plan.grammar.limit).toBe(0);
      expect(plan.warning).toBeNull();
      expect(plan.grammar.active).toBe(false);
      expect(plan.time.studyDays).toBe(0);
      expect(plan.done).toBe(plan.total);
    }
    expect(timeline('2027-07-05', '2027-07-04', 0).dDay).toBe('D+1');
    expect(timeline('2027-07-04', '2027-07-04', 0).dDay).toBe('D-Day');
    expect(timeline('2027-07-03', '2027-07-04', 0).pause).toBe('');
  });

  it('excludes the placeholder, prioritizes reviews and compares remaining quota with the real cap', () => {
    const plan = checklist(sample, day, DEFAULT_GOAL, DEFAULT_DAILY, 0, history());
    expect(plan).toMatchObject({ total: 4, done: 2, next: '새 단어' });
    expect(plan.words).toMatchObject({ remaining: 11, limited: true, done: false });
    expect(plan.grammar).toMatchObject({ remaining: 0, limited: false, done: true });
    const due = checklist({ ...sample, reviews: { words: review(3) } }, day, DEFAULT_GOAL, DEFAULT_DAILY, 10, history());
    expect(due).toMatchObject({ next: '오늘 복습', done: 2 });
    const last = { ...sample, words: { introduced: 5, target: { ...target, uncapped: 10 } } };
    expect(checklist(last, day, DEFAULT_GOAL, DEFAULT_DAILY, 0, history()).words.limited).toBe(false);
    expect(checklist(sample, day, DEFAULT_GOAL, { ...DEFAULT_DAILY, words: 15 }, 0, history()).words.limited).toBe(false);
  });

  it('keeps a zero baseline adaptive and avoids fictitious starts after finishing', () => {
    const plan = checklist(sample, day, DEFAULT_GOAL, { ...DEFAULT_DAILY, words: 0, grammar: 1 }, 0, history(500, 10));
    expect(plan).toMatchObject({ done: 3, total: 4, next: '독해·청해' });
    expect(plan.words.limit).toBe(3);
    expect(plan.grammar.introduced).toBe(2);
    expect(plan.grammar.target).toBeUndefined();
    const empty = checklist({ ...sample, words: { introduced: 0 } }, day, DEFAULT_GOAL, DEFAULT_DAILY, 20, history(0, 5));
    expect(empty.words.active).toBe(false);
    expect(empty.done).toBe(empty.total);
  });

  it.each([
    ['2027-01-01', 16, 2],
    ['2027-01-02', 17, 3],
    ['2027-01-11', 24, 3],
  ])('redistributes 0, 1 or 10 skipped days on %s with no accumulated debt', (date, words, grammar) => {
    const fresh = { introduced: 0, target };
    const plan = checklist({ reviews: { words: review(4) }, words: fresh, grammar: fresh }, date,
      { ...DEFAULT_GOAL, examDate: '2027-02-28' }, DEFAULT_DAILY, 0, history(480, 60));
    expect(plan.next).toBe('오늘 복습');
    expect(plan.words.limit).toBe(words);
    expect(plan.grammar.limit).toBe(grammar);
  });

  it('holds the morning quota steady after an introduction and respects a batch ahead of pace', () => {
    const goal = { ...DEFAULT_GOAL, examDate: '2027-02-28' };
    const today = (introduced: number, left: number) => checklist({ ...sample, words: { introduced, target } },
      '2027-01-01', goal, DEFAULT_DAILY, 0, history(left, 55));
    expect(today(0, 481).words).toMatchObject({ limit: 17, remaining: 17 });
    expect(today(1, 480).words).toMatchObject({ limit: 17, remaining: 16 });
    expect(today(30, 451).words).toMatchObject({ limit: 17, done: true, remaining: 0 });
    expect(today(0, 451).words.limit).toBe(16);
    expect(today(0, 8).words.limit).toBe(8);
  });

  it('shows a time shortfall without capping the quota and reserves time for reviews first', () => {
    const goal = { ...DEFAULT_GOAL, examDate: '2027-02-08' };
    const fresh = { introduced: 0, target };
    const plan = (due: number, minutes: number) => checklist({ reviews: { words: review(due) }, words: fresh, grammar: fresh },
      '2027-01-01', goal, { ...DEFAULT_DAILY, minutes }, 0, history(500, 20));
    expect(plan(0, 100).warning).toBeNull();
    expect(plan(80, 100)).toMatchObject({
      words: { limit: 50, recommended: 10 }, grammar: { limit: 2 },
      warning: { needed: 140, gap: 174 },
    });
    expect(plan(80, 150).warning).toBeNull();
    expect(plan(80, 10).warning?.gap).toBe(520);
  });
});

describe('distinct curriculum notes', () => {
  it('deduplicates notes across levels and separates relearning, mature and suspended states', () => {
    const groups = groupsFor('N5', 'words');
    const sets = {
      unseen: new Set([1, 5]), learning: new Set([2]), mature: new Set([2, 4, 6]),
      suspended: new Set([5, 6]), introduced: new Set([2, 3, 8]),
    };
    const rows = countRows([
      { ...groups[0], ids: [1, 1, 2, 3, 4, 5, 6] }, { ...groups[1], ids: [3, 7] },
    ], sets);
    expect(rows[0]).toMatchObject({
      started: 4, remaining: 1, introduced: 2,
      counts: { unseen: 1, learning: 1, review: 1, mature: 1, suspended: 2 },
    });
    expect(totals(rows, 'words')).toEqual({ started: 5, remaining: 1, introduced: 2 });
    expect(totals(rows, 'grammar').remaining).toBe(0);
  });
});

describe('pace over the last 14 days', () => {
  function pace(words: number, grammar: number, days = 7, remaining = 100, available = 10) {
    const counts = { unseen: remaining, learning: 0, review: 0, mature: 0, suspended: 0 };
    return forecast([
      { course: 'words', label: 'N4', counts, remaining, introduced: words, started: words },
      { course: 'grammar', label: 'N3', counts, remaining: remaining / 10, introduced: grammar, started: grammar },
    ], '2027-01-01', available, days);
  }

  it('waits for seven study days and handles zero data or a missing pace', () => {
    expect(forecast([], day, 30, 10, 6).status).toBe('측정 중');
    expect(forecast([], day, 30, 10, 7).status).toBe('측정 필요');
    expect(pace(0, 0, 0)).toMatchObject({ status: '측정 필요', estimate: '측정 중' });
    expect(pace(140, 14, 6)).toMatchObject({ status: '측정 필요', estimate: '측정 중' });
    expect(pace(0, 14)).toMatchObject({ status: '측정 필요', estimate: '새 학습 기록 부족' });
    expect(forecast([], day, 0, 0).status).toBe('측정 필요');
  });

  it('uses the slower course and includes the 80% and 100% boundaries', () => {
    expect(pace(17, 14, 7, 17, 14)).toMatchObject({ status: '순조로움', estimate: '2027-01-15' });
    expect(pace(140, 14)).toMatchObject({
      status: '순조로움', estimate: '2027-01-11', words: { actual: 10, required: 10 },
    });
    expect(pace(112, 140)).toMatchObject({ status: '주의', estimate: '2027-01-14' });
    expect(pace(112, 140).gap).toBe(20);
    expect(pace(280, 11)).toMatchObject({ status: '지연', estimate: '2027-01-14' });
    expect(pace(111, 14).status).toBe('지연');
  });

  it('avoids division by zero at or after the deadline, including a completed course', () => {
    expect(pace(140, 14, 1, 100, 0)).toMatchObject({ status: '지연', grammar: { required: null } });
    expect(pace(1, 1, 1, 0, 0)).toMatchObject({ status: '순조로움', estimate: '완료' });
  });
});
