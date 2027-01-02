import { timings } from '../../phoneTimings';
import { afterPaint, useHomeData } from '../../home/useHomeData';
import { prepareStudy } from '../../studyCode';
import { JLPT_DECK, jlptMemory, restingToday } from '../../home/jlptLead';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import * as host from '../../host';
import { useApp, useAppSync } from '../../context/AppContext';
import { useDroppedImport } from '../../useDroppedImport';
import { InlineRetry } from '../../jlpt/InlineRetry';
import { copy } from '../../copy/remaining';
import {
  DAILY_GOAL_CARD_PRESETS,
  resolveDailyGoal,
  type DailyGoalMode,
} from '../../studyPrefs';
import { DeckCounts, HomeAnswers } from './DeckCounts';
import { DailyGoal } from './DailyGoal';
import { useKeptScroll } from './useKeptScroll';
import {
  EmptyState,
  ErrorState,
  IconChevronDown,
  IconClose,
  IconDeck,
  IconEdit,
  IconPlay,
  IconFolder,
  IconMore,
  IconRefresh,
  IconSearch,
  IconSort,
  IconStats,
  IconSync,
  IconUpload,
  LoadingState,
  SheetOrDialog,
  useToast,
} from '../../ui';
import { useDeckActions } from './DeckActions';
import {
  filterAndSortDeckGroups,
  heroDeckName,
  pickHeroDeck,
  rowDueCount,
  type DeckGroup,
  type DeckSortMode,
} from './deckListLogic';
import { type FlatDeckRow, homeDeckRows } from './deckTree';
import { DeckOverviewPane } from './DeckOverviewPane';
import { ImportProgressSheet, importErrorMessage, useFileImport } from './ImportProgressSheet';
import { useSteadyTaps } from '../../ui/useSteadyTaps';
import { HOME_PREF } from '../../jlpt/constants';
import './decks.css';

type Summary = typeof import('../../jlpt/HomeCard').default;
let loadedSummary: Summary | undefined;
const loadSummary = () => import('../../jlpt/HomeCard').then(module => loadedSummary = module.default);
/** `null` once its code could not be loaded. */
function useJlptCard(wanted: boolean) {
  const [Card, setCard] = useState<Summary | null | undefined>(() => loadedSummary);
  useEffect(() => {
    if (Card || !wanted) return;
    let live = true;
    void loadSummary().then(card => { if (live) setCard(() => card); }).catch(() => { if (live) setCard(null); });
    return () => { live = false; };
  }, [Card, wanted]);
  return Card;
}

function AnkiWebButton() {
  const { openSyncSheet } = useApp();
  const { syncStatus } = useAppSync();
  return syncStatus?.loggedIn ? null : (
    <button type="button" className="amgi-btn amgi-btn-secondary" onClick={openSyncSheet}>
      <IconSync size={18} />AnkiWeb 로그인
    </button>
  );
}

export interface DeckListViewProps {
  initialSelectedDeckId?: number;
  onShowStreak: () => void;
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

type PullState = 'idle' | 'pulling' | 'armed';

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

export const DeckListView: React.FC<DeckListViewProps> = ({ initialSelectedDeckId, onShowStreak }) => {
  const {
    prefsHydrated,
    prefs,
    setPref,
    setPrefs,
    resolvedTheme,
    collectionVersion,
    bumpCollection,
    navigate,
    registerBackHandler,
  } = useApp();
  const { showToast } = useToast();

  const dailyGoal = useMemo(() => resolveDailyGoal(prefs), [prefs]);
  const dueOnly = prefs['decks.dueOnly'] === true;
  const sortBy: DeckSortMode = prefs['decks.sort'] === 'due' ? 'due' : 'name';

  const [resting, setResting] = useState<number>();
  const { tree: treeRoot, day, displayOnly, currentDeckId, pending: loading, refreshing, error, reload: loadDecks,
    updateTree, streak, avgMsPerCard, prepared, planPending, streakPending, streakHeld, planTree, onDeadline, planFailed, retryPlan,
    scheduled: totalDue, cachedRows, today, statsFailed, statsPending, retryStats, confirmedTree } = useHomeData(collectionVersion, prefs);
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
  // The card with work left stands first. Its place comes from what it stored last time and is only
  // reconsidered while nobody looks, so the two cards never change places under a finger.
  const jlpt = jlptMemory(prefs);
  const [jlptFirst, setJlptFirst] = useState<boolean>();
  if (jlptFirst === undefined && prefsHydrated !== undefined) setJlptFirst(jlpt === 'work');
  const latestPrefs = useRef(prefs);
  latestPrefs.current = prefs;
  useEffect(() => {
    const order = () => { setJlptFirst(jlptMemory(latestPrefs.current) === 'work'); };
    document.addEventListener('visibilitychange', order);
    return () => document.removeEventListener('visibilitychange', order);
  }, []);
  const JlptCard = useJlptCard(prefs[HOME_PREF] !== false);
  // Both are ready before the tree in practice. If not, wait instead of moving the list later.
  const ordering = jlptFirst === undefined || (jlpt !== 'none' && JlptCard === undefined);
  const settled = !loading && !ordering;
  useKeptScroll(
    isWide ? 'decks/split' : 'decks/page',
    () =>
      isWide
        ? pageRef.current?.querySelector<HTMLElement>('.amgi-deck-split-left') ?? null
        : pageRef.current?.closest<HTMLElement>('.amgi-main') ?? null,
    settled
  );
  useSteadyTaps(pageRef, settled && treeRoot ? 'on' : 'wait', true);
  React.useLayoutEffect(() => {
    if (settled && treeRoot && !displayOnly && !error && confirmedTree && !confirmedTree.aborted) timings.settled();
  }, [settled, treeRoot, displayOnly, error, confirmedTree]);
  React.useLayoutEffect(() => {
    timings.homeBusy(planPending || statsPending || displayOnly);
    return () => { timings.homeBusy(false); };
  }, [planPending, statsPending, displayOnly]);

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

  // File input for empty-state import
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fileImport = useFileImport();
  const [colpkgConfirm, setColpkgConfirm] = useState<{ path: string; name: string } | null>(
    null
  );
  useDroppedImport(colpkgConfirm?.path);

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

  const { rows, allRows, unsupported } = useMemo(() => {
    const result = homeDeckRows(treeRoot);
    // Both arrays reference the same newly flattened rows. A summary can
    // decorate these inert rows, never create a route or expand the tree.
    if (cachedRows) for (const row of result.allRows) {
      const counts = cachedRows[String(row.deckId)];
      if (counts) Object.assign(row, counts);
    }
    return result;
  }, [treeRoot, cachedRows]);

  // Maintain selectedDeckId for wide 2-pane layout
  useEffect(() => {
    // Do not auto-open the wrong overview while the resume hint is pending.
    if (displayOnly || !isWide || rows.length === 0 || currentDeckId === undefined) return;
    if (!selectedDeckId || !allRows.some((r) => r.deckId === selectedDeckId)) {
      setSelectedDeckId(pickInitialSelectedDeck(rows, initialSelectedDeckId, currentDeckId));
    }
  }, [displayOnly, isWide, rows, allRows, selectedDeckId, initialSelectedDeckId, currentDeckId]);

  const topLevelNodes = useMemo(
    () => ((treeRoot?.children ?? []) as anki.DeckTreeNode[]),
    [treeRoot]
  );

  const totalCardsAll = useMemo(
    () => topLevelNodes.reduce((sum, n) => sum + (n.totalIncludingChildren ?? 0), 0),
    [topLevelNodes]
  );
  useEffect(() => {
    if (settled && totalCardsAll > 0) return afterPaint(prepareStudy);
  }, [settled, totalCardsAll]);

  const handleRowTap = useCallback((row: FlatDeckRow) => {
    if (isWide) setSelectedDeckId(row.deckId);
    else if (rowDueCount(row) > 0) {
      timings.first('deck');
      navigate(`#/study/${row.deckId}`);
    } else navigate(`#/deck/${row.deckId}`);
  }, [isWide, navigate]);

  const handleToggleCollapse = useCallback(async (e: React.MouseEvent, row: FlatDeckRow) => {
    e.stopPropagation();
    const nextCollapsed = !row.collapsed;
    // Optimistic: flip the row now so the list does not jump under the finger.
    updateTree(prev => setCollapsedInTree(prev, row.deckId, nextCollapsed));
    try {
      await anki.setDeckCollapsed(row.deckId, nextCollapsed, anki.SetDeckCollapsedScope.REVIEWER);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '덱 접기 상태를 바꾸지 못했습니다.',
        'error'
      );
      void loadDecks('quiet');
    }
  }, [loadDecks, showToast, updateTree]);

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
      const saved = await setPrefs({
        'goal.mode': goalDraftMode,
        'goal.targetCards': targetCards,
      });
      if (!saved) return;
      if (dailyGoal.mode !== goalDraftMode || dailyGoal.targetCards !== targetCards) loadDecks('quiet');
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

  const deckGroups = useMemo(() => groupFlatDeckRows(rows), [rows]);

  const showControls = deckGroups.length >= 2;
  const visibleDeckGroups = useMemo(
    () => (showControls ? filterAndSortDeckGroups(deckGroups, dueOnly, sortBy) : deckGroups),
    [showControls, deckGroups, dueOnly, sortBy]
  );
  const jlptDeckId = prefs[JLPT_DECK];
  const heroTarget = useMemo(
    () => pickHeroDeck(allRows, visibleDeckGroups.flatMap(g => [g.root, ...g.descendants]), currentDeckId ?? null, jlptDeckId),
    [allRows, visibleDeckGroups, currentDeckId, jlptDeckId]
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

  const onlyEmptyDefault = rows.length === 1 && rows[0].deckId === 1 && totalCardsAll === 0;
  const jlptShown = totalCardsAll > 0 && !!JlptCard && !!(prepared ? planTree : planPending && treeRoot);
  // The number Home opens with is what today asks for. The rows below keep Anki's counts.
  const held = jlptShown ? resting ?? restingToday(prefs, day, totalDue) : 0;
  const dueToday = held === undefined ? undefined : Math.max(0, totalDue - held);
  // One strong start button: while the JLPT card has work left it is the one there.
  const quietStart = jlptShown && jlpt === 'work';
  const renderGoal = () => {
    if (!rows.length) return null;
    if (onlyEmptyDefault) {
      return (
        <section className="amgi-welcome" inert={displayOnly}>
          <div>
            <strong className="tabular">{copy['home.scheduled'](totalDue)}</strong>
            <h2>첫 카드를 만들어 볼까요?</h2>
            <p>새 노트를 추가하거나 가지고 있는 Anki 덱을 가져오세요.</p>
          </div>
          <div className="amgi-welcome-actions">
            <button type="button" className="amgi-btn amgi-btn-primary" onClick={() => navigate('#/note/new?deck=1')}>
              <IconEdit size={18} />노트 추가
            </button>
            <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() => fileInputRef.current?.click()}>
              <IconUpload size={18} />가져오기
            </button>
            <AnkiWebButton />
          </div>
        </section>
      );
    }
    return (
      <DailyGoal goal={dailyGoal} streak={streak} pending={streakPending} held={streakHeld} due={dueToday} pace={avgMsPerCard}
        onEdit={openGoalSheet} onStreak={onShowStreak} scope={jlptShown && jlpt !== 'none' ? copy['home.allDecks'] : undefined}
        startAction={!isWide && heroTarget ? renderStart() : null} />
    );
  };

  const renderStart = () => {
    if (!rows.length || onlyEmptyDefault) return null;
    // Counts being confirmed keep the button in place but not usable, like the rows below.
    // Another target is another button: a tap aimed at the old one must not start the new one.
    const name = heroTarget && heroDeckName(heroTarget.deck);
    return heroTarget ? (
      <button
        key={String(heroTarget.deck.deckId)}
        type="button"
        inert={displayOnly}
        className={`amgi-btn ${quietStart ? 'amgi-btn-secondary' : 'amgi-btn-primary'} amgi-btn-lg amgi-btn-block amgi-home-start`}
        onClick={() => { timings.first('deck'); navigate(`#/study/${heroTarget.deck.deckId}`); }}
      >
        <IconPlay size={20} fill="currentColor" />
        <span className="amgi-home-start-verb">{heroTarget.isResume ? '이어서 학습' : '학습 시작'}</span>
        {name?.parent ? <span className="amgi-home-start-deck has-parent">
          <span className="amgi-home-start-parent">{name.parent}</span><span> › {name.name}</span>
        </span> : <span className="amgi-home-start-deck">{heroTarget.deck.shortName}</span>}
        {heroTarget.due <= (dueToday ?? 0) && <span className="amgi-home-start-count tabular">{heroTarget.due.toLocaleString()}장</span>}
      </button>
    ) : (
      <button
        key={streak?.studiedToday ? 'stats' : 'note'}
        type="button"
        inert={displayOnly}
        className="amgi-btn amgi-btn-secondary amgi-btn-lg amgi-btn-block amgi-home-start"
        onClick={() => navigate(streak?.studiedToday ? '#/stats' : '#/note/new')}
      >
        {streak?.studiedToday
          ? <><IconStats size={20} />오늘 통계 보기</>
          : <><IconEdit size={20} />새 노트 추가</>}
      </button>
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
      if (unsupported) return <EmptyState title={copy['deck.largeId']} />;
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

    const deckCountDisplay = isFiltering ? filteredRows.length : visibleDeckGroups.length;

    const items = (
      <DeckRows
        groups={visibleDeckGroups}
        matches={isFiltering ? filteredRows : undefined}
        isWide={isWide}
        selectedDeckId={selectedDeckId}
        collectionVersion={collectionVersion}
        openMenu={deckActions.openMenu}
        handleRowTap={handleRowTap}
        handleToggleCollapse={handleToggleCollapse}
      />
    );

    return (
      <>
        <div className="amgi-deck-heading">
          <h2>{isFiltering ? '검색 결과' : '내 덱'} <span>{deckCountDisplay.toLocaleString()}</span></h2>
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
        </div>

        {(allRows.length >= 6 || isFiltering) && (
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

        <div inert={displayOnly} className="amgi-deck-list" role="list" aria-label="덱 목록">
          {isFiltering ? (
            filteredRows.length === 0 ? (
              <p className="amgi-deck-empty-search">검색 조건과 일치하는 덱이 없습니다.</p>
            ) : (
              <div role="listitem" className="amgi-card amgi-deck-card amgi-deck-card--search">
                {items}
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
            items
          )}
        </div>
        <footer className="amgi-home-statistics">
          <HomeAnswers today={today} />
          {error ? <InlineRetry message={copy['read.stale']} retry={() => loadDecks('user')} />
            : displayOnly && <span role="status">{copy['read.stale']}</span>}
          {statsFailed && (
            <InlineRetry message={today || streak ? copy['read.stale'] : copy['home.statsFailed']} retry={retryStats} />
          )}
        </footer>
      </>
    );
  };

  const goalBlock = <React.Fragment key="goal">{renderGoal()}</React.Fragment>;
  const jlptBlock = (
    <React.Fragment key="jlpt">
      {planFailed && totalCardsAll > 0 && (
        <InlineRetry message={prefsHydrated === false ? copy['jlpt.prefsFailed'] : copy['jlpt.readFailed']} retry={retryPlan} />
      )}
      {jlptShown && JlptCard && (
        <JlptCard day={prepared?.day ?? ''} tree={(prepared ? planTree : treeRoot)!} prepared={prepared} onDeadline={onDeadline} onResting={setResting} />
      )}
    </React.Fragment>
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

      {unsupported && rows.length > 0 && <p role="status" className="amgi-card">{copy['deck.largeId']}</p>}
      {ordering ? <LoadingState label="덱을 불러오는 중…" /> : <>
      {jlptFirst ? [jlptBlock, goalBlock] : [goalBlock, jlptBlock]}
      {isWide ? (
        <div className="amgi-deck-split">
          <div className="amgi-deck-split-left">{renderDeckSection()}</div>
          <div className="amgi-deck-split-right">
            {!displayOnly && selectedDeckId && allRows.some(row => row.deckId === selectedDeckId) ? (
              <DeckOverviewPane
                deckId={selectedDeckId}
                onSelectDeck={setSelectedDeckId}
                initialTreeRoot={treeRoot}
                initialCurrentDeckId={currentDeckId ?? null}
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
        <>
          {!heroTarget && renderStart()}
          {renderDeckSection()}
        </>
      )}
      </>}
      {fileImport.progress && <ImportProgressSheet state={fileImport.progress} />}

      {deckActions.element}

      {/* Daily Goal Configuration Sheet */}
      {goalSheetOpen && <SheetOrDialog
        open
        dismissible={!savingGoal}
        onClose={() => {
          if (!savingGoal) setGoalSheetOpen(false);
        }}
        title="오늘 목표 설정"
        subtitle="하루에 학습할 카드 수를 정해 보세요."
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
      </SheetOrDialog>}

      {/* Empty State Create Deck Modal */}
      {emptyCreateOpen && <SheetOrDialog
        open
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
      </SheetOrDialog>}

      {/* .colpkg confirm dialog (from empty state import) */}
      {colpkgConfirm && <SheetOrDialog
        open
        dismissible={!busyModal}
        onClose={() => {
          if (!busyModal) setColpkgConfirm(null);
        }}
        title="컬렉션 전체 덮어쓰기"
        subtitle={colpkgConfirm.name}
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
                  .catch((err) => {
                    bumpCollection();
                    showToast(
                      err instanceof Error ? err.message : '컬렉션 가져오기에 실패했습니다.',
                      'error'
                    );
                  })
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
      </SheetOrDialog>}
    </div>
  );
};

// Start with parent and leaf. Only ties need another ancestor.
function searchDeckNames(matches: FlatDeckRow[]) {
  const names = new Map<number, string>();
  let pending = matches.map(row => ({ id: row.deckId, parts: row.fullName.split('::'), name: '' }));
  for (let depth = 2; pending.length; depth++) {
    const counts = new Map<string, number>();
    for (const path of pending) {
      path.name = path.parts.slice(-depth).join(' › ');
      names.set(path.id, path.name);
      counts.set(path.name, (counts.get(path.name) ?? 0) + 1);
    }
    pending = pending.filter(({ parts, name }) => parts.length > depth && counts.get(name) !== 1);
  }
  return names;
}

// A statistics refresh or a preference write should not rebuild every card,
// its controls and its touch handlers. Only pass inputs that affect the rows.
export const DeckRows = React.memo(function DeckRows({
  groups, matches, isWide, selectedDeckId, collectionVersion, openMenu, handleRowTap, handleToggleCollapse,
}: {
  groups: DeckGroup[];
  matches?: FlatDeckRow[];
  isWide: boolean;
  selectedDeckId: number | null;
  collectionVersion: number;
  openMenu: (row: FlatDeckRow) => void;
  handleRowTap: (row: FlatDeckRow) => void;
  handleToggleCollapse: (e: React.MouseEvent, row: FlatDeckRow) => void;
}) {
  // Long-press tracking with 10px touch forgiveness slop
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);

  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  }, []);
  // A route or collection change can remove the row before touchend.
  useEffect(() => cancelLongPress, [cancelLongPress, collectionVersion, groups, matches]);

  const startLongPress = (row: FlatDeckRow, e: React.TouchEvent) => {
    cancelLongPress();
    longPressFiredRef.current = false;
    const touch = e.touches[0];
    if (touch) {
      longPressOriginRef.current = { x: touch.clientX, y: touch.clientY };
    }
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressFiredRef.current = true;
      longPressOriginRef.current = null;
      openMenu(row);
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

  /** Tap / keyboard / long-press / context-menu handlers shared by every deck target. */
  const deckTargetHandlers = (row: FlatDeckRow) => ({
    role: 'button' as const,
    tabIndex: 0,
    'data-deck-id': row.deckId,
    'aria-label': copy['home.deckCounts'](row.fullName, row.newCount, row.learnCount, row.reviewCount),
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
      openMenu(row);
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
        openMenu(row);
      }}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <IconMore size={18} />
    </button>
  );

  const searchNames = useMemo(() => matches && searchDeckNames(matches), [matches]);
  const renderRowContent = (row: FlatDeckRow, mode: 'root' | 'child' | 'search') => (
    <>
      <span className={mode === 'root' ? 'amgi-deck-name' : 'amgi-deck-row-name'} title={row.fullName}>
        {mode === 'search' ? <bdi dir="ltr">{searchNames?.get(row.deckId)}</bdi> : row.shortName}
      </span>
      {mode !== 'search' && row.hasChildren && renderChevron(row)}
      <DeckCounts counts={row} />
      {!isWide && renderMobileMoreButton(row)}
    </>
  );

  const renderDeckCard = (group: DeckGroup) => {
    const row = group.root;
    const isSelected = isWide && selectedDeckId === row.deckId;
    const hasVisibleChildren = group.descendants.length > 0;

    return (
      <div
        key={row.deckId}
        role="listitem"
        className={`amgi-card amgi-deck-card ${
          hasVisibleChildren ? 'has-children' : 'amgi-card-pressable'
        } ${isSelected ? 'is-selected' : ''} ${row.filtered ? 'is-filtered' : ''}`}
      >
        <div
          className="amgi-deck-card-main"
          aria-current={isSelected ? 'true' : undefined}
          {...deckTargetHandlers(row)}
        >
          {renderRowContent(row, 'root')}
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
        {renderRowContent(row, mode)}
      </div>
    );
  };

  if (matches) return matches.map(row => renderChildRow(row, 'search'));
  return groups.map(renderDeckCard);
});

export default DeckListView;
