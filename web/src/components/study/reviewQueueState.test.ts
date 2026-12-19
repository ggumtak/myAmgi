import { expect, it } from 'vitest';
import { learningWait, prunePrepared } from './reviewQueueState';

it('waits only for pending learning at a new card and retries missing timings', () => {
  expect(learningWait(1, 28)).toBe(28);
  expect(learningWait(1, 0)).toBe(60);
  expect(learningWait(0, 28)).toBe(0);
});

it('keeps only prepared cards in the new queue', () => {
  const cache = new Map([[2, 'old'], [3, 'live']]);
  prunePrepared(cache, new Set([3, 4]));
  expect([...cache]).toEqual([[3, 'live']]);
});
