import { afterEach, expect, it, vi } from 'vitest';
import { HOME_CACHE, homePatch, homeScope, homeWrite, invalidateHome, readHome, type HomeSnapshot } from './snapshot';

afterEach(() => { vi.useRealTimers(); });

it('rejects stale and cross-collection summaries', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 20, 3, 59));
  const scope = homeScope('170001', '45/6', '2026-12-19', 0, 0)!;
  const counts = { newCount: 1, learnCount: 0, reviewCount: 0 };
  const data = { scheduled: 451, rolloverHour: 4, rows: { '9007199254740993': counts },
    today: { answerCount: 0, answerMillis: 0 } };
  const value: HomeSnapshot = { ...scope, schema: 1, generatedAt: Date.now(), data };
  const prefs = homePatch(value);
  expect(readHome(prefs, scope)).toEqual(value);
  expect(homeScope('/path', '1/2', scope.studyDay, 0, 0)).toBeUndefined();
  expect(homeScope('123', '', scope.studyDay, 0, 0)).toBeUndefined();
  for (const change of [{ collectionId: '170002' }, { revision: 'stale' }, { studyDay: '2026-02-30' }])
    expect(readHome(prefs, { ...scope, ...change })).toBeUndefined();
  const invalid = (change: object) => expect(readHome({ [HOME_CACHE]: { ...value, ...change } }, scope)).toBeUndefined();
  for (const generatedAt of [0, Date.now() + 1, Date.now() - 86400000, NaN]) invalid({ generatedAt });
  invalid({ schema: 2 });
  for (const change of [{ rolloverHour: 24 }, { scheduled: -1 }, { today: null }, { today: { answerMillis: 0 } },
    { rows: [] }, { rows: { '1e4': counts } }, { rows: { 1: { ...counts, name: 'A' } } },
    { rows: { 1: { ...counts, newCount: 2 ** 53 } } }, { rows: { 1: { ...counts, learnCount: 0.5 } } }])
    invalid({ data: { ...data, ...change } });
  const rows = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [i + 1, counts]));
  invalid({ data: { ...data, rows } });
  const bounded = readHome(homePatch({ ...value, data: { ...data, rows } }), scope)!;
  expect(Object.keys(bounded.data.rows)).toHaveLength(256);
  expect(bounded.data.scheduled).toBe(451);
  const controller = new AbortController();
  const write = homeWrite(value, controller.signal);
  expect(write(prefs)).toEqual({});
  expect(write(homePatch({ ...value, data: { today: data.today, rows: data.rows,
    scheduled: data.scheduled, rolloverHour: 4 } }))).toEqual({});
  expect(write({})).toEqual(prefs);
  invalidateHome();
  expect(write({})).toEqual({});
  expect(readHome(prefs, homeScope('170001', '45/6', scope.studyDay, 0, 0)!)).toBeUndefined();
  const cancelled = homeWrite(value, controller.signal);
  controller.abort();
  expect(cancelled({})).toEqual({});
  vi.advanceTimersByTime(60000);
  expect(readHome(prefs, scope)).toBeUndefined();
  expect(homePatch(value)).toEqual({});
});
