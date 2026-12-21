import { afterEach, expect, it, vi } from 'vitest';
import { frameHandshake } from './frameHandshake';

afterEach(() => { vi.useRealTimers(); });

it('offers only manual redisplay when ready is missing and cancels on leave', () => {
  vi.useFakeTimers();
  const notify = vi.fn(), redisplay = vi.fn();
  const frame = frameHandshake(notify);
  frame.wait();
  vi.advanceTimersByTime(7999);
  frame.retry(null, redisplay);
  expect(redisplay).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(notify).toHaveBeenCalledExactlyOnceWith(true);
  frame.retry(null, redisplay);
  expect(redisplay).toHaveBeenCalledOnce();
  frame.wait('question');
  frame.clear();
  expect(vi.getTimerCount()).toBe(0);
});

it('matches both render generation and side, protects input and retires late errors', () => {
  vi.useFakeTimers();
  const notify = vi.fn(), redisplay = vi.fn();
  const frame = frameHandshake(notify);
  const old = frame.wait('question');
  const next = frame.wait('question');
  expect(frame.rendered(old, 'question')).toBe(false);
  expect(frame.rendered(next, 'answer')).toBe(false);
  vi.advanceTimersByTime(8000);
  expect(notify).toHaveBeenLastCalledWith(true);
  frame.retry({ querySelector: () => null, querySelectorAll: () => [{ value: '1' }] } as unknown as Document, redisplay);
  expect(notify).toHaveBeenLastCalledWith(false);
  const back = frame.wait('answer');
  expect(notify).toHaveBeenLastCalledWith(false);
  expect(frame.rendered(next, 'question')).toBe(false);
  vi.advanceTimersByTime(8000);
  expect(frame.rendered(back, 'answer')).toBe(true);
  expect(frame.rendered(back, 'answer')).toBe(false);
  frame.retry(null, redisplay);
  expect(redisplay).not.toHaveBeenCalled();
});
