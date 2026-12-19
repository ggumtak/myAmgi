import { expect, it } from 'vitest';
import { readiness, validMock, type Mock } from './companion';
import { DEFAULT_GOAL } from './settings';
import { retention, unseen, weekly } from './readinessLogic';
import type { Attempt } from './questions/types';

const mock = (at: number, readingOnTime?: boolean): Mock => ({
  id: String(at), day: '2027-05-10', level: 'N3', timed: true, retake: false, at, readingOnTime,
  sections: [70, 75, 80].map(correct => ({ correct, total: 100 })),
});
const plan = (day: string, mocks: Mock[] = [], attempts: Attempt[] = []) => ({
  goal: DEFAULT_GOAL, pace: { status: '지연' as const }, day, attempts, stop: undefined,
  readiness: readiness(mocks, DEFAULT_GOAL, day, '2027-06-06'),
});
const rows: Attempt[] = Array.from({ length: 5 }, (_, i) => ({
  at: i, day: '2026-12-15', level: 'N3', noteId: i + 1, type: 'usage', mode: 'practice',
  choice: null, unknown: true, correct: false, ms: 50,
}));

it('keeps legacy mock times unknown and checks the latest three eligible first attempts', () => {
  const old = mock(1);
  delete old.readingOnTime;
  expect(validMock(old)).toBe(true);
  const next = [mock(2, true), mock(3, true)];
  const read = (runs: Mock[]) => plan('2027-06-30', runs).readiness;
  expect(read([old, ...next]).strict).toBe(false);
  expect(read([old, ...next]).checks.at(-1)).toMatchObject({ unknown: true, missed: false });
  expect(read([mock(1, false), ...next]).strict).toBe(false);
  expect(read([...next, mock(4, true), { ...mock(5), retake: true }]).strict).toBe(true);
  expect(read([...next, mock(4, true), old, mock(6, false)]).strict).toBe(false);
});
it('combines mature and young true reviews only from fifty onward without rounding the threshold', () => {
  expect(retention({ youngPassed: 49 })).toBeUndefined();
  expect(retention({ youngPassed: 15, maturePassed: 25, matureFailed: 10 })).toBe(80);
  expect(retention({ youngPassed: 199, youngFailed: 51 })).toBeLessThan(80);
});
it('counts the first recorded attempt only, with five distinct notes per type', () => {
  const repeat = { ...rows[0], at: 200, correct: true };
  expect(unseen([repeat, ...rows.slice(0, 4)], ['N3'])).toBeUndefined();
  expect(unseen([repeat, ...rows], ['N3'])).toBe(0);
});
it('prioritizes reviews, mock, weakness, minimums and rhythm without changing kanji or any quota', () => {
  const due = plan('2027-02-01', [], rows);
  const base = plan('2026-12-19');
  const busy = { ...due, stop: { days: 3, limit: 100, finished: 0 }, kanji: Object.freeze({ remaining: 30 }) };
  expect(weekly(busy, 90)).toBe('core');
  expect(weekly({ ...busy, stop: { ...busy.stop, days: 2 } }, 90)).toBe('mock');
  expect(busy.kanji.remaining).toBe(30);
  expect(weekly(due, 79.9)).toBe('core');
  expect(weekly(due, 80)).toBe('mock');
  expect(weekly(plan('2027-06-10'), 90)).toBe('mock');
  expect(weekly(plan('2026-12-19', [], rows), 90)).toBe('questions');
  expect(weekly(plan('2027-05-10', [mock(1)]), 90)).toBe('section');
  expect(weekly(base, 80)).toBe('pace');
  expect(weekly(base)).toBe('steady');
});
