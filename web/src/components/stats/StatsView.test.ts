import { afterEach, expect, it, vi } from 'vitest';
import * as anki from '../../anki';
import { READ_TIMEOUT_MS, ReadTimeoutError } from '../../anki/readDeadline';
import { readStats } from './StatsView';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('bounds the whole statistics read including graph body and permits a fresh local retry', async () => {
  vi.useFakeTimers();
  const decks = vi.spyOn(anki, 'getDeckNames').mockResolvedValue([])
    .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve([]), 1000)));
  const graphs = vi.spyOn(anki, 'graphs').mockResolvedValue({} as anki.GraphsResponse)
    .mockImplementationOnce(() => new Promise(() => {}));
  const parent = new AbortController();
  const load = () => readStats({ kind: 'all' }, parent.signal);
  const timed = expect(load()).rejects.toBeInstanceOf(ReadTimeoutError);
  await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
  await timed;
  expect(graphs).toHaveBeenCalledOnce();
  expect(graphs.mock.calls[0][2]?.aborted).toBe(true);
  expect(decks.mock.calls[0][2]).toBe(graphs.mock.calls[0][2]);
  expect(await load()).toEqual({ decks: [], name: null, graphs: {} });
  expect(graphs).toHaveBeenCalledTimes(2);
});

it('does not dispatch graphs after a cancelled scope resolves late', async () => {
  let finish!: () => void;
  vi.spyOn(anki, 'getDeckNames').mockImplementation(() => new Promise(resolve => { finish = () => resolve([]); }));
  const graphs = vi.spyOn(anki, 'graphs');
  const caller = new AbortController();
  const result = readStats({ kind: 'all' }, caller.signal);
  caller.abort();
  finish();
  await expect(result).rejects.toBe(caller.signal.reason);
  expect(graphs).not.toHaveBeenCalled();
});
