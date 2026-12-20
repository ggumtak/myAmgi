import type { AnkiTypes } from '../../anki/generated';
import { rows } from '../../anki/noteFields';
import { toNumber } from '../../anki/rpc';

type Entry = AnkiTypes.scheduler.QueuedCards.QueuedCard.$Properties;
export type RedWait = { count: number; dueAt: number; cutoff: number };

// In new-card study Anki decides which steps are close enough to serve early.
function isDeckRed({ queue, card }: Entry, deckId: number, cutoff: number) {
  return queue === 1 && card?.queue === 1 &&
    toNumber(card.deckId) === deckId && !toNumber(card.originalDeckId) &&
    typeof card.due === 'number' && card.due * 1000 < cutoff;
}

// A learning-only response can include future steps and exceed the fetch limit.
export function deckReds<T extends Entry>(cards: T[], deckId: number, cutoff: number) {
  return cards.filter(entry => isDeckRed(entry, deckId, cutoff));
}

// Only at a would-be end. An empty engine window does not mean a finished deck.
export async function redBoundary(deckId: number, cutoff: number): Promise<RedWait | null> {
  if (Date.now() >= cutoff) return null;
  const [[count, due]] = await rows<[number, number | null]>(
    'select count(*), min(due) from cards where did=? and odid=0 and queue=1 and due<?',
    [deckId, cutoff / 1000]);
  return count && due !== null && Date.now() < cutoff ? { count, dueAt: due * 1000, cutoff } : null;
}

// Use only a prefix, including for speculative rendering. A rejected head
// stays in Anki's queue and no card behind it becomes actionable.
export function studyPrefix<T extends Entry>(
  cards: T[], remaining: number, deckId: number, newCutoff: number | null = null,
) {
  if (remaining === Infinity) return cards;
  for (const [index, entry] of cards.entries()) {
    const card = entry.card;
    if (entry.queue === 1 || entry.queue === 2) {
      if (card?.queue === 2 || card?.queue === 3) continue;
      if (newCutoff !== null) {
        if (isDeckRed(entry, deckId, newCutoff)) continue;
      } else if (card?.queue === 1 && typeof card.due === 'number' && card.due * 1000 <= Date.now()) continue;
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
