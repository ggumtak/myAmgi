import { afterEach, expect, it, vi } from 'vitest';
import { deckTree, getCurrentDeck } from '../../anki/decks';
import { graphs } from '../../anki/stats';
import { OPTIONAL_DEADLINE_MS } from '../../jlpt/optionalRead';
import { setHomeStreak } from '../../ui/homeStreak';
import { computeHomeStreakMetrics } from './deckListLogic';
import { readHomeStats, readHomeTree, shouldRefreshHome } from './homeReads';

vi.mock('../../anki/decks', () => ({ deckTree: vi.fn(), getCurrentDeck: vi.fn() }));
vi.mock('../../anki/stats', () => ({ graphs: vi.fn() }));

afterEach(() => {
  setHomeStreak(null);
  vi.resetAllMocks();
  vi.useRealTimers();
});

it('coalesces a burst of home events even during a slow request and never misses a new study day', () => {
  const at = new Date(2026, 11, 20, 3, 59, 59).getTime();
  const loading = { started: at - 5000 };
  const finished = { ...loading, finished: at };
  expect(shouldRefreshHome(loading, 4, at)).toBe(false);
  expect(shouldRefreshHome(finished, 4, at + 400)).toBe(false);
  expect(shouldRefreshHome(finished, 5, at + 1000)).toBe(true);
  expect(shouldRefreshHome(finished, 4, at - 100)).toBe(true);
  const rollover = at + 1000;
  expect(shouldRefreshHome(loading, 4, rollover)).toBe(true);
  expect(shouldRefreshHome({ started: rollover }, 4, rollover)).toBe(false);
  expect(shouldRefreshHome({ started: at, finished: rollover - 1 }, 4, rollover)).toBe(true);
});

it('preserves same-day reviewer counts across a failed remount and retries only graphs', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 20, 3, 59));
  const previous = computeHomeStreakMetrics({}, 4, 8);
  setHomeStreak(previous);
  const { signal } = new AbortController();
  vi.mocked(graphs).mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce({ rolloverHour: 4, today: { answerCount: 10, answerMillis: 37000 } } as never);
  const failed = readHomeStats(signal, 5000);
  await vi.advanceTimersByTimeAsync(0);
  expect(await failed).toEqual({ failed: true, streak: previous, average: 5000 });
  const retry = readHomeStats(signal, 5000);
  await vi.advanceTimersByTimeAsync(0);
  expect(await retry).toMatchObject({ failed: false, streak: { todayCount: 10 }, average: 3700 });
  expect(graphs).toHaveBeenCalledTimes(2);
  expect(deckTree).not.toHaveBeenCalled();
  expect(getCurrentDeck).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('drops yesterday at rollover and cancels the scheduled stats read on navigation', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 20, 3, 59));
  setHomeStreak(computeHomeStreakMetrics({}, 4, 8));
  vi.setSystemTime(new Date(2026, 11, 20, 4, 0));
  vi.mocked(graphs).mockImplementation(() => new Promise(() => {}));
  const timedOut = readHomeStats(new AbortController().signal, 5000);
  await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS);
  expect(await timedOut).toEqual({ failed: true, streak: null, average: null });
  const controller = new AbortController();
  const cancelled = readHomeStats(controller.signal, 5000);
  controller.abort();
  expect(await cancelled).toBeUndefined();
  expect(graphs).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('publishes the deck tree without waiting on the optional selection', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const tree = { children: [] } as never;
  vi.mocked(deckTree).mockResolvedValue(tree);
  vi.mocked(getCurrentDeck).mockImplementation(() => new Promise(() => {}));
  const current = vi.fn(), paint = vi.fn();
  void readHomeTree(controller.signal, current).then(paint);
  await vi.advanceTimersByTimeAsync(0);
  expect(paint).toHaveBeenCalledExactlyOnceWith(tree);
  expect(current).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS);
  expect(current).toHaveBeenCalledExactlyOnceWith(null);
  expect(deckTree).toHaveBeenCalledOnce();
  expect(getCurrentDeck).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('never applies a fast selection to an old tree while a refresh is pending or failed', async () => {
  vi.useFakeTimers();
  vi.mocked(getCurrentDeck).mockResolvedValue({ id: 42 } as never);
  const tree = { children: [] } as never;
  let finish!: () => void;
  vi.mocked(deckTree).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(tree); }))
    .mockRejectedValueOnce(new Error('unavailable'));
  const select = vi.fn();
  const { signal } = new AbortController();
  const pending = readHomeTree(signal, select);
  await vi.advanceTimersByTimeAsync(0);
  expect(select).not.toHaveBeenCalled();
  finish();
  expect(await pending).toBe(tree);
  await vi.advanceTimersByTimeAsync(0);
  expect(select).toHaveBeenCalledExactlyOnceWith(42);
  await expect(readHomeTree(signal, select)).rejects.toThrow('unavailable');
  await vi.advanceTimersByTimeAsync(0);
  expect(select).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('retains the resume hint on a read failure but clears it for an unsupported deck', async () => {
  vi.useFakeTimers();
  vi.mocked(deckTree).mockResolvedValue({} as never);
  vi.mocked(getCurrentDeck).mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce({ id: { toNumber: () => 2 ** 53 } } as never);
  const select = vi.fn();
  const { signal } = new AbortController();
  await readHomeTree(signal, select, 42);
  await readHomeTree(signal, select, 42);
  await vi.advanceTimersByTimeAsync(0);
  expect(select.mock.calls).toEqual([[42], [null]]);
});

it('ignores the superseded selection and never rounds a large id onto a neighboring deck', async () => {
  vi.useFakeTimers();
  vi.mocked(deckTree).mockResolvedValue({} as never);
  const current = vi.fn();
  const old = new AbortController();
  vi.mocked(getCurrentDeck).mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce({ id: { toNumber: () => 2 ** 53 } } as never)
    .mockResolvedValueOnce({ id: 42 } as never);
  await readHomeTree(old.signal, current);
  old.abort();
  await readHomeTree(new AbortController().signal, current);
  await readHomeTree(new AbortController().signal, current);
  await vi.advanceTimersByTimeAsync(0);
  expect(current.mock.calls).toEqual([[null], [42]]);
  expect(vi.getTimerCount()).toBe(0);
});

it('accepts a real zero and rejects missing or unsafe graph values', async () => {
  vi.useFakeTimers();
  const { signal } = new AbortController();
  for (const today of [undefined, { answerCount: 1 }, { answerCount: 0, answerMillis: -1 },
    { answerCount: 2 ** 53, answerMillis: 0 }]) {
    vi.mocked(graphs).mockResolvedValueOnce({ rolloverHour: 0, today } as never);
    const pending = readHomeStats(signal, null);
    await vi.advanceTimersByTimeAsync(0);
    expect(await pending).toMatchObject({ failed: true });
  }
  vi.mocked(graphs).mockResolvedValueOnce({ rolloverHour: 0,
    today: { answerCount: 0, answerMillis: { toNumber: () => 0 } } } as never);
  const pending = readHomeStats(signal, null);
  await vi.advanceTimersByTimeAsync(0);
  expect(await pending).toMatchObject({ failed: false, today: { answerCount: 0, answerMillis: 0 } });
  expect(vi.getTimerCount()).toBe(0);
});
