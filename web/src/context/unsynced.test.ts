import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UNSYNCED_CHECK_DELAY_MS, unsyncedReader } from './unsynced';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function setup() {
  const answers: { resolve: (v: boolean) => void; reject: (e: Error) => void; signal: AbortSignal }[] = [];
  const read = vi.fn((signal: AbortSignal) => new Promise<boolean>((resolve, reject) => {
    answers.push({ resolve, reject, signal });
  }));
  const state = { allowed: true };
  const apply = vi.fn();
  return { answers, read, state, apply, reader: unsyncedReader(read, () => state.allowed, apply) };
}
const wait = () => vi.advanceTimersByTimeAsync(UNSYNCED_CHECK_DELAY_MS);

it('reads once for a burst of changes', async () => {
  const { reader, read, answers, apply } = setup();
  reader.check(); reader.check(); reader.check();
  await wait();
  expect(read).toHaveBeenCalledTimes(1);
  answers[0].resolve(true);
  await wait();
  expect(apply.mock.calls).toEqual([[true]]);
});

it('drops an answer that a newer question or a started sync overtook', async () => {
  const { reader, answers, apply } = setup();
  reader.check(); await wait();
  reader.check(); await wait();
  answers[0].resolve(true); // read before the newer change
  answers[1].resolve(false);
  await wait();
  expect(apply.mock.calls).toEqual([[false]]);
  reader.check(); await wait();
  reader.cancel(); // a sync started
  expect(answers[2].signal.aborted).toBe(true);
  answers[2].resolve(true);
  await wait();
  expect(apply).toHaveBeenCalledTimes(1);
});

it('asks nothing while a sync runs or the mark is not on screen, and keeps the mark when a read fails', async () => {
  const { reader, read, answers, state, apply } = setup();
  state.allowed = false;
  reader.check(); await wait();
  expect(read).not.toHaveBeenCalled();
  state.allowed = true;
  reader.check(); await wait();
  answers[0].reject(new Error('busy'));
  await wait();
  expect(apply).not.toHaveBeenCalled();
});
