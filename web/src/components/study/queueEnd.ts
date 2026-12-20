import * as anki from '../../anki';
import { STREAK_FETCH_DAYS } from '../stats/statsLogic';

/**
 * ReviewEnd reads the actual learning deadlines across decks in its own batch.
 */
export async function queueEndReads(reviewsOnly: boolean, deckName?: string) {
  if (reviewsOnly) return { cg: null };
  const [cg, g, allDecks, tree] = await Promise.all([
    anki.congratsInfo().catch(() => null),
    anki
      .graphs(deckName ? anki.buildSearchTerm('deck', deckName) : '', 1)
      .catch(() => null),
    anki.graphs('', STREAK_FETCH_DAYS).catch(() => null),
    anki.deckTree().catch(() => null),
  ]);
  return { cg, full: { g, allDecks, tree } };
}
