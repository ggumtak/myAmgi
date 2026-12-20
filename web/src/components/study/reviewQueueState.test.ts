import { expect, it, vi } from 'vitest';
import { prunePrepared, ReviewBatch, studyPrefix } from './reviewQueueState';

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

const red = (due: number, deckId = 3, originalDeckId = 0) =>
  ({ queue: 1, card: { id: 8, queue: 1, deckId, originalDeckId, due } });

it('stops at a new head without waiting or retrying even if the learning time is missing', () => {
  vi.useFakeTimers({ now: 60000 });
  try {
    const fresh = { queue: 0, card: { queue: 0, ctype: 0, id: 1, deckId: 3 } };
    const unknown = { queue: 1, card: { queue: 1, id: 8, deckId: 3 } };
    for (const cards of [[fresh, red(88)], [fresh, unknown], [fresh], [unknown]]) {
      expect(studyPrefix(cards, 0, 3)).toEqual([]);
    }
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('ends after the last green even when a red is already due, including on redo', () => {
  const batch = new ReviewBatch();
  const green = { queue: 2, card: { queue: 2, id: 1, deckId: 3 } };
  const load = (greens: number) => studyPrefix([red(1), green], 0, 3, null, batch.learningThrough(greens));
  expect(load(1)).toEqual([red(1), green]);
  expect(load(0)).toEqual([]);
  expect(load(1)).toEqual([red(1), green]);
  expect(load(0)).toEqual([]);
});

it('does not extend a red-only review when Again becomes due during that batch', () => {
  vi.useFakeTimers({ now: 60000 });
  try {
    const batch = new ReviewBatch();
    const load = (due: number) => studyPrefix([red(due)], 0, 3, null, batch.learningThrough(0));
    expect(load(60)).toEqual([red(60)]);
    expect(load(120)).toEqual([]);
    vi.advanceTimersByTime(60000);
    expect(load(120)).toEqual([]);
    expect(studyPrefix([red(120)], 0, 3, null, new ReviewBatch().learningThrough(0))).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

it('only preloads due local learning before the final planned new card', () => {
  const now = Math.floor(Date.now() / 1000);
  const cutoff = (now + 3600) * 1000;
  const fresh = { queue: 0, card: { queue: 0, ctype: 0, id: 1, deckId: 3 } };
  const cards = [red(now), fresh, red(now)];
  expect(studyPrefix(cards, 1, 3, cutoff)).toEqual(cards.slice(0, 2));
  expect(studyPrefix(cards, 0, 3, cutoff)).toEqual([]);
  expect(studyPrefix(cards, 1, 3, now * 1000)).toEqual([]);
  for (const head of [red(now + 60), red(now, 4), red(now, 3, 5)]) {
    expect(studyPrefix([head, fresh], 1, 3, cutoff)).toEqual([]);
  }
  expect(studyPrefix([red(now + 60)], Infinity, 3)).toHaveLength(1);
});
