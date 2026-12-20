import { afterEach, expect, it, vi } from 'vitest';
import { cancelGeneration, pendingReads, scheduleRead, type Priority } from './readScheduler';
import { DeadlineError, OPTIONAL_DEADLINE_MS } from '../jlpt/optionalRead';

afterEach(() => {
  expect(pendingReads()).toBe(0);
  vi.useRealTimers();
});

function hold() {
  let release!: (n: number) => void;
  const promise = new Promise<number>(resolve => { release = resolve; });
  return { release, promise };
}

function submit(key: string, read: (s: AbortSignal) => Promise<number>, priority: Priority = 'background',
  generation = 1, signal = new AbortController().signal) {
  return scheduleRead({ key, priority, signal, read, generation });
}

it('prioritizes study and permits one background read', async () => {
  const log: string[] = [];
  const gate = hold();
  const start = (key: string, priority: Priority = 'background') => submit(key, async () => {
    log.push(key);
    if (key === 'first') return gate.promise;
    if (key === 'bad') throw Error('failed');
    return 2;
  }, priority);
  const first = start('first');
  await Promise.resolve();
  const rest = [start('bad').catch(e => e.message), start('last')];
  await Promise.all([start('v', 'visible'), start('s', 'study'), start('s2', 'study')]);
  expect(log).toEqual(['first', 's', 's2', 'v']);
  gate.release(1);
  expect(await Promise.all([first, ...rest])).toEqual([1, 'failed', 2]);
  expect(log.slice(-2)).toEqual(['bad', 'last']);
});

it('dedupes and cancels subscribers independently', async () => {
  const gate = hold();
  const first = submit('busy', () => gate.promise);
  const shared = hold();
  const read = vi.fn((_s: AbortSignal) => shared.promise);
  const owner = new AbortController();
  const one = submit('tree/1/a/4', read, 'background', 1, owner.signal);
  const two = submit('tree/1/a/4', read, 'visible', 2);
  const other = submit('tree/1/a/5', read, 'visible', 3);
  await Promise.resolve();
  owner.abort();
  await expect(one).rejects.toMatchObject({ name: 'AbortError' });
  expect(read.mock.calls[0][0].aborted).toBe(false);
  cancelGeneration(3);
  await expect(other).rejects.toMatchObject({ name: 'AbortError' });
  expect(read.mock.calls[1][0].aborted).toBe(true);
  shared.release(7);
  expect(await two).toBe(7);
  expect(read).toHaveBeenCalledTimes(2);
  gate.release(0);
  await first;
});

it('expires queued work and discards late results', async () => {
  vi.useFakeTimers();
  const gate = hold();
  const first = scheduleRead({ key: 'busy', read: () => gate.promise, priority: 'background',
    generation: 2, signal: new AbortController().signal, optional: false });
  const read = vi.fn(async () => 3);
  const queued = expect(submit('queued', read)).rejects.toBeInstanceOf(DeadlineError);
  await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS);
  await queued;
  expect(read).not.toHaveBeenCalled();
  const last = submit('last', read, 'background', 2);
  cancelGeneration(2);
  expect(pendingReads()).toBe(0);
  gate.release(42);
  for (const p of [first, last]) await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  expect(read).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
