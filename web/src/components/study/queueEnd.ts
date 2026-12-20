import * as anki from '../../anki';
import { optionalDeadline } from '../../jlpt/optionalRead';
import { STREAK_FETCH_DAYS } from '../stats/statsLogic';

/**
 * Reads for an empty queue. A JLPT review-only session ends on ReviewEnd, which only needs
 * congratsInfo for the learning wait, so it skips the deck and whole-collection graphs and the
 * deck tree. The daily streak is kept current per answer (`addDailyReview`).
 */
export async function queueEndReads(reviewsOnly: boolean, deckName?: string, signal?: AbortSignal) {
  if (reviewsOnly) {
    const cg = await optionalDeadline(anki.congratsInfo, signal ?? new AbortController().signal).catch(() => null);
    return { cg };
  }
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
