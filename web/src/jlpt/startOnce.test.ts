import { afterEach, expect, it, vi } from 'vitest';
import { retryFailed } from './Today';
import { dropCopy, leaveFromPlan, leaveToPlan, linkedSkill, markFromPlan, replaceEntry, startStep } from './startOnce';

afterEach(() => vi.unstubAllGlobals());

it('starts by itself only while nothing was touched, failed or finished', () => {
  const now = { ready: true, failed: false, first: false, work: true, open: false, late: false };
  expect(startStep(now)).toBe('start');
  expect(startStep({ ...now, ready: false })).toBe('wait');
  expect(startStep({ ...now, late: true })).toBe('wait');
  expect(startStep({ ...now, work: false })).toBe('cancel');
  expect(startStep({ ...now, open: true })).toBe('cancel');
  expect(startStep({ ...now, ready: false, open: true })).toBe('cancel');
  expect(startStep({ ...now, ready: false, failed: true })).toBe('cancel');
  // Found failed on arrival: read once more, unless something was opened meanwhile.
  expect(startStep({ ...now, ready: false, failed: true, first: true })).toBe('retry');
  expect(startStep({ ...now, ready: false, failed: true, first: true, open: true })).toBe('cancel');
});

it('ends a session on the JLPT page behind it, or in its own place without one', () => {
  const trace: string[] = [];
  const history = { state: null as unknown, replaceState(state: unknown) { this.state = state; }, back: () => { trace.push('back'); } };
  vi.stubGlobal('window', { history, location: { replace(hash: string) { trace.push(hash); history.state = null; } } });
  leaveToPlan();
  markFromPlan();
  replaceEntry('#/jlpt?start=1');
  leaveToPlan();
  history.state = null;
  replaceEntry('#/study/1');
  leaveToPlan();
  expect(trace).toEqual(['#/jlpt', '#/jlpt?start=1', 'back', '#/study/1', '#/jlpt']);
});

it('hands a wish to the JLPT page behind the session instead of opening a second one', () => {
  const trace: string[] = [];
  let arrive = () => {};
  const history = { state: null as unknown, replaceState(state: unknown, _: string, hash?: string) { this.state = state; if (hash) trace.push(hash); },
    back() { trace.push('back'); this.state = null; arrive(); } };
  vi.stubGlobal('window', { history, location: { replace(hash: string) { trace.push('replace ' + hash); } },
    addEventListener: (_: string, listener: () => void) => { arrive = listener; } });
  markFromPlan();
  leaveToPlan('#/jlpt?practice=reading');
  leaveToPlan('#/jlpt?practice=reading');
  expect(trace).toEqual(['back', '#/jlpt?practice=reading', 'replace #/jlpt?practice=reading']);
});

it('starts a clock only for a link that names a skill', () => {
  expect(linkedSkill('#/jlpt?practice=listening')).toBe('listening');
  for (const hash of ['#/jlpt', '#/jlpt?start=1', '#/jlpt?practice=words', '#/jlpt/questions?practice=reading']) expect(linkedSkill(hash)).toBeUndefined();
});

it('keeps the JLPT page behind the questions, once', () => {
  let entries: string[] = [], at = 0;
  const history = { state: null as unknown, replaceState(state: unknown) { this.state = state; } };
  const push = (hash: string) => { entries = [...entries.slice(0, ++at), hash]; history.state = null; };
  vi.stubGlobal('window', { history, location: { replace(hash: string) { entries[at] = hash; history.state = null; }, set hash(hash: string) { push(hash); } } });
  // Started on Home, then on the JLPT page.
  for (const [trail, from] of [[['#/decks', '#/study/1'], false], [['#/decks', '#/jlpt', '#/study/1'], true]] as const) {
    entries = [...trail];
    at = trail.length - 1;
    history.state = null;
    if (from) markFromPlan();
    leaveFromPlan('#/jlpt/questions?set=daily');
    expect(entries).toEqual(['#/decks', '#/jlpt', '#/jlpt/questions?set=daily']);
  }
});

it('reads again only what had failed, each read once', () => {
  const retryKanji = vi.fn(), rows = vi.fn(), retryCourses = vi.fn();
  const plan = { retryKanji, reviews: { rows: {} } } as unknown as Parameters<typeof retryFailed>[0];
  const failedRows = { rows: { word: { due: 0, retry: rows }, grammar: { due: 0, retry: rows } } } as unknown as typeof plan.reviews;
  retryFailed({ ...plan, kanjiError: 'x' });
  expect([retryKanji, rows].map(f => f.mock.calls.length)).toEqual([1, 0]);
  retryFailed({ ...plan, reviews: failedRows });
  expect([retryKanji, rows].map(f => f.mock.calls.length)).toEqual([1, 1]);
  // The whole plan is read again with the courses.
  retryFailed({ ...plan, kanjiError: 'x', reviews: failedRows, retryCourses });
  expect([retryKanji, rows, retryCourses].map(f => f.mock.calls.length)).toEqual([1, 1, 1]);
});

it('goes back once from the copy an interrupted session leaves, and never from another entry', () => {
  vi.useFakeTimers();
  const back = vi.fn(), arrived = vi.fn(), listeners = new Set<() => void>();
  const history = { state: null as unknown, replaceState(state: unknown) { this.state = state; }, back };
  vi.stubGlobal('window', { history, addEventListener: (_: string, f: () => void) => listeners.add(f), removeEventListener: (_: string, f: () => void) => listeners.delete(f) });
  dropCopy(arrived)();
  expect(back).not.toHaveBeenCalled();
  markFromPlan();
  const stop = dropCopy(arrived);
  dropCopy(arrived)();
  expect(back).toHaveBeenCalledTimes(1);
  listeners.forEach(f => f());
  expect(arrived.mock.calls).toEqual([[true]]);
  stop();
  expect(listeners.size).toBe(0);
  // Without an answer the page stays usable where it is.
  dropCopy(arrived);
  vi.advanceTimersByTime(1000);
  expect(arrived).toHaveBeenLastCalledWith(false);
  vi.useRealTimers();
});
