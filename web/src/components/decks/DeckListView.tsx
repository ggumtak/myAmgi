import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import * as host from '../../host';
import { useApp } from '../../context/AppContext';
import { useKeptScroll } from './useKeptScroll';
import {
  EmptyState,
  ErrorState,
  IconCheck,
  IconChevronDown,
  IconClose,
  IconDeck,
  IconEdit,
  IconFolder,
  IconRefresh,
  IconSearch,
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
import { type FlatDeckRow, flattenDeckTree } from './deckTree';
import { DeckOverviewPane } from './DeckOverviewPane';
import { ImportProgressSheet, importErrorMessage, useFileImport } from './ImportProgressSheet';
import { RaidHomeCard } from '../raid/RaidHomeCard';
import './decks.css';

export interface DeckListViewProps {
  initialSelectedDeckId?: number;
}

interface DeckGroup {
  root: FlatDeckRow;
  descendants: FlatDeckRow[];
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

function pickInitialSelectedDeck(rows: FlatDeckRow[], preferredId?: number): number | null {
  if (preferredId && rows.some((r) => r.deckId === preferredId)) {
    return preferredId;
  }
  const firstDue = rows.find((r) => r.newCount + r.learnCount + r.reviewCount > 0);
  if (firstDue) return firstDue.deckId;
  return rows[0]?.deckId ?? null;
}

/** Days of review history fetched for the streak; a longer streak shows as "N일+". */
const STREAK_WINDOW_DAYS = 60;

type DeckLoadMode = 'initial' | 'quiet' | 'user';

/** Whether the scroll container under `el` (or the page) is scrolled to the top. */
function isScrolledToTop(el: EventTarget | null): boolean {
  let node = el instanceof Element ? el : null;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    const scrollable =
      /(auto|scroll|overlay)/.test(style.overflowY) && node.scrollHeight > node.clientHeight;
    if (scrollable) return node.scrollTop <= 0;
    node = node.parentElement;
  }
  const pageTop = document.scrollingElement?.scrollTop ?? window.scrollY;
  return pageTop <= 0 && window.scrollY <= 0;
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
    resolvedTheme,
    collectionVersion,
    bumpCollection,
    navigate,
    openAddSheet,
    registerBackHandler,
  } = useApp();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [treeRoot, setTreeRoot] = useState<anki.DeckTreeNode | null>(null);
  /** Cards answered today (all decks). */
  const [answeredToday, setAnsweredToday] = useState(0);
  const [deckFilterQuery, setDeckFilterQuery] = useState('');
  const [selectedDeckId, setSelectedDeckId] = useState<number | null>(
    initialSelectedDeckId ?? null
  );
  const [isWide, setIsWide] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : false
  );

  // The deck action menu (long-press / right-click on a deck) and its sheets.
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

  // Pull-to-refresh state
  const touchStartYRef = useRef<number | null>(null);
  const [pullDistance, setPullDistance] = useState(0);

  // Long-press tracking
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);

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
  const statsVersionRef = useRef<number | null>(null);
  const treeRootRef = useRef<anki.DeckTreeNode | null>(null);
  treeRootRef.current = treeRoot;
  const toastedErrorRef = useRef<string | null>(null);

  /**
   * - `initial`: first load / collection changed; shows the loading card only when empty.
   * - `quiet`: focus/visibility/collapse; deck tree only, no banner.
   * - `user`: pull-to-refresh, F5 or the refresh button; shows the refresh banner.
   * Review statistics (graphs over the whole collection) are fetched once per
   * collectionVersion, or on a user refresh.
   */
  const loadDecks = useCallback(
    async (mode: DeckLoadMode = 'initial') => {
      const gen = ++loadGenRef.current;
      if (mode === 'initial' && treeRootRef.current === null) setLoading(true);
      if (mode === 'user') setRefreshing(true);
      const wantStats = mode === 'user' || statsVersionRef.current !== collectionVersion;
      try {
        const [tree, g] = await Promise.all([
          anki.deckTree(),
          wantStats ? anki.graphs('', STREAK_WINDOW_DAYS).catch(() => null) : Promise.resolve(null),
        ]);
        if (gen !== loadGenRef.current) return;
        setTreeRoot(tree);
        setError(null);
        toastedErrorRef.current = null;
        if (wantStats && g) {
          statsVersionRef.current = collectionVersion;
          const countMap = g.reviews?.count ?? {};
          const dayTotal = (offset: number) => {
            const entry = countMap[String(offset)];
            if (!entry) return 0;
            return (
              (entry.learn ?? 0) +
              (entry.relearn ?? 0) +
              (entry.young ?? 0) +
              (entry.mature ?? 0) +
              (entry.filtered ?? 0)
            );
          };
          let streak = 0;
          let cursor = dayTotal(0) > 0 ? 0 : -1;
          const oldest = -(STREAK_WINDOW_DAYS - 1);
          while (cursor >= oldest && dayTotal(cursor) > 0) {
            streak++;
            cursor--;
          }
          const answerCount = g.today?.answerCount ?? 0;
          // The streak chip lives in the shell's top bar.
          setHomeStreak(streak, { capped: cursor < oldest });
          setAnsweredToday(answerCount);
        } else if (wantStats && !g) {
          setHomeStreak(0);
        }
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

  // Refresh counts when tab/window regains focus (deck tree only)
  useEffect(() => {
    const onFocus = () => {
      void loadDecks('quiet');
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void loadDecks('quiet');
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
    if (!emptyCreateOpen && !colpkgConfirm) return;
    return registerBackHandler(() => {
      if (busyModal) return true;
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
  }, [emptyCreateOpen, colpkgConfirm, busyModal, registerBackHandler]);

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
      setSelectedDeckId(pickInitialSelectedDeck(rows, initialSelectedDeckId));
    }
  }, [rows, allRows, selectedDeckId, initialSelectedDeckId]);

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
    const rowDue = row.newCount + row.learnCount + row.reviewCount;
    if (rowDue > 0) {
      try {
        await anki.setCurrentDeck(row.deckId);
      } catch {
        // Proceed to study route even if setCurrentDeck fails silently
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
    setTreeRoot((prev) => (prev ? setCollapsedInTree(prev, row.deckId, nextCollapsed) : prev));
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
  };

  const startLongPress = (row: FlatDeckRow) => {
    cancelLongPress();
    longPressFiredRef.current = false;
    longPressTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      deckActions.openMenu(row);
    }, 480);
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

  const firstDueDeck = useMemo(
    () => rows.find((r) => r.newCount + r.learnCount + r.reviewCount > 0) ?? null,
    [rows]
  );

  const deckGroups = useMemo(() => groupFlatDeckRows(rows), [rows]);

  /** Keep the due pills in one column: reserve the chevron slot when any root deck has one. */
  const anyRootHasChildren = useMemo(() => deckGroups.some((g) => g.root.hasChildren), [deckGroups]);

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
    void anki.setCurrentDeck(deckIdToStudy).finally(() => {
      navigate(`#/study/${deckIdToStudy}`);
    });
  };

  // Home blocks 1–2: today's goal card and the big start button.
  const renderGoal = () => {
    const done = answeredToday;
    const goal = done + totalDue;
    const allDone = totalDue === 0 && done > 0;
    const restDay = totalDue === 0 && done === 0;

    return (
      <>
        <section className="amgi-card amgi-home-goal" aria-label="오늘의 목표">
          <Ring
            value={goal > 0 ? done / goal : 0}
            done={allDone}
            hideLabel={restDay}
            aria-label={restDay ? '오늘 학습할 카드 없음' : `오늘 목표 ${Math.round(goal > 0 ? (done / goal) * 100 : 0)}%`}
          />
          <div className="amgi-home-goal-body">
            {allDone ? (
              <h2 className="amgi-home-goal-title tabular">
                오늘 {done.toLocaleString()}장 학습 완료!
              </h2>
            ) : restDay ? (
              <h2 className="amgi-home-goal-title">오늘은 쉬는 날</h2>
            ) : (
              <>
                <h2 className="amgi-home-goal-title tabular">
                  오늘 {totalDue.toLocaleString()}장 남음
                </h2>
                <p className="amgi-home-goal-sub tabular">오늘 {done.toLocaleString()}장 완료</p>
              </>
            )}
          </div>
        </section>

        <RaidHomeCard />

        <button
          type="button"
          className="amgi-btn amgi-btn-primary amgi-btn-lg amgi-btn-block amgi-home-start"
          disabled={!firstDueDeck}
          onClick={() => {
            if (firstDueDeck) startStudy(firstDueDeck.deckId);
          }}
        >
          학습 시작
        </button>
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
    onTouchStart: () => startLongPress(row),
    onTouchMove: cancelLongPress,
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
    >
      <IconChevronDown size={22} />
    </button>
  );

  /** Due count of a subdeck / search row: bold number, or a muted check when nothing is due. */
  const renderRowDue = (row: FlatDeckRow) => {
    const due = row.newCount + row.learnCount + row.reviewCount;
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

  // A root deck: one chunky one-line card; its expanded children are rows inside the same card.
  const renderDeckCard = (group: DeckGroup, reserveChevron: boolean) => {
    const row = group.root;
    const rowDue = row.newCount + row.learnCount + row.reviewCount;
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
          <span className="amgi-deck-name-wrap">
            <span className="amgi-deck-name">{row.shortName}</span>
            {row.filtered && <span className="amgi-chip amgi-deck-filtered-chip">맞춤</span>}
          </span>
          {row.totalIncludingChildren > 0 || rowDue > 0 ? (
            <span
              className={`amgi-deck-due tabular ${rowDue === 0 ? 'is-zero' : ''}`}
              aria-hidden="true"
            >
              {rowDue > 0 ? rowDue.toLocaleString() : <IconCheck size={18} strokeWidth={3} />}
            </span>
          ) : null}
          {row.hasChildren && !isFiltering ? (
            renderChevron(row)
          ) : reserveChevron ? (
            <span className="amgi-deck-chevron-spacer" aria-hidden="true" />
          ) : null}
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
        {renderRowDue(row)}
        {mode === 'child' && row.hasChildren ? (
          renderChevron(row)
        ) : (
          <span className="amgi-deck-chevron-spacer" aria-hidden="true" />
        )}
      </div>
    );
  };

  // Home blocks 3–5: "내 덱" label, optional search, the deck cards / empty / loading states.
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

        <div className="amgi-deck-list" role="list" aria-label="덱 목록">
          {isFiltering ? (
            filteredRows.length === 0 ? (
              <p className="amgi-deck-empty-search">검색 조건과 일치하는 덱이 없습니다.</p>
            ) : (
              <div role="listitem" className="amgi-card amgi-deck-card amgi-deck-card--search">
                {filteredRows.map((row) => renderChildRow(row, 'search'))}
              </div>
            )
          ) : (
            deckGroups.map((group) => renderDeckCard(group, anyRootHasChildren))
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
        // In the split layout the list scrolls inside .amgi-deck-split-left, not the page.
        if (e.touches.length === 1 && isScrolledToTop(e.target)) {
          touchStartYRef.current = e.touches[0].clientY;
        } else {
          touchStartYRef.current = null;
        }
      }}
      onTouchMove={(e) => {
        if (touchStartYRef.current === null || !isScrolledToTop(e.target)) {
          touchStartYRef.current = null;
          if (pullDistance !== 0) setPullDistance(0);
          return;
        }
        const dy = e.touches[0].clientY - touchStartYRef.current;
        if (dy > 28) {
          setPullDistance(Math.min(84, dy));
        } else if (dy < 0) {
          touchStartYRef.current = null;
          if (pullDistance !== 0) setPullDistance(0);
        }
      }}
      onTouchEnd={() => {
        if (pullDistance >= 64) {
          void loadDecks('user');
        }
        touchStartYRef.current = null;
        setPullDistance(0);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".apkg,.colpkg,.csv,.tsv,.txt,.zip"
        hidden
        onChange={(e) => void handleEmptyImportFile(e)}
      />

      {(pullDistance > 24 || refreshing) && (
        <div className="amgi-ptr-banner" role="status">
          <IconRefresh size={18} className={refreshing ? 'amgi-spin' : undefined} />
          <span>
            {refreshing
              ? resolvedTheme === 'eink'
                ? '목록 새로고침 중'
                : '카운트를 새로고침하는 중…'
              : pullDistance >= 56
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
              <DeckOverviewPane deckId={selectedDeckId} />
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

      {/* Empty State Create Deck Modal */}
      <SheetOrDialog
        open={emptyCreateOpen}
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
