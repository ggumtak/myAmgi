import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pendingReads, scheduleRead } from '../anki/readScheduler';
import { courseQuery, loadSnapshot } from './data';
import type { DeckTreeNode } from '../anki/decks';
import { OPTIONAL_DEADLINE_MS } from './optionalRead';

type Read = { sql: string; signal: AbortSignal; finish: (rows: unknown[]) => void; fail: (error: Error) => void };
const reads = vi.hoisted(() => [] as Read[]);
vi.mock('../anki/noteFields', () => ({ rows: (sql: string, _args: unknown, signal: AbortSignal) =>
  new Promise((finish, fail) => {
    reads.push({ sql, signal, finish, fail });
    signal.addEventListener('abort', () => fail(signal.reason), { once: true });
  }) }));

beforeEach(() => { reads.length = 0; });
afterEach(() => { expect(pendingReads()).toBe(0); vi.useRealTimers(); });
const settle = () => new Promise(resolve => setTimeout(resolve));
const leave = () => new DOMException('left', 'AbortError');

it('promotes the queued course once even if both screens are still subscribed', async () => {
  let release!: () => void;
  const busy = scheduleRead({ key: 'busy', generation: 0, priority: 'background', signal: new AbortController().signal,
    read: () => new Promise<void>(resolve => { release = resolve; }) });
  const home = courseQuery('both')('select 1', []);
  await settle();
  const today = courseQuery('both', 'study')('select 1', []);
  await settle();
  expect(reads).toHaveLength(1);
  release();
  await busy;
  await settle();
  expect(reads).toHaveLength(1);
  reads[0].finish([]);
  await Promise.all([home, today]);
});

it.each([0, 1000])('takes over the running plan and promotes identical queued queries after %i ms', async delay => {
  vi.useFakeTimers().setSystemTime(10000);
  const tree = { deckId: 1, newCount: 1, reviewCount: 1, children: [] } as unknown as DeckTreeNode;
  const home = new AbortController();
  const scope = 'live/' + delay;
  const read = (priority: 'background' | 'study', signal?: AbortSignal) => loadSnapshot(tree, signal,
    { level: 'N2', examDate: '2027-07-04' }, { today: 1, start: 1, cutoff: 100000 }, scope, false, scope, priority);
  const before = read('background', home.signal).catch(() => undefined);
  await vi.advanceTimersByTimeAsync(delay);
  expect(reads).toHaveLength(1);
  const after = read('study');
  // A different second changes only the bucket arguments.
  expect(pendingReads()).toBe(delay ? 4 : 3);
  home.abort(leave());
  await vi.advanceTimersByTimeAsync(0);
  expect(reads).toHaveLength(3);
  expect(reads.every(read => !read.signal.aborted)).toBe(true);
  for (const read of reads) read.finish([]);
  await Promise.all([before, after]);
});

it('hands the running and the finished read to the next page', async () => {
  const home = new AbortController();
  const first = courseQuery('a0')('select 1', [1], home.signal);
  await settle();
  home.abort(leave());
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  expect(reads[0].signal.aborted).toBe(false);
  const page = courseQuery('a0', 'study')('select 1', [1]);
  reads[0].finish([[7]]);
  expect(await page).toEqual([[7]]);
  expect(await courseQuery('a0')('select 1', [1])).toEqual([[7]]);
  expect(reads).toHaveLength(1);
});

it('reads again for another collection state, statement or argument', async () => {
  const ask = async (id: string, sql: string, arg: number, row: number) => {
    const result = courseQuery(id)(sql, [arg]);
    await settle();
    reads.at(-1)!.finish([[row]]);
    return result;
  };
  expect(await ask('a1', 'select 1', 1, 1)).toEqual([[1]]);
  expect(await ask('b1', 'select 1', 1, 2)).toEqual([[2]]);
  expect(await ask('b1', 'select 2', 1, 3)).toEqual([[3]]);
  expect(await ask('b1', 'select 2', 2, 4)).toEqual([[4]]);
  expect(reads).toHaveLength(4);
});

it('reads once more itself when the read it joined fails, and never keeps a failure', async () => {
  const first = courseQuery('a2')('select 1', []);
  await settle();
  const second = courseQuery('a2')('select 1', []);
  reads[0].fail(new Error('busy'));
  await expect(first).rejects.toThrow('busy');
  await settle();
  expect(reads).toHaveLength(2);
  reads[1].fail(new Error('still busy'));
  await expect(second).rejects.toThrow('still busy');
  const third = courseQuery('a2')('select 1', []);
  await settle();
  reads[2].finish([[1]]);
  expect(await third).toEqual([[1]]);
});

it('drops a read nobody waits for before it starts, and never waits behind one for the start', async () => {
  let release!: () => void;
  const busy = scheduleRead({ key: 'busy', generation: 0, priority: 'background', signal: new AbortController().signal,
    read: () => new Promise<void>(resolve => { release = resolve; }) });
  const home = new AbortController();
  const queued = courseQuery('a3')('select 1', [], home.signal);
  await settle();
  expect(reads).toHaveLength(0);
  const start = courseQuery('a3', 'study')('select 1', []);
  await settle();
  expect(reads).toHaveLength(1);
  home.abort(leave());
  await expect(queued).rejects.toMatchObject({ name: 'AbortError' });
  release();
  await busy;
  reads[0].finish([[1]]);
  expect(await start).toEqual([[1]]);
  await settle();
  expect(reads).toHaveLength(1);
});

it('gives up on time and lets a retry take over the slow read', async () => {
  vi.useFakeTimers();
  const slow = courseQuery('a4')('select 1', []);
  const failed = expect(slow).rejects.toMatchObject({ name: 'DeadlineError' });
  await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS);
  await failed;
  const retry = courseQuery('a4')('select 1', []);
  reads[0].finish([[5]]);
  expect(await retry).toEqual([[5]]);
  expect(reads).toHaveLength(1);
});
