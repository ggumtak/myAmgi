import type { DeckTreeNode } from '../anki/decks';
import type { DeckTarget } from './plan';

export function findDeck(root: DeckTreeNode, id: number): DeckTreeNode | undefined {
  if (String(root.deckId) === String(id)) return root;
  for (const child of root.children) {
    const match = findDeck(child as DeckTreeNode, id);
    if (match) return match;
  }
}

// DeckTreeNode.newCount includes children, while newUncapped is local to each deck.
function availableNew(deck: DeckTreeNode): number {
  return deck.children.reduce((sum, child) => sum + availableNew(child as DeckTreeNode), deck.newUncapped);
}

/** The deck and its subdecks, whose due reviews the engine all serves before a new card of this deck. */
export function subtree(deck: DeckTreeNode) {
  const ids: number[] = [];
  let intraday = 0;
  const visit = (node: DeckTreeNode) => {
    ids.push(Number(node.deckId));
    intraday += node.intradayLearning ?? 0;
    for (const child of node.children) visit(child as DeckTreeNode);
  };
  visit(deck);
  return { ids, due: (deck.reviewCount ?? 0) + Math.max(0, (deck.learnCount ?? 0) - intraday) };
}

export function deckTarget(tree: DeckTreeNode, deckId: number, label: string): DeckTarget | undefined {
  if (!Number.isSafeInteger(deckId)) return;
  const deck = findDeck(tree, deckId);
  return { deckId, label, newCount: deck?.newCount ?? 0, uncapped: deck ? availableNew(deck) : 0,
    leaf: deck?.filtered === false && deck.children.length === 0 };
}
