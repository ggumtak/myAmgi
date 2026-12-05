import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import { toNumber } from '../../anki';
import { useApp } from '../../context/AppContext';
import {
  ActionMenu,
  ErrorState,
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconClose,
  IconFlame,
  IconStats,
  LoadingState,
} from '../../ui';
import { AnkiIframeView } from '../shared/AnkiIframeView';
import { Disclosure } from '../options/Disclosure';
import { ankiToday } from './statsDates';
import {
  buildFutureDueBuckets,
  buildReviewHistoryBuckets,
  calcTrueRetentionMetric,
  computeCardDistribution,
  computeWeeklyDelta,
  computeYearStreak,
  joinDeckSearchQuery,
  parseStatsDeckParam,
  pickBestFocusHour,
  sumReviewsEntry,
  type StatsPeriodKey,
  type StatsRangeDays,
} from './statsLogic';
import './stats.css';

type DeckScope =
  | { kind: 'all' }
  | { kind: 'id'; id: number }
  | { kind: 'name'; name: string };

const RANGE_OPTIONS: ReadonlyArray<{ value: StatsRangeDays; label: string }> = [
  { value: 7, label: '7일' },
  { value: 30, label: '30일' },
  { value: 90, label: '90일' },
  { value: 365, label: '1년' },
];

const PERIOD_OPTIONS: ReadonlyArray<{ value: StatsPeriodKey; label: string }> = [
  { value: 'oneMonth', label: '1개월' },
  { value: 'threeMonths', label: '3개월' },
  { value: 'oneYear', label: '1년' },
  { value: 'allTime', label: '전체' },
];

const MIN_FOCUS_HOUR_SAMPLES = 15;
/** Fetch 366 days (-365..0) so a 365-day streak is accurate even when today has 0 reviews yet. */
const STATS_FETCH_DAYS = 366;

function scopeFromHash(rawHash: string): DeckScope {
  const parsed = parseStatsDeckParam(rawHash);
  if (parsed?.deckId !== undefined) return { kind: 'id', id: parsed.deckId };
  if (parsed?.deckName) return { kind: 'name', name: parsed.deckName };
  return { kind: 'all' };
}

/** SVG path for a bar whose top corners are rounded (spec: rounded bar tops, flat base). */
function topRoundedBar(x: number, y: number, w: number, h: number, maxR = 6): string {
  const r = Math.max(0, Math.min(maxR, w / 2, h));
  const b = y + h;
  return (
    `M${x},${b}V${y + r}` +
    `Q${x},${y} ${x + r},${y}` +
    `H${x + w - r}` +
    `Q${x + w},${y} ${x + w},${y + r}` +
    `V${b}Z`
  );
}

/** Tile value: minutes only once past a minute ("12분", "1시간 5분"). */
function formatDurationShort(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}초`;
  const mins = Math.round(totalSec / 60);
  if (mins < 60) return `${mins}분`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}시간 ${remMins}분` : `${hrs}시간`;
}

function addDaysToDate(base: Date, offsetDays: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + offsetDays);
  return d;
}

function formatKoFullDate(d: Date): string {
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
}

function formatKoShortDate(d: Date): string {
  return `${d.getMonth() + 1}월 ${d.getDate()}일`;
}

interface HeatCell {
  offset: number;
  date: Date;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

interface HeatWeek {
  cells: Array<HeatCell | null>;
  monthLabel: string;
}

function computeHeatLevel(count: number, maxCount: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  const denom = Math.max(4, maxCount);
  const ratio = count / denom;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

export const StatsView: React.FC = () => {
  const { collectionVersion, navigate, registerBackHandler } = useApp();

  const [decks, setDecks] = useState<anki.DeckNameId[]>([]);
  const [deckScope, setDeckScope] = useState<DeckScope>(() =>
    typeof window !== 'undefined' ? scopeFromHash(window.location.hash) : { kind: 'all' }
  );
  const [selectedDeck, setSelectedDeck] = useState<string | null>(null);
  const [deckPickerOpen, setDeckPickerOpen] = useState(false);

  const [graphsData, setGraphsData] = useState<anki.GraphsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorLog, setLoadErrorLog] = useState<string | undefined>(undefined);

  const [futureRange, setFutureRange] = useState<StatsRangeDays>(30);
  const [reviewRange, setReviewRange] = useState<StatsRangeDays>(30);
  const [buttonPeriod, setButtonPeriod] = useState<StatsPeriodKey>('oneYear');
  const [hourPeriod, setHourPeriod] = useState<StatsPeriodKey>('oneYear');

  const [selectedHeatCell, setSelectedHeatCell] = useState<HeatCell | null>(null);
  const [selectedDueIdx, setSelectedDueIdx] = useState<number | null>(null);
  const [selectedReviewIdx, setSelectedReviewIdx] = useState<number | null>(null);
  const [selectedHour, setSelectedHour] = useState<number | null>(null);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [showOfficialIframe, setShowOfficialIframe] = useState(false);

  const heatScrollRef = useRef<HTMLDivElement | null>(null);
  const heatGridRef = useRef<HTMLDivElement | null>(null);
  const loadGenRef = useRef(0);

  // Sync deep link `#/stats?deck=<id>` on hashchange
  useEffect(() => {
    const onHashChange = () => {
      const hash = window.location.hash || '';
      const cleaned = hash.trim().replace(/^#/, '');
      const pathname = cleaned.split('?')[0].replace(/\/+$/, '');
      if (pathname === '/stats' || pathname === 'stats') {
        setDeckScope(scopeFromHash(hash));
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const searchQuery = selectedDeck ? anki.buildSearchTerm('deck', selectedDeck) : '';

  const loadStats = useCallback(async () => {
    const gen = ++loadGenRef.current;
    setLoading(true);
    setLoadError(null);
    setLoadErrorLog(undefined);
    try {
      const deckList = await anki.getDeckNames(false, true).catch(() => [] as anki.DeckNameId[]);
      if (gen !== loadGenRef.current) return;
      setDecks(deckList);

      let resolvedName: string | null = null;
      if (deckScope.kind === 'name') {
        resolvedName = deckScope.name;
      } else if (deckScope.kind === 'id') {
        const match = deckList.find((d) => toNumber(d.id) === deckScope.id);
        if (match?.name) {
          resolvedName = match.name;
        } else {
          const single = await anki.getDeck(deckScope.id).catch(() => null);
          if (gen !== loadGenRef.current) return;
          resolvedName = single?.name ?? null;
        }
      }

      setSelectedDeck(resolvedName);
      const effectiveSearch = resolvedName ? anki.buildSearchTerm('deck', resolvedName) : '';
      const statsRes = await anki.graphs(effectiveSearch, STATS_FETCH_DAYS);
      if (gen !== loadGenRef.current) return;

      setGraphsData(statsRes);
      setSelectedHeatCell(null);
      setSelectedDueIdx(null);
      setSelectedReviewIdx(null);
      setSelectedHour(null);
    } catch (err) {
      if (gen !== loadGenRef.current) return;
      setLoadError(
        err instanceof Error ? err.message : '통계 데이터를 불러오는 중 오류가 발생했습니다.'
      );
      setLoadErrorLog(err instanceof Error ? err.stack || err.message : String(err));
    } finally {
      if (gen === loadGenRef.current) {
        setLoading(false);
      }
    }
  }, [deckScope]);

  useEffect(() => {
    void loadStats();
  }, [loadStats, collectionVersion]);

  useEffect(() => {
    if (!showOfficialIframe) return;
    const unregisterBack = registerBackHandler(() => {
      setShowOfficialIframe(false);
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowOfficialIframe(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unregisterBack();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showOfficialIframe, registerBackHandler]);

  // Auto-scroll 1-year heatmap to the rightmost (most recent) week
  useEffect(() => {
    if (!loading && heatScrollRef.current) {
      const el = heatScrollRef.current;
      el.scrollLeft = el.scrollWidth;
    }
  }, [loading, graphsData]);

  const studyTodayDate = useMemo(
    () => ankiToday(new Date(), graphsData?.rolloverHour ?? 0),
    [graphsData]
  );

  // Build 365-day calendar heatmap + capped streaks (using 366 fetched days: -365..0)
  const heatmapInfo = useMemo(() => {
    const countMap = graphsData?.reviews?.count ?? {};
    const dayCounts = new Map<number, number>();
    let totalYearReviews = 0;
    let activeDays = 0;
    let maxCount = 0;

    // Fetch includes offset -365 for exact 365+ streak boundary detection.
    dayCounts.set(-365, sumReviewsEntry(countMap['-365']));
    for (let offset = -364; offset <= 0; offset++) {
      const c = sumReviewsEntry(countMap[String(offset)]);
      dayCounts.set(offset, c);
      totalYearReviews += c;
      if (c > 0) activeDays++;
      if (c > maxCount) maxCount = c;
    }

    const todayTotal = dayCounts.get(0) ?? 0;
    const streakInfo = computeYearStreak(dayCounts, 365, -365);

    // Group 365 days (-364..0) into Sunday..Saturday columns
    const startDate = addDaysToDate(studyTodayDate, -364);
    const startDow = startDate.getDay(); // 0=Sun..6=Sat
    const paddedSlots: Array<HeatCell | null> = [];
    const cellByOffset = new Map<number, HeatCell>();
    for (let i = 0; i < startDow; i++) {
      paddedSlots.push(null);
    }
    for (let offset = -364; offset <= 0; offset++) {
      const count = dayCounts.get(offset) ?? 0;
      const cell: HeatCell = {
        offset,
        date: addDaysToDate(studyTodayDate, offset),
        count,
        level: computeHeatLevel(count, maxCount),
      };
      paddedSlots.push(cell);
      cellByOffset.set(offset, cell);
    }
    while (paddedSlots.length % 7 !== 0) {
      paddedSlots.push(null);
    }

    const weeks: HeatWeek[] = [];
    let lastLabeledMonth = -1;
    const monthStarts: Array<{ weekIdx: number; month: number }> = [];
    for (let w = 0; w < paddedSlots.length; w += 7) {
      const cells = paddedSlots.slice(w, w + 7);
      const firstReal = cells.find((c): c is HeatCell => c !== null);
      if (firstReal) {
        const m = firstReal.date.getMonth();
        if (m !== lastLabeledMonth) {
          monthStarts.push({ weekIdx: weeks.length, month: m });
          lastLabeledMonth = m;
        }
      }
      weeks.push({ cells, monthLabel: '' });
    }

    for (let i = 0; i < monthStarts.length; i++) {
      const curr = monthStarts[i];
      const next = monthStarts[i + 1];
      if (next && next.weekIdx - curr.weekIdx < 3) {
        continue;
      }
      weeks[curr.weekIdx].monthLabel = `${curr.month + 1}월`;
    }

    return {
      weeks,
      cellByOffset,
      totalYearReviews,
      activeDays,
      todayTotal,
      currentStreak: streakInfo.currentStreak,
      currentCapped: streakInfo.currentCapped,
      longestStreak: streakInfo.longestStreak,
      longestCapped: streakInfo.longestCapped,
    };
  }, [graphsData, studyTodayDate]);

  // Weekly comparison (this week -6..0 vs previous week -13..-7)
  const weeklyDelta = useMemo(
    () => computeWeeklyDelta(graphsData?.reviews?.count),
    [graphsData]
  );

  // Review History (7 / 30 / 90 / 365 days stacked: learning / young / mature)
  const reviewHistory = useMemo(
    () => buildReviewHistoryBuckets(graphsData?.reviews?.count, studyTodayDate, reviewRange),
    [graphsData, studyTodayDate, reviewRange]
  );

  // Answer Button Distribution (selectable period: 1개월 / 3개월 / 1년 / 전체)
  const buttonStats = useMemo(() => {
    const src = graphsData?.buttons?.[buttonPeriod];
    const buildRow = (label: string, arr: number[] | null | undefined) => {
      const again = arr?.[0] ?? 0;
      const hard = arr?.[1] ?? 0;
      const good = arr?.[2] ?? 0;
      const easy = arr?.[3] ?? 0;
      const total = again + hard + good + easy;
      const passRate = total > 0 ? Math.round(((hard + good + easy) / total) * 100) : 0;
      return { label, again, hard, good, easy, total, passRate };
    };
    const rows = [
      buildRow('배우는 중', src?.learning),
      buildRow('익히는 중', src?.young),
      buildRow('장기 기억', src?.mature),
    ];
    const grandTotal = rows.reduce((acc, r) => acc + r.total, 0);
    return { rows, grandTotal };
  }, [graphsData, buttonPeriod]);

  // Hourly Breakdown (selectable period) + year-wide top focus hour insight (>=15 reviews)
  const hourlyStats = useMemo(() => {
    const raw = graphsData?.hours?.[hourPeriod] ?? [];
    const hours = Array.from({ length: 24 }, (_, h) => {
      const entry = raw[h];
      const total = entry?.total ?? 0;
      const correct = entry?.correct ?? 0;
      const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
      return { hour: h, total, correct, pct };
    });
    const activeHours = hours.filter((h) => h.total > 0);
    const bestHour = pickBestFocusHour(hours, MIN_FOCUS_HOUR_SAMPLES);
    return {
      hours,
      hasAny: activeHours.length > 0,
      bestHour,
    };
  }, [graphsData, hourPeriod]);

  const insightFocusHour = useMemo(() => {
    const raw = graphsData?.hours?.oneYear ?? graphsData?.hours?.allTime ?? [];
    const hours = Array.from({ length: 24 }, (_, h) => {
      const entry = raw[h];
      const total = entry?.total ?? 0;
      const correct = entry?.correct ?? 0;
      const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
      return { hour: h, total, correct, pct };
    });
    return pickBestFocusHour(hours, MIN_FOCUS_HOUR_SAMPLES);
  }, [graphsData]);

  // Future Due (7 / 30 / 90 / 365 days) + fixed 7-day & tomorrow counts for Today card
  const futureDueInfo = useMemo(() => {
    const fd = graphsData?.futureDue;
    const dueMap = fd?.futureDue ?? {};
    const built = buildFutureDueBuckets(dueMap, studyTodayDate, futureRange);
    const tomorrowCount = dueMap['1'] ?? 0;
    let next7Days = 0;
    for (let d = 1; d <= 7; d += 1) {
      next7Days += dueMap[String(d)] ?? 0;
    }
    const dailyLoad = Math.round(fd?.dailyLoad ?? built.avgPerDay);
    const guideVal =
      futureRange === 7 || futureRange === 30
        ? built.avgPerDay
        : Math.round(built.totalCount / Math.max(1, built.buckets.length));
    const maxVal = Math.max(built.maxVal, guideVal, 1);
    return {
      ...built,
      tomorrowCount,
      next7Days,
      dailyLoad,
      guideVal,
      maxVal,
      haveBacklog: Boolean(fd?.haveBacklog),
      hasAny: built.totalCount > 0,
    };
  }, [graphsData, studyTodayDate, futureRange]);

  // Card Counts distribution (accurate without inactive double-counting)
  const cardDist = useMemo(
    () => computeCardDistribution(graphsData?.cardCounts, includeInactive),
    [graphsData, includeInactive]
  );

  // Remembered cards metric (FSRS retrievability when available, else young+mature share)
  const rememberedSummary = useMemo(() => {
    const ret = graphsData?.retrievability;
    if (graphsData?.fsrs && ret && (ret.sumByCard ?? 0) > 0) {
      const avg = Math.round(ret.average ?? 0);
      return {
        label: '현재 기억 중인 카드',
        value: `약 ${Math.round(ret.sumByCard ?? 0).toLocaleString('ko-KR')}장`,
        sub: avg > 0 ? `평균 기억 확률 ${avg}%` : 'FSRS 예측 기준',
      };
    }
    const mastered = cardDist.young + cardDist.mature;
    const share = cardDist.shownTotal > 0 ? Math.round((mastered / cardDist.shownTotal) * 100) : 0;
    return {
      label: '익힘·장기 기억 카드',
      value: `${mastered.toLocaleString('ko-KR')}장`,
      sub: cardDist.shownTotal > 0 ? `활성 카드의 ${share}%` : '아직 복습 카드 없음',
    };
  }, [graphsData, cardDist]);

  const retention = graphsData?.trueRetention;
  const retentionRows = useMemo(
    () => [
      { key: 'today', label: '오늘', metric: calcTrueRetentionMetric(retention?.today) },
      { key: 'yesterday', label: '어제', metric: calcTrueRetentionMetric(retention?.yesterday) },
      { key: 'week', label: '최근 7일', metric: calcTrueRetentionMetric(retention?.week) },
      { key: 'month', label: '1개월', metric: calcTrueRetentionMetric(retention?.month) },
      { key: 'year', label: '1년', metric: calcTrueRetentionMetric(retention?.year) },
      { key: 'allTime', label: '전체', metric: calcTrueRetentionMetric(retention?.allTime) },
    ],
    [retention]
  );
  const hasRetentionData = retentionRows.some((r) => r.metric.total > 0);

  const today = graphsData?.today;
  const answerCount = today?.answerCount ?? 0;
  const answerMillis = today?.answerMillis ?? 0;
  const correctCount = today?.correctCount ?? 0;
  const avgSec = answerCount > 0 ? (answerMillis / 1000 / answerCount).toFixed(1) : '0';
  const correctPct = answerCount > 0 ? Math.round((correctCount / answerCount) * 100) : 0;

  const selectedDueBucket =
    selectedDueIdx !== null ? futureDueInfo.buckets[selectedDueIdx] ?? null : null;
  const selectedReviewBucket =
    selectedReviewIdx !== null ? reviewHistory.buckets[selectedReviewIdx] ?? null : null;

  const activeHeatOffset = selectedHeatCell?.offset ?? 0;

  const handleHeatKeyDown = (e: React.KeyboardEvent, cell: HeatCell) => {
    let delta = 0;
    if (e.key === 'ArrowLeft') delta = -7;
    else if (e.key === 'ArrowRight') delta = 7;
    else if (e.key === 'ArrowUp') delta = -1;
    else if (e.key === 'ArrowDown') delta = 1;
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelectedHeatCell(cell);
      return;
    } else {
      return;
    }
    const nextOffset = cell.offset + delta;
    const target = heatmapInfo.cellByOffset.get(nextOffset);
    if (!target) return;
    e.preventDefault();
    setSelectedHeatCell(target);
    const el = heatGridRef.current?.querySelector<HTMLElement>(
      `[data-heat-offset="${nextOffset}"]`
    );
    el?.focus();
  };

  const browseOverdue = () => {
    const q = joinDeckSearchQuery(searchQuery, 'is:due prop:due<0');
    navigate(`#/browse?q=${encodeURIComponent(q)}`);
  };

  const browseSuspended = () => {
    const q = joinDeckSearchQuery(searchQuery, 'is:suspended');
    navigate(`#/browse?q=${encodeURIComponent(q)}`);
  };

  const officialPath = searchQuery
    ? `/graphs?search=${encodeURIComponent(searchQuery)}`
    : '/graphs';

  const currentPeriodLabel =
    PERIOD_OPTIONS.find((p) => p.value === buttonPeriod)?.label ?? '1년';

  return (
    <div className="amgi-stats-page">
      {/* Scope Filter Bar */}
      <div className="amgi-stats-scope-bar" role="group" aria-label="통계 범위">
        <button
          type="button"
          className="amgi-chip amgi-stats-scope-chip"
          aria-pressed={selectedDeck === null}
          onClick={() => setDeckScope({ kind: 'all' })}
        >
          전체 덱
        </button>
        <button
          type="button"
          className="amgi-chip amgi-stats-scope-chip"
          aria-pressed={selectedDeck !== null}
          onClick={() => setDeckPickerOpen(true)}
        >
          <span className="amgi-stats-scope-chip-label">
            {selectedDeck ? `덱별: ${selectedDeck}` : '덱 선택'}
          </span>
          <IconChevronDown size={16} />
        </button>
      </div>

      {loading ? (
        <LoadingState label="통계를 계산하는 중…" />
      ) : loadError ? (
        <ErrorState
          title="통계를 불러오지 못했습니다"
          message={loadError}
          errorLog={loadErrorLog}
          onRetry={() => void loadStats()}
        />
      ) : (
        <>
          <div className="amgi-stats-grid">
            {/* Card 1: 오늘의 학습 요약 (single surface with internal dividers, no box-in-box) */}
            <section className="amgi-card amgi-stats-card amgi-stats-span-2">
              <div className="amgi-stats-card-head">
                <div>
                  <h2 className="amgi-stats-card-title">오늘</h2>
                </div>
                {selectedDeck && <span className="amgi-stats-badge">{selectedDeck}</span>}
              </div>

              <div className="amgi-stats-metric-grid">
                <div className="amgi-stats-metric-cell">
                  <span className="amgi-stats-metric-label">학습 카드</span>
                  <span className="amgi-stats-metric-val">
                    {answerCount.toLocaleString('ko-KR')}장
                  </span>
                  <span className="amgi-stats-metric-sub">
                    {answerCount === 0 ? '아직 학습 전' : '오늘 전체 응답'}
                  </span>
                </div>
                <div className="amgi-stats-metric-cell">
                  <span className="amgi-stats-metric-label">오늘 정답률 (전체)</span>
                  <span className="amgi-stats-metric-val">
                    {answerCount > 0 ? `${correctPct}%` : '—'}
                  </span>
                  <span className="amgi-stats-metric-sub">
                    {answerCount > 0
                      ? `${correctCount.toLocaleString('ko-KR')}/${answerCount.toLocaleString('ko-KR')}회`
                      : '학습 기록 없음'}
                  </span>
                </div>
                <div className="amgi-stats-metric-cell">
                  <span className="amgi-stats-metric-label">학습 시간</span>
                  <span className="amgi-stats-metric-val">{formatDurationShort(answerMillis)}</span>
                  <span className="amgi-stats-metric-sub">
                    {answerCount > 0 ? `카드당 ${avgSec}초` : '—'}
                  </span>
                </div>
                <div className="amgi-stats-metric-cell">
                  <span className="amgi-stats-metric-label">7일 내 복습 예정</span>
                  <span className="amgi-stats-metric-val">
                    {futureDueInfo.next7Days.toLocaleString('ko-KR')}장
                  </span>
                  <span className="amgi-stats-metric-sub">
                    내일 {futureDueInfo.tomorrowCount.toLocaleString('ko-KR')}장
                  </span>
                </div>
              </div>
            </section>

            {/* Card 1B: 학습 인사이트 (기억 중인 카드 · 주간 변화 · 최고 집중 시간대 · 바로가기) */}
            <section className="amgi-card amgi-stats-card amgi-stats-span-2">
              <div className="amgi-stats-insight-grid">
                <div className="amgi-stats-metric-cell">
                  <span className="amgi-stats-metric-label">{rememberedSummary.label}</span>
                  <span className="amgi-stats-metric-val">{rememberedSummary.value}</span>
                  <span className="amgi-stats-metric-sub">{rememberedSummary.sub}</span>
                </div>
                <div className="amgi-stats-metric-cell">
                  <span className="amgi-stats-metric-label">이번 주 학습량</span>
                  <span className="amgi-stats-metric-val">
                    {weeklyDelta.thisWeek.toLocaleString('ko-KR')}회
                  </span>
                  <span className="amgi-stats-metric-sub">
                    {weeklyDelta.prevWeek > 0
                      ? `지난 주 대비 ${weeklyDelta.diff >= 0 ? '+' : ''}${weeklyDelta.diff.toLocaleString('ko-KR')}회 (${
                          weeklyDelta.pctDelta !== null && weeklyDelta.pctDelta >= 0 ? '+' : ''
                        }${weeklyDelta.pctDelta}%)`
                      : weeklyDelta.thisWeek > 0
                        ? '지난 주 기록 없음'
                        : '최근 2주 기록 없음'}
                  </span>
                </div>
              </div>

              <div className="amgi-stats-insight-line">
                <IconClock size={16} />
                <span>
                  {insightFocusHour
                    ? `최고 집중 시간대는 ${insightFocusHour.hour}시 · 정답률 ${insightFocusHour.pct}% (${insightFocusHour.total.toLocaleString('ko-KR')}회 기준)`
                    : `시간대별 ${MIN_FOCUS_HOUR_SAMPLES}회 이상 기록이 쌓이면 최고 집중 시간대를 알려드려요`}
                </span>
              </div>

              {(futureDueInfo.haveBacklog || cardDist.suspended > 0) && (
                <div className="amgi-stats-quick-links">
                  {futureDueInfo.haveBacklog && (
                    <button
                      type="button"
                      className="amgi-chip amgi-stats-action-chip is-warn"
                      onClick={browseOverdue}
                    >
                      <span>밀린 카드 보기</span>
                      <IconChevronRight size={15} />
                    </button>
                  )}
                  {cardDist.suspended > 0 && (
                    <button
                      type="button"
                      className="amgi-chip amgi-stats-action-chip"
                      onClick={browseSuspended}
                    >
                      <span>일시 중지 카드 보기 ({cardDist.suspended.toLocaleString('ko-KR')}장)</span>
                      <IconChevronRight size={15} />
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* Card 2: 1년 학습 잔디 */}
            <section className="amgi-card amgi-stats-card amgi-stats-span-2">
              <div className="amgi-stats-card-head">
                <div>
                  <h2 className="amgi-stats-card-title">1년 학습 잔디</h2>
                  <p className="amgi-stats-card-sub">
                    지난 1년간 {heatmapInfo.totalYearReviews.toLocaleString('ko-KR')}번 복습 ·{' '}
                    {heatmapInfo.activeDays.toLocaleString('ko-KR')}일 학습
                  </p>
                </div>
                <div className="amgi-heat-chips">
                  <span className="amgi-chip amgi-heat-chip">
                    <span className="amgi-heat-chip-label">오늘</span>
                    <span className="amgi-heat-chip-val tabular">
                      {heatmapInfo.todayTotal.toLocaleString('ko-KR')}장
                    </span>
                  </span>
                  <span
                    className={`amgi-chip amgi-heat-chip ${
                      heatmapInfo.currentStreak > 0 ? 'is-streak' : ''
                    }`.trim()}
                  >
                    <IconFlame size={15} />
                    <span className="amgi-heat-chip-label">연속</span>
                    <span className="amgi-heat-chip-val tabular">
                      {heatmapInfo.currentStreak}
                      {heatmapInfo.currentCapped ? '+' : ''}일
                    </span>
                  </span>
                  <span className="amgi-chip amgi-heat-chip">
                    <span className="amgi-heat-chip-label">최장</span>
                    <span className="amgi-heat-chip-val tabular">
                      {heatmapInfo.longestStreak}
                      {heatmapInfo.longestCapped ? '+' : ''}일
                    </span>
                  </span>
                </div>
              </div>

              <div className="amgi-heat-wrap">
                <div className="amgi-heat-weekdays" aria-hidden="true">
                  <span className="amgi-heat-weekday-spacer" />
                  <span className="amgi-heat-weekday" />
                  <span className="amgi-heat-weekday">월</span>
                  <span className="amgi-heat-weekday" />
                  <span className="amgi-heat-weekday">수</span>
                  <span className="amgi-heat-weekday" />
                  <span className="amgi-heat-weekday">금</span>
                  <span className="amgi-heat-weekday" />
                </div>

                <div className="amgi-heat-scroll" ref={heatScrollRef}>
                  <div className="amgi-heat-inner">
                    <div className="amgi-heat-months" aria-hidden="true">
                      {heatmapInfo.weeks.map((week, wIdx) => (
                        <span key={wIdx} className="amgi-heat-month-cell">
                          {week.monthLabel}
                        </span>
                      ))}
                    </div>
                    <div
                      ref={heatGridRef}
                      className="amgi-heat-grid"
                      role="grid"
                      aria-label="1년 학습 잔디"
                    >
                      {heatmapInfo.weeks.map((week, wIdx) => (
                        <div key={wIdx} className="amgi-heat-col" role="row">
                          {week.cells.map((cell, dIdx) =>
                            cell === null ? (
                              <span
                                key={`pad-${wIdx}-${dIdx}`}
                                className="amgi-heat-cell is-pad"
                                aria-hidden="true"
                              />
                            ) : (
                              <span
                                key={cell.offset}
                                role="gridcell"
                                tabIndex={cell.offset === activeHeatOffset ? 0 : -1}
                                data-heat-offset={cell.offset}
                                data-level={cell.level}
                                aria-selected={selectedHeatCell?.offset === cell.offset}
                                className={`amgi-heat-cell level-${cell.level} ${
                                  cell.offset === 0 ? 'is-today' : ''
                                } ${
                                  selectedHeatCell?.offset === cell.offset ? 'is-selected' : ''
                                }`.trim()}
                                aria-label={`${formatKoFullDate(cell.date)}${
                                  cell.offset === 0 ? ' (오늘)' : ''
                                } ${cell.count}장 학습`}
                                onClick={() => setSelectedHeatCell(cell)}
                                onKeyDown={(e) => handleHeatKeyDown(e, cell)}
                              />
                            )
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="amgi-heat-footer">
                <span className="amgi-heat-inspect" aria-live="polite">
                  {selectedHeatCell
                    ? `${formatKoFullDate(selectedHeatCell.date)}${
                        selectedHeatCell.offset === 0 ? ' (오늘)' : ''
                      } · ${selectedHeatCell.count.toLocaleString('ko-KR')}장 학습`
                    : '날짜 칸을 누르면 상세 기록을 볼 수 있어요'}
                </span>
                <span className="amgi-heat-legend" aria-hidden="true">
                  <span>적음</span>
                  <span className="amgi-heat-legend-box level-0" />
                  <span className="amgi-heat-legend-box level-1" />
                  <span className="amgi-heat-legend-box level-2" />
                  <span className="amgi-heat-legend-box level-3" />
                  <span className="amgi-heat-legend-box level-4" />
                  <span>많음</span>
                </span>
              </div>
            </section>

            {/* Card 3: 앞으로 복습 예정 (7일 / 30일 / 90일 / 1년) */}
            <section className="amgi-card amgi-stats-card amgi-stats-span-2">
              <div className="amgi-stats-card-head">
                <div>
                  <h2 className="amgi-stats-card-title">
                    앞으로 {futureRange === 365 ? '1년' : `${futureRange}일`} 복습 예정
                  </h2>
                  <p className="amgi-stats-card-sub">
                    합계 {futureDueInfo.totalCount.toLocaleString('ko-KR')}장 · 하루 평균{' '}
                    {futureDueInfo.avgPerDay.toLocaleString('ko-KR')}장
                  </p>
                </div>
                <div className="amgi-stats-range-bar" role="group" aria-label="복습 예정 기간">
                  {RANGE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className="amgi-chip amgi-stats-range-chip"
                      aria-pressed={futureRange === opt.value}
                      onClick={() => {
                        setFutureRange(opt.value);
                        setSelectedDueIdx(null);
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {!futureDueInfo.hasAny ? (
                <div className="amgi-future-empty">앞으로 예정된 복습 카드가 없습니다.</div>
              ) : (
                <>
                  <div className="amgi-future-svg-wrap">
                    <svg
                      className="amgi-future-svg"
                      viewBox="0 0 420 156"
                      role="img"
                      aria-label={`앞으로 ${futureRange === 365 ? '1년' : `${futureRange}일`} 복습 예정 막대 그래프`}
                    >
                      {(() => {
                        const plotLeft = 10;
                        const plotRight = 410;
                        const plotTop = 24;
                        const plotBottom = 124;
                        const plotH = plotBottom - plotTop;
                        const plotW = plotRight - plotLeft;
                        const n = futureDueInfo.buckets.length;
                        const slotW = plotW / n;
                        const barW = Math.max(5, Math.min(34, slotW - 3));
                        const avgY =
                          plotBottom -
                          Math.min(1, futureDueInfo.guideVal / futureDueInfo.maxVal) * plotH;
                        const avgLabelY = avgY < plotTop + 14 ? avgY + 14 : avgY - 5;

                        return (
                          <>
                            <text
                              x={plotLeft}
                              y={14}
                              textAnchor="start"
                              className="amgi-future-axis-text"
                            >
                              최대 {futureDueInfo.maxVal.toLocaleString('ko-KR')}장
                            </text>
                            <line
                              x1={plotLeft}
                              x2={plotRight}
                              y1={plotBottom + 1}
                              y2={plotBottom + 1}
                              className="amgi-chart-axis"
                            />
                            <line
                              x1={plotLeft}
                              x2={plotRight}
                              y1={avgY}
                              y2={avgY}
                              className="amgi-future-guide"
                            />
                            <text
                              x={plotRight}
                              y={avgLabelY}
                              textAnchor="end"
                              className="amgi-future-axis-text"
                            >
                              {futureRange === 7 || futureRange === 30
                                ? `평균 ${futureDueInfo.guideVal.toLocaleString('ko-KR')}장`
                                : `구간 평균 ${futureDueInfo.guideVal.toLocaleString('ko-KR')}장`}
                            </text>

                            {futureDueInfo.buckets.map((b, idx) => {
                              const barH =
                                b.count > 0
                                  ? Math.max(3, (b.count / futureDueInfo.maxVal) * plotH)
                                  : 0;
                              const x = plotLeft + idx * slotW + (slotW - barW) / 2;
                              const y = plotBottom - barH;
                              return (
                                <g key={b.idx}>
                                  {barH > 0 && (
                                    <path
                                      d={topRoundedBar(x, y, barW, barH)}
                                      className={`amgi-future-bar ${
                                        b.isToday ? 'is-today' : ''
                                      } ${selectedDueIdx === b.idx ? 'is-selected' : ''}`}
                                    />
                                  )}
                                  <rect
                                    x={plotLeft + idx * slotW}
                                    y={plotTop}
                                    width={slotW}
                                    height={plotH + 10}
                                    className="amgi-chart-hit"
                                    onClick={() => setSelectedDueIdx(b.idx)}
                                  />
                                </g>
                              );
                            })}

                            {futureDueInfo.ticks.map((tick) => (
                              <text
                                key={tick.idx}
                                x={plotLeft + tick.idx * slotW + slotW / 2}
                                y={145}
                                textAnchor={
                                  tick.idx === 0
                                    ? 'start'
                                    : tick.idx === n - 1
                                      ? 'end'
                                      : 'middle'
                                }
                                className="amgi-future-axis-text"
                              >
                                {tick.label}
                              </text>
                            ))}
                          </>
                        );
                      })()}
                    </svg>
                  </div>
                  <div className="amgi-heat-inspect" aria-live="polite">
                    {selectedDueBucket
                      ? selectedDueBucket.startDay === selectedDueBucket.endDay
                        ? `${
                            selectedDueBucket.startDay === 0
                              ? '오늘'
                              : `${selectedDueBucket.startDay}일 뒤`
                          } (${formatKoShortDate(selectedDueBucket.startDate)}) · 복습 예정 ${selectedDueBucket.count.toLocaleString('ko-KR')}장`
                        : `${formatKoShortDate(selectedDueBucket.startDate)} ~ ${formatKoShortDate(
                            selectedDueBucket.endDate
                          )} (+${selectedDueBucket.startDay}~${selectedDueBucket.endDay}일) · 복습 예정 ${selectedDueBucket.count.toLocaleString('ko-KR')}장`
                      : '막대를 누르면 날짜별 복습 예정 카드 수를 볼 수 있어요'}
                  </div>
                </>
              )}
            </section>
          </div>

          <Disclosure
            className="amgi-stats-more"
            title="자세한 통계"
            hint="숙련도 · 학습량 추이 · 답변 버튼 · 시간대 · 기억률"
          >
            <div className="amgi-stats-grid">
              {/* Card 4: 카드 숙련도 분포 */}
              <section className="amgi-card amgi-stats-card">
                <div className="amgi-stats-card-head">
                  <div>
                    <h2 className="amgi-stats-card-title">카드 숙련도 분포</h2>
                    <p className="amgi-stats-card-sub">
                      {includeInactive
                        ? `전체 카드 ${cardDist.totalCards.toLocaleString('ko-KR')}장`
                        : cardDist.suspended + cardDist.buried > 0
                          ? `활성 ${cardDist.shownTotal.toLocaleString('ko-KR')}장 · 전체 ${cardDist.grandTotal.toLocaleString('ko-KR')}장`
                          : `전체 카드 ${cardDist.shownTotal.toLocaleString('ko-KR')}장`}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="amgi-chip amgi-stats-filter-chip"
                    aria-pressed={includeInactive}
                    onClick={() => setIncludeInactive((prev) => !prev)}
                  >
                    중단·미룬 카드 포함
                  </button>
                </div>

                <div className="amgi-maturity-bar" aria-label="카드 숙련도 비율 막대">
                  {cardDist.shownTotal > 0 && (
                    <>
                      {cardDist.newCards > 0 && (
                        <div
                          className="amgi-maturity-seg amgi-maturity-seg--new"
                          style={{ width: `${(cardDist.newCards / cardDist.shownTotal) * 100}%` }}
                        />
                      )}
                      {cardDist.learning > 0 && (
                        <div
                          className="amgi-maturity-seg amgi-maturity-seg--learning"
                          style={{ width: `${(cardDist.learning / cardDist.shownTotal) * 100}%` }}
                        />
                      )}
                      {cardDist.young > 0 && (
                        <div
                          className="amgi-maturity-seg amgi-maturity-seg--young"
                          style={{ width: `${(cardDist.young / cardDist.shownTotal) * 100}%` }}
                        />
                      )}
                      {cardDist.mature > 0 && (
                        <div
                          className="amgi-maturity-seg amgi-maturity-seg--mature"
                          style={{ width: `${(cardDist.mature / cardDist.shownTotal) * 100}%` }}
                        />
                      )}
                    </>
                  )}
                </div>

                <div className="amgi-maturity-legend">
                  <div className="amgi-maturity-row">
                    <span className="amgi-maturity-left">
                      <span className="amgi-maturity-swatch amgi-maturity-swatch--new" />
                      <span className="amgi-maturity-name">새 카드</span>
                      <span className="amgi-maturity-hint">아직 안 본 카드</span>
                    </span>
                    <span className="amgi-maturity-count">
                      {cardDist.newCards.toLocaleString('ko-KR')}장 ({cardDist.pct(cardDist.newCards)}%)
                    </span>
                  </div>

                  <div className="amgi-maturity-row">
                    <span className="amgi-maturity-left">
                      <span className="amgi-maturity-swatch amgi-maturity-swatch--learning" />
                      <span className="amgi-maturity-name">배우는 중</span>
                      <span className="amgi-maturity-hint">초기 암기 단계</span>
                    </span>
                    <span className="amgi-maturity-count">
                      {cardDist.learning.toLocaleString('ko-KR')}장 ({cardDist.pct(cardDist.learning)}%)
                    </span>
                  </div>

                  <div className="amgi-maturity-row">
                    <span className="amgi-maturity-left">
                      <span className="amgi-maturity-swatch amgi-maturity-swatch--young" />
                      <span className="amgi-maturity-name">익히는 중</span>
                      <span className="amgi-maturity-hint">간격 21일 미만</span>
                    </span>
                    <span className="amgi-maturity-count">
                      {cardDist.young.toLocaleString('ko-KR')}장 ({cardDist.pct(cardDist.young)}%)
                    </span>
                  </div>

                  <div className="amgi-maturity-row">
                    <span className="amgi-maturity-left">
                      <span className="amgi-maturity-swatch amgi-maturity-swatch--mature" />
                      <span className="amgi-maturity-name">장기 기억</span>
                      <span className="amgi-maturity-hint">간격 21일 이상</span>
                    </span>
                    <span className="amgi-maturity-count">
                      {cardDist.mature.toLocaleString('ko-KR')}장 ({cardDist.pct(cardDist.mature)}%)
                    </span>
                  </div>
                </div>

                {(includeInactive || cardDist.suspended > 0 || cardDist.buried > 0) && (
                  <div className="amgi-maturity-inactive">
                    <span>
                      일시 중단: {cardDist.suspended.toLocaleString('ko-KR')}장 · 오늘 미룸:{' '}
                      {cardDist.buried.toLocaleString('ko-KR')}장
                    </span>
                    {cardDist.suspended > 0 && (
                      <button
                        type="button"
                        className="amgi-chip amgi-stats-action-chip"
                        onClick={browseSuspended}
                      >
                        <span>일시 중지 카드 보기</span>
                        <IconChevronRight size={15} />
                      </button>
                    )}
                  </div>
                )}
              </section>

              {/* Card 5: 학습량 추이 (7일 / 30일 / 90일 / 1년) */}
              <section className="amgi-card amgi-stats-card amgi-stats-span-2">
                <div className="amgi-stats-card-head">
                  <div>
                    <h2 className="amgi-stats-card-title">
                      최근 {reviewRange === 365 ? '1년' : `${reviewRange}일`} 학습량 추이
                    </h2>
                    <p className="amgi-stats-card-sub">
                      총 {reviewHistory.totalReviews.toLocaleString('ko-KR')}회 복습 ·{' '}
                      {reviewHistory.activeDays.toLocaleString('ko-KR')}일 활동 · 일 평균{' '}
                      {reviewHistory.avgPerDay.toLocaleString('ko-KR')}회
                    </p>
                  </div>
                  <div className="amgi-stats-range-bar" role="group" aria-label="학습량 추이 기간">
                    {RANGE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className="amgi-chip amgi-stats-range-chip"
                        aria-pressed={reviewRange === opt.value}
                        onClick={() => {
                          setReviewRange(opt.value);
                          setSelectedReviewIdx(null);
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {reviewHistory.totalReviews === 0 ? (
                  <div className="amgi-future-empty">
                    선택한 기간 동안 복습 기록이 없습니다.
                  </div>
                ) : (
                  <>
                    <div className="amgi-future-svg-wrap">
                      <svg
                        className="amgi-future-svg"
                        viewBox="0 0 420 156"
                        role="img"
                        aria-label={`최근 ${reviewRange === 365 ? '1년' : `${reviewRange}일`} 학습량 막대 그래프`}
                      >
                        {(() => {
                          const plotLeft = 10;
                          const plotRight = 410;
                          const plotTop = 24;
                          const plotBottom = 124;
                          const plotH = plotBottom - plotTop;
                          const plotW = plotRight - plotLeft;
                          const n = reviewHistory.buckets.length;
                          const slotW = plotW / n;
                          const barW = Math.max(5, Math.min(34, slotW - 3));

                          return (
                            <>
                              <text
                                x={plotLeft}
                                y={14}
                                textAnchor="start"
                                className="amgi-future-axis-text"
                              >
                                최대 {reviewHistory.maxVal.toLocaleString('ko-KR')}회
                              </text>
                              <line
                                x1={plotLeft}
                                x2={plotRight}
                                y1={plotBottom + 1}
                                y2={plotBottom + 1}
                                className="amgi-chart-axis"
                              />
                              {reviewHistory.buckets.map((d) => {
                                const x = plotLeft + d.idx * slotW + (slotW - barW) / 2;
                                const matureH = (d.mature / reviewHistory.maxVal) * plotH;
                                const youngH = (d.young / reviewHistory.maxVal) * plotH;
                                const learnH = (d.learning / reviewHistory.maxVal) * plotH;
                                const yMature = plotBottom - matureH;
                                const yYoung = yMature - youngH;
                                const yLearn = yYoung - learnH;
                                const isSel = selectedReviewIdx === d.idx;
                                const top = learnH > 0 ? 'learn' : youngH > 0 ? 'young' : 'mature';
                                const seg = (
                                  kind: 'mature' | 'young' | 'learn',
                                  y: number,
                                  h: number
                                ) => {
                                  const cls = `amgi-rev-bar amgi-rev-bar--${kind} ${isSel ? 'is-selected' : ''}`;
                                  const hh = Math.max(2, h);
                                  const yy = Math.min(y, plotBottom - hh);
                                  return top === kind ? (
                                    <path d={topRoundedBar(x, yy, barW, hh)} className={cls} />
                                  ) : (
                                    <rect x={x} y={yy} width={barW} height={hh} className={cls} />
                                  );
                                };
                                return (
                                  <g key={d.idx}>
                                    {matureH > 0 && seg('mature', yMature, matureH)}
                                    {youngH > 0 && seg('young', yYoung, youngH)}
                                    {learnH > 0 && seg('learn', yLearn, learnH)}
                                    <rect
                                      x={plotLeft + d.idx * slotW}
                                      y={plotTop}
                                      width={slotW}
                                      height={plotH + 10}
                                      className="amgi-chart-hit"
                                      onClick={() => setSelectedReviewIdx(d.idx)}
                                    />
                                  </g>
                                );
                              })}
                              {reviewHistory.ticks.map((tick) => (
                                <text
                                  key={tick.idx}
                                  x={plotLeft + tick.idx * slotW + slotW / 2}
                                  y={145}
                                  textAnchor={
                                    tick.idx === 0
                                      ? 'start'
                                      : tick.idx === n - 1
                                        ? 'end'
                                        : 'middle'
                                  }
                                  className="amgi-future-axis-text"
                                >
                                  {tick.label}
                                </text>
                              ))}
                            </>
                          );
                        })()}
                      </svg>
                    </div>

                    <div className="amgi-heat-footer">
                      <span className="amgi-heat-inspect" aria-live="polite">
                        {selectedReviewBucket
                          ? selectedReviewBucket.startOffset === selectedReviewBucket.endOffset
                            ? `${formatKoShortDate(selectedReviewBucket.startDate)} · 총 ${selectedReviewBucket.total.toLocaleString('ko-KR')}회 (학습 ${selectedReviewBucket.learning} · 익힘 ${selectedReviewBucket.young} · 장기 ${selectedReviewBucket.mature})`
                            : `${formatKoShortDate(selectedReviewBucket.startDate)} ~ ${formatKoShortDate(
                                selectedReviewBucket.endDate
                              )} · 총 ${selectedReviewBucket.total.toLocaleString('ko-KR')}회 (학습 ${selectedReviewBucket.learning} · 익힘 ${selectedReviewBucket.young} · 장기 ${selectedReviewBucket.mature})`
                          : '막대를 누르면 날짜별 세부 학습량을 볼 수 있어요'}
                      </span>
                      <span className="amgi-rev-legend">
                        <span>
                          <i className="amgi-rev-dot amgi-rev-dot--learn" />
                          학습
                        </span>
                        <span>
                          <i className="amgi-rev-dot amgi-rev-dot--young" />
                          익힘
                        </span>
                        <span>
                          <i className="amgi-rev-dot amgi-rev-dot--mature" />
                          장기
                        </span>
                      </span>
                    </div>
                  </>
                )}
              </section>

              {/* Card 6: 답변 버튼 분포 */}
              <section className="amgi-card amgi-stats-card">
                <div className="amgi-stats-card-head">
                  <div>
                    <h2 className="amgi-stats-card-title">답변 버튼 분포</h2>
                    <p className="amgi-stats-card-sub">
                      {currentPeriodLabel} 기준 총 {buttonStats.grandTotal.toLocaleString('ko-KR')}회 응답
                    </p>
                  </div>
                  <div className="amgi-stats-range-bar" role="group" aria-label="답변 버튼 기간">
                    {PERIOD_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className="amgi-chip amgi-stats-range-chip"
                        aria-pressed={buttonPeriod === opt.value}
                        onClick={() => setButtonPeriod(opt.value)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {buttonStats.grandTotal === 0 ? (
                  <div className="amgi-future-empty">선택한 기간에 답변 버튼 기록이 없습니다.</div>
                ) : (
                  <div className="amgi-btn-dist-list">
                    {buttonStats.rows.map((row) => (
                      <div key={row.label} className="amgi-btn-dist-row">
                        <div className="amgi-btn-dist-top">
                          <span className="amgi-btn-dist-name">{row.label}</span>
                          <span className="amgi-btn-dist-pass">
                            {row.total > 0
                              ? `정답 ${row.passRate}% (${row.total.toLocaleString('ko-KR')}회)`
                              : '기록 없음'}
                          </span>
                        </div>
                        <div className="amgi-btn-dist-bar">
                          {row.total > 0 && (
                            <>
                              {row.again > 0 && (
                                <span
                                  className="amgi-btn-dist-seg amgi-btn-dist-seg--again"
                                  style={{ width: `${(row.again / row.total) * 100}%` }}
                                />
                              )}
                              {row.hard > 0 && (
                                <span
                                  className="amgi-btn-dist-seg amgi-btn-dist-seg--hard"
                                  style={{ width: `${(row.hard / row.total) * 100}%` }}
                                />
                              )}
                              {row.good > 0 && (
                                <span
                                  className="amgi-btn-dist-seg amgi-btn-dist-seg--good"
                                  style={{ width: `${(row.good / row.total) * 100}%` }}
                                />
                              )}
                              {row.easy > 0 && (
                                <span
                                  className="amgi-btn-dist-seg amgi-btn-dist-seg--easy"
                                  style={{ width: `${(row.easy / row.total) * 100}%` }}
                                />
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                    <div className="amgi-rev-legend">
                      <span>
                        <i className="amgi-rev-dot amgi-btn-dot--again" />
                        다시
                      </span>
                      <span>
                        <i className="amgi-rev-dot amgi-btn-dot--hard" />
                        어려움
                      </span>
                      <span>
                        <i className="amgi-rev-dot amgi-btn-dot--good" />
                        알맞음
                      </span>
                      <span>
                        <i className="amgi-rev-dot amgi-btn-dot--easy" />
                        쉬움
                      </span>
                    </div>
                  </div>
                )}
              </section>

              {/* Card 7: 시간대별 학습 정답률 */}
              <section className="amgi-card amgi-stats-card">
                <div className="amgi-stats-card-head">
                  <div>
                    <h2 className="amgi-stats-card-title">시간대별 정답률</h2>
                    <p className="amgi-stats-card-sub">
                      {hourlyStats.bestHour
                        ? `최고 집중 시간: ${hourlyStats.bestHour.hour}시 (${hourlyStats.bestHour.pct}% · ${hourlyStats.bestHour.total.toLocaleString('ko-KR')}회)`
                        : '어느 시간대에 집중력이 가장 높은지 보여줍니다'}
                    </p>
                  </div>
                  <div className="amgi-stats-range-bar" role="group" aria-label="시간대별 기간">
                    {PERIOD_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className="amgi-chip amgi-stats-range-chip"
                        aria-pressed={hourPeriod === opt.value}
                        onClick={() => {
                          setHourPeriod(opt.value);
                          setSelectedHour(null);
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {!hourlyStats.hasAny ? (
                  <div className="amgi-future-empty">선택한 기간에 시간대별 기록이 없습니다.</div>
                ) : (
                  <>
                    <div className="amgi-future-svg-wrap">
                      <svg
                        className="amgi-future-svg"
                        viewBox="0 0 380 150"
                        role="img"
                        aria-label="시간대별 학습 정답률 막대 그래프"
                      >
                        {(() => {
                          const plotLeft = 10;
                          const plotRight = 370;
                          const plotTop = 22;
                          const plotBottom = 120;
                          const plotH = plotBottom - plotTop;
                          const plotW = plotRight - plotLeft;
                          const slotW = plotW / 24;
                          const barW = Math.max(6, slotW - 3);
                          const guide80Y = plotBottom - 0.8 * plotH;
                          return (
                            <>
                              <line
                                x1={plotLeft}
                                x2={plotRight}
                                y1={plotBottom + 1}
                                y2={plotBottom + 1}
                                className="amgi-chart-axis"
                              />
                              <line
                                x1={plotLeft}
                                x2={plotRight}
                                y1={guide80Y}
                                y2={guide80Y}
                                className="amgi-future-guide"
                              />
                              <text
                                x={plotRight}
                                y={guide80Y - 5}
                                textAnchor="end"
                                className="amgi-future-axis-text"
                              >
                                80%
                              </text>
                              {hourlyStats.hours.map((h) => {
                                const barH = h.total > 0 ? Math.max(4, (h.pct / 100) * plotH) : 0;
                                const x = plotLeft + h.hour * slotW + (slotW - barW) / 2;
                                const y = plotBottom - barH;
                                return (
                                  <g key={h.hour}>
                                    {barH > 0 && (
                                      <path
                                        d={topRoundedBar(x, y, barW, barH)}
                                        className={`amgi-hour-bar ${selectedHour === h.hour ? 'is-selected' : ''}`}
                                      />
                                    )}
                                    <rect
                                      x={plotLeft + h.hour * slotW}
                                      y={plotTop}
                                      width={slotW}
                                      height={plotH + 8}
                                      className="amgi-chart-hit"
                                      onClick={() => setSelectedHour(h.hour)}
                                    />
                                  </g>
                                );
                              })}
                              {[0, 6, 12, 18, 23].map((hr) => (
                                <text
                                  key={hr}
                                  x={plotLeft + hr * slotW + slotW / 2}
                                  y={140}
                                  textAnchor={hr === 0 ? 'start' : hr === 23 ? 'end' : 'middle'}
                                  className="amgi-future-axis-text"
                                >
                                  {hr}시
                                </text>
                              ))}
                            </>
                          );
                        })()}
                      </svg>
                    </div>
                    <div className="amgi-heat-inspect" aria-live="polite">
                      {selectedHour !== null && hourlyStats.hours[selectedHour]
                        ? (() => {
                            const h = hourlyStats.hours[selectedHour];
                            return h.total > 0
                              ? `${h.hour}시 · 정답률 ${h.pct}% (${h.correct}/${h.total}회)`
                              : `${h.hour}시 · 학습 기록 없음`;
                          })()
                        : '시간대 막대를 누르면 상세 정답률을 볼 수 있어요'}
                    </div>
                  </>
                )}
              </section>

              {/* Card 8 (Optional): 복습 기억률 (True Retention) — single surface, 6 periods */}
              {hasRetentionData && (
                <section className="amgi-card amgi-stats-card amgi-stats-span-2">
                  <div className="amgi-stats-card-head">
                    <div>
                      <h2 className="amgi-stats-card-title">복습 기억률 (True Retention)</h2>
                      <p className="amgi-stats-card-sub">
                        새 카드를 제외하고 복습 카드만 집계한 실제 기억률입니다
                      </p>
                    </div>
                  </div>
                  <div className="amgi-retention-strip">
                    {retentionRows.map((row) => (
                      <div key={row.key} className="amgi-retention-cell">
                        <span className="amgi-retention-label">{row.label}</span>
                        <span className="amgi-retention-val">{row.metric.pctText}</span>
                        <span className="amgi-retention-count tabular">
                          {row.metric.total > 0
                            ? `${row.metric.total.toLocaleString('ko-KR')}회`
                            : '기록 없음'}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>

            {/* Bottom Toggle Card: Anki 상세 통계 원본 보기 */}
            <div className="amgi-card amgi-stats-official-card">
              <div className="amgi-stats-official-text">
                <div className="amgi-stats-official-title">Anki 원본 통계</div>
                <div className="amgi-stats-official-desc">
                  복습 간격 · 난이도 · 추가한 카드 등 모든 그래프
                </div>
              </div>
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary"
                onClick={() => setShowOfficialIframe(true)}
              >
                <IconStats size={17} />
                <span>원본 보기</span>
                <IconChevronRight size={16} />
              </button>
            </div>
          </Disclosure>
        </>
      )}

      {/* Clean full-height official Anki graphs overlay (no double topbar / no duplicate back btn) */}
      {showOfficialIframe && (
        <div
          className="amgi-stats-official-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Anki 원본 통계"
        >
          <div className="amgi-stats-official-bar">
            <h2 className="amgi-stats-official-bar-title">
              Anki 원본 통계{selectedDeck ? ` · ${selectedDeck}` : ''}
            </h2>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary amgi-btn-sm"
              onClick={() => setShowOfficialIframe(false)}
              aria-label="원본 통계 닫기"
            >
              <IconClose size={18} />
              <span>간편 통계로</span>
            </button>
          </div>
          <AnkiIframeView
            path={officialPath}
            title="Anki 원본 통계"
            showTopBar={false}
            onClose={() => setShowOfficialIframe(false)}
            className="amgi-stats-official-frame"
          />
        </div>
      )}

      {/* Deck Picker Sheet */}
      <ActionMenu
        open={deckPickerOpen}
        onClose={() => setDeckPickerOpen(false)}
        title="통계를 볼 덱 선택"
        items={[
          {
            id: '__all__',
            label: '전체 덱',
            selected: selectedDeck === null,
            onSelect: () => setDeckScope({ kind: 'all' }),
          },
          ...decks.map((d) => ({
            id: String(toNumber(d.id)),
            label: d.name || '덱',
            selected: selectedDeck === d.name,
            onSelect: () =>
              setDeckScope(d.name ? { kind: 'name', name: d.name } : { kind: 'all' }),
          })),
        ]}
      />
    </div>
  );
};
