import { deckTree, type DeckTreeNode } from '../anki/decks';
import { deckTarget } from './deckTarget';
import { courses, readBuckets } from './counts';
import { readOrder, reviewRows, timing } from './reviewQueue';
import { checklist, coreKinds, reviewPlan, type Today } from './plan';
import { readGoal, type DailySettings, type Level } from './settings';
import { studyDayKey } from '../components/decks/deckListLogic';
import { kanjiQuota } from './dailyExtras';
import { plannedNew } from './continuation';

export { deckTarget } from './deckTarget';

export async function readReviews(level: Level, root: DeckTreeNode, clock: Awaited<ReturnType<typeof timing>>,
  signal?: AbortSignal, stopped?: number) {
  const [buckets, order] = await Promise.all([readBuckets(clock, signal), readOrder(signal).catch(() => () => undefined)]);
  signal?.throwIfAborted();
  return reviewRows(root, buckets, level, order, stopped);
}

export function reviewBoundary(rows: Today['reviews'], deck: number) {
  const required = [...coreKinds.map(kind => rows[kind]), rows.grammar];
  if (required.some(row => row?.failed)) throw Error('Missing deck order');
  const blocked = required.some(row => row?.steps?.some(s => s.deckId === deck && s.blocked));
  const later = required.reduce((n, row) => n + (row?.later ?? 0), 0);
  const readyAt = Math.min(...required.map(row => row?.readyAt ?? Infinity));
  return { ...reviewPlan(rows), blocked, later, readyAt };
}

export async function nextReview(deck: number, signal: AbortSignal, headStillNew = false, daily?: DailySettings) {
  const [goal, root, clock] = await Promise.all([readGoal(signal), deckTree(undefined, signal), timing(signal)]);
  const rows = await readReviews(goal.level, root, clock, signal, headStillNew ? deck : undefined);
  const result = reviewBoundary(rows, deck);
  const cutoff = clock.cutoff * 1000;
  if (result.target || !daily) return { ...result, cutoff, work: undefined };

  const hour = new Date(clock.start).getHours();
  const date = studyDayKey(new Date(clock.start), hour);
  const [base, kanji] = await Promise.all([
    courses(goal.level, clock, root, deckTarget, signal, goal.savedAt),
    kanjiQuota(root, date, clock, signal),
  ]);
  signal.throwIfAborted();
  if (base.failed.size) throw Error('Incomplete course counts');
  const plan = checklist({ ...base.today, reviews: rows, kanji: kanji?.base }, date, goal, daily, 0, base.progress);
  return { ...result, cutoff, work: plannedNew(plan, cutoff) };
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
