import { deckTree, type DeckTreeNode } from '../anki/decks';
import { toNumber } from '../anki/rpc';
import { courses, readBuckets } from './counts';
import { readOrder, reviewRows, timing } from './reviewQueue';
import { coreKinds, reviewPlan, type DeckTarget, type Today } from './plan';
import { readGoal, type Level } from './settings';

function findDeck(root: DeckTreeNode, id: number): DeckTreeNode | undefined {
  if (toNumber(root.deckId) === id) return root;
  for (const child of root.children) {
    const match = findDeck(child as DeckTreeNode, id);
    if (match) return match;
  }
}

// DeckTreeNode.newCount includes children, while newUncapped is local to each deck.
function availableNew(deck: DeckTreeNode): number {
  return deck.children.reduce((sum, child) => sum + availableNew(child as DeckTreeNode), deck.newUncapped);
}

export function deckTarget(tree: DeckTreeNode, deckId: number, label: string): DeckTarget {
  const deck = findDeck(tree, deckId);
  return { deckId, label, newCount: deck?.newCount ?? 0, uncapped: deck ? availableNew(deck) : 0 };
}

export async function readReviews(level: Level, root: DeckTreeNode, clock: Awaited<ReturnType<typeof timing>>,
  signal?: AbortSignal, stopped?: number) {
  const [buckets, order] = await Promise.all([readBuckets(clock, signal), readOrder(signal).catch(() => () => undefined)]);
  signal?.throwIfAborted();
  return reviewRows(root, buckets, level, order, stopped);
}

export function reviewBoundary(rows: Today['reviews'], deck: number) {
  if (Object.values(rows).some(row => row.failed)) throw Error('Missing deck order');
  const required = [...coreKinds.map(kind => rows[kind]), rows.grammar];
  const blocked = required.some(row => row?.steps?.some(s => s.deckId === deck && s.blocked));
  const later = required.reduce((n, row) => n + (row?.later ?? 0), 0);
  const readyAt = Math.min(...required.map(row => row?.readyAt ?? Infinity));
  return { ...reviewPlan(rows), blocked, later, readyAt };
}

export async function nextReview(deck: number, signal: AbortSignal, headStillNew = false) {
  const [goal, root, clock] = await Promise.all([readGoal(signal), deckTree(undefined, signal), timing(signal)]);
  const rows = await readReviews(goal.level, root, clock, signal, headStillNew ? deck : undefined);
  return reviewBoundary(rows, deck);
}

export async function loadSnapshot(tree?: DeckTreeNode, signal?: AbortSignal, knownGoal?: Awaited<ReturnType<typeof readGoal>>) {
  const [goal, root, clock] = await Promise.all([knownGoal ?? readGoal(signal), tree ?? deckTree(undefined, signal), timing(signal)]);
  signal?.throwIfAborted();
  const [base, reviews] = await Promise.all([
    courses(goal.level, clock, root, deckTarget, signal, goal.savedAt),
    readReviews(goal.level, root, clock, signal).catch(() => undefined),
  ]);
  signal?.throwIfAborted();
  return { goal, ...base, reviews, root, clock };
}
