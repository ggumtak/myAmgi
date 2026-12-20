import type { AnkiTypes } from '../../anki/generated';
import { toNumber } from '../../anki/rpc';

// Use only a prefix, including for speculative rendering. A rejected head
// stays in Anki's queue and no card behind it becomes actionable.
export function studyPrefix<T extends AnkiTypes.scheduler.QueuedCards.QueuedCard.$Properties>(
  cards: T[], remaining: number, deckId: number,
) {
  if (remaining === Infinity) return cards;
  for (const [index, entry] of cards.entries()) {
    const card = entry.card;
    if (entry.queue === 1 || entry.queue === 2) {
      if (card?.queue === 2 || card?.queue === 3) continue;
      // Anki may offer a future learning step when its main queue is empty.
      if (card?.queue === 1 && typeof card.due === 'number' && card.due * 1000 <= Date.now()) continue;
    } else if (entry.queue === 0 && card?.queue === 0 && card.ctype === 0 && toNumber(card.id) > 0 && toNumber(card.deckId) === deckId &&
      !toNumber(card.originalDeckId) && remaining > 0) {
      remaining--;
      continue;
    }
    return cards.slice(0, index);
  }
  return cards;
}

export function prunePrepared<T>(cache: Map<number, T>, liveIds: Set<number>) {
  for (const id of cache.keys()) if (!liveIds.has(id)) cache.delete(id);
}
