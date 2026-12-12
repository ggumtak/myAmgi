import { expect, it } from 'vitest';
import { extraCards } from './customStudy';

it('subtracts cards already playable and includes collapsed child decks', () => {
  const avail = extraCards({ availableNewInChildren: 28, availableReviewInChildren: 6 },
    { newCount: 17, reviewCount: 6 });
  expect(avail).toEqual({ newLimitDelta: 11, reviewLimitDelta: 0 });
});
it('never advertises a limit increase for a completed or empty deck', () => {
  expect(extraCards({}, { newCount: 0, reviewCount: 0 })).toEqual({
    newLimitDelta: 0, reviewLimitDelta: 0,
  });
});
