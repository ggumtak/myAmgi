import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import * as anki from '../../anki';
import ankiProto from '../../anki/generated';
import { useApp } from '../../context/AppContext';
import { copy } from '../../copy/remaining';
import {
  BP_SPLIT,
  ErrorState,
  hasOpenModal,
  IconCheck,
  IconClose,
  IconEye,
  IconPlus,
  IconSearch,
  IconSidebar,
  IconSort,
  SheetOrDialog,
  useMinWidth,
  useToast,
} from '../../ui';
import { BatchActionBar } from './BatchActionBar';
import { BrowserPreviewPane, BrowserPreviewSheet } from './BrowserPreviewPane';
import { BrowserSidebar } from './BrowserSidebar';
import { hasUnclosedMark, pruneSelection, type BrowserPlace } from './browserLogic';
import {
  composeQueryFromFilters,
  EMPTY_FILTERS,
  FilterBarAndSheet,
  parseQueryToFilters,
  type BrowserFilterState,
} from './FilterBarAndSheet';
import {
  DEFAULT_WIDE_COLUMNS,
  MOBILE_ACTIVE_COLUMNS,
  MOBILE_NOTES_ACTIVE_COLUMNS,
  VirtualBrowserList,
} from './VirtualBrowserList';
import './browser.css';

const BROWSER_TABLE_SHOW_NOTES_MODE = 0;

/** The last search, so coming back from the editor shows the same results. */
let lastBrowserSearch: { queryText: string; filters: BrowserFilterState } | null = null;
/** Where that list was, so a typo fixed in the editor does not send her back to the top. */
let lastBrowserPlace: BrowserPlace | null = null;

export const BrowserView: React.FC<{ initialQuery?: string }> = ({ initialQuery }) => {
  const {
    prefs,
    setPref,
    setPrefs,
    resolvedTheme,
    collectionVersion,
    navigate,
    registerBackHandler,
  } = useApp();
  const { showToast } = useToast();

  const isWide = useMinWidth(BP_SPLIT);
  const isSidebarWide = isWide;
  const isEink = resolvedTheme === 'eink';

  // Chip state is the source of truth for the structured part of the search; the search box
  // holds only the user's free text. They are combined in `effectiveQuery`.
  const initialParsed = useMemo(
    () =>
      !initialQuery && lastBrowserSearch
        ? { ...lastBrowserSearch.filters, freeText: lastBrowserSearch.queryText }
        : parseQueryToFilters(initialQuery ?? ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [queryText, setQueryText] = useState(() => initialParsed.freeText);
  const [debouncedQuery, setDebouncedQuery] = useState(() => initialParsed.freeText);
  const [filters, setFilters] = useState<BrowserFilterState>(() => ({
    ...initialParsed,
    freeText: '',
  }));
  useEffect(() => {
    lastBrowserSearch = { queryText, filters };
  }, [queryText, filters]);
  const [effectiveQuery, setEffectiveQuery] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const [isNotesMode, setIsNotesMode] = useState(false);
  const [allColumns, setAllColumns] = useState<anki.BrowserColumn[]>([]);
  const [wideColumns, setWideColumns] = useState<string[]>(DEFAULT_WIDE_COLUMNS);
  const [sortColumn, setSortColumn] = useState<string | null>('noteFld');
  const [sortReverse, setSortReverse] = useState(false);

  const [ids, setIds] = useState<number[]>([]);
  const [loadingSearch, setLoadingSearch] = useState(true);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [cacheGeneration, setCacheGeneration] = useState(0);

  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const [selectionMode, setSelectionMode] = useState(false);
  const lastSelectedIdRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const initialPlaceRef = useRef(lastBrowserPlace);
  const [activeItemId, setActiveItemId] = useState<number | null>(null);
  const activeItemIdRef = useRef(activeItemId);
  activeItemIdRef.current = activeItemId;
  const [scrollToActiveToken, setScrollToActiveToken] = useState(0);
  const [previewSheetOpen, setPreviewSheetOpen] = useState(false);
  const [showWidePreview, setShowWidePreview] = useState(true);
  const [showSidebar, setShowSidebar] = useState(true);

  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  const [columnsSheetOpen, setColumnsSheetOpen] = useState(false);

  /** Applies a complete search from outside (URL, sidebar): exact chips + verbatim rest. */
  const applyExternalQuery = useCallback((q: string) => {
    const parsed = parseQueryToFilters(q);
    setFilters({ ...parsed, freeText: '' });
    setQueryText(parsed.freeText);
    setDebouncedQuery(parsed.freeText);
  }, []);

  // Sync external initialQuery prop changes (e.g., navigation from duplicate warning)
  const lastInitialQueryRef = useRef(initialQuery);
  useEffect(() => {
    if (initialQuery !== undefined && initialQuery !== lastInitialQueryRef.current) {
      applyExternalQuery(initialQuery);
    }
    lastInitialQueryRef.current = initialQuery;
  }, [initialQuery, applyExternalQuery]);

  // Combine chips + free text into the query actually searched.
  useEffect(() => {
    let cancelled = false;
    composeQueryFromFilters({ ...filters, freeText: debouncedQuery })
      .then((q) => {
        if (!cancelled) setEffectiveQuery(q);
      })
      .catch((err) => {
        if (cancelled) return;
        showToast(
          err instanceof Error ? err.message : '필터 조건을 조합하지 못했습니다.',
          'error'
        );
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, debouncedQuery]);

  // Load initial browser mode, available columns, and saved prefs
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      anki.getConfigBool(BROWSER_TABLE_SHOW_NOTES_MODE).catch(() => false),
      anki.browserColumns().catch(() => []),
    ]).then(([notesMode, cols]) => {
      if (cancelled) return;
      setIsNotesMode(notesMode);
      setAllColumns(cols);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Hydrate column & sort prefs when the mode or those specific prefs change
  const colPrefKey = isNotesMode ? 'browser.columns.notes' : 'browser.columns.cards';
  const savedColsSig = JSON.stringify(prefs[colPrefKey] ?? null);
  const savedSortCol = prefs['browser.sortColumn'];
  const savedSortRev = prefs['browser.sortReverse'];
  useEffect(() => {
    const savedCols: unknown = JSON.parse(savedColsSig);
    const valid = Array.isArray(savedCols)
      ? savedCols.filter((c): c is string => typeof c === 'string')
      : [];
    setWideColumns((prev) => {
      const next = valid.length > 0 ? valid : DEFAULT_WIDE_COLUMNS;
      return prev.join('\n') === next.join('\n') ? prev : next;
    });
  }, [savedColsSig]);
  useEffect(() => {
    // '' is the persisted "정렬 없음"; an absent pref keeps the default sort.
    if (typeof savedSortCol === 'string') {
      setSortColumn(savedSortCol.length > 0 ? savedSortCol : null);
    }
    if (typeof savedSortRev === 'boolean') {
      setSortReverse(savedSortRev);
    }
  }, [savedSortCol, savedSortRev]);

  // Debounce free-text query edits
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(queryText);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [queryText]);

  // Back handler exits selection mode / preview sheet first on phone
  useEffect(() => {
    return registerBackHandler(() => {
      if (previewSheetOpen) {
        setPreviewSheetOpen(false);
        return true;
      }
      if (sortSheetOpen) {
        setSortSheetOpen(false);
        return true;
      }
      if (columnsSheetOpen) {
        setColumnsSheetOpen(false);
        return true;
      }
      if (selectionMode || selectedIds.size > 0) {
        setSelectionMode(false);
        setSelectedIds(new Set());
        return true;
      }
      return false;
    });
  }, [
    registerBackHandler,
    previewSheetOpen,
    sortSheetOpen,
    columnsSheetOpen,
    selectionMode,
    selectedIds.size,
  ]);

  const sortableColumns = useMemo(() => {
    return allColumns.filter((col) => {
      const mode = isNotesMode ? col.sortingNotes : col.sortingCards;
      return mode !== undefined && mode !== ankiProto.search.BrowserColumns.Sorting.SORTING_NONE;
    });
  }, [allColumns, isNotesMode]);

  const effectiveActiveColumns = useMemo(() => {
    if (isWide) return wideColumns;
    return isNotesMode ? MOBILE_NOTES_ACTIVE_COLUMNS : MOBILE_ACTIVE_COLUMNS;
  }, [isWide, wideColumns, isNotesMode]);

  const [cachedDecks, setCachedDecks] = useState<anki.DeckNameId[]>([]);
  useEffect(() => {
    let cancelled = false;
    anki
      .getDeckNames(false, true)
      .then((list) => {
        if (!cancelled) setCachedDecks(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [collectionVersion]);

  const isWideRef = useRef(isWide);
  isWideRef.current = isWide;
  const searchSeqRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);

  const runSearch = useCallback(async () => {
    if (!ready || effectiveQuery === null) return;
    // Only the newest search may publish results (older responses can arrive later).
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const seq = ++searchSeqRef.current;
    setLoadingSearch(true);
    setSearchError(null);
    try {
      let order: anki.SortOrder = { none: {} };
      if (sortColumn) {
        const colMeta = allColumns.find((c) => c.key === sortColumn);
        const mode = isNotesMode ? colMeta?.sortingNotes : colMeta?.sortingCards;
        const canSort =
          allColumns.length === 0 ||
          (mode !== undefined && mode !== ankiProto.search.BrowserColumns.Sorting.SORTING_NONE);
        if (canSort) {
          order = { builtin: { column: sortColumn, reverse: sortReverse } };
        }
      }

      const trimmed = effectiveQuery.trim();
      const resultIds = isNotesMode
        ? await anki.searchNotes(trimmed, order, controller.signal)
        : await anki.searchCards(trimmed, order, controller.signal);
      if (seq !== searchSeqRef.current || controller.signal.aborted) return;

      setIds(resultIds);
      setCacheGeneration((g) => g + 1);
      // Never act on items that are no longer on screen; exit selection mode if all vanished.
      const prevSel = selectedIdsRef.current;
      const nextSel = pruneSelection(prevSel, resultIds);
      if (nextSel !== prevSel) {
        setSelectedIds(nextSel);
        if (prevSel.size > 0 && nextSel.size === 0) {
          setSelectionMode(false);
        }
      }
      const lastOpened = initialPlaceRef.current?.activeId ?? null;
      setActiveItemId((prev) => {
        const keep = prev ?? lastOpened;
        if (keep !== null && resultIds.includes(keep)) return keep;
        return isWideRef.current && resultIds.length > 0 ? resultIds[0] : null;
      });
    } catch (err) {
      if (seq !== searchSeqRef.current || controller.signal.aborted) return;
      setSearchError(
        err instanceof Error ? err.message : '카드 검색에 실패했습니다.'
      );
    } finally {
      if (seq === searchSeqRef.current) setLoadingSearch(false);
    }
  }, [
    ready,
    effectiveQuery,
    isNotesMode,
    sortColumn,
    sortReverse,
    allColumns,
  ]);

  useEffect(() => {
    void runSearch();
    return () => {
      searchAbortRef.current?.abort();
    };
  }, [runSearch, collectionVersion]);

  const openItemEditor = useCallback(
    async (itemId: number) => {
      try {
        if (isNotesMode) {
          navigate(`#/note/${itemId}`);
          return;
        }
        const card = await anki.getCard(itemId);
        const nid = anki.toNumber(card.noteId);
        if (nid > 0) navigate(`#/note/${nid}`);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '노트 편집기를 열지 못했습니다.',
          'error'
        );
      }
    },
    [isNotesMode, navigate, showToast]
  );

  // Desktop keyboard shortcuts: Ctrl+F focus search, Ctrl+A select all, ArrowUp/Down navigate, Enter edit
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || hasOpenModal()) return;
      const hasMod = e.ctrlKey || e.metaKey;
      const lower = e.key.toLowerCase();

      if (hasMod && lower === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      const target = e.target as HTMLElement | null;
      const inInput =
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (inInput) return;

      if (hasMod && lower === 'a') {
        if (ids.length === 0) return;
        e.preventDefault();
        setSelectionMode(true);
        setSelectedIds(new Set(ids));
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (ids.length === 0) return;
        e.preventDefault();
        const curIdx = activeItemId !== null ? ids.indexOf(activeItemId) : -1;
        const nextIdx =
          e.key === 'ArrowDown'
            ? curIdx < 0
              ? 0
              : Math.min(ids.length - 1, curIdx + 1)
            : curIdx < 0
              ? ids.length - 1
              : Math.max(0, curIdx - 1);
        setActiveItemId(ids[nextIdx]);
        setScrollToActiveToken((t) => t + 1);
        return;
      }

      if (e.key === 'Enter' && !hasMod && !e.shiftKey && !e.altKey) {
        // Let focused buttons/links handle Enter naturally unless focus is on the document body or list.
        if (target && target.closest('button, a')) return;
        if (activeItemId !== null) {
          e.preventDefault();
          void openItemEditor(activeItemId);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ids, activeItemId, openItemEditor]);

  const handleFiltersChange = (next: BrowserFilterState) => {
    setFilters({ ...next, freeText: '' });
  };

  const handleManualQueryChange = (val: string) => {
    setQueryText(val);
  };

  const handleClearText = () => {
    setQueryText('');
    setDebouncedQuery('');
  };

  const handleResetAll = () => {
    setFilters(EMPTY_FILTERS);
    setQueryText('');
    setDebouncedQuery('');
  };

  const handleToggleMode = async (notesMode: boolean) => {
    if (notesMode === isNotesMode) return;
    setIsNotesMode(notesMode);
    setSelectedIds(new Set());
    setSelectionMode(false);
    setActiveItemId(null);
    try {
      await anki.setConfigBool(BROWSER_TABLE_SHOW_NOTES_MODE, notesMode, false);
    } catch {
      // Non-fatal
    }
  };

  const handleSortColumn = (colKey: string) => {
    let nextRev = false;
    if (sortColumn === colKey) {
      nextRev = !sortReverse;
    } else {
      const meta = allColumns.find((c) => c.key === colKey);
      const mode = isNotesMode ? meta?.sortingNotes : meta?.sortingCards;
      nextRev = mode === ankiProto.search.BrowserColumns.Sorting.SORTING_DESCENDING;
    }
    setSortColumn(colKey);
    setSortReverse(nextRev);
    // One atomic write, so the pref hydrate never sees a half-updated sort.
    void setPrefs({ 'browser.sortColumn': colKey, 'browser.sortReverse': nextRev }).catch(
      () => undefined
    );
  };

  const handleClearSort = () => {
    setSortColumn(null);
    setSortReverse(false);
    void setPrefs({ 'browser.sortColumn': '', 'browser.sortReverse': false }).catch(
      () => undefined
    );
  };

  const handleToggleSelect = (id: number, shiftKey: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastSelectedIdRef.current !== null) {
        const a = ids.indexOf(lastSelectedIdRef.current);
        const b = ids.indexOf(id);
        if (a >= 0 && b >= 0) {
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          for (let i = lo; i <= hi; i++) {
            next.add(ids[i]);
          }
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      lastSelectedIdRef.current = id;
      return next;
    });
  };

  const handleEnterSelectionMode = (initialId: number) => {
    setSelectionMode(true);
    lastSelectedIdRef.current = initialId;
    setSelectedIds(new Set([initialId]));
  };

  const handleTapItem = (id: number, e: MouseEvent) => {
    if (isWide) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        handleToggleSelect(id, e.shiftKey);
      } else {
        setActiveItemId(id);
      }
    } else {
      setActiveItemId(id);
      setPreviewSheetOpen(true);
    }
  };

  const handleToggleWideColumn = (colKey: string) => {
    const exists = wideColumns.includes(colKey);
    if (exists && wideColumns.length <= 1) {
      showToast('최소 1개 이상의 열을 표시해야 합니다.');
      return;
    }
    const next = exists
      ? wideColumns.filter((k) => k !== colKey)
      : [...wideColumns, colKey];
    setWideColumns(next);
    const prefKey = isNotesMode ? 'browser.columns.notes' : 'browser.columns.cards';
    void setPref(prefKey, next).catch(() => undefined);
  };

  const activeSortLabel = useMemo(() => {
    if (!sortColumn) return '정렬';
    const meta = allColumns.find((c) => c.key === sortColumn);
    const label =
      (isNotesMode ? meta?.notesModeLabel : meta?.cardsModeLabel) || sortColumn;
    return `${label} ${sortReverse ? '↓' : '↑'}`;
  }, [sortColumn, sortReverse, allColumns, isNotesMode]);

  const hasAnyActiveFilter =
    Boolean(queryText.trim()) ||
    Boolean(filters.deck) ||
    filters.states.length > 0 ||
    filters.flag !== undefined ||
    filters.tags.length > 0 ||
    Boolean(filters.notetype) ||
    filters.addedToday ||
    filters.studiedToday;

  const placeKey = `${effectiveQuery ?? ''}|${isNotesMode}|${sortColumn ?? ''}|${sortReverse}`;
  useEffect(() => {
    if (cacheGeneration === 0) return; // The saved place is still waiting for the first results.
    initialPlaceRef.current = null;
    const row = lastBrowserPlace?.key === placeKey ? lastBrowserPlace.row : 0;
    lastBrowserPlace = { key: placeKey, row, activeId: activeItemId };
  }, [activeItemId, cacheGeneration, placeKey]);
  const handleScrollRow = useCallback((key: string, row: number) => {
    lastBrowserPlace = { key, row, activeId: activeItemIdRef.current };
  }, []);

  const allSelected = ids.length > 0 && selectedIds.size === ids.length;
  // Every mutation path calls bumpCollection(), whose collectionVersion change re-runs the
  // search; refreshing here as well would search twice.
  const noopMutated = useCallback(() => undefined, []);

  return (
    <div className="amgi-browser-root" data-testid="browser-view">
      <div className="amgi-browser-header">
        {/* Row 1: Search + Cards/Notes Toggle + Actions */}
        <div className="amgi-browser-search-row">
          <label className="amgi-search">
            <IconSearch size={20} />
            <input
              ref={searchInputRef}
              type="search"
              className="amgi-input"
              placeholder={isWide ? '검색어 또는 조건 입력 (예: deck:일본어)' : '카드·태그 검색'}
              value={queryText}
              onChange={(e) => handleManualQueryChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setDebouncedQuery(queryText);
                }
              }}
              aria-label="카드 또는 노트 검색"
            />
            {queryText && (
              <button
                type="button"
                className="amgi-btn amgi-btn-icon amgi-btn-sm amgi-search-clear"
                aria-label="검색어 지우기"
                onClick={handleClearText}
              >
                <IconClose size={18} />
              </button>
            )}
          </label>

          <div className="amgi-browser-search-tools">
            <div className="amgi-seg" role="group" aria-label="보기 단위 전환">
              <button
                type="button"
                className={`amgi-seg-item ${!isNotesMode ? 'is-active' : ''}`.trim()}
                aria-pressed={!isNotesMode}
                onClick={() => void handleToggleMode(false)}
              >
                카드
              </button>
              <button
                type="button"
                className={`amgi-seg-item ${isNotesMode ? 'is-active' : ''}`.trim()}
                aria-pressed={isNotesMode}
                onClick={() => void handleToggleMode(true)}
              >
                노트
              </button>
            </div>

            {isWide ? (
              <>
                {isSidebarWide && (
                  <button
                    type="button"
                    className="amgi-chip amgi-browser-tool-chip"
                    aria-pressed={showSidebar}
                    aria-label="탐색 사이드바 전환"
                    onClick={() => setShowSidebar((v) => !v)}
                  >
                    <IconSidebar size={16} />
                    <span>탐색</span>
                  </button>
                )}
                <button
                  type="button"
                  className="amgi-chip amgi-browser-tool-chip"
                  onClick={() => setColumnsSheetOpen(true)}
                >
                  열 설정
                </button>
                <button
                  type="button"
                  className="amgi-chip amgi-browser-tool-chip"
                  aria-pressed={showWidePreview}
                  onClick={() => setShowWidePreview((v) => !v)}
                >
                  <IconEye size={16} />
                  <span>미리보기</span>
                </button>
                <button
                  type="button"
                  className="amgi-btn amgi-btn-primary amgi-btn-sm"
                  onClick={() => navigate('#/note/new')}
                >
                  <IconPlus size={16} />
                  <span>새 노트</span>
                </button>
              </>
            ) : (
              <div className="amgi-browser-mobile-actions">
                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-browser-new-btn"
                  onClick={() => navigate('#/note/new')}
                >
                  <IconPlus size={15} />
                  <span>새 노트</span>
                </button>
                <button
                  type="button"
                  className="amgi-btn amgi-btn-ghost amgi-btn-sm amgi-browser-select-btn"
                  aria-pressed={selectionMode}
                  onClick={() => {
                    if (selectionMode) {
                      setSelectionMode(false);
                      setSelectedIds(new Set());
                    } else {
                      setSelectionMode(true);
                    }
                  }}
                >
                  {selectionMode ? '완료' : '선택'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Row 2: 1-Tap Korean Filter Strip */}
        <FilterBarAndSheet
          filters={filters}
          onChangeFilters={handleFiltersChange}
          onResetAll={handleResetAll}
          hasAnyActive={hasAnyActiveFilter}
        />

        {/* Row 3: Count + Select All + Sort */}
        <div className="amgi-browser-resultbar">
          <div className="amgi-browser-resultbar-left">
            <span className="amgi-browser-count tabular" aria-live="polite">
              {loadingSearch
                ? '검색 중…'
                : searchError
                  ? ''
                  : `${ids.length.toLocaleString()}${isNotesMode ? '개' : '장'}`}
            </span>
            {(selectionMode || isWide) && ids.length > 0 && (
              <button
                type="button"
                className="amgi-btn amgi-btn-ghost amgi-btn-sm amgi-browser-bar-btn"
                onClick={() => {
                  if (allSelected) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectionMode(true);
                    setSelectedIds(new Set(ids));
                  }
                }}
              >
                {allSelected ? '모두 해제' : '모두 선택'}
              </button>
            )}
          </div>

          <button
            type="button"
            className="amgi-btn amgi-btn-ghost amgi-btn-sm amgi-browser-bar-btn"
            onClick={() => setSortSheetOpen(true)}
          >
            <IconSort size={16} />
            <span>{activeSortLabel}</span>
          </button>
        </div>
      </div>

      {searchError && hasUnclosedMark(effectiveQuery ?? '') ? (
        <div className="amgi-browser-empty" role="status">
          <div className="amgi-browser-empty-title">{copy['browser.unclosed.title']}</div>
          <div className="amgi-browser-empty-body">{copy['browser.unclosed.body']}</div>
          <button type="button" className="amgi-btn amgi-btn-secondary" onClick={handleClearText}>
            {copy['browser.unclosed.clear']}
          </button>
        </div>
      ) : searchError ? (
        <div className="amgi-browser-error">
          <ErrorState
            title="검색을 불러오지 못했습니다"
            message={searchError}
            onRetry={() => void runSearch()}
          />
        </div>
      ) : (
        <div
          className={`amgi-browser-workspace ${
            isSidebarWide && showSidebar ? 'with-sidebar' : ''
          } ${isWide && showWidePreview ? 'with-preview' : ''}`.trim()}
        >
          {isSidebarWide && showSidebar && (
            <BrowserSidebar
              currentQuery={effectiveQuery ?? ''}
              collectionVersion={collectionVersion}
              onSelectQuery={applyExternalQuery}
            />
          )}

          <div className="amgi-browser-list-pane">
            <VirtualBrowserList
              ids={ids}
              isNotesMode={isNotesMode}
              isWide={isWide}
              isEink={isEink}
              activeColumns={effectiveActiveColumns}
              allColumns={allColumns}
              selectedIds={selectedIds}
              selectionMode={selectionMode}
              activeItemId={activeItemId}
              scrollToActiveToken={scrollToActiveToken}
              sortColumn={sortColumn}
              sortReverse={sortReverse}
              cacheGeneration={cacheGeneration}
              loadingSearch={loadingSearch}
              scrollResetKey={placeKey}
              initialPlace={initialPlaceRef.current}
              onScrollRow={handleScrollRow}
              onTapItem={handleTapItem}
              onToggleSelect={handleToggleSelect}
              onEnterSelectionMode={handleEnterSelectionMode}
              onSortColumn={handleSortColumn}
            />
          </div>

          {isWide && showWidePreview && (
            <BrowserPreviewPane
              activeItemId={activeItemId}
              isNotesMode={isNotesMode}
              cachedDecks={cachedDecks}
              onMutated={noopMutated}
              onHidePane={() => setShowWidePreview(false)}
            />
          )}
        </div>
      )}

      {/* Batch Action Bar */}
      <BatchActionBar
        selectedIds={selectedIds}
        isNotesMode={isNotesMode}
        onClearSelection={() => {
          setSelectedIds(new Set());
          setSelectionMode(false);
        }}
        onMutated={noopMutated}
      />

      {/* Mobile Preview Sheet */}
      {!isWide && (
        <BrowserPreviewSheet
          open={previewSheetOpen}
          onClose={() => setPreviewSheetOpen(false)}
          ids={ids}
          activeItemId={activeItemId}
          isNotesMode={isNotesMode}
          cachedDecks={cachedDecks}
          onSelectId={(nextId) => setActiveItemId(nextId)}
          onMutated={noopMutated}
        />
      )}

      {/* Sort Picker Sheet */}
      <SheetOrDialog
        open={sortSheetOpen}
        onClose={() => setSortSheetOpen(false)}
        title="정렬 기준"
      >
        <div className="amgi-filter-list">
          <button
            type="button"
            className={`amgi-filter-option ${sortColumn === null ? 'selected' : ''}`}
            onClick={() => {
              handleClearSort();
              setSortSheetOpen(false);
            }}
          >
            <span>정렬 없음</span>
            {sortColumn === null && <IconCheck size={18} />}
          </button>
          {sortableColumns.map((col) => {
            const key = col.key ?? '';
            const label =
              (isNotesMode ? col.notesModeLabel : col.cardsModeLabel) || key;
            const isSelected = sortColumn === key;
            return (
              <button
                key={key}
                type="button"
                className={`amgi-filter-option ${isSelected ? 'selected' : ''}`}
                onClick={() => {
                  handleSortColumn(key);
                  setSortSheetOpen(false);
                }}
              >
                <span>
                  {label}{' '}
                  {isSelected ? (sortReverse ? '(내림차순 ↓)' : '(오름차순 ↑)') : ''}
                </span>
                {isSelected && <IconCheck size={18} />}
              </button>
            );
          })}
        </div>
      </SheetOrDialog>

      {/* Wide Column Visibility Sheet */}
      <SheetOrDialog
        open={columnsSheetOpen}
        onClose={() => setColumnsSheetOpen(false)}
        title="표 열 설정"
        subtitle="표에 표시할 항목을 선택하세요"
        footer={
          <button
            type="button"
            className="amgi-btn amgi-btn-primary"
            onClick={() => setColumnsSheetOpen(false)}
          >
            완료
          </button>
        }
      >
        <div className="amgi-filter-list">
          {allColumns.map((col) => {
            const key = col.key ?? '';
            const label =
              (isNotesMode ? col.notesModeLabel : col.cardsModeLabel) || key;
            const visible = wideColumns.includes(key);
            return (
              <button
                key={key}
                type="button"
                className={`amgi-filter-option ${visible ? 'selected' : ''}`}
                onClick={() => handleToggleWideColumn(key)}
              >
                <span>{label}</span>
                {visible && <IconCheck size={18} />}
              </button>
            );
          })}
        </div>
      </SheetOrDialog>
    </div>
  );
};
