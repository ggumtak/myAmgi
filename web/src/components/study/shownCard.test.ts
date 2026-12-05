import Long from 'long';
import { describe, expect, it } from 'vitest';
import anki from '../../anki/generated';
import { isSelectDeckUndoStatus } from '../../anki/decks';
import { isSameStudyCard, withFreshTopCard, withRestoredTopCard } from './shownCard';

const card = (over: Record<string, unknown> = {}) =>
  anki.cards.Card.create({
    id: Long.fromNumber(1700000000001),
    noteId: Long.fromNumber(1700000000000),
    deckId: Long.fromNumber(10),
    templateIdx: 0,
    mtimeSecs: Long.fromNumber(1795990000),
    usn: -1,
    ctype: 2,
    queue: 2,
    due: 4200,
    interval: 12,
    easeFactor: 2500,
    reps: 5,
    lapses: 1,
    remainingSteps: 0,
    originalDue: 0,
    originalDeckId: Long.fromNumber(0),
    flags: 0,
    ...over,
  });

describe('isSameStudyCard', () => {
  it('keeps the card when a sync only uploaded it (usn) or a flag changed elsewhere', () => {
    expect(isSameStudyCard(card(), card({ usn: 318 }))).toBe(true);
    expect(isSameStudyCard(card(), card({ flags: 3, mtimeSecs: Long.fromNumber(1795999999) }))).toBe(true);
    // The same id decoded once as Long and once as a number.
    expect(isSameStudyCard(card(), card({ id: 1700000000001, deckId: 10 }))).toBe(true);
  });

  it('gives the card up when it was reviewed, buried, suspended, reset or moved elsewhere', () => {
    expect(isSameStudyCard(card(), card({ reps: 6, due: 4230, interval: 30 }))).toBe(false);
    expect(isSameStudyCard(card(), card({ queue: -2 }))).toBe(false); // buried
    expect(isSameStudyCard(card(), card({ queue: -1 }))).toBe(false); // suspended
    expect(isSameStudyCard(card(), card({ ctype: 0, queue: 0, due: 17, interval: 0 }))).toBe(false);
    expect(isSameStudyCard(card(), card({ deckId: Long.fromNumber(11) }))).toBe(false);
    expect(isSameStudyCard(card(), card({ ctype: 3, queue: 1, remainingSteps: 1, lapses: 2 }))).toBe(false);
    expect(isSameStudyCard(card(), card({ id: Long.fromNumber(1700000000002) }))).toBe(false);
  });

  it('never matches a missing card', () => {
    expect(isSameStudyCard(null, card())).toBe(false);
    expect(isSameStudyCard(card(), undefined)).toBe(false);
  });
});

describe('withFreshTopCard', () => {
  const states = (days: number) =>
    anki.scheduler.SchedulingStates.create({
      current: { normal: { review: { scheduledDays: days } } },
    });
  // Round-trip through the wire format, as the app receives it: default values (queue 0 =
  // new, counts of 0) are then not own properties of the decoded messages.
  const queued = () =>
    anki.scheduler.QueuedCards.decode(
      anki.scheduler.QueuedCards.encode(
        anki.scheduler.QueuedCards.create({
          cards: [
            { card: card({ ctype: 0, queue: 0 }), queue: 0, states: states(1) },
            { card: card({ id: Long.fromNumber(7) }), queue: 2, states: states(2) },
          ],
          newCount: 3,
          learningCount: 0,
          reviewCount: 9,
        })
      ).finish()
    );

  it('replaces only the card and states of the top entry', () => {
    const before = queued();
    const fresh = card({ ctype: 0, queue: 0, usn: 500 });
    const after = withFreshTopCard(before, 1700000000001, fresh, states(5));
    expect(after).not.toBe(before);
    expect(after.cards[0].card?.usn).toBe(500);
    expect(after.cards[0].states?.current?.normal?.review?.scheduledDays).toBe(5);
    expect(after.cards[0].queue).toBe(0);
    expect(after.cards[1]).toBe(before.cards[1]);
    expect([after.newCount, after.learningCount, after.reviewCount]).toEqual([3, 0, 9]);
    // Still a valid message for the answer RPC.
    expect(() => anki.scheduler.QueuedCards.encode(after).finish()).not.toThrow();
  });

  it('keeps the old states when fresh ones could not be read', () => {
    const before = queued();
    const after = withFreshTopCard(before, 1700000000001, card({ ctype: 0, queue: 0 }), null);
    expect(after.cards[0].states?.current?.normal?.review?.scheduledDays).toBe(1);
  });

  it('leaves the queue alone when another card is on top', () => {
    const before = queued();
    expect(withFreshTopCard(before, 7, card({ id: Long.fromNumber(7) }), states(5))).toBe(before);
    const empty = anki.scheduler.QueuedCards.create({ cards: [] });
    expect(withFreshTopCard(empty, 7, card(), null)).toBe(empty);
  });
});

describe('withRestoredTopCard', () => {
  const states = (days: number) =>
    anki.scheduler.SchedulingStates.create({
      current: { normal: { review: { scheduledDays: days } } },
    });

  it('prepends the restored card, deduplicates it from the tail, and maps queue types', () => {
    const base = anki.scheduler.QueuedCards.create({
      cards: [
        { card: card({ id: Long.fromNumber(20), queue: 2 }), queue: 2, states: states(3) },
        { card: card({ id: Long.fromNumber(10), queue: 3 }), queue: 1, states: states(1) },
      ],
      newCount: 1,
      learningCount: 2,
      reviewCount: 4,
    });
    const restored = withRestoredTopCard(
      base,
      card({ id: Long.fromNumber(10), queue: 3 }),
      states(9)
    );
    expect(restored.cards).toHaveLength(2);
    expect(restored.cards[0].card?.id?.toString()).toBe('10');
    expect(restored.cards[0].queue).toBe(anki.scheduler.QueuedCards.Queue.LEARNING);
    expect(restored.cards[0].states?.current?.normal?.review?.scheduledDays).toBe(9);
    expect(restored.cards[1].card?.id?.toString()).toBe('20');
    expect([restored.newCount, restored.learningCount, restored.reviewCount]).toEqual([1, 2, 4]);
    expect(() => anki.scheduler.QueuedCards.encode(restored).finish()).not.toThrow();
  });

  it('maps new (0) and review (2) card queues accurately', () => {
    const empty = anki.scheduler.QueuedCards.create({ cards: [], newCount: 1 });
    const asNew = withRestoredTopCard(empty, card({ id: Long.fromNumber(1), queue: 0 }), states(1));
    expect(asNew.cards[0].queue).toBe(anki.scheduler.QueuedCards.Queue.NEW);
    const asRev = withRestoredTopCard(empty, card({ id: Long.fromNumber(2), queue: 2 }), states(2));
    expect(asRev.cards[0].queue).toBe(anki.scheduler.QueuedCards.Queue.REVIEW);
  });
});

describe('isSelectDeckUndoStatus', () => {
  it('detects Select Deck entries in Korean and English while allowing real study actions', () => {
    expect(isSelectDeckUndoStatus({ undo: '덱 선택', lastStep: 4 })).toBe(true);
    expect(isSelectDeckUndoStatus({ undo: 'Select Deck', lastStep: 4 })).toBe(true);
    expect(isSelectDeckUndoStatus({ undo: '카드 학습', lastStep: 5 })).toBe(false);
    expect(isSelectDeckUndoStatus({ undo: '플래그 설정', lastStep: 6 })).toBe(false);
    expect(isSelectDeckUndoStatus({ undo: '', lastStep: 0 })).toBe(false);
    expect(isSelectDeckUndoStatus(null)).toBe(false);
  });
});
