import { deckTree, type DeckTreeNode } from '../anki/decks';
import { singleRead, scheduleRead, nextGeneration, promoteGeneration, type Priority } from '../anki/readScheduler';
import { rows } from '../anki/noteFields';
import { deckTarget } from './deckTarget';
import { courses, readBuckets } from './counts';
import { readOrder, reviewRows, timing } from './reviewQueue';
import { checklist, coreKinds, dailyPortion, reviewOrder, reviewPlan, type Today } from './plan';
import { readGoal, type DailySettings, type Level } from './settings';
import { studyDayKey } from '../components/decks/deckListLogic';
import { kanjiQuota } from './dailyExtras';
import { plannedNew } from './continuation';
import { DeadlineError, optionalDeadline } from './optionalRead';

export { deckTarget } from './deckTarget';

// Only the plan's audited SELECTs use this path. Queue each actual query,
// including the two independent reads used to isolate a malformed course.
export function planQueries(identity?: string, priority: Priority = 'background'): typeof rows {
  const generation = nextGeneration();
  return <T>(sql: string, args: (string | number)[], signal?: AbortSignal) =>
    scheduleRead({ key: JSON.stringify(['runDbCommand', sql, args, identity ?? generation]),
      generation, priority, signal: signal ?? new AbortController().signal,
      read: s => rows<T>(sql, args, s) });
}

type Counted = { key: string; generation: number; callers: number; running: boolean; stop: () => void; rows: Promise<unknown[]> };
let counted: Counted | undefined;

function countCourses(key: string, sql: string, args: (string | number)[], priority: Priority) {
  const controller = new AbortController();
  const generation = nextGeneration();
  const entry: Counted = { key, generation, callers: 0, running: false, stop: () => controller.abort(),
    rows: scheduleRead({ key: 'courses/' + generation, generation, priority, optional: false, signal: controller.signal,
      read: signal => { entry.running = true; return rows<unknown>(sql, args, signal); } }) };
  entry.rows.catch(() => { if (counted === entry) counted = undefined; });
  return counted = entry;
}

/**
 * The course counts read every JLPT note, the slowest part of the plan, and the engine finishes a read
 * nobody waits for any more. They depend only on the collection, the day and the goal, all part of
 * `identity`. The next reader of the same ones takes over the last read, running or done.
 */
export function courseQuery(identity: string, priority: Priority = 'background'): typeof rows {
  return async <T>(sql: string, args: (string | number)[], signal?: AbortSignal) => {
    const key = JSON.stringify([sql, args, identity]);
    const wait = (entry: Counted) => {
      entry.callers++;
      return optionalDeadline(() => entry.rows as Promise<T[]>, signal).finally(() => {
        // Still in the queue: nothing is lost by leaving it.
        if (!--entry.callers && !entry.running) {
          if (counted === entry) counted = undefined;
          entry.stop();
        }
      });
    };
    const last = counted?.key === key ? counted : undefined;
    if (!last) return wait(countCourses(key, sql, args, priority));
    if (!last.running && priority === 'study') promoteGeneration(last.generation);
    return wait(last).catch(error => {
      // Its failure belongs to an earlier screen. This one has not tried yet.
      if (signal?.aborted || error instanceof DeadlineError) throw error;
      return wait(countCourses(key, sql, args, priority));
    });
  };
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
  knownClock?: PlanClock, identity?: string, first = false, collection = identity, priority: Priority = 'background') {
  const query = planQueries(identity, priority);
  // Subscribe during the tap, before Home can detach its last reader. The
  // scheduler still checks every SQL argument, including the current second.
  const [goal, root, clock] = knownGoal && tree && knownClock ? [knownGoal, tree, knownClock] as const : await Promise.all([
    knownGoal ?? singleRead('getConfigJson', 'background', signal, readGoal),
    tree ?? singleRead('deckTree', 'visible', signal, s => deckTree(undefined, s)),
    knownClock ?? singleRead('schedTimingToday', 'background', signal, timing),
  ]);
  signal?.throwIfAborted();
  const [base, reviews] = await Promise.all([
    courses(goal.level, clock, root, deckTarget, signal, goal.savedAt, collection ? courseQuery(collection, priority) : query),
    readReviews(goal.level, root, clock, signal, undefined, query, first).catch(() => undefined),
  ]);
  signal?.throwIfAborted();
  return { goal, ...base, reviews, root, clock };
}
