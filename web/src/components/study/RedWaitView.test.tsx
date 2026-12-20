import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { rows } from '../../anki/noteFields';
import { RedWaitView, watchRed } from './RedWaitView';
import { deckReds, redBoundary, studyPrefix } from './reviewQueueState';
import { SessionProgress } from './sessionProgress';

vi.mock('../../anki/noteFields', () => ({ rows: vi.fn() }));
const cutoff = 3600000;
beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.useRealTimers();
});

it('wakes once at the guarded deadline, then leaves only manual recheck until rollover', () => {
  const reload = vi.fn();
  const tick = vi.fn();
  const cancel = watchRed(1200000, cutoff, tick, reload);
  vi.advanceTimersByTime(60000);
  expect(tick).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1140249);
  expect(reload).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  window.dispatchEvent(new Event('focus'));
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(60000);
  expect(reload).toHaveBeenCalledOnce();
  const html = renderToStaticMarkup(<RedWaitView count={2} dueAt={1200000} cutoff={cutoff} reload={reload} leave={vi.fn()} />);
  expect(html).toContain('다시 확인');
  expect(html).toContain('오늘의 JLPT로');
  expect(html).not.toContain('마쳤어요');
  vi.advanceTimersByTime(cutoff - Date.now());
  expect(reload).toHaveBeenCalledTimes(2);
  cancel();
  expect(vi.getTimerCount()).toBe(0);
});

it('resumes after sleep, cancels a replaced deadline and removes both wake listeners', () => {
  const reload = vi.fn();
  watchRed(1000, cutoff, vi.fn(), reload)();
  const cancel = watchRed(5000, cutoff, vi.fn(), reload);
  vi.advanceTimersByTime(2000);
  expect(reload).not.toHaveBeenCalled();
  Object.assign(document, { hidden: true });
  vi.advanceTimersByTime(10000);
  expect(reload).not.toHaveBeenCalled();
  Object.assign(document, { hidden: false });
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('focus'));
  expect(reload).toHaveBeenCalledOnce();
  cancel();
  window.dispatchEvent(new Event('focus'));
  document.dispatchEvent(new Event('visibilitychange'));
  expect(vi.getTimerCount()).toBe(0);
});

for (const rating of ['again', 'good'] as const) it('serves ahead after the last new ' + rating + ' and keeps the cap through red undo/redo', () => {
  const session = new SessionProgress();
  session.startNew(1, cutoff, 1);
  session.record(8, rating === 'good', 1, { rating, newCardId: '8' });
  const red = (due: number, deckId = 3, originalDeckId = 0) =>
    ({ queue: 1, card: { id: 8, queue: 1, deckId, originalDeckId, due } });
  const excluded = [red(1, 4), red(2, 3, 5), red(3600)];
  const ahead = [red(60), red(600)];
  const cards = deckReds([...excluded, ...ahead], 3, cutoff);
  expect(studyPrefix(cards, session.remainingNew(1), 3, cutoff)).toEqual(ahead);
  expect(studyPrefix(ahead, 1, 3, cutoff)).toEqual(ahead);
  for (const head of excluded) expect(studyPrefix([head, ...ahead], 1, 3, cutoff)).toEqual([]);
  expect(studyPrefix(cards, session.remainingNew(1), 3)).toEqual([]);
  expect(rows).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60000);
  expect(studyPrefix(cards, 0, 3)).toEqual([red(60)]); // review-only still waits for due
  expect(studyPrefix([red(1, 4), red(60)], 0, 3)).toHaveLength(2);
  session.record(8, false, 2, { rating: 'again' });
  session.undo(2, 3);
  expect(session.remainingNew(1)).toBe(0);
  session.undo(1, 4);
  expect(session.remainingNew(1)).toBe(1);
  session.redo(4, 5);
  session.redo(3, 6);
  expect(session.remainingNew(1)).toBe(0);
});

it('uses one aggregate outside the window, follows sync and ends at the original cutoff', async () => {
  vi.mocked(rows).mockResolvedValueOnce([[2, 1200]]).mockResolvedValueOnce([[1, 1800]]).mockResolvedValueOnce([[0, null]]);
  const read = () => redBoundary(3, cutoff);
  expect(await read()).toEqual({ count: 2, dueAt: 1200000, cutoff });
  expect(rows).toHaveBeenCalledWith(expect.stringContaining('did=? and odid=0 and queue=1 and due<?'), [3, 3600]);
  expect(await read()).toEqual({ count: 1, dueAt: 1800000, cutoff });
  expect(await read()).toBeNull();
  vi.advanceTimersByTime(cutoff);
  expect(await read()).toBeNull();
  expect(rows).toHaveBeenCalledTimes(3);
});
