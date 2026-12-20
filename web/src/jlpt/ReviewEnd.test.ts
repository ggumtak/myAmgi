import { afterEach, expect, it, vi } from 'vitest';
import { nextReview } from './data';
import { OPTIONAL_DEADLINE_MS } from './optionalRead';
import { reviewEndRead } from './ReviewEnd';

vi.mock('./data', () => ({ nextReview: vi.fn() }));

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

it('does not ask for another deck while waiting and retries a stalled recommendation only on demand', async () => {
  vi.useFakeTimers();
  expect(reviewEndRead(42, true)).toBeUndefined();
  expect(nextReview).not.toHaveBeenCalled();
  const read = reviewEndRead(42, false)!;
  vi.mocked(nextReview).mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce({ target: { deckId: 43 } } as never);
  const pending = read.load();
  await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS);
  await pending;
  expect(read.get()).toMatchObject({ failed: true, reason: 'timeout' });
  expect(vi.mocked(nextReview).mock.calls[0][1].aborted).toBe(true);
  await read.load();
  expect(nextReview).toHaveBeenCalledOnce();
  await read.retry();
  expect(read.get().value?.target?.deckId).toBe(43);
  expect(vi.getTimerCount()).toBe(0);
});

it('drops a late recommendation when the screen or collection changes', async () => {
  let finish!: (value: never) => void;
  vi.mocked(nextReview).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const old = reviewEndRead(42, false)!;
  const unsubscribe = old.subscribe(() => {});
  const pending = old.load();
  unsubscribe();
  finish({ target: { deckId: 99 } } as never);
  await pending;
  expect(old.get().value).toBeUndefined();
  expect(vi.mocked(nextReview).mock.calls[0][1].aborted).toBe(true);
  expect(reviewEndRead(43, false)!.get().value).toBeUndefined();
});
