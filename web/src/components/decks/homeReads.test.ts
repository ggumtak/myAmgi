import { afterEach, expect, it, vi } from 'vitest';
import { deckTree, getCurrentDeck } from '../../anki/decks';
import { OPTIONAL_DEADLINE_MS } from '../../jlpt/optionalRead';
import { readHomeTree } from './homeReads';

vi.mock('../../anki/decks', () => ({ deckTree: vi.fn(), getCurrentDeck: vi.fn() }));

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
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
