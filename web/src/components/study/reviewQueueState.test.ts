import { expect, it } from 'vitest';
import { prunePrepared } from './reviewQueueState';

it('keeps only prepared cards in the new queue', () => {
  const cache = new Map([[2, 'old'], [3, 'live']]);
  prunePrepared(cache, new Set([3, 4]));
  expect([...cache]).toEqual([[3, 'live']]);
});
