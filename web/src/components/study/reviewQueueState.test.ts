import { expect, it } from 'vitest';
import { prunePrepared, studyPrefix } from './reviewQueueState';

it('serves due learning but never prepares or skips a new head beyond the cap', () => {
  const fresh = { queue: 0, card: { queue: 0, ctype: 0, id: 1, deckId: 3 } };
  const learning = { queue: 1, card: { queue: 3, id: 2, deckId: 3 } };
  const cards = [learning, fresh, fresh, learning];
  expect(studyPrefix(cards, 0, 3)).toEqual([learning]);
  const red = { queue: 1, card: { queue: 1, id: 3, deckId: 3, due: 1 } };
  expect(studyPrefix([red, fresh], 0, 3)).toEqual([red]);
  expect(studyPrefix([{ ...red, card: { ...red.card, due: Date.now() / 1000 + 600 } }], 0, 3)).toEqual([]);
  expect(studyPrefix(cards, 1, 3)).toEqual([learning, fresh]);
  expect(studyPrefix([fresh, learning], 0, 3)).toEqual([]);
  expect(studyPrefix([fresh], 1, 4)).toEqual([]);
  expect(studyPrefix([fresh], NaN, 3)).toEqual([]);
  expect(studyPrefix(cards, Infinity, 3)).toBe(cards);
});

it('keeps only prepared cards in the new queue', () => {
  const cache = new Map([[2, 'old'], [3, 'live']]);
  prunePrepared(cache, new Set([3, 4]));
  expect([...cache]).toEqual([[3, 'live']]);
});
