import type * as anki from '../../anki';
import type { AnkiTypes } from '../../anki/generated';
import type { DailyGoalPref } from '../../studyPrefs';
import type { StreakDayPoint } from '../../ui';
import { ankiToday } from '../stats/statsDates';
import type { FlatDeckRow } from './deckTree';

export type ReviewsEntry =
  AnkiTypes.stats.GraphsResponse.ReviewCountsAndTimes.Reviews.$Properties;

/** Display streak window; streaks exceeding this show as "60+". */
export const STREAK_WINDOW_DAYS = 60;
/**
 * Fetch 1 extra day (61 total: offsets 0..-60) so when today has 0 reviews yet,
 * walking -1..-60 still spans the full 60-day window without a false "59+" cap.
 */
export const STREAK_FETCH_DAYS = STREAK_WINDOW_DAYS + 1;

const KO_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

export interface DeckGroup {
  root: FlatDeckRow;
  descendants: FlatDeckRow[];
}

export type DeckSortMode = 'name' | 'due';

export interface HomeStreakMetrics {
  days: number;
  capped: boolean;
  studiedToday: boolean;
  bestDays: number;
  todayCount: number;
  weekDays: StreakDayPoint[];
}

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

export function sumReviewsEntry(entry: ReviewsEntry | undefined | null): number {
  if (!entry) return 0;
  return (
    (entry.learn ?? 0) +
    (entry.relearn ?? 0) +
    (entry.young ?? 0) +
    (entry.mature ?? 0) +
    (entry.filtered ?? 0)
  );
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

/**
 * Computes streak, best streak in window, today's status, and 7-day attendance strip
 * from Anki's `reviews.count` map (fetched with `STREAK_FETCH_DAYS = 61` days).
 */
export function computeHomeStreakMetrics(
  countMap: Record<string, ReviewsEntry> | null | undefined,
  rolloverHour: number,
  todayAnswerCount: number,
  now: Date = new Date(),
  windowDays = STREAK_WINDOW_DAYS
): HomeStreakMetrics {
  const map = countMap ?? {};
  const dayTotal = (offset: number) => sumReviewsEntry(map[String(offset)]);
  const revlogToday = dayTotal(0);
  const safeAnswerCount =
    Number.isFinite(todayAnswerCount) && todayAnswerCount > 0 ? Math.floor(todayAnswerCount) : 0;
  const todayCount = Math.max(revlogToday, safeAnswerCount);
  const studiedToday = todayCount > 0;
  const isDayActive = (offset: number) => (offset === 0 ? studiedToday : dayTotal(offset) > 0);

  // Offsets 0..-windowDays span (windowDays + 1) days, e.g. 0..-60 for a 60-day window.
  const oldestOffset = -windowDays;

  let rawStreak = 0;
  let cursor = studiedToday ? 0 : -1;
  while (cursor >= oldestOffset && isDayActive(cursor)) {
    rawStreak += 1;
    cursor -= 1;
  }

  let days: number;
  let capped: boolean;
  if (studiedToday) {
    // 0..-59 active and -60 inactive => exact 60 days (not capped).
    // 0..-60 all active (61 days) => capped at 60+.
    capped = rawStreak > windowDays;
    days = capped ? windowDays : rawStreak;
  } else {
    // -1..-59 active and -60 inactive => exact 59 days (not capped).
    // -1..-60 all active (60 days) => reached history edge, capped at 60+.
    capped = rawStreak >= windowDays;
    days = Math.min(rawStreak, windowDays);
  }

  let bestRun = 0;
  let run = 0;
  for (let offset = oldestOffset; offset <= 0; offset += 1) {
    if (isDayActive(offset)) {
      run += 1;
      if (run > bestRun) bestRun = run;
    } else {
      run = 0;
    }
  }
  const bestDays = Math.max(days, Math.min(bestRun, windowDays));

  const todayDate = ankiToday(now, rolloverHour);
  const weekDays: StreakDayPoint[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const d = addDays(todayDate, offset);
    weekDays.push({
      label: KO_WEEKDAYS[d.getDay()],
      count: offset === 0 ? todayCount : dayTotal(offset),
      isToday: offset === 0,
    });
  }

  return {
    days,
    capped,
    studiedToday,
    bestDays,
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

export function rowDueCount(row: Pick<FlatDeckRow, 'newCount' | 'learnCount' | 'reviewCount'>): number {
  return row.newCount + row.learnCount + row.reviewCount;
}

/**
 * Picks the deck for the Home hero CTA: prefers the current/last studied deck if it still
 * has due cards (labelled "이어서 학습"), otherwise falls back to the first due deck.
 */
export function pickHeroDeck(
  allRows: readonly FlatDeckRow[],
  visibleRows: readonly FlatDeckRow[],
  currentDeckId: number | null
): HeroDeckTarget | null {
  if (currentDeckId !== null) {
    const cur = allRows.find((r) => r.deckId === currentDeckId);
    if (cur) {
      const due = rowDueCount(cur);
      if (due > 0) {
        return { deck: cur, due, isResume: true };
      }
    }
  }
  const firstVisible = visibleRows.find((r) => rowDueCount(r) > 0);
  if (firstVisible) {
    return { deck: firstVisible, due: rowDueCount(firstVisible), isResume: false };
  }
  const firstAny = allRows.find((r) => rowDueCount(r) > 0);
  if (firstAny) {
    return { deck: firstAny, due: rowDueCount(firstAny), isResume: false };
  }
  return null;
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
