import { deckTree, type DeckTreeNode } from '../anki/decks';
import { toNumber } from '../anki/rpc';
import { getCard, searchCards, searchNotes } from '../anki/search';
import { graphs } from '../anki/stats';
import { sumReviewsEntry } from '../components/stats/statsLogic';
import { countRows, WINDOW, type DeckTarget, type Today } from './plan';
import { courseQuery, dueQuery, groupsFor, levelsThrough, type Course } from './scope';
import { readGoal, type Level } from './settings';
import { loadQuestions } from './questions/catalog';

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

// Resolve at most one real card per start button, including after a deck rename.
async function targetFor(tree: DeckTreeNode, cardId: number, label: string) {
  return deckTarget(tree, toNumber((await getCard(cardId)).deckId), label);
}

export async function loadToday(level: Level, tree: DeckTreeNode): Promise<Today> {
  async function newItems(course: Course) {
    const introduced = new Set(await searchNotes(courseQuery(level, course) + ' introduced:1')).size;
    for (const group of groupsFor(level, course)) {
      const cards = await searchCards(group.query + ' is:new -is:suspended -is:buried');
      if (cards.length) {
        const target = await targetFor(tree, cards[0], group.label);
        return { introduced, target, available: cards.length };
      }
    }
    return { introduced };
  }

  async function reviews() {
    const levels = levelsThrough(level);
    const cards = await Promise.all(levels.map(l => searchCards(dueQuery(l))));
    const first = cards.findIndex(ids => ids.length > 0);
    const target = first < 0 ? undefined : await targetFor(tree, cards[first][0], levels[first]);
    return { due: new Set(cards.flat()).size, target };
  }

  const [due, words, grammar] = await Promise.all([reviews(), newItems('words'), newItems('grammar')]);
  return { reviews: due, words, grammar };
}

export async function loadProgress(level: Level) {
  const groups = [...groupsFor(level, 'words'), ...groupsFor(level, 'grammar')];
  const query = `((${courseQuery(level, 'words')}) or (${courseQuery(level, 'grammar')}))`;
  const matching = async (filter: string) => new Set(await searchNotes(query + ' ' + filter));
  const [byGroup, unseen, learning, mature, suspended, introduced, history] = await Promise.all([
    Promise.all(groups.map(async group => ({ ...group, ids: await searchNotes(group.query) }))),
    matching('is:new'), matching('is:learn'), matching('is:review prop:ivl>=21'),
    matching('is:suspended'), matching('introduced:' + WINDOW), graphs(query, WINDOW),
  ]);
  const days = Object.entries(history.reviews?.count ?? {}).filter(([offset, reviews]) =>
    +offset > -WINDOW && +offset <= 0 && sumReviewsEntry(reviews) > 0).length;
  return { rows: countRows(byGroup, { unseen, learning, mature, suspended, introduced }), days };
}

export async function loadSnapshot(tree?: DeckTreeNode) {
  const [goal, root] = await Promise.all([readGoal(), tree ?? deckTree()]);
  const [today, progress, questions] = await Promise.all([
    loadToday(goal.level, root), loadProgress(goal.level), loadQuestions(goal.level).catch(() => undefined),
  ]);
  return { goal, today, progress, questions, root };
}
