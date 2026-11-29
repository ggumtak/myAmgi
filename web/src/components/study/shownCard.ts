import anki, { type AnkiTypes } from '../../anki/generated';
import { toNumber } from '../../anki/rpc';

type CardProps = AnkiTypes.cards.Card.$Properties;
type QueuedCards = AnkiTypes.scheduler.QueuedCards;
type SchedulingStates = AnkiTypes.scheduler.SchedulingStates;

/**
 * Whether `fresh` (the card as the collection holds it now) is still the card the reviewer
 * put on screen (`shown`), i.e. nothing rescheduled, buried, suspended, reset or moved it in
 * the meantime (a review on another device arriving with a sync, an edit in the browser).
 *
 * `mtimeSecs` and `usn` are left out on purpose: a sync that only uploads this device's
 * reviews rewrites `usn`, and a flag set elsewhere bumps `mtimeSecs`; neither changes what
 * is being studied. FSRS memory state is left out too: the answer buttons are rebuilt from
 * fresh scheduling states whenever the card is kept.
 */
export function isSameStudyCard(
  shown: CardProps | null | undefined,
  fresh: CardProps | null | undefined
): boolean {
  if (!shown || !fresh) return false;
  const n = (v: unknown) => toNumber(v);
  return (
    n(shown.id) === n(fresh.id) &&
    n(shown.noteId) === n(fresh.noteId) &&
    n(shown.deckId) === n(fresh.deckId) &&
    n(shown.originalDeckId) === n(fresh.originalDeckId) &&
    n(shown.templateIdx) === n(fresh.templateIdx) &&
    n(shown.ctype) === n(fresh.ctype) &&
    n(shown.queue) === n(fresh.queue) &&
    n(shown.due) === n(fresh.due) &&
    n(shown.originalDue) === n(fresh.originalDue) &&
    n(shown.interval) === n(fresh.interval) &&
    n(shown.easeFactor) === n(fresh.easeFactor) &&
    n(shown.reps) === n(fresh.reps) &&
    n(shown.lapses) === n(fresh.lapses) &&
    n(shown.remainingSteps) === n(fresh.remainingSteps)
  );
}

/**
 * `queued` with its top entry (the card on screen, `cardId`) carrying the freshly read card
 * and scheduling states; everything else (counts, the cards behind it) is left as it was.
 * Returns `queued` itself when its top entry is another card.
 */
export function withFreshTopCard(
  queued: QueuedCards,
  cardId: number,
  card: CardProps,
  states: SchedulingStates | null | undefined
): QueuedCards {
  const cards = queued.cards ?? [];
  const top = cards[0];
  if (!top || toNumber(top.card?.id) !== cardId) return queued;
  // Decoded messages keep default values on their prototype: rebuild through the message
  // types instead of spreading into plain objects, which would drop them (e.g. queue 0).
  const nextTop = anki.scheduler.QueuedCards.QueuedCard.create({
    ...top,
    card,
    states: states ?? top.states,
  });
  return anki.scheduler.QueuedCards.create({ ...queued, cards: [nextTop, ...cards.slice(1)] });
}
