import { afterEach, expect, it, vi } from 'vitest';
import * as anki from '../../anki';
import { READ_TIMEOUT_MS, ReadTimeoutError } from '../../anki/readDeadline';
import { readStats, statsDeckName } from './StatsView';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('bounds the whole statistics read including graph body and permits a fresh local retry', async () => {
  vi.useFakeTimers();
  const decks = vi.spyOn(anki, 'getDeckNames').mockResolvedValue([])
    .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve([]), 1000)));
  const graphs = vi.spyOn(anki, 'graphs').mockResolvedValue({} as anki.GraphsResponse)
    .mockImplementationOnce(() => new Promise(() => {}));
  const parent = new AbortController();
  const load = () => readStats({ kind: 'all' }, parent.signal, vi.fn());
  const timed = expect(load()).rejects.toBeInstanceOf(ReadTimeoutError);
  await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
  await timed;
  expect(graphs).toHaveBeenCalledOnce();
  expect(graphs.mock.calls[0][2]?.aborted).toBe(true);
  expect(decks.mock.calls[0][2]).toBe(graphs.mock.calls[0][2]);
  expect(await load()).toEqual({});
  expect(graphs).toHaveBeenCalledTimes(2);
});

it('offers a smaller scope before the whole-collection graph times out', async () => {
  vi.useFakeTimers();
  const onDecks = vi.fn();
  const choices = [{ name: 'test' }];
  vi.spyOn(anki, 'getDeckNames').mockResolvedValue(choices);
  const graphs = vi.spyOn(anki, 'graphs').mockResolvedValue({} as anki.GraphsResponse)
    .mockImplementationOnce(() => new Promise(() => {}));
  const { signal } = new AbortController();
  const timed = expect(readStats({ kind: 'all' }, signal, onDecks)).rejects.toBeInstanceOf(ReadTimeoutError);
  await vi.advanceTimersByTimeAsync(0);
  expect(onDecks).toHaveBeenCalledExactlyOnceWith(choices);
  expect(onDecks).toHaveBeenCalledBefore(graphs);
  await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
  await timed;
  const name = onDecks.mock.calls[0][0][0].name;
  expect(await readStats({ kind: 'name', name }, signal, onDecks)).toEqual({});
  expect(graphs.mock.calls[1][0]).toBe(anki.buildSearchTerm('deck', name));
});

it.each([
  { kind: 'name', name: 'B' },
  { kind: 'id', id: 2 },
] as const)('selects the linked deck by $kind before graphs and retries the displayed scope after 503', async scope => {
  let decks: anki.DeckNameId[] = [];
  if (scope.kind === 'name') expect(statsDeckName(scope, decks)).toBe('B');
  vi.spyOn(anki, 'getDeckNames').mockResolvedValue([{ id: 1, name: 'A' }, { id: 2, name: 'B' }]);
  const graphs = vi.spyOn(anki, 'graphs').mockImplementation(async search => {
    expect(statsDeckName(scope, decks)).toBe('B');
    expect(search).toBe(anki.buildSearchTerm('deck', 'B'));
    if (graphs.mock.calls.length === 1) throw new Error('503');
    return {} as anki.GraphsResponse;
  });
  const load = () => readStats(scope, new AbortController().signal, list => { decks = list; });
  await expect(load()).rejects.toThrow('503');
  expect(statsDeckName(scope, decks)).toBe('B');
  await expect(load()).resolves.toEqual({});
  expect(graphs).toHaveBeenCalledTimes(2);
});

it('publishes a separately resolved deck before graphs and never widens an unresolved ID to all decks', async () => {
  const scope = { kind: 'id', id: 2 } as const;
  let decks: anki.DeckNameId[] = [];
  vi.spyOn(anki, 'getDeckNames').mockResolvedValue([{ id: 1, name: 'A' }]);
  vi.spyOn(anki, 'getDeck').mockResolvedValueOnce({ name: '' } as anki.Deck)
    .mockResolvedValueOnce({ name: 'B' } as anki.Deck);
  const graphs = vi.spyOn(anki, 'graphs').mockImplementation(async search => {
    expect(statsDeckName(scope, decks)).toBe('B');
    expect(search).toBe(anki.buildSearchTerm('deck', 'B'));
    return {} as anki.GraphsResponse;
  });
  const load = () => readStats(scope, new AbortController().signal, list => { decks = list; });
  await expect(load()).rejects.toThrow('덱 정보를 불러오지 못했습니다.');
  expect(graphs).not.toHaveBeenCalled();
  await expect(load()).resolves.toEqual({});
  expect(decks.map(d => d.name)).toEqual(['A', 'B']);
});

it('does not publish decks or dispatch graphs after a cancelled scope resolves late', async () => {
  let finish!: () => void;
  vi.spyOn(anki, 'getDeckNames').mockImplementation(() => new Promise(resolve => { finish = () => resolve([]); }));
  const graphs = vi.spyOn(anki, 'graphs');
  const caller = new AbortController();
  const onDecks = vi.fn();
  const result = readStats({ kind: 'all' }, caller.signal, onDecks);
  caller.abort();
  finish();
  await expect(result).rejects.toBe(caller.signal.reason);
  expect(onDecks).not.toHaveBeenCalled();
  expect(graphs).not.toHaveBeenCalled();
});
