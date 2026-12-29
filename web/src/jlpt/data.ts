import { deckTree, type DeckTreeNode } from '../anki/decks';
import { singleRead, scheduleRead, nextGeneration } from '../anki/readScheduler';
import { rows } from '../anki/noteFields';
import { deckTarget } from './deckTarget';
import { courses, readBuckets } from './counts';
import { readOrder, reviewRows, timing } from './reviewQueue';
import { checklist, coreKinds, dailyPortion, reviewOrder, reviewPlan, type Today } from './plan';
import { readGoal, type DailySettings, type Level } from './settings';
import { studyDayKey } from '../components/decks/deckListLogic';
import { kanjiQuota } from './dailyExtras';
import { plannedNew } from './continuation';

export { deckTarget } from './deckTarget';

// Only the plan's audited SELECTs use this path. Queue each actual query,
// including the two independent reads used to isolate a malformed course.
export function planQueries(identity?: string): typeof rows {
  const generation = nextGeneration();
  return <T>(sql: string, args: (string | number)[], signal?: AbortSignal) =>
    scheduleRead({ key: JSON.stringify(['runDbCommand', sql, args, identity ?? generation]),
      generation, priority: 'background', signal: signal ?? new AbortController().signal,
      read: s => rows<T>(sql, args, s) });
}

export async function readReviews(level: Level, root: DeckTreeNode, clock: Awaited<ReturnType<typeof timing>>,
  signal?: AbortSignal, stopped?: number, query = rows, first = false) {
  const [buckets, order] = await Promise.all([readBuckets(clock, signal, query), readOrder(signal, root, query).catch(() => () => undefined)]);
  signal?.throwIfAborted();
  return reviewRows(root, buckets, level, order, stopped, first);
}

export function reviewBoundary(rows: Today['reviews'], deck: number) {
  const required = [...coreKinds.map(kind => rows[kind]), rows.grammar];
  if (required.some(row => row?.failed)) throw Error('Missing deck order');
  const blocked = required.some(row => row?.steps?.some(s => s.deckId === deck && s.blocked));
  const later = required.reduce((n, row) => n + (row?.later ?? 0), 0);
  const readyAt = Math.min(...required.map(row => row?.readyAt ?? Infinity));
  return { ...reviewPlan(rows), blocked, later, readyAt };
}

/** Reviews due today and answered today. Unlike this read, the page puts all of them before the new cards. */
const dueToday = (rows: Today['reviews']) => reviewOrder.flatMap(kind => rows[kind]?.steps ?? [])
  .reduce((n, step) => n + (step.greens ?? step.due) + (step.blocked ?? 0) + (step.rated ?? 0), 0);

export async function nextReview(deck: number, signal: AbortSignal, deferDeck = false, daily?: DailySettings, first = false) {
  const [goal, root, clock] = await Promise.all([readGoal(signal), deckTree(undefined, signal), timing(signal)]);
  const rows = await readReviews(goal.level, root, clock, signal, deferDeck ? deck : undefined);
  const result = reviewBoundary(rows, deck);
  const cutoff = clock.cutoff * 1000;
  // This would open an ordinary session with every review of the deck. The JLPT page has today's portion.
  if (daily && (dailyPortion(rows, daily.reviewCap) || (first && daily.reviewCap && dueToday(rows) > daily.reviewCap))) return { ...result, target: undefined, cutoff, work: undefined };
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

export type PlanClock = Awaited<ReturnType<typeof timing>>;

export async function loadSnapshot(tree?: DeckTreeNode, signal?: AbortSignal, knownGoal?: Awaited<ReturnType<typeof readGoal>>,
  knownClock?: PlanClock, identity?: string, first = false) {
  const query = planQueries(identity);
  const [goal, root, clock] = await Promise.all([
    knownGoal ?? singleRead('getConfigJson', 'background', signal, readGoal),
    tree ?? singleRead('deckTree', 'visible', signal, s => deckTree(undefined, s)),
    knownClock ?? singleRead('schedTimingToday', 'background', signal, timing),
  ]);
  signal?.throwIfAborted();
  const [base, reviews] = await Promise.all([
    courses(goal.level, clock, root, deckTarget, signal, goal.savedAt, query),
    readReviews(goal.level, root, clock, signal, undefined, query, first).catch(() => undefined),
  ]);
  signal?.throwIfAborted();
  return { goal, ...base, reviews, root, clock };
}
