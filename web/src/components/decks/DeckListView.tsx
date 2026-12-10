import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import * as host from '../../host';
import { useApp } from '../../context/AppContext';
import {
  DAILY_GOAL_CARD_PRESETS,
  resolveDailyGoal,
  type DailyGoalMode,
} from '../../studyPrefs';
import { useKeptScroll } from './useKeptScroll';
import {
  EmptyState,
  ErrorState,
  IconCheck,
  IconChevronDown,
  IconClose,
  IconDeck,
  IconEdit,
  IconFlame,
  IconFolder,
  IconMore,
  IconRefresh,
  IconSearch,
  IconSort,
  IconStats,
  IconTarget,
  IconUpload,
  LoadingState,
  Ring,
  SheetOrDialog,
  deckToneClass,
  setHomeStreak,
  useToast,
} from '../../ui';
import { DeckTile } from './DeckBadge';
import { useDeckActions } from './DeckActions';
import {
  STREAK_FETCH_DAYS,
  STREAK_WINDOW_DAYS,
  computeAverageMsPerCard,
  computeDailyGoalProgress,
  computeHomeStreakMetrics,
  filterAndSortDeckGroups,
  formatEstimatedMinutesKo,
  pickHeroDeck,
  rowDueCount,
  studyDayKey,
  type DeckGroup,
  type DeckSortMode,
  type HomeStreakMetrics,
} from './deckListLogic';
import { type FlatDeckRow, flattenDeckTree } from './deckTree';
import { DeckOverviewPane } from './DeckOverviewPane';
import { ImportProgressSheet, importErrorMessage, useFileImport } from './ImportProgressSheet';
import './decks.css';

export interface DeckListViewProps {
  initialSelectedDeckId?: number;
}

function groupFlatDeckRows(rows: FlatDeckRow[]): DeckGroup[] {
  const groups: DeckGroup[] = [];
  for (const row of rows) {
    if (row.depth === 0 || groups.length === 0) {
      groups.push({ root: row, descendants: [] });
    } else {
      groups[groups.length - 1].descendants.push(row);
    }
  }
  return groups;
}

function getParentBreadcrumb(fullName: string): string | null {
  const parts = fullName.split('::');
  if (parts.length <= 1) return null;
  return parts.slice(0, -1).join(' › ');
}

function pickInitialSelectedDeck(
  rows: FlatDeckRow[],
  preferredId?: number,
  currentDeckId?: number | null
): number | null {
  if (preferredId && rows.some((r) => r.deckId === preferredId)) {
    return preferredId;
  }
  if (currentDeckId) {
    const cur = rows.find((r) => r.deckId === currentDeckId);
    if (cur && rowDueCount(cur) > 0) return cur.deckId;
  }
  const firstDue = rows.find((r) => rowDueCount(r) > 0);
  if (firstDue) return firstDue.deckId;
  return rows[0]?.deckId ?? null;
}

/** Pull-to-refresh threshold (px) shared by visual prompt and release trigger. */
const PTR_THRESHOLD = 60;
/** Touch movement tolerance (px) before cancelling a long-press gesture. */
const LONG_PRESS_SLOP_PX = 10;

type DeckLoadMode = 'initial' | 'quiet' | 'user';
type PullState = 'idle' | 'pulling' | 'armed';

interface DeckListCache {
  collectionVersion: number;
  studyDayKey: string;
  rolloverHour: number;
  treeRoot: anki.DeckTreeNode;
  currentDeckId: number | null;
  answeredToday: number;
  streakMetrics: HomeStreakMetrics | null;
  avgMsPerCard: number | null;
}

let deckListCache: DeckListCache | null = null;

/** Resolves the scroll container once on touchstart without calling getComputedStyle. */
function findPtrScrollContainer(el: EventTarget | null): HTMLElement | null {
  if (el instanceof Element) {
    const matched = el.closest<HTMLElement>('.amgi-deck-split-left, .amgi-main');
    if (matched) return matched;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

function isContainerAtTop(scrollEl: HTMLElement | null): boolean {
  if (scrollEl) return scrollEl.scrollTop <= 0;
  return window.scrollY <= 0;
}

function setCollapsedInTree(
  node: anki.DeckTreeNode,
  deckId: number,
  collapsed: boolean
): anki.DeckTreeNode {
  const children = (node.children ?? []) as anki.DeckTreeNode[];
  let changed = false;
  const nextChildren = children.map((child) => {
    if (anki.toNumber(child.deckId) === deckId) {
      changed = true;
      return { ...child, collapsed } as anki.DeckTreeNode;
    }
    const next = setCollapsedInTree(child, deckId, collapsed);
    if (next !== child) changed = true;
    return next;
  });
  return changed ? ({ ...node, children: nextChildren } as anki.DeckTreeNode) : node;
}

/** Child row indent: 16px per level below the root, capped so names keep room at 360px. */
function childIndentPx(depth: number): number {
  return 16 + Math.min(Math.max(depth - 1, 0), 3) * 16;
}

export const DeckListView: React.FC<DeckListViewProps> = ({ initialSelectedDeckId }) => {
  const {
    prefs,
    setPref,
    setPrefs,
    resolvedTheme,
    collectionVersion,
    bumpCollection,
    navigate,
    openAddSheet,
    registerBackHandler,
  } = useApp();
  const { showToast } = useToast();

  const dailyGoal = useMemo(() => resolveDailyGoal(prefs), [prefs]);
  const dueOnly = prefs['decks.dueOnly'] === true;
  const sortBy: DeckSortMode = prefs['decks.sort'] === 'due' ? 'due' : 'name';

  const initialCacheHit =
    deckListCache !== null &&
    deckListCache.collectionVersion === collectionVersion &&
    studyDayKey(new Date(), deckListCache.rolloverHour) === deckListCache.studyDayKey;

  const [loading, setLoading] = useState(() => deckListCache === null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [treeRoot, setTreeRoot] = useState<anki.DeckTreeNode | null>(
    () => deckListCache?.treeRoot ?? null
  );
  const [treeVersion, setTreeVersion] = useState<number>(
    () => deckListCache?.collectionVersion ?? -1
  );
  const [currentDeckId, setCurrentDeckId] = useState<number | null>(
    () => deckListCache?.currentDeckId ?? null
  );
  /** Cards answered today (all decks). */
  const [answeredToday, setAnsweredToday] = useState(() => deckListCache?.answeredToday ?? 0);
  const [streakMetrics, setStreakMetrics] = useState<HomeStreakMetrics | null>(
    () => deckListCache?.streakMetrics ?? null
  );
  const [avgMsPerCard, setAvgMsPerCard] = useState<number | null>(
    () => deckListCache?.avgMsPerCard ?? null
  );
  const [deckFilterQuery, setDeckFilterQuery] = useState('');
  const [selectedDeckId, setSelectedDeckId] = useState<number | null>(
    initialSelectedDeckId ?? null
  );
  const [isWide, setIsWide] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : false
  );

  // Daily goal configuration sheet state
  const [goalSheetOpen, setGoalSheetOpen] = useState(false);
  const [goalDraftMode, setGoalDraftMode] = useState<DailyGoalMode>('allDue');
  const [goalDraftCards, setGoalDraftCards] = useState('30');
  const [savingGoal, setSavingGoal] = useState(false);

  // The deck action menu (long-press / right-click / menu button) and its sheets.
  const deckActions = useDeckActions({
    context: 'list',
    onShowOverview: (deckId) => {
      if (isWide) {
        setSelectedDeckId(deckId);
      } else {
        navigate(`#/deck/${deckId}`);
      }
    },
    onDeleted: (deckId) => {
      setSelectedDeckId((current) => (current === deckId ? null : current));
    },
  });

  // Empty state create/import helpers
  const [emptyCreateOpen, setEmptyCreateOpen] = useState(false);
  const [emptyDeckName, setEmptyDeckName] = useState('');
  const [busyModal, setBusyModal] = useState(false);

  // Coming back from a deck (study, deck info) shows the list where it was left. The phone
  // list scrolls in the shell's <main>, the split layout in its left pane.
  const pageRef = useRef<HTMLDivElement | null>(null);
  useKeptScroll(
    isWide ? 'decks/split' : 'decks/page',
    () =>
      isWide
        ? pageRef.current?.querySelector<HTMLElement>('.amgi-deck-split-left') ?? null
        : pageRef.current?.closest<HTMLElement>('.amgi-main') ?? null,
    !loading
  );

  // Pull-to-refresh state (discrete transitions to avoid 60Hz re-renders)
  const touchStartYRef = useRef<number | null>(null);
  const ptrScrollElRef = useRef<HTMLElement | null>(null);
  const pullStateRef = useRef<PullState>('idle');
  const [pullState, setPullState] = useState<PullState>('idle');
  const updatePullState = (next: PullState) => {
    if (pullStateRef.current !== next) {
      pullStateRef.current = next;
      setPullState(next);
    }
  };

  // Long-press tracking with 10px touch forgiveness slop
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);

  // File input for empty-state import
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fileImport = useFileImport();
  const [colpkgConfirm, setColpkgConfirm] = useState<{ path: string; name: string } | null>(
    null
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setIsWide(mq.matches);
    update();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update);
      return () => mq.removeEventListener('change', update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  useEffect(() => {
    if (initialSelectedDeckId !== undefined) {
      setSelectedDeckId(initialSelectedDeckId);
    }
  }, [initialSelectedDeckId]);

  const loadGenRef = useRef(0);
  // Always null at mount: reviews do not change collectionVersion, so today's count and the
  // streak must be fetched again whenever the list is shown.
  const statsVersionRef = useRef<number | null>(null);
  const lastRolloverHourRef = useRef<number>(
    initialCacheHit && deckListCache ? deckListCache.rolloverHour : 0
  );
  const lastStudyDayKeyRef = useRef<string | null>(
    initialCacheHit && deckListCache ? deckListCache.studyDayKey : null
  );
  const treeRootRef = useRef<anki.DeckTreeNode | null>(treeRoot);
  treeRootRef.current = treeRoot;
  const currentDeckIdRef = useRef<number | null>(currentDeckId);
  currentDeckIdRef.current = currentDeckId;
  const answeredTodayRef = useRef(answeredToday);
  answeredTodayRef.current = answeredToday;
  const streakMetricsRef = useRef<HomeStreakMetrics | null>(streakMetrics);
  streakMetricsRef.current = streakMetrics;
  const avgMsPerCardRef = useRef<number | null>(avgMsPerCard);
  avgMsPerCardRef.current = avgMsPerCard;
  const toastedErrorRef = useRef<string | null>(null);
  const lastQuietRefreshAtRef = useRef(0);

  /**
   * - `initial`: first load / collection changed; shows the loading card only when empty.
   * - `quiet`: focus/visibility/collapse; refreshes deck tree, and also refreshes graphs if
   *   Anki's study day rolled over past the rollover hour.
   * - `user`: pull-to-refresh, F5 or the refresh button; shows the refresh banner.
   */
  const loadDecks = useCallback(
    async (mode: DeckLoadMode = 'initial') => {
      const gen = ++loadGenRef.current;
      if (mode === 'initial' && treeRootRef.current === null) setLoading(true);
      if (mode === 'user') setRefreshing(true);

      const rolloverChanged =
        lastStudyDayKeyRef.current !== null &&
        studyDayKey(new Date(), lastRolloverHourRef.current) !== lastStudyDayKeyRef.current;
      const wantStats =
        mode === 'user' || statsVersionRef.current !== collectionVersion || rolloverChanged;

      try {
        const [tree, curId, g] = await Promise.all([
          anki.deckTree(),
          anki
            .getCurrentDeck()
            .then((d) => anki.toNumber(d.id))
            .catch(() => null),
          wantStats ? anki.graphs('', STREAK_FETCH_DAYS).catch(() => null) : Promise.resolve(null),
        ]);
        if (gen !== loadGenRef.current) return;
        setTreeRoot(tree);
        setTreeVersion(collectionVersion);
        const resolvedCurId = curId !== null ? curId : currentDeckIdRef.current;
        if (curId !== null) setCurrentDeckId(curId);
        setError(null);
        toastedErrorRef.current = null;

        let nextAnsweredToday = answeredTodayRef.current;
        let nextStreakMetrics = streakMetricsRef.current;
        let nextAvgMsPerCard = avgMsPerCardRef.current;
        if (wantStats && g) {
          statsVersionRef.current = collectionVersion;
          const rolloverHour = g.rolloverHour ?? 0;
          lastRolloverHourRef.current = rolloverHour;
          lastStudyDayKeyRef.current = studyDayKey(new Date(), rolloverHour);
          const metrics = computeHomeStreakMetrics(
            g.reviews?.count,
            rolloverHour,
            g.today?.answerCount ?? 0,
            new Date(),
            STREAK_WINDOW_DAYS
          );
          setHomeStreak(metrics.days, {
            capped: metrics.capped,
            studiedToday: metrics.studiedToday,
            bestDays: metrics.bestDays,
            todayCount: metrics.todayCount,
            weekDays: metrics.weekDays,
          });
          nextStreakMetrics = metrics;
          nextAnsweredToday = metrics.todayCount;
          nextAvgMsPerCard = computeAverageMsPerCard(g);
          setStreakMetrics(nextStreakMetrics);
          setAnsweredToday(nextAnsweredToday);
          setAvgMsPerCard(nextAvgMsPerCard);
        } else if (wantStats && !g) {
          setHomeStreak(0);
          nextStreakMetrics = null;
          nextAvgMsPerCard = null;
          setStreakMetrics(null);
          setAvgMsPerCard(null);
        }

        const cachedDayKey =
          lastStudyDayKeyRef.current ?? studyDayKey(new Date(), lastRolloverHourRef.current);
        deckListCache = {
          collectionVersion,
          studyDayKey: cachedDayKey,
          rolloverHour: lastRolloverHourRef.current,
          treeRoot: tree,
          currentDeckId: resolvedCurId,
          answeredToday: nextAnsweredToday,
          streakMetrics: nextStreakMetrics,
          avgMsPerCard: nextAvgMsPerCard,
        };
      } catch (err) {
        if (gen !== loadGenRef.current) return;
        const message = err instanceof Error ? err.message : '덱 목록을 불러오지 못했습니다.';
        setError(message);
        // With rows on screen the error card is not shown; tell the owner once.
        if (treeRootRef.current !== null && toastedErrorRef.current !== message) {
          toastedErrorRef.current = message;
          showToast(`덱 목록을 새로 고치지 못했습니다: ${message}`, 'error');
        }
      } finally {
        if (gen === loadGenRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [collectionVersion, showToast]
  );

  useEffect(() => {
    void loadDecks('initial');
  }, [collectionVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // Refresh counts when tab/window regains focus (also catches study-day rollover)
  useEffect(() => {
    const triggerQuietRefresh = () => {
      const now = Date.now();
      if (now - lastQuietRefreshAtRef.current < 1000) return;
      lastQuietRefreshAtRef.current = now;
      void loadDecks('quiet');
    };
    const onFocus = () => {
      triggerQuietRefresh();
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        triggerQuietRefresh();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F5') {
        e.preventDefault();
        void loadDecks('user');
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [loadDecks]);

  // Register back handler for the sheets this screen owns (the deck menu registers its own).
  useEffect(() => {
    if (!emptyCreateOpen && !colpkgConfirm && !goalSheetOpen) return;
    return registerBackHandler(() => {
      if (busyModal || savingGoal) return true;
      if (goalSheetOpen) {
        setGoalSheetOpen(false);
        return true;
      }
      if (colpkgConfirm) {
        setColpkgConfirm(null);
        return true;
      }
      if (emptyCreateOpen) {
        setEmptyCreateOpen(false);
        return true;
      }
      return false;
    });
  }, [emptyCreateOpen, colpkgConfirm, goalSheetOpen, busyModal, savingGoal, registerBackHandler]);

  const rows = useMemo(
    () => (treeRoot ? flattenDeckTree(treeRoot, 0, '', [], false) : []),
    [treeRoot]
  );

  const allRows = useMemo(
    () => (treeRoot ? flattenDeckTree(treeRoot, 0, '', [], true) : []),
    [treeRoot]
  );

  // Maintain selectedDeckId for wide 2-pane layout
  useEffect(() => {
    if (rows.length === 0) return;
    if (!selectedDeckId || !allRows.some((r) => r.deckId === selectedDeckId)) {
      setSelectedDeckId(pickInitialSelectedDeck(rows, initialSelectedDeckId, currentDeckId));
    }
  }, [rows, allRows, selectedDeckId, initialSelectedDeckId, currentDeckId]);

  const topLevelNodes = useMemo(
    () => ((treeRoot?.children ?? []) as anki.DeckTreeNode[]),
    [treeRoot]
  );

  const totalDue = useMemo(
    () =>
      topLevelNodes.reduce(
        (sum, n) => sum + (n.newCount ?? 0) + (n.learnCount ?? 0) + (n.reviewCount ?? 0),
        0
      ),
    [topLevelNodes]
  );

  const totalCardsAll = useMemo(
    () => topLevelNodes.reduce((sum, n) => sum + (n.totalIncludingChildren ?? 0), 0),
    [topLevelNodes]
  );

  const handleRowTap = async (row: FlatDeckRow) => {
    if (isWide) {
      setSelectedDeckId(row.deckId);
      return;
    }
    const rowDue = rowDueCount(row);
    if (rowDue > 0) {
      try {
        await anki.getStudyDeck(row.deckId);
      } catch {
        // Proceed to study route even if deck selection fails silently
      }
      navigate(`#/study/${row.deckId}`);
    } else {
      navigate(`#/deck/${row.deckId}`);
    }
  };

  const handleToggleCollapse = async (e: React.MouseEvent, row: FlatDeckRow) => {
    e.stopPropagation();
    const nextCollapsed = !row.collapsed;
    // Optimistic: flip the row now so the list does not jump under the finger.
    setTreeRoot((prev) => {
      if (!prev) return prev;
      const next = setCollapsedInTree(prev, row.deckId, nextCollapsed);
      if (deckListCache && deckListCache.treeRoot === prev) {
        deckListCache = { ...deckListCache, treeRoot: next };
      }
      return next;
    });
    try {
      await anki.setDeckCollapsed(row.deckId, nextCollapsed, anki.SetDeckCollapsedScope.REVIEWER);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '덱 접기 상태를 바꾸지 못했습니다.',
        'error'
      );
      void loadDecks('quiet');
    }
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };

  const startLongPress = (row: FlatDeckRow, e: React.TouchEvent) => {
    cancelLongPress();
    longPressFiredRef.current = false;
    const touch = e.touches[0];
    if (touch) {
      longPressOriginRef.current = { x: touch.clientX, y: touch.clientY };
    }
    longPressTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      longPressOriginRef.current = null;
      deckActions.openMenu(row);
    }, 480);
  };

  const handleLongPressMove = (e: React.TouchEvent) => {
    const origin = longPressOriginRef.current;
    if (!origin) return;
    const touch = e.touches[0];
    if (!touch) {
      cancelLongPress();
      return;
    }
    if (Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) > LONG_PRESS_SLOP_PX) {
      cancelLongPress();
    }
  };

  const openGoalSheet = () => {
    setGoalDraftMode(dailyGoal.mode);
    setGoalDraftCards(String(dailyGoal.targetCards));
    setGoalSheetOpen(true);
  };

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    let targetCards = dailyGoal.targetCards;
    if (goalDraftMode === 'cards') {
      const parsed = Math.round(Number(goalDraftCards.trim()));
      if (!goalDraftCards.trim() || !Number.isFinite(parsed) || parsed < 5 || parsed > 1000) {
        showToast('목표 장수는 5장 이상 1,000장 이하로 입력해 주세요.', 'error');
        return;
      }
      targetCards = parsed;
    }
    setSavingGoal(true);
    try {
      await setPrefs({
        'goal.mode': goalDraftMode,
        'goal.targetCards': targetCards,
      });
      setGoalSheetOpen(false);
      showToast('오늘 목표를 저장했습니다.', 'success');
    } finally {
      setSavingGoal(false);
    }
  };

  const handleEmptyCreateDeck = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = emptyDeckName.trim();
    if (!trimmed) {
      showToast('덱 이름을 입력해 주세요.', 'error');
      return;
    }
    setBusyModal(true);
    try {
      await anki.createSimpleDeck(trimmed);
      setEmptyCreateOpen(false);
      setEmptyDeckName('');
      bumpCollection();
      showToast(`'${trimmed}' 덱을 만들었습니다.`, 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '덱을 만들지 못했습니다.',
        'error'
      );
    } finally {
      setBusyModal(false);
    }
  };

  const handleEmptyImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const outcome = await fileImport.run(file);
      if (outcome.kind === 'colpkgConfirm') {
        setColpkgConfirm({ path: outcome.path, name: outcome.name });
      } else if (outcome.kind === 'route') {
        navigate(`#${outcome.route}`);
      }
    } catch (err) {
      showToast(importErrorMessage(err), 'error');
    }
  };

  const heroTarget = useMemo(
    () => pickHeroDeck(allRows, rows, currentDeckId),
    [allRows, rows, currentDeckId]
  );

  const deckGroups = useMemo(() => groupFlatDeckRows(rows), [rows]);

  const showControls = deckGroups.length >= 2;
  const visibleDeckGroups = useMemo(
    () => (showControls ? filterAndSortDeckGroups(deckGroups, dueOnly, sortBy) : deckGroups),
    [showControls, deckGroups, dueOnly, sortBy]
  );

  /** Keep due pills aligned on wide split view when any root deck has a chevron. */
  const anyRootHasChildren = useMemo(
    () => visibleDeckGroups.some((g) => g.root.hasChildren),
    [visibleDeckGroups]
  );

  const isFiltering = deckFilterQuery.trim().length > 0;

  const filteredRows = useMemo(() => {
    const q = deckFilterQuery.trim().toLowerCase();
    if (!q) return [];
    return allRows.filter(
      (r) =>
        r.shortName.toLowerCase().includes(q) ||
        r.fullName.toLowerCase().includes(q)
    );
  }, [allRows, deckFilterQuery]);

  const startStudy = (deckIdToStudy: number) => {
    void anki.getStudyDeck(deckIdToStudy).catch(() => undefined).finally(() => {
      navigate(`#/study/${deckIdToStudy}`);
    });
  };

  // Home blocks 1–2: interactive goal card (+ 7-day strip + streak nudge) and smart hero CTA.
  const renderGoal = () => {
    const done = answeredToday;
    const progress = computeDailyGoalProgress(done, totalDue, dailyGoal);
    const estCards =
      dailyGoal.mode === 'cards'
        ? totalDue > 0
          ? Math.min(progress.remainingForGoal, totalDue)
          : progress.remainingForGoal
        : totalDue;
    const estTimeText =
      !progress.done && !progress.restDay ? formatEstimatedMinutesKo(estCards, avgMsPerCard) : null;

    let headline: string;
    let subline: string | null = null;
    if (dailyGoal.mode === 'cards') {
      if (progress.done) {
        headline = `오늘 목표 ${progress.target.toLocaleString()}장 달성!`;
        subline =
          totalDue > 0
            ? `오늘 ${done.toLocaleString()}장 완료 · 남은 예정 ${totalDue.toLocaleString()}장`
            : `오늘 ${done.toLocaleString()}장 완료`;
      } else if (progress.restDay) {
        headline = '오늘은 쉬는 날';
        subline = `하루 목표 ${progress.target.toLocaleString()}장`;
      } else {
        headline = `목표까지 ${progress.remainingForGoal.toLocaleString()}장 남음`;
        subline = `오늘 ${done.toLocaleString()} / ${progress.target.toLocaleString()}장${
          estTimeText ? ` · ${estTimeText}` : ''
        }`;
      }
    } else {
      if (progress.done) {
        headline = `오늘 ${done.toLocaleString()}장 학습 완료!`;
        subline = '오늘 예정된 카드를 모두 마쳤어요';
      } else if (progress.restDay) {
        headline = '오늘은 쉬는 날';
        subline = '눌러서 하루 목표 장수를 정할 수 있어요';
      } else {
        headline = `오늘 ${totalDue.toLocaleString()}장 남음`;
        subline = `오늘 ${done.toLocaleString()}장 완료${estTimeText ? ` · ${estTimeText}` : ''}`;
      }
    }

    const ringAria = progress.restDay
      ? '오늘 학습할 카드 없음'
      : `오늘 목표 ${Math.round(progress.value * 100)}%`;

    const showAtRiskNudge = Boolean(
      streakMetrics && streakMetrics.days > 0 && !streakMetrics.studiedToday
    );
    const weekDays = streakMetrics?.weekDays ?? [];

    return (
      <>
        <section
          role="button"
          tabIndex={0}
          className="amgi-card amgi-card-pressable amgi-home-goal"
          onClick={openGoalSheet}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              openGoalSheet();
            }
          }}
          aria-label={`오늘의 목표: ${headline}. 눌러서 목표 설정`}
        >
          <div className="amgi-home-goal-top">
            <Ring
              value={progress.value}
              done={progress.done}
              hideLabel={progress.restDay}
              aria-label={ringAria}
            />
            <div className="amgi-home-goal-body">
              <div className="amgi-home-goal-head">
                <h2 className="amgi-home-goal-title tabular">{headline}</h2>
                <span className="amgi-home-goal-edit" aria-hidden="true">
                  <IconTarget size={14} />
                  <span>목표 설정</span>
                </span>
              </div>
              {subline && <p className="amgi-home-goal-sub tabular">{subline}</p>}
            </div>
          </div>

          {showAtRiskNudge && streakMetrics && (
            <div className="amgi-home-streak-nudge">
              <IconFlame size={16} />
              <span>
                오늘 1장만 풀면 {streakMetrics.days}
                {streakMetrics.capped ? '+' : ''}일 연속 유지!
              </span>
            </div>
          )}

          {weekDays.length === 7 && (
            <div className="amgi-streak-week amgi-home-goal-week" aria-label="최근 7일 학습 기록">
              {weekDays.map((day, idx) => (
                <span
                  key={`${day.label}-${idx}`}
                  className={`amgi-streak-day ${day.count > 0 ? 'is-done' : ''} ${
                    day.isToday ? 'is-today' : ''
                  }`.trim()}
                  title={`${day.label}: ${day.count.toLocaleString()}장`}
                >
                  <span className="amgi-streak-dot" aria-hidden="true">
                    {day.count > 0 ? (
                      <IconCheck size={14} strokeWidth={3} />
                    ) : day.isToday ? (
                      '·'
                    ) : (
                      ''
                    )}
                  </span>
                  <span className="amgi-streak-day-label">{day.label}</span>
                </span>
              ))}
            </div>
          )}
        </section>

        {!isWide &&
          (heroTarget ? (
            <button
              type="button"
              className="amgi-btn amgi-btn-primary amgi-btn-lg amgi-btn-block amgi-home-start"
              onClick={() => startStudy(heroTarget.deck.deckId)}
            >
              <span className="amgi-home-start-label">
                <span className="amgi-home-start-verb">
                  {heroTarget.isResume ? '이어서 학습' : '학습 시작'}
                </span>
                <span className="amgi-home-start-sep" aria-hidden="true">
                  ·
                </span>
                <span className="amgi-home-start-deck">{heroTarget.deck.shortName}</span>
                <span className="amgi-home-start-count tabular">
                  ({heroTarget.due.toLocaleString()}장)
                </span>
              </span>
            </button>
          ) : done > 0 ? (
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary amgi-btn-lg amgi-btn-block amgi-home-start"
              onClick={() => navigate('#/stats')}
            >
              <IconStats size={20} />
              <span>오늘 통계 보기</span>
            </button>
          ) : (
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary amgi-btn-lg amgi-btn-block amgi-home-start"
              onClick={() => navigate('#/note/new')}
            >
              <IconEdit size={20} />
              <span>새 노트 추가</span>
            </button>
          ))}
      </>
    );
  };

  /** Tap / keyboard / long-press / context-menu handlers shared by every deck target. */
  const deckTargetHandlers = (row: FlatDeckRow) => ({
    role: 'button' as const,
    tabIndex: 0,
    'data-deck-id': row.deckId,
    onClick: () => {
      if (longPressFiredRef.current) {
        longPressFiredRef.current = false;
        return;
      }
      void handleRowTap(row);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        void handleRowTap(row);
      }
    },
    onTouchStart: (e: React.TouchEvent) => startLongPress(row, e),
    onTouchMove: handleLongPressMove,
    onTouchEnd: cancelLongPress,
    onTouchCancel: cancelLongPress,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      cancelLongPress();
      deckActions.openMenu(row);
    },
  });

  const renderChevron = (row: FlatDeckRow) => (
    <button
      type="button"
      className={`amgi-btn amgi-btn-icon amgi-deck-chevron ${!row.collapsed ? 'is-expanded' : ''}`}
      aria-label={row.collapsed ? `${row.shortName} 펼치기` : `${row.shortName} 접기`}
      aria-expanded={!row.collapsed}
      onClick={(e) => void handleToggleCollapse(e, row)}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <IconChevronDown size={22} />
    </button>
  );

  const renderMobileMoreButton = (row: FlatDeckRow) => (
    <button
      type="button"
      className="amgi-btn amgi-btn-icon amgi-btn-sm amgi-deck-more-btn"
      aria-label={`${row.shortName} 메뉴`}
      aria-haspopup="menu"
      onClick={(e) => {
        e.stopPropagation();
        deckActions.openMenu(row);
      }}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <IconMore size={18} />
    </button>
  );

  /** Due count of a subdeck / search row: bold number, or a muted check when nothing is due. */
  const renderRowDue = (row: FlatDeckRow) => {
    const due = rowDueCount(row);
    return (
      <span
        className={`amgi-deck-row-due tabular ${due === 0 ? 'is-zero' : ''}`}
        aria-label={
          due > 0
            ? `오늘 ${due}장 (새 카드 ${row.newCount}, 학습 중 ${row.learnCount}, 복습 ${row.reviewCount})`
            : '오늘 학습할 카드 없음'
        }
      >
        {due > 0 ? due.toLocaleString() : <IconCheck size={16} strokeWidth={3} />}
      </span>
    );
  };

  // A root deck: one chunky card with subtle queue breakdown; expanded children live inside.
  const renderDeckCard = (group: DeckGroup, reserveChevron: boolean) => {
    const row = group.root;
    const rowDue = rowDueCount(row);
    const isSelected = isWide && selectedDeckId === row.deckId;
    const hasVisibleChildren = group.descendants.length > 0;

    return (
      <div
        key={row.deckId}
        role="listitem"
        className={`amgi-card amgi-deck-card ${deckToneClass(row.fullName)} ${
          hasVisibleChildren ? 'has-children' : 'amgi-card-pressable'
        } ${isSelected ? 'is-selected' : ''} ${row.filtered ? 'is-filtered' : ''}`}
      >
        <div
          className="amgi-deck-card-main"
          aria-current={isSelected ? 'true' : undefined}
          aria-label={`${row.shortName}, 오늘 ${rowDue}장 (새 카드 ${row.newCount}, 학습 중 ${row.learnCount}, 복습 ${row.reviewCount})`}
          {...deckTargetHandlers(row)}
        >
          <DeckTile name={row.fullName} filtered={row.filtered} />
          <div className="amgi-deck-text-col">
            <span className="amgi-deck-name-wrap">
              <span className="amgi-deck-name">{row.shortName}</span>
              {row.filtered && <span className="amgi-chip amgi-deck-filtered-chip">맞춤</span>}
            </span>
            {rowDue > 0 && (
              <span className="amgi-deck-breakdown tabular" aria-hidden="true">
                {row.newCount > 0 && (
                  <span className="amgi-deck-breakdown-item is-new">새 {row.newCount}</span>
                )}
                {row.learnCount > 0 && (
                  <span className="amgi-deck-breakdown-item is-learn">학 {row.learnCount}</span>
                )}
                {row.reviewCount > 0 && (
                  <span className="amgi-deck-breakdown-item is-review">복 {row.reviewCount}</span>
                )}
              </span>
            )}
          </div>
          <span className="amgi-deck-end">
            <span
              className={`amgi-deck-due tabular ${rowDue === 0 ? 'is-zero' : ''}`}
              aria-hidden="true"
            >
              {rowDue > 0 ? rowDue.toLocaleString() : <IconCheck size={18} strokeWidth={3} />}
            </span>
            {row.hasChildren && !isFiltering ? (
              renderChevron(row)
            ) : isWide && reserveChevron ? (
              <span className="amgi-deck-chevron-spacer" aria-hidden="true" />
            ) : null}
            {!isWide && renderMobileMoreButton(row)}
          </span>
        </div>

        {hasVisibleChildren && (
          <div className="amgi-deck-children" role="group" aria-label={`${row.shortName} 하위 덱`}>
            {group.descendants.map((child) => renderChildRow(child, 'child'))}
          </div>
        )}
      </div>
    );
  };

  // A subdeck row inside its root's card, or a search result row.
  const renderChildRow = (row: FlatDeckRow, mode: 'child' | 'search') => {
    const isSelected = isWide && selectedDeckId === row.deckId;
    const breadcrumb = mode === 'search' ? getParentBreadcrumb(row.fullName) : null;
    const indentStyle =
      mode === 'child'
        ? ({ '--deck-indent': `${childIndentPx(row.depth)}px` } as React.CSSProperties)
        : undefined;

    return (
      <div
        key={row.deckId}
        className={`amgi-deck-row amgi-deck-row--${mode} ${isSelected ? 'is-selected' : ''} ${
          row.filtered ? 'is-filtered' : ''
        }`}
        style={indentStyle}
        aria-current={isSelected ? 'true' : undefined}
        {...deckTargetHandlers(row)}
      >
        {mode === 'search' && <DeckTile name={row.fullName} filtered={row.filtered} small />}
        <span className="amgi-deck-row-text">
          {breadcrumb && <span className="amgi-deck-breadcrumb">{breadcrumb}</span>}
          <span className="amgi-deck-row-name-wrap">
            <span className="amgi-deck-row-name">{row.shortName}</span>
            {row.filtered && <span className="amgi-chip amgi-deck-filtered-chip">맞춤</span>}
          </span>
        </span>
        <span className="amgi-deck-end">
          {renderRowDue(row)}
          {mode === 'child' && row.hasChildren ? (
            renderChevron(row)
          ) : isWide ? (
            <span className="amgi-deck-chevron-spacer" aria-hidden="true" />
          ) : null}
          {!isWide && renderMobileMoreButton(row)}
        </span>
      </div>
    );
  };

  // Home blocks 3–5: "내 덱" label, optional search, quick filter/sort, deck cards / empty states.
  const renderDeckSection = () => {
    if (loading && rows.length === 0) {
      return <LoadingState label="덱을 불러오는 중…" />;
    }

    if (error && rows.length === 0) {
      return (
        <ErrorState
          title="덱 목록을 불러오지 못했습니다"
          message={error}
          onRetry={() => void loadDecks('initial')}
        />
      );
    }

    if (rows.length === 0) {
      return (
        <EmptyState
          className="amgi-home-empty"
          icon={<IconDeck size={36} />}
          title="아직 덱이 없어요"
          body="가지고 있는 Anki 파일(.apkg · .colpkg)을 가져오거나 새 덱을 만들어 시작해 보세요."
          actions={
            <>
              <button
                type="button"
                className="amgi-btn amgi-btn-primary amgi-btn-lg amgi-btn-block"
                onClick={() => fileInputRef.current?.click()}
              >
                <IconUpload size={20} />
                <span>가져오기</span>
              </button>
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-lg amgi-btn-block"
                onClick={() => {
                  setEmptyDeckName('');
                  setEmptyCreateOpen(true);
                }}
              >
                <IconFolder size={20} />
                <span>덱 만들기</span>
              </button>
            </>
          }
        />
      );
    }

    const onlyEmptyDefault =
      rows.length === 1 && rows[0].deckId === 1 && totalCardsAll === 0;
    const deckCountDisplay = isFiltering ? filteredRows.length : allRows.length;

    return (
      <>
        <h2 className="amgi-section-label amgi-home-section-label">
          <span>{isFiltering ? '검색 결과' : '내 덱'}</span>
          <span className="tabular">덱 {deckCountDisplay.toLocaleString()}개</span>
        </h2>

        {allRows.length >= 6 && (
          <label className="amgi-search amgi-deck-search">
            <IconSearch size={20} />
            <input
              type="search"
              className="amgi-input"
              value={deckFilterQuery}
              onChange={(e) => setDeckFilterQuery(e.target.value)}
              placeholder="덱 이름으로 찾기"
              aria-label="덱 필터"
            />
            {isFiltering && (
              <button
                type="button"
                className="amgi-btn amgi-btn-icon amgi-btn-sm amgi-search-clear"
                onClick={() => setDeckFilterQuery('')}
                aria-label="검색어 지우기"
              >
                <IconClose size={18} />
              </button>
            )}
          </label>
        )}

        {showControls && !isFiltering && (
          <div className="amgi-deck-controls" role="group" aria-label="덱 보기 옵션">
            <button
              type="button"
              className="amgi-chip amgi-deck-control-chip"
              aria-pressed={dueOnly}
              onClick={() => void setPref('decks.dueOnly', !dueOnly)}
            >
              오늘 할 덱만
            </button>
            <button
              type="button"
              className="amgi-chip amgi-deck-control-chip"
              aria-pressed={sortBy === 'due'}
              onClick={() => void setPref('decks.sort', sortBy === 'due' ? 'name' : 'due')}
            >
              <IconSort size={15} />
              <span>{sortBy === 'due' ? '남은 카드순' : '이름순'}</span>
            </button>
          </div>
        )}

        <div className="amgi-deck-list" role="list" aria-label="덱 목록">
          {isFiltering ? (
            filteredRows.length === 0 ? (
              <p className="amgi-deck-empty-search">검색 조건과 일치하는 덱이 없습니다.</p>
            ) : (
              <div role="listitem" className="amgi-card amgi-deck-card amgi-deck-card--search">
                {filteredRows.map((row) => renderChildRow(row, 'search'))}
              </div>
            )
          ) : visibleDeckGroups.length === 0 && dueOnly ? (
            <div className="amgi-card amgi-card-flat amgi-deck-filter-empty">
              <p className="amgi-deck-empty-search">오늘 예정된 카드가 있는 덱이 없어요.</p>
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-sm"
                onClick={() => void setPref('decks.dueOnly', false)}
              >
                전체 덱 보기
              </button>
            </div>
          ) : (
            visibleDeckGroups.map((group) => renderDeckCard(group, anyRootHasChildren))
          )}
        </div>

        {onlyEmptyDefault && (
          <div className="amgi-card amgi-onboarding-card">
            <h3 className="amgi-onboarding-title">처음 시작하시나요?</h3>
            <p className="amgi-onboarding-body">
              기존 Anki 덱 파일(.apkg · .colpkg)을 가져오거나 새 노트를 직접 추가해 학습을 시작해 보세요.
            </p>
            <div className="amgi-onboarding-actions">
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <IconUpload size={16} />
                <span>파일 가져오기</span>
              </button>
              <button
                type="button"
                className="amgi-btn amgi-btn-blue amgi-btn-sm"
                onClick={() => openAddSheet()}
              >
                <IconEdit size={16} />
                <span>추가 메뉴 열기</span>
              </button>
            </div>
          </div>
        )}
      </>
    );
  };

  const renderHomeColumn = () => (
    <>
      {rows.length > 0 && renderGoal()}
      {renderDeckSection()}
    </>
  );

  return (
    <div
      ref={pageRef}
      className={`amgi-decks-page ${isWide ? 'is-split' : ''}`}
      onTouchStart={(e) => {
        // Resolve the scroll container once on touchstart; no getComputedStyle during touchmove.
        if (e.touches.length === 1) {
          const scrollEl = findPtrScrollContainer(e.target);
          ptrScrollElRef.current = scrollEl;
          touchStartYRef.current = isContainerAtTop(scrollEl) ? e.touches[0].clientY : null;
        } else {
          ptrScrollElRef.current = null;
          touchStartYRef.current = null;
        }
      }}
      onTouchMove={(e) => {
        if (touchStartYRef.current === null || !isContainerAtTop(ptrScrollElRef.current)) {
          touchStartYRef.current = null;
          updatePullState('idle');
          return;
        }
        const dy = e.touches[0].clientY - touchStartYRef.current;
        if (dy >= PTR_THRESHOLD) {
          updatePullState('armed');
        } else if (dy > 28) {
          updatePullState('pulling');
        } else if (dy < 0) {
          touchStartYRef.current = null;
          updatePullState('idle');
        } else {
          updatePullState('idle');
        }
      }}
      onTouchEnd={() => {
        if (pullStateRef.current === 'armed') {
          void loadDecks('user');
        }
        touchStartYRef.current = null;
        ptrScrollElRef.current = null;
        updatePullState('idle');
      }}
      onTouchCancel={() => {
        touchStartYRef.current = null;
        ptrScrollElRef.current = null;
        updatePullState('idle');
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".apkg,.colpkg,.csv,.tsv,.txt,.zip"
        hidden
        onChange={(e) => void handleEmptyImportFile(e)}
      />

      {(pullState !== 'idle' || refreshing) && (
        <div className="amgi-ptr-banner" role="status">
          <IconRefresh size={18} className={refreshing ? 'amgi-spin' : undefined} />
          <span>
            {refreshing
              ? resolvedTheme === 'eink'
                ? '목록 새로고침 중'
                : '카운트를 새로고침하는 중…'
              : pullState === 'armed'
                ? '손을 놓으면 새로고침합니다'
                : '당겨서 새로고침'}
          </span>
        </div>
      )}

      {isWide ? (
        <div className="amgi-deck-split">
          <div className="amgi-deck-split-left">{renderHomeColumn()}</div>
          <div className="amgi-deck-split-right">
            {selectedDeckId ? (
              <DeckOverviewPane
                deckId={selectedDeckId}
                onSelectDeck={setSelectedDeckId}
                initialTreeRoot={treeVersion === collectionVersion ? treeRoot : null}
                initialCurrentDeckId={treeVersion === collectionVersion ? currentDeckId : undefined}
              />
            ) : (
              <EmptyState
                title="덱을 선택해 주세요"
                body="왼쪽 목록에서 덱을 고르면 요약과 학습 도구가 표시됩니다."
              />
            )}
          </div>
        </div>
      ) : (
        renderHomeColumn()
      )}
      <ImportProgressSheet state={fileImport.progress} />

      {deckActions.element}

      {/* Daily Goal Configuration Sheet */}
      <SheetOrDialog
        open={goalSheetOpen}
        dismissible={!savingGoal}
        onClose={() => {
          if (!savingGoal) setGoalSheetOpen(false);
        }}
        title="오늘 목표 설정"
        subtitle="홈 화면의 진행 링과 달성 기준을 정합니다"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={savingGoal}
              onClick={() => setGoalSheetOpen(false)}
            >
              취소
            </button>
            <button
              type="submit"
              form="amgi-daily-goal-form"
              className="amgi-btn amgi-btn-primary"
              disabled={savingGoal}
            >
              {savingGoal ? '저장 중...' : '저장'}
            </button>
          </>
        }
      >
        <form
          id="amgi-daily-goal-form"
          className="amgi-modal-form"
          onSubmit={(e) => void handleSaveGoal(e)}
        >
          <button
            type="button"
            className={`amgi-radio-card ${goalDraftMode === 'allDue' ? 'active' : ''}`}
            onClick={() => setGoalDraftMode('allDue')}
          >
            <span className="amgi-radio-card-title">오늘 예정된 전체 카드</span>
            <span className="amgi-radio-card-desc">
              덱에 남아 있는 오늘 복습·새 카드를 모두 마치는 것이 목표예요
            </span>
          </button>

          <button
            type="button"
            className={`amgi-radio-card ${goalDraftMode === 'cards' ? 'active' : ''}`}
            onClick={() => setGoalDraftMode('cards')}
          >
            <span className="amgi-radio-card-title">하루 목표 장수 지정</span>
            <span className="amgi-radio-card-desc">
              매일 정해진 카드 수만큼 꾸준히 학습해요
            </span>
          </button>

          {goalDraftMode === 'cards' && (
            <div className="amgi-field-group">
              <span className="amgi-field-label">하루 목표 장수</span>
              <div className="amgi-tag-chips">
                {DAILY_GOAL_CARD_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="amgi-chip"
                    aria-pressed={Number(goalDraftCards) === preset}
                    onClick={() => setGoalDraftCards(String(preset))}
                  >
                    {preset}장
                  </button>
                ))}
              </div>
              <label className="amgi-field-label" htmlFor="daily-goal-cards-input">
                직접 입력 (5 ~ 1,000장)
              </label>
              <input
                id="daily-goal-cards-input"
                type="number"
                min={5}
                max={1000}
                className="amgi-input tabular"
                value={goalDraftCards}
                onChange={(e) => setGoalDraftCards(e.target.value)}
              />
            </div>
          )}
        </form>
      </SheetOrDialog>

      {/* Empty State Create Deck Modal */}
      <SheetOrDialog
        open={emptyCreateOpen}
        dismissible={!busyModal}
        onClose={() => {
          if (!busyModal) setEmptyCreateOpen(false);
        }}
        title="새 덱 만들기"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busyModal}
              onClick={() => setEmptyCreateOpen(false)}
            >
              취소
            </button>
            <button
              type="submit"
              form="amgi-empty-create-form"
              className="amgi-btn amgi-btn-primary"
              disabled={busyModal}
            >
              {busyModal ? '만드는 중...' : '만들기'}
            </button>
          </>
        }
      >
        <form
          id="amgi-empty-create-form"
          className="amgi-modal-form"
          onSubmit={(e) => void handleEmptyCreateDeck(e)}
        >
          <div className="amgi-field-group">
            <label className="amgi-field-label" htmlFor="empty-deck-name-input">
              덱 이름
            </label>
            <input
              id="empty-deck-name-input"
              type="text"
              className="amgi-input"
              autoFocus
              value={emptyDeckName}
              onChange={(e) => setEmptyDeckName(e.target.value)}
              placeholder="예: 일본어::한자"
            />
          </div>
        </form>
      </SheetOrDialog>

      {/* .colpkg confirm dialog (from empty state import) */}
      <SheetOrDialog
        open={colpkgConfirm !== null}
        dismissible={!busyModal}
        onClose={() => {
          if (!busyModal) setColpkgConfirm(null);
        }}
        title="컬렉션 전체 덮어쓰기"
        subtitle={colpkgConfirm?.name}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busyModal}
              onClick={() => setColpkgConfirm(null)}
            >
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-danger"
              disabled={busyModal}
              onClick={() => {
                if (!colpkgConfirm) return;
                setBusyModal(true);
                void host.host
                  .importFile({
                    path: colpkgConfirm.path,
                    name: colpkgConfirm.name,
                    replace: true,
                  })
                  .then(() => {
                    setColpkgConfirm(null);
                    bumpCollection();
                    showToast('전체 컬렉션을 불러왔습니다.', 'success');
                  })
                  .catch((err) =>
                    showToast(
                      err instanceof Error ? err.message : '컬렉션 가져오기에 실패했습니다.',
                      'error'
                    )
                  )
                  .finally(() => setBusyModal(false));
              }}
            >
              {busyModal ? '불러오는 중...' : '백업 후 가져오기'}
            </button>
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text">
          가져온 <code>.colpkg</code> 파일로 현재 기기의 모든 덱과 학습 기록을 바꿉니다.
          진행하기 전에 현재 데이터는 자동으로 안전 백업됩니다.
        </p>
      </SheetOrDialog>
    </div>
  );
};

export default DeckListView;
