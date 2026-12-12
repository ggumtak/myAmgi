import type { AnkiTypes } from '../../anki/generated';

// Include yesterday's full year even before the first review today.
export const STREAK_WINDOW_DAYS = 365;
export const STREAK_FETCH_DAYS = STREAK_WINDOW_DAYS + 1;

export type ReviewsEntry =
  AnkiTypes.stats.GraphsResponse.ReviewCountsAndTimes.Reviews.$Properties;
export type TrueRetention =
  AnkiTypes.stats.GraphsResponse.TrueRetentionStats.TrueRetention.$Properties;
export type CardCounts = AnkiTypes.stats.GraphsResponse.CardCounts.$Properties;

export type StatsRangeDays = 7 | 30 | 90 | 365;
export type StatsPeriodKey = 'oneMonth' | 'threeMonths' | 'oneYear' | 'allTime';

export interface ParsedStatsDeckParam {
  deckId?: number;
  deckName?: string;
}

export interface CardDistribution {
  newCards: number;
  learning: number;
  young: number;
  mature: number;
  suspended: number;
  buried: number;
  shownTotal: number;
  totalCards: number;
  grandTotal: number;
  pct: (val: number) => number;
}

export interface YearStreakResult {
  currentStreak: number;
  currentCapped: boolean;
  longestStreak: number;
  longestCapped: boolean;
}

export interface WeeklyDelta {
  thisWeek: number;
  prevWeek: number;
  diff: number;
  pctDelta: number | null;
}

export interface FutureDueBucket {
  idx: number;
  startDay: number;
  endDay: number;
  startDate: Date;
  endDate: Date;
  count: number;
  isToday: boolean;
}

export interface ReviewHistoryBucket {
  idx: number;
  startOffset: number;
  endOffset: number;
  startDate: Date;
  endDate: Date;
  learning: number;
  young: number;
  mature: number;
  total: number;
}

export interface AxisTick {
  idx: number;
  label: string;
}

export interface HourlyPoint {
  hour: number;
  total: number;
  correct: number;
  pct: number;
}

export interface TrueRetentionMetric {
  pctText: string;
  pct: number | null;
  passed: number;
  total: number;
}

export function sumReviewsEntry(r: ReviewsEntry | undefined | null): number {
  if (!r) return 0;
  return (
    (r.learn ?? 0) +
    (r.relearn ?? 0) +
    (r.young ?? 0) +
    (r.mature ?? 0) +
    (r.filtered ?? 0)
  );
}

export function reviewDays(counts: Record<string, ReviewsEntry> | null | undefined, today = 0) {
  const days = new Map<number, number>();
  for (let offset = -STREAK_WINDOW_DAYS; offset <= 0; offset++) {
    days.set(offset, sumReviewsEntry(counts?.[String(offset)]));
  }
  if (Number.isFinite(today) && today > days.get(0)!) days.set(0, Math.floor(today));
  return days;
}

function addDays(base: Date, offsetDays: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + offsetDays);
  return d;
}

/**
 * Parses `#/stats?deck=<id or name>` from a location hash.
 */
export function parseStatsDeckParam(rawHash: string): ParsedStatsDeckParam | null {
  const cleaned = rawHash.trim().replace(/^#/, '');
  const qIdx = cleaned.indexOf('?');
  if (qIdx < 0) return null;
  const pathname = cleaned.slice(0, qIdx).replace(/\/+$/, '');
  if (pathname !== '/stats' && pathname !== 'stats') return null;
  const params = new URLSearchParams(cleaned.slice(qIdx + 1));
  const raw = params.get('deck')?.trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    return { deckId: Number(raw) };
  }
  return { deckName: raw };
}

/**
 * Computes card maturity distribution cleanly without double-counting suspended/buried cards.
 *
 * In Anki's `GraphsResponse.CardCounts`:
 * - `excludingInactive` puts active cards into `newCards/learn/relearn/young/mature` and puts
 *   suspended/buried cards separately into `.suspended` and `.buried`.
 * - `includingInactive` merges suspended/buried cards into their underlying maturity buckets
 *   (`newCards/learn/relearn/young/mature`) and leaves `.suspended` / `.buried` at 0.
 */
export function computeCardDistribution(
  cardCounts: CardCounts | null | undefined,
  includeInactive: boolean
): CardDistribution {
  const ex = cardCounts?.excludingInactive ?? null;
  const inc = cardCounts?.includingInactive ?? null;

  const suspended = ex?.suspended ?? inc?.suspended ?? 0;
  const buried = ex?.buried ?? inc?.buried ?? 0;

  const usingInc = includeInactive && inc !== null;
  const src = usingInc ? inc : (ex ?? inc);

  const newCards = src?.newCards ?? 0;
  const learning = (src?.learn ?? 0) + (src?.relearn ?? 0);
  const young = src?.young ?? 0;
  const mature = src?.mature ?? 0;

  const shownTotal = newCards + learning + young + mature;
  const exSum = ex
    ? (ex.newCards ?? 0) +
      (ex.learn ?? 0) +
      (ex.relearn ?? 0) +
      (ex.young ?? 0) +
      (ex.mature ?? 0) +
      suspended +
      buried
    : shownTotal + (usingInc ? 0 : suspended + buried);
  const grandTotal = usingInc ? Math.max(shownTotal, exSum) : exSum;
  // When `includeInactive` is on and `includingInactive` was present, `shownTotal` already
  // includes suspended & buried cards (never add them again).
  const totalCards = includeInactive ? (usingInc ? shownTotal : shownTotal + suspended + buried) : shownTotal;

  const pct = (val: number) => (shownTotal > 0 ? Math.round((val / shownTotal) * 100) : 0);

  return {
    newCards,
    learning,
    young,
    mature,
    suspended,
    buried,
    shownTotal,
    totalCards,
    grandTotal,
    pct,
  };
}

/**
 * Computes current & longest streak across a year window (fetched with 366 days: offsets -365..0)
 * so streaks reaching the 365-day boundary show as "365+" without a "364+" off-by-one when today === 0.
 */
export function computeYearStreak(
  dayCounts: ReadonlyMap<number, number>,
  windowDays = STREAK_WINDOW_DAYS,
  oldestAvailable = -windowDays
): YearStreakResult {
  const todayTotal = dayCounts.get(0) ?? 0;
  const studiedToday = todayTotal > 0;

  let rawCurrent = 0;
  let cursor = studiedToday ? 0 : -1;
  while (cursor >= oldestAvailable && (dayCounts.get(cursor) ?? 0) > 0) {
    rawCurrent += 1;
    cursor -= 1;
  }

  let currentStreak: number;
  let currentCapped: boolean;
  if (studiedToday) {
    currentCapped = rawCurrent > windowDays;
    currentStreak = currentCapped ? windowDays : rawCurrent;
  } else {
    currentCapped = rawCurrent >= windowDays;
    currentStreak = Math.min(rawCurrent, windowDays);
  }

  let rawLongest = 0;
  let run = 0;
  for (let offset = oldestAvailable; offset <= 0; offset += 1) {
    if ((dayCounts.get(offset) ?? 0) > 0) {
      run += 1;
      if (run > rawLongest) rawLongest = run;
    } else {
      run = 0;
    }
  }
  const longestCapped = rawLongest > windowDays || (currentCapped && rawLongest >= windowDays);
  const longestStreak = Math.max(currentStreak, Math.min(rawLongest, windowDays));

  return {
    currentStreak,
    currentCapped,
    longestStreak,
    longestCapped,
  };
}

/**
 * Compares the last 7 study days (offsets -6..0) vs the prior 7 study days (offsets -13..-7).
 */
export function computeWeeklyDelta(
  countMap: Record<string, ReviewsEntry> | null | undefined
): WeeklyDelta {
  const map = countMap ?? {};
  let thisWeek = 0;
  let prevWeek = 0;
  for (let offset = -6; offset <= 0; offset += 1) {
    thisWeek += sumReviewsEntry(map[String(offset)]);
  }
  for (let offset = -13; offset <= -7; offset += 1) {
    prevWeek += sumReviewsEntry(map[String(offset)]);
  }
  const diff = thisWeek - prevWeek;
  const pctDelta = prevWeek > 0 ? Math.round((diff / prevWeek) * 100) : null;
  return { thisWeek, prevWeek, diff, pctDelta };
}

/**
 * Builds Future Due bars and accurate X-axis ticks for 7 / 30 / 90 / 365 days.
 * For 7 and 30 days, each bar is 1 day (0..rangeDays-1) with exact last tick `+6일` / `+29일`.
 * For 90 and 365 days, days are aggregated into 30 readable buckets.
 */
export function buildFutureDueBuckets(
  dueMap: Record<string, number> | null | undefined,
  today: Date,
  rangeDays: StatsRangeDays
): {
  buckets: FutureDueBucket[];
  ticks: AxisTick[];
  totalCount: number;
  avgPerDay: number;
  maxVal: number;
} {
  const map = dueMap ?? {};
  const buckets: FutureDueBucket[] = [];

  if (rangeDays === 7 || rangeDays === 30) {
    for (let day = 0; day < rangeDays; day += 1) {
      const date = addDays(today, day);
      buckets.push({
        idx: day,
        startDay: day,
        endDay: day,
        startDate: date,
        endDate: date,
        count: map[String(day)] ?? 0,
        isToday: day === 0,
      });
    }
  } else {
    const numBuckets = 30;
    for (let b = 0; b < numBuckets; b += 1) {
      const startDay = Math.floor((b * rangeDays) / numBuckets);
      const endDay = Math.max(startDay, Math.floor(((b + 1) * rangeDays) / numBuckets) - 1);
      let count = 0;
      for (let d = startDay; d <= endDay; d += 1) {
        count += map[String(d)] ?? 0;
      }
      buckets.push({
        idx: b,
        startDay,
        endDay,
        startDate: addDays(today, startDay),
        endDate: addDays(today, endDay),
        count,
        isToday: b === 0,
      });
    }
  }

  let totalCount = 0;
  for (let day = 0; day < rangeDays; day += 1) {
    totalCount += map[String(day)] ?? 0;
  }
  const avgPerDay = Math.round(totalCount / rangeDays);
  const maxVal = Math.max(...buckets.map((b) => b.count), 1);

  let ticks: AxisTick[];
  if (rangeDays === 7) {
    ticks = [
      { idx: 0, label: '오늘' },
      { idx: 2, label: '+2일' },
      { idx: 4, label: '+4일' },
      { idx: 6, label: '+6일' },
    ];
  } else if (rangeDays === 30) {
    ticks = [
      { idx: 0, label: '오늘' },
      { idx: 10, label: '+10일' },
      { idx: 20, label: '+20일' },
      { idx: 29, label: '+29일' },
    ];
  } else if (rangeDays === 90) {
    ticks = [
      { idx: 0, label: '오늘' },
      { idx: 10, label: '+30일' },
      { idx: 20, label: '+60일' },
      { idx: 29, label: '+89일' },
    ];
  } else {
    ticks = [
      { idx: 0, label: '오늘' },
      { idx: 10, label: '+4개월' },
      { idx: 20, label: '+8개월' },
      { idx: 29, label: '+1년' },
    ];
  }

  return { buckets, ticks, totalCount, avgPerDay, maxVal };
}

/**
 * Builds stacked Review History bars and accurate X-axis ticks for 7 / 30 / 90 / 365 days.
 * For 7 and 30 days, each bar is 1 day (`-(N-1)..0`) with exact ticks (`6일 전`/`29일 전` .. `오늘`).
 * For 90 and 365 days, days are aggregated into 30 readable buckets.
 */
export function buildReviewHistoryBuckets(
  countMap: Record<string, ReviewsEntry> | null | undefined,
  today: Date,
  rangeDays: StatsRangeDays
): {
  buckets: ReviewHistoryBucket[];
  ticks: AxisTick[];
  totalReviews: number;
  activeDays: number;
  avgPerDay: number;
  maxVal: number;
} {
  const map = countMap ?? {};
  let totalReviews = 0;
  let activeDays = 0;
  for (let offset = -(rangeDays - 1); offset <= 0; offset += 1) {
    const c = sumReviewsEntry(map[String(offset)]);
    totalReviews += c;
    if (c > 0) activeDays += 1;
  }

  const buckets: ReviewHistoryBucket[] = [];

  if (rangeDays === 7 || rangeDays === 30) {
    for (let i = 0; i < rangeDays; i += 1) {
      const offset = i - (rangeDays - 1);
      const entry = map[String(offset)];
      const learning = (entry?.learn ?? 0) + (entry?.relearn ?? 0) + (entry?.filtered ?? 0);
      const young = entry?.young ?? 0;
      const mature = entry?.mature ?? 0;
      const date = addDays(today, offset);
      buckets.push({
        idx: i,
        startOffset: offset,
        endOffset: offset,
        startDate: date,
        endDate: date,
        learning,
        young,
        mature,
        total: learning + young + mature,
      });
    }
  } else {
    const numBuckets = 30;
    const earliestOffset = -(rangeDays - 1);
    for (let b = 0; b < numBuckets; b += 1) {
      const startIdx = Math.floor((b * rangeDays) / numBuckets);
      const endIdx = Math.max(startIdx, Math.floor(((b + 1) * rangeDays) / numBuckets) - 1);
      const startOffset = earliestOffset + startIdx;
      const endOffset = earliestOffset + endIdx;
      let learning = 0;
      let young = 0;
      let mature = 0;
      for (let off = startOffset; off <= endOffset; off += 1) {
        const entry = map[String(off)];
        learning += (entry?.learn ?? 0) + (entry?.relearn ?? 0) + (entry?.filtered ?? 0);
        young += entry?.young ?? 0;
        mature += entry?.mature ?? 0;
      }
      buckets.push({
        idx: b,
        startOffset,
        endOffset,
        startDate: addDays(today, startOffset),
        endDate: addDays(today, endOffset),
        learning,
        young,
        mature,
        total: learning + young + mature,
      });
    }
  }

  const avgPerDay = Math.round(totalReviews / rangeDays);
  const maxVal = Math.max(...buckets.map((b) => b.total), 1);

  let ticks: AxisTick[];
  if (rangeDays === 7) {
    ticks = [
      { idx: 0, label: '6일 전' },
      { idx: 3, label: '3일 전' },
      { idx: 6, label: '오늘' },
    ];
  } else if (rangeDays === 30) {
    ticks = [
      { idx: 0, label: '29일 전' },
      { idx: 14, label: '15일 전' },
      { idx: 29, label: '오늘' },
    ];
  } else if (rangeDays === 90) {
    ticks = [
      { idx: 0, label: '89일 전' },
      { idx: 15, label: '45일 전' },
      { idx: 29, label: '오늘' },
    ];
  } else {
    ticks = [
      { idx: 0, label: '1년 전' },
      { idx: 15, label: '6개월 전' },
      { idx: 29, label: '오늘' },
    ];
  }

  return { buckets, ticks, totalReviews, activeDays, avgPerDay, maxVal };
}

/**
 * Picks the highest-accuracy hour meeting a minimum review sample count (default 15)
 * so sparse outliers do not produce misleading focus insights.
 */
export function pickBestFocusHour(
  hours: readonly HourlyPoint[],
  minSamples = 15
): HourlyPoint | null {
  let best: HourlyPoint | null = null;
  for (const h of hours) {
    if (h.total < minSamples) continue;
    if (
      !best ||
      h.pct > best.pct ||
      (h.pct === best.pct && h.total > best.total)
    ) {
      best = h;
    }
  }
  return best;
}

export function calcTrueRetentionMetric(tr: TrueRetention | null | undefined): TrueRetentionMetric {
  if (!tr) return { pctText: '—', pct: null, passed: 0, total: 0 };
  const passed = (tr.youngPassed ?? 0) + (tr.maturePassed ?? 0);
  const failed = (tr.youngFailed ?? 0) + (tr.matureFailed ?? 0);
  const total = passed + failed;
  if (total === 0) return { pctText: '—', pct: null, passed: 0, total: 0 };
  const pct = Math.round((passed / total) * 100);
  return { pctText: `${pct}%`, pct, passed, total };
}

export function joinDeckSearchQuery(deckSearch: string, extraFilter: string): string {
  const a = deckSearch.trim();
  const b = extraFilter.trim();
  if (!a) return b;
  if (!b) return a;
  return `${a} ${b}`;
}
