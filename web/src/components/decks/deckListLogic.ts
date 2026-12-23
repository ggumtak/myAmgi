import type * as anki from '../../anki';
import { computeYearStreak, reviewDays, sumReviewsEntry, type ReviewsEntry } from '../stats/statsLogic';
import type { DailyGoalPref } from '../../studyPrefs';
import type { HomeStreak, StreakDayPoint } from '../../ui';
import { ankiToday } from '../stats/statsDates';
import type { FlatDeckRow } from './deckTree';

const KO_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

export interface DeckGroup {
  root: FlatDeckRow;
  descendants: FlatDeckRow[];
}

export type DeckSortMode = 'name' | 'due';

export interface HeroDeckTarget {
  deck: FlatDeckRow;
  due: number;
  isResume: boolean;
}

export interface DailyGoalProgress {
  value: number;
  done: boolean;
  restDay: boolean;
  remainingForGoal: number;
  target: number;
}

export function studyDayKey(now: Date, rolloverHour: number): string {
  const d = ankiToday(now, rolloverHour);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(base: Date, offset: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + offset);
  return d;
}

export function computeHomeStreakMetrics(
  countMap: Record<string, ReviewsEntry> | null | undefined,
  rolloverHour: number,
  todayAnswerCount: number,
  now = new Date()
): HomeStreak {
  const counts = reviewDays(countMap, todayAnswerCount);
  const streak = computeYearStreak(counts);
  const todayCount = counts.get(0) ?? 0;
  const todayDate = ankiToday(now, rolloverHour);
  const weekDays: StreakDayPoint[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const d = addDays(todayDate, offset);
    weekDays.push({
      label: KO_WEEKDAYS[d.getDay()],
      count: counts.get(offset) ?? 0,
      isToday: offset === 0,
    });
  }

  return {
    days: streak.currentStreak,
    capped: streak.currentCapped,
    bestDays: streak.longestStreak,
    bestCapped: streak.longestCapped,
    studiedToday: todayCount > 0,
    dayKey: studyDayKey(now, rolloverHour),
    rolloverHour,
    todayCount,
    weekDays,
  };
}

/**
 * Estimates average milliseconds per card from `GraphsResponse` (`today` first when >=5 reviews,
 * otherwise recent 30-day `reviews.time` / `reviews.count`, falling back to `today` if >0).
 * Note: Anki's `reviews.time` entries are in milliseconds.
 */
export function computeAverageMsPerCard(
  graphsData: anki.GraphsResponse | null | undefined
): number | null {
  if (!graphsData) return null;
  const clampMs = (ms: number) => Math.min(180_000, Math.max(1_000, ms));

  const todayCount = graphsData.today?.answerCount ?? 0;
  const todayMs = graphsData.today?.answerMillis ?? 0;
  if (todayCount >= 5 && todayMs > 0) {
    return clampMs(todayMs / todayCount);
  }

  const countMap = graphsData.reviews?.count ?? {};
  const timeMap = graphsData.reviews?.time ?? {};
  let totalCount = 0;
  let totalMs = 0;
  for (let offset = -29; offset <= 0; offset += 1) {
    const key = String(offset);
    const c = sumReviewsEntry(countMap[key]);
    const t = sumReviewsEntry(timeMap[key]);
    if (c > 0 && t > 0) {
      totalCount += c;
      totalMs += t;
    }
  }
  if (totalCount >= 5 && totalMs > 0) {
    return clampMs(totalMs / totalCount);
  }

  if (todayCount > 0 && todayMs > 0) {
    return clampMs(todayMs / todayCount);
  }

  return null;
}

export function formatEstimatedMinutesKo(
  remainingCards: number,
  msPerCard: number | null
): string | null {
  if (remainingCards <= 0 || msPerCard === null || !Number.isFinite(msPerCard) || msPerCard <= 0) {
    return null;
  }
  const totalMins = Math.max(1, Math.round((remainingCards * msPerCard) / 60_000));
  if (totalMins < 60) return `약 ${totalMins}분`;
  const hrs = Math.floor(totalMins / 60);
  const rem = totalMins % 60;
  return rem > 0 ? `약 ${hrs}시간 ${rem}분` : `약 ${hrs}시간`;
}

// Each top-level cap already accounts for that deck's own cards and descendants.
export function scheduledTotal(root: anki.DeckTreeNode): number {
  return root.children.reduce((n, d) => n + (d.newCount ?? 0) + (d.learnCount ?? 0) + (d.reviewCount ?? 0), 0);
}

export function rowDueCount(row: Pick<FlatDeckRow, 'newCount' | 'learnCount' | 'reviewCount'>): number {
  return row.newCount + row.learnCount + row.reviewCount;
}

/**
 * Picks the deck for the Home hero CTA: prefers the current/last studied deck if it still
 * has due cards (labelled "이어서 학습"), otherwise falls back to the first due deck.
 * `visibleRows` is in the order on screen. `jlptDeckId` was left selected by a JLPT session: it is a
 * part of that session, continued from the JLPT card, not a deck the owner chose.
 */
export function pickHeroDeck(
  allRows: readonly FlatDeckRow[],
  visibleRows: readonly FlatDeckRow[],
  currentDeckId: number | null,
  jlptDeckId?: unknown
): HeroDeckTarget | null {
  if (currentDeckId !== null && currentDeckId !== jlptDeckId) {
    const cur = allRows.find((r) => r.deckId === currentDeckId);
    if (cur) {
      const due = rowDueCount(cur);
      if (due > 0) {
        return { deck: cur, due, isResume: true };
      }
    }
  }
  // A parent that is due only because of the JLPT deck is that deck under another name.
  const jlpt = allRows.find((r) => r.deckId === jlptDeckId);
  const other = (r: FlatDeckRow) => rowDueCount(r) > 0 && r.deckId !== jlptDeckId
    && !(jlpt && jlpt.fullName.startsWith(r.fullName + '::') && rowDueCount(r) === rowDueCount(jlpt));
  const due = (r: FlatDeckRow) => rowDueCount(r) > 0;
  const deck = visibleRows.find(other) ?? allRows.find(other) ?? visibleRows.find(due) ?? allRows.find(due);
  return deck ? { deck, due: rowDueCount(deck), isResume: false } : null;
}

/** The deck on the start button. A short name such as "N5" says little without its parent. */
export function heroDeckName(row: Pick<FlatDeckRow, 'fullName' | 'shortName'>): { parent?: string; name: string } {
  const parent = [...row.shortName].length <= 6 ? row.fullName.split('::').at(-2) : undefined;
  return { ...(parent && { parent }), name: row.shortName };
}

export function computeDailyGoalProgress(
  done: number,
  totalDue: number,
  goal: DailyGoalPref
): DailyGoalProgress {
  const safeDone = Math.max(0, Math.floor(done));
  const safeDue = Math.max(0, Math.floor(totalDue));

  if (goal.mode === 'cards') {
    const target = Math.max(5, goal.targetCards);
    const goalMet = safeDone >= target;
    const restDay = safeDue === 0 && safeDone === 0;
    const remainingForGoal = Math.max(0, target - safeDone);
    const value = Math.min(1, safeDone / target);
    return {
      value,
      done: goalMet,
      restDay,
      remainingForGoal,
      target,
    };
  }

  const target = safeDone + safeDue;
  const allDone = safeDue === 0 && safeDone > 0;
  const restDay = safeDue === 0 && safeDone === 0;
  return {
    value: target > 0 ? Math.min(1, safeDone / target) : 0,
    done: allDone,
    restDay,
    remainingForGoal: safeDue,
    target,
  };
}

export function filterAndSortDeckGroups(
  groups: readonly DeckGroup[],
  dueOnly: boolean,
  sortBy: DeckSortMode
): DeckGroup[] {
  let list: DeckGroup[] = groups.map((g) =>
    dueOnly
      ? {
          root: g.root,
          descendants: g.descendants.filter((d) => rowDueCount(d) > 0),
        }
      : g
  );

  if (dueOnly) {
    list = list.filter((g) => rowDueCount(g.root) > 0);
  }

  if (sortBy === 'due') {
    list = [...list].sort((a, b) => {
      const diff = rowDueCount(b.root) - rowDueCount(a.root);
      if (diff !== 0) return diff;
      return a.root.shortName.localeCompare(b.root.shortName, 'ko');
    });
  } else {
    list = [...list].sort((a, b) => a.root.shortName.localeCompare(b.root.shortName, 'ko'));
  }

  return list;
}

/**
 * Finds the deckId of the immediate parent of `fullName` (e.g. `"A::B::C"` -> id of `"A::B"`),
 * or `0` if top-level or not found.
 */
export function findDeckParentId(fullName: string, allRows: readonly FlatDeckRow[]): number {
  const parts = fullName.split('::');
  if (parts.length <= 1) return 0;
  const parentFullName = parts.slice(0, -1).join('::');
  const parent = allRows.find((r) => r.fullName === parentFullName);
  return parent ? parent.deckId : 0;
}
