import { deckTree, getCurrentDeck } from '../../anki/decks';
import { toNumber } from '../../anki/rpc';
import { optionalDeadline } from '../../jlpt/optionalRead';

// The selection is a hint for Resume. Neither the list nor its stats need
// to wait for it. The same signal owns both reads across reloads and unmounts.
export function readHomeTree(signal: AbortSignal, select: (id: number | null) => void) {
  const tree = deckTree(undefined, signal);
  void optionalDeadline(getCurrentDeck, signal).then(deck => {
    const id = toNumber(deck.id);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }, () => null).then(id => {
    if (!signal.aborted) select(id);
  });
  return tree;
}
