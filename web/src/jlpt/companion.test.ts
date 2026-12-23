import { describe, expect, it } from 'vitest';
import { activeBooks, archivedBooks, bookPace, nextAt, restoredBook, elapsed, eligible, readiness, result, safeLink, threeInRow, timerDay, validMock,
  type Book, type Mock } from './companion';
import { activeTimer, timerPatch, union, type Records } from './companionStorage';
import { practiceAwards } from './milestoneLogic';
import { checklist } from './plan';
import { questionSlot } from './questions/logic';
import { DEFAULT_DAILY, DEFAULT_GOAL, LEVELS, type Level } from './settings';

const day = '2027-05-01';
const book: Book = { id: 'a', at: 1, title: 'Test', skill: 'reading', unit: 0, link: '',
  current: 3, total: 22, deadline: '2027-05-11' };
function mock(at: number, raw = [70, 75, 80], scores: number[] = [], level: Level = 'N3'): Mock {
  return { at, id: String(at), day, level, timed: true, retake: false, readingOnTime: true,
    sections: raw.map((correct, i) => ({ total: 100, correct, score: scores[i] })) };
}
const ready = (items: Mock[], today = day) => readiness(items, DEFAULT_GOAL, today, '2027-06-06');

describe('companion', () => {
  it('keeps archived books out of the launchers', () => {
    expect(activeBooks([book, { ...book, id: 'b', archived: true }], 'reading')).toEqual([book]);
  });
  it('restores wall time for this collection only, freezes on finish and caps overnight prefills', () => {
    const prefs = JSON.parse(JSON.stringify(timerPatch('test', { start: 1000, skill: 'listening' })));
    expect(activeTimer('other', prefs)).toBeUndefined();
    const t = activeTimer('test', prefs)!;
    expect(elapsed(t, 721000).minutes).toBe(12);
    expect(elapsed(t, 43200000)).toMatchObject({ minutes: 90, capped: true });
    expect(elapsed({ ...t, end: 121000 }, 43200000).minutes).toBe(2);
    expect(activeTimer('test', timerPatch('test'))).toBeUndefined();
    expect(safeLink('javascript:alert(1)')).toBe(false);
    expect(safeLink('https://example.org')).toBe(true);
  });
  it('files a session under the study day it ended on, never later than the plan', () => {
    const at = (text: string) => ({ start: 1, skill: 'reading' as const, end: new Date(text).getTime() });
    const plan = { day: '2027-05-02', rollover: 4 };
    expect(timerDay(at('2027-05-01T23:50'), plan)).toBe('2027-05-01');
    expect(timerDay(at('2027-05-02T03:59'), plan)).toBe('2027-05-01');
    expect(timerDay(at('2027-05-02T04:00'), plan)).toBe('2027-05-02');
    expect(timerDay(at('2027-05-09T12:00'), plan)).toBe('2027-05-02');
  });
  it('recomputes remaining units without debt, including the final day', () => {
    expect(bookPace(book, day)).toBe(2);
    expect(bookPace(book, '2027-05-02')).toBe(3);
    expect(bookPace({ ...book, current: 20 }, day)).toBe(1);
    expect(bookPace(book, book.deadline)).toBe(20);
    expect(bookPace({ ...book, current: 23 }, day)).toBe(0);
  });
  it.each(LEVELS)('%s uses both official minima, independent of raw scores', level => {
    const combined = level === 'N4' || level === 'N5';
    const pass = { N5: 80, N4: 90, N3: 95, N2: 90, N1: 100 }[level];
    const score = (s: number[]) => mock(1, combined ? [90, 90] : [90, 90, 90], s, level);
    const marks = combined ? [pass - 19, 19] : [pass - 49, 30, 19];
    const m = score(marks);
    expect(validMock(m)).toBe(true);
    expect(result(m).passed).toBe(true);
    expect(result(score([marks[0] - 1, ...marks.slice(1)])).passed).toBe(false);
    expect(result(score(combined ? [110, 18] : [60, 60, 18])).passed).toBe(false);
    expect(result(score([50])).total).toBeUndefined();
    expect(validMock(score([combined ? 121 : 61]))).toBe(false);
    expect(result(score(combined ? [90, 40] : [40, 40, 50])).safety).toBe(true);
    expect(validMock({ ...m, sections: m.sections.slice(1) })).toBe(false);
    expect(validMock(mock(1, [1, -1, 101]))).toBe(false);
  });
  it('keeps retakes and untimed scores out of trends and consecutive checkpoints', () => {
    const series = [mock(1), mock(2), { ...mock(3), timed: false }, { ...mock(4), retake: true }];
    expect(threeInRow(eligible(series, 'N3'))).toBe(false);
    expect(ready(series).latest?.at).toBe(2);
    const weak = mock(5, [69, 100, 100]);
    expect(threeInRow([...series.slice(0, 2), weak, mock(6)])).toBe(false);
    expect(ready([...series, mock(6)]).checks.at(-1)?.met).toBe(true);
    expect(result(mock(7, [100, 100, 100], [39, 60, 60])).weak).toBe(true);
    expect(result(mock(7, [65, 65, 65])).weak).toBe(false);
  });
  it('moves the checkpoints with the exam, keeps dates honest and promotes practice during review', () => {
    expect(ready([]).checks.map(c => c.due)).toEqual(['2027-02-28', '2027-04-30', '2027-05-31', '2027-06-30']);
    expect(ready([mock(1)]).checks[1].missed).toBe(true);
    const dec = readiness([], { level: 'N2', examDate: '2027-12-05' }, day, '2027-11-07');
    expect(dec.checks[0]).toMatchObject({ target: 'N3', due: '2027-07-31' });
    expect(dec.promote).toBe(false);
    expect(ready([], '2027-06-06').review).toBe(true);
    expect(ready([{ ...mock(1), day: '2027-06-06' }], '2027-06-07').weekly).toBe(false);
    expect(ready([{ ...mock(1), day: '2027-01-01', sections: mock(1, [64, 70, 80]).sections }], '2027-01-02').promote).toBe(false);
    expect(ready([{ ...mock(2), day: '2027-04-10' }], '2027-04-11').promote).toBe(false);
    const make = (priority: boolean, due = 0) => checklist({ reviews: { words: { due, target: due ? { deckId: 1, label: 'N5', mixed: false } : undefined } }, words: { introduced: 0 },
      grammar: { introduced: 0 } }, day, DEFAULT_GOAL, DEFAULT_DAILY, 0, { rows: [], days: 0 }, questionSlot([], day), priority);
    expect(make(false).next).toBe('덱 문제');
    expect(make(true).next).toBe('독해·청해');
    expect(make(true, 1).next).toBe('오늘 복습');
    expect(make(false).pace).toEqual(make(true).pace);
  });
  it('unions device events once, allowing a newer edit to move the bookmark back', () => {
    const a: Records = { books: [{ ...book, current: 23 }], sessions: [], mocks: [mock(1), mock(2)] };
    const b: Records = { books: [{ ...book, at: 2, title: 'B' }], sessions: [], mocks: [mock(3, undefined, [50, 40, 40])] };
    const all = union([a, b, a]);
    expect(all).toEqual(union([b, a]));
    expect(all.books[0]).toMatchObject({ current: 3, title: 'B' });
    expect(all.mocks).toHaveLength(3);
    expect(practiceAwards(all).map(m => m.id)).toEqual(['mock', 'mock.pass', 'mock.safety', 'mock.three']);
  });
});

describe('archived books', () => {
  it('lists archived unfinished books newest first for their own skill', () => {
    const list: Book[] = [
      { ...book, id: 'r2', at: 2, archived: true }, { ...book, id: 'r5', at: 5, archived: true },
      { ...book, id: 'l6', at: 6, archived: true, skill: 'listening' },
      { ...book, id: 'done', at: 7, archived: true, current: 23 }, { ...book, id: 'live', at: 8 },
    ];
    expect(archivedBooks(list, 'reading').map(b => b.at)).toEqual([5, 2]);
    expect(archivedBooks(list, 'listening')).toHaveLength(1);
  });

  it('restores under the same id with a later stamp and no archived key', () => {
    const old: Book = { ...book, archived: true, at: 5000 };
    expect(restoredBook(old, 5000)).toEqual({ ...book, at: 5001 });
    expect('archived' in restoredBook(old, 5000)).toBe(false);
    expect(restoredBook(old, 9000).at).toBe(9000);
    expect(nextAt({ ...book, at: 9e12 }, 1)).toBe(9e12 + 1);
    expect(activeBooks([restoredBook(old, 1)], 'reading')).toHaveLength(1);
    expect(old.archived).toBe(true);
  });

  it('lets the restore win the merge even after a same-millisecond archive or a fast remote clock', () => {
    const archived = { ...book, archived: true, at: nextAt(book, 1) };
    const restored = restoredBook(archived, 1);
    const records = (books: Book[]): Records => ({ books, sessions: [], mocks: [] });
    expect(union([records([book]), records([archived]), records([restored])]).books).toEqual([restored]);
    const remote = { ...book, archived: true, at: 9e12 };
    const back = restoredBook(remote, 1);
    expect(union([records([remote]), records([back])]).books).toEqual([back]);
    expect(activeBooks(union([records([remote]), records([back])]).books, 'reading')).toHaveLength(1);
  });
});
