import { deckTree, getDeck, type DeckTreeNode } from '../anki/decks';
import { learningAfterRollover } from '../anki/noteFields';
import { toNumber } from '../anki/rpc';
import { buildSearchTerm, getCard, searchCards, searchNotes } from '../anki/search';
import { graphs } from '../anki/stats';
import { getPreferences } from '../anki/tools';
import { ankiToday } from '../components/stats/statsDates';
import { sumReviewsEntry } from '../components/stats/statsLogic';
import { countRows, coreKinds, reviewLabels, WINDOW, type DeckTarget, type ReviewKind, type ReviewRow } from './plan';
import { courseQuery, groupsFor, reviewGroups, type Course } from './scope';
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

// Resolve at most one real card per start button, including after a deck rename.
async function targetFor(tree: DeckTreeNode, cardId: number, label: string) {
  return deckTarget(tree, toNumber((await getCard(cardId)).deckId), label);
}

async function learningTimes(scope: string) {
  const query = scope + ' is:learn prop:due<=0';
  const learning = await searchCards(query);
  if (!learning.length) return { waiting: new Set<number>(), tomorrow: new Set<number>() };
  const [prefs, ready] = await Promise.all([getPreferences(), searchCards(query + ' is:due')]);
  const hour = prefs.scheduling?.rollover ?? 4;
  const end = ankiToday(new Date(), hour);
  end.setHours(24 + hour);
  const tomorrow = await learningAfterRollover(end.getTime() / 1000);
  const waiting = new Set(learning.filter(id => !tomorrow.has(id)));
  for (const id of ready) waiting.delete(id);
  return { waiting, tomorrow };
}

export async function loadReview(level: Level, kind: ReviewKind): Promise<ReviewRow> {
  const groups = reviewGroups(level, kind);
  const scope = '(' + groups.map(g => '(' + g.query + ')').join(' or ') + ')';
  const active = ' -is:new -is:suspended -is:buried -deck:filtered';
  // is:due follows the scheduler's learn-ahead window. Later steps still count
  // towards today's work but must not send the user back to an empty deck.
  const today = ' (is:due or (is:learn prop:due<=0))';
  const [cards, { waiting, tomorrow }, rated] = await Promise.all([
    Promise.all(groups.map(g => searchCards(g.query + active + today))),
    learningTimes(scope + active),
    coreKinds.includes(kind) ? searchCards(scope + active + ' rated:1 -introduced:1') : [],
  ]);
  const seen = new Set<number>();
  let first: { id: number; index: number } | undefined;
  const steps = groups.map((group, i) => {
    const ids = cards[i].filter(id => !seen.has(id) && !tomorrow.has(id));
    for (const id of ids) seen.add(id);
    const now = ids.filter(id => !waiting.has(id));
    if (now.length) first ??= { id: now[0], index: i };
    return { label: (group.level + ' ' + reviewLabels[kind]).trim(), due: ids.length, later: ids.length - now.length };
  });
  const row: ReviewRow = {
    due: seen.size, later: waiting.size, steps,
    reviewed: rated.length > 0,
    finished: rated.filter(id => !seen.has(id)).length,
  };
  if (first) {
    const { id, index } = first;
    const deckId = toNumber((await getCard(id)).deckId);
    const deck = buildSearchTerm('deck', (await getDeck(deckId)).name);
    // A normal study queue includes children, even cards outside JLPT.
    const inDeck = await searchCards(deck + active + today);
    const matching = new Set(cards[index]);
    row.target = { deckId, label: steps[index].label, level: groups[index].level,
      mixed: inDeck.some(id => !tomorrow.has(id) && !matching.has(id)) };
  }
  return row;
}

export async function loadToday(level: Level, tree: DeckTreeNode) {
  async function newItems(course: Course) {
    const introduced = new Set(await searchNotes(courseQuery(level, course) + ' introduced:1')).size;
    for (const group of groupsFor(level, course)) {
      const cards = await searchCards(group.query + ' is:new -is:suspended -is:buried -deck:filtered');
      if (cards.length) {
        const target = await targetFor(tree, cards[0], group.label);
        return { introduced, target, available: cards.length };
      }
    }
    return { introduced };
  }

  const [words, grammar] = await Promise.all([newItems('words'), newItems('grammar')]);
  return { words, grammar };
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
  const [today, progress] = await Promise.all([loadToday(goal.level, root), loadProgress(goal.level)]);
  return { goal, today, progress, root };
}
