import type { AnkiTypes } from '../../anki/generated';
import { toNumber } from '../../anki/rpc';

type Entry = AnkiTypes.scheduler.QueuedCards.QueuedCard.$Properties;

// A review opened for already-due learning alone has a fixed start time.
// Once we have seen greens, the last green ends this batch, even if another
// learning step has become due. A new tap on "next review" starts a new batch.
export class ReviewBatch {
  private readonly startedAt = Date.now();
  private hadReviews = false;

  learningThrough(reviewCount: number) {
    if (reviewCount > 0) {
      this.hadReviews = true;
      return Infinity;
    }
    return this.hadReviews ? -Infinity : this.startedAt;
  }
}

// Use only a prefix, including for speculative rendering. A rejected head
// stays in Anki's queue and no card behind it becomes actionable.
export function studyPrefix<T extends Entry>(
  cards: T[], remaining: number, deckId: number, newCutoff: number | null = null, learningThrough = Infinity,
) {
  if (remaining === Infinity) return cards;
  const now = Date.now();
  if (newCutoff !== null && (remaining <= 0 || now >= newCutoff)) return [];
  const dueThrough = Math.min(now, learningThrough);
  for (const [index, entry] of cards.entries()) {
    const card = entry.card;
    if (entry.queue === 1 || entry.queue === 2) {
      if (card?.queue === 2 || card?.queue === 3) continue;
      // Anki can offer an intraday step early, even in the normal queue.
      if (card?.queue === 1 && typeof card.due === 'number' && card.due * 1000 <= dueThrough &&
          (newCutoff === null || (entry.queue === 1 && toNumber(card.deckId) === deckId && !toNumber(card.originalDeckId)))) continue;
    } else if (entry.queue === 0 && card?.queue === 0 && card.ctype === 0 && toNumber(card.id) > 0 && toNumber(card.deckId) === deckId &&
      !toNumber(card.originalDeckId) && remaining > 0) {
      remaining--;
      if (newCutoff !== null && remaining === 0) return cards.slice(0, index + 1);
      continue;
    }
    return cards.slice(0, index);
  }
  return cards;
}

export function prunePrepared<T>(cache: Map<number, T>, liveIds: Set<number>) {
  for (const id of cache.keys()) if (!liveIds.has(id)) cache.delete(id);
}
