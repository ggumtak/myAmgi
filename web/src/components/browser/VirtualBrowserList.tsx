import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import * as anki from '../../anki';
import ankiProto from '../../anki/generated';
import { IconCheck } from '../../ui';
import {
  columnLabel,
  exceededLongPressSlop,
  formatShortDeckLabel,
  restoredScrollTop,
  type BrowserPlace,
} from './browserLogic';

// A previous instance may still be finishing a read while a new browser mounts.
let rowQueue = Promise.resolve();

// Called only inside rowQueue. A failed setup is shared state, so scrolling
// must not resubmit it. Reuse a successful setup even if its viewport left.
// The engine forgets the columns when the collection is reopened, so start over then.
export function columnSetup() {
  let ready = '', failed = '';
  return {
    retry() { ready = failed = ''; },
    async ensure(signature: string, columns: string[]) {
      if (ready === signature) return true;
      if (failed === signature) return false;
      ready = '';
      try {
        await anki.setActiveBrowserColumns(columns);
        ready = signature;
        failed = '';
        return true;
      } catch {
        failed = signature;
        return false;
      }
    },
  };
}

export const OVERSCAN = 8;
export const LRU_CACHE_LIMIT = 1500;

export const MOBILE_ACTIVE_COLUMNS = [
  'question',
  'answer',
  'deck',
  'cardDue',
  'noteFld',
];

export const MOBILE_NOTES_ACTIVE_COLUMNS = [
  'question',
  'answer',
  'deck',
  'cardDue',
  'noteFld',
  'note',
];

export const DEFAULT_WIDE_COLUMNS = [
  'question',
  'answer',
  'deck',
  'cardDue',
  'cardIvl',
];

const COLUMN_WIDTH_MAP: Record<string, string> = {
  question: 'minmax(170px, 1.6fr)',
  answer: 'minmax(150px, 1.3fr)',
  deck: '112px',
  cardDue: '112px',
  cardIvl: '86px',
  noteFld: '140px',
  note: '120px',
  template: '110px',
  noteTags: '140px',
  cardEase: '80px',
  difficulty: '80px',
  stability: '84px',
  retrievability: '94px',
  cardReps: '72px',
  cardLapses: '72px',
  originalPosition: '80px',
  noteCrt: '116px',
  noteMod: '116px',
  cardMod: '116px',
};

export function stripBidiIsolates(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.replace(/[\u2066-\u2069]/g, '');
}

function getRowStatusInfo(color: number | null | undefined): {
  className: string;
  flagNum: number;
  isMarked: boolean;
  isSuspended: boolean;
  isBuried: boolean;
} {
  const c = color ?? anki.BrowserRowColor.COLOR_DEFAULT;
  const isMarked = c === anki.BrowserRowColor.COLOR_MARKED;
  const isSuspended = c === anki.BrowserRowColor.COLOR_SUSPENDED;
  const isBuried = c === anki.BrowserRowColor.COLOR_BURIED;
  let flagNum = 0;
  if (
    c >= anki.BrowserRowColor.COLOR_FLAG_RED &&
    c <= anki.BrowserRowColor.COLOR_FLAG_PURPLE
  ) {
    flagNum = c - anki.BrowserRowColor.COLOR_FLAG_RED + 1;
  }

  const classes: string[] = [];
  if (isSuspended) classes.push('color-suspended');
  else if (isBuried) classes.push('color-buried');
  else if (isMarked) classes.push('color-marked');
  else if (flagNum >= 1 && flagNum <= 7) classes.push(`color-flag-${flagNum}`);

  return {
    className: classes.join(' '),
    flagNum,
    isMarked,
    isSuspended,
    isBuried,
  };
}

export interface VirtualBrowserListProps {
  ids: number[];
  isNotesMode: boolean;
  isWide: boolean;
  isEink: boolean;
  activeColumns: string[];
  allColumns: anki.BrowserColumn[];
  selectedIds: Set<number>;
  selectionMode: boolean;
  activeItemId: number | null;
  /** Incremented on keyboard navigation so the active row scrolls into view. */
  scrollToActiveToken?: number;
  sortColumn: string | null;
  sortReverse: boolean;
  cacheGeneration: number;
  loadingSearch: boolean;
  /** Scroll returns to the top whenever this changes (new query, mode or sort). */
  scrollResetKey?: string;
  /** Read once, with the first results: where to open the list. */
  initialPlace?: BrowserPlace | null;
  onScrollRow?: (key: string, row: number) => void;
  onTapItem: (id: number, e: MouseEvent) => void;
  onToggleSelect: (id: number, shiftKey: boolean) => void;
  onEnterSelectionMode: (initialId: number) => void;
  onSortColumn: (colKey: string) => void;
}

export function VirtualBrowserList({
  ids,
  isNotesMode,
  isWide,
  isEink,
  activeColumns,
  allColumns,
  selectedIds,
  selectionMode,
  activeItemId,
  scrollToActiveToken = 0,
  sortColumn,
  sortReverse,
  cacheGeneration,
  loadingSearch,
  scrollResetKey = '',
  initialPlace = null,
  onScrollRow,
  onTapItem,
  onToggleSelect,
  onEnterSelectionMode,
  onSortColumn,
}: VirtualBrowserListProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [viewportH, setViewportH] = useState(520);
  const [startRow, setStartRow] = useState(0);
  const startRowRef = useRef(0);
  const scrollRafRef = useRef(0);
  const [failures, setFailures] = useState<ReadonlySet<number>>(() => new Set());
  const [retry, setRetry] = useState(0);
  const [columns] = useState(columnSetup);
  const [, setRenderTick] = useState(0);

  // Must match the row heights in browser.css (.amgi-brow / .amgi-table-row).
  const rowHeight = isWide ? (isEink ? 56 : 52) : isEink ? 92 : 84;
  const rowHeightRef = useRef(rowHeight);
  rowHeightRef.current = rowHeight;

  const updateStartRowFromScrollTop = (nextScrollTop: number, rh = rowHeightRef.current) => {
    const nextRow = Math.max(0, Math.floor(nextScrollTop / rh));
    if (nextRow !== startRowRef.current) {
      startRowRef.current = nextRow;
      setStartRow(nextRow);
    }
  };

  // Effective columns requested from backend (must match setActiveBrowserColumns)
  const effectiveColumns = useMemo(() => {
    if (isWide) return activeColumns;
    return isNotesMode ? MOBILE_NOTES_ACTIVE_COLUMNS : MOBILE_ACTIVE_COLUMNS;
  }, [isWide, activeColumns, isNotesMode]);

  const columnSignature = useMemo(
    () => `${isNotesMode ? 'N' : 'C'}:${effectiveColumns.join(',')}`,
    [isNotesMode, effectiveColumns]
  );

  // LRU cache keyed by id -> BrowserRow for current columnSignature. Each entry remembers the
  // cacheGeneration it was fetched in: entries from an older generation stay visible (no
  // skeleton flash after an action) but are refetched.
  const cacheRef = useRef<Map<number, { row: anki.BrowserRow; gen: number }>>(new Map());
  const cacheGenRef = useRef<number>(cacheGeneration);
  const cacheSigRef = useRef<string>('');
  const repaintFrame = useRef(0);
  const fetchTokenRef = useRef(0);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);

  if (cacheSigRef.current !== columnSignature) {
    cacheRef.current.clear();
    cacheSigRef.current = columnSignature;
    fetchTokenRef.current += 1;
  }
  if (cacheGenRef.current !== cacheGeneration) {
    cacheGenRef.current = cacheGeneration;
    columns.retry();
    fetchTokenRef.current += 1;
  }
  const isFresh = (id: number) => cacheRef.current.get(id)?.gen === cacheGenRef.current;

  // Measure scroll viewport height
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientHeight > 0) {
        setViewportH(el.clientHeight);
      }
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  // New query/mode/sort: start from the top.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = 0;
    updateStartRowFromScrollTop(0);
  }, [scrollResetKey]);

  // Back from the editor: reopen at the same rows. Only the first results may move the list,
  // so nothing can pull it away once the owner scrolls or searches.
  const placeRef = useRef(initialPlace);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || cacheGeneration === 0) return;
    const place = placeRef.current;
    placeRef.current = null;
    const top = restoredScrollTop(place, scrollResetKey, ids.length, rowHeight, el.clientHeight);
    if (top <= 0) return;
    el.scrollTop = top;
    updateStartRowFromScrollTop(top, rowHeight);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, cacheGeneration]);

  // Result list replaced (e.g. shrank after a delete): keep the rendered window in sync
  // with the element's real (possibly clamped) scroll offset.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxTop = Math.max(0, ids.length * rowHeight - el.clientHeight);
    if (el.scrollTop > maxTop) el.scrollTop = maxTop;
    updateStartRowFromScrollTop(el.scrollTop, rowHeight);
  }, [ids, rowHeight]);

  // Keep the keyboard-navigated active row visible inside the virtualized scroller.
  useEffect(() => {
    if (!scrollToActiveToken || activeItemId === null) return;
    const el = scrollRef.current;
    if (!el) return;
    const idx = ids.indexOf(activeItemId);
    if (idx < 0) return;
    const stickyHeaderH = isWide ? 44 : 0;
    const rowTop = idx * rowHeight;
    const rowBottom = rowTop + rowHeight;
    const viewTop = el.scrollTop;
    const viewBottom = viewTop + Math.max(rowHeight, el.clientHeight - stickyHeaderH);
    if (rowTop < viewTop) {
      el.scrollTop = rowTop;
      updateStartRowFromScrollTop(rowTop, rowHeight);
    } else if (rowBottom > viewBottom) {
      const nextTop = Math.max(0, rowBottom - Math.max(rowHeight, el.clientHeight - stickyHeaderH));
      el.scrollTop = nextTop;
      updateStartRowFromScrollTop(nextTop, rowHeight);
    }
  }, [scrollToActiveToken, activeItemId, ids, rowHeight, isWide]);

  const startIdx = Math.max(0, startRow - OVERSCAN);
  const endIdx = startRow + Math.ceil(viewportH / rowHeight) + OVERSCAN + 2;
  const visibleIds = useMemo(() => ids.slice(startIdx, endIdx), [ids, startIdx, endIdx]);

  useEffect(() => () => {
    fetchTokenRef.current++;
    cancelAnimationFrame(repaintFrame.current);
    repaintFrame.current = 0;
    cancelAnimationFrame(scrollRafRef.current);
    scrollRafRef.current = 0;
  }, []);

  // Anki shares the active columns across all row requests. Finish outstanding reads
  // before switching columns. Overlapping viewports can reuse reads already in flight.
  useEffect(() => {
    const token = fetchTokenRef.current;
    setFailures(old => old.size ? new Set() : old);
    const controller = new AbortController();
    let cancelled = false;
    const run = async () => {
      if (cancelled || controller.signal.aborted) return;
      const missing = visibleIds.filter((id) => !isFresh(id));
      if (!missing.length) return;
      if (!await columns.ensure(columnSignature, effectiveColumns)) {
        if (!cancelled) setFailures(new Set(missing));
        return;
      }
      let cursor = 0;
      const worker = async () => {
        while (!cancelled && !controller.signal.aborted && cursor < missing.length) {
          const id = missing[cursor++];
          try {
            const row = await anki.browserRowForId(id, controller.signal);
            if (token !== fetchTokenRef.current || cancelled) return;
            const cache = cacheRef.current;
            cache.delete(id);
            if (cache.size >= LRU_CACHE_LIMIT) {
              const oldest = cache.keys().next().value;
              if (oldest !== undefined) cache.delete(oldest);
            }
            cache.set(id, { row, gen: cacheGeneration });
            if (!repaintFrame.current) {
              repaintFrame.current = requestAnimationFrame(() => {
                repaintFrame.current = 0;
                setRenderTick((tick) => tick + 1);
              });
            }
          } catch {
            if (!cancelled && token === fetchTokenRef.current) {
              setFailures(old => new Set(old).add(id));
            }
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(missing.length, isEink ? 3 : 6) }, worker));
    };
    rowQueue = rowQueue.then(run).catch(() => undefined);
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [visibleIds, effectiveColumns, isEink, columnSignature, cacheGeneration, columns, retry]);

  const colIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    effectiveColumns.forEach((k, idx) => map.set(k, idx));
    return map;
  }, [effectiveColumns]);

  const colMetaMap = useMemo(() => {
    const map = new Map<string, anki.BrowserColumn>();
    for (const col of allColumns) {
      if (col.key) map.set(col.key, col);
    }
    return map;
  }, [allColumns]);

  const gridTemplateColumns = useMemo(() => {
    const parts = ['52px'];
    for (const key of effectiveColumns) {
      parts.push(COLUMN_WIDTH_MAP[key] ?? '120px');
    }
    return parts.join(' ');
  }, [effectiveColumns]);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };

  const handleScroll = () => {
    if (scrollRafRef.current) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      const el = scrollRef.current;
      if (!el) return;
      updateStartRowFromScrollTop(el.scrollTop);
      onScrollRow?.(scrollResetKey, el.scrollTop / rowHeightRef.current);
    });
  };

  const showEmpty = !loadingSearch && ids.length === 0;
  const totalHeight = ids.length * rowHeight;

  return (
    <div
      ref={scrollRef}
      className="amgi-vlist-scroll"
      onScroll={handleScroll}
      data-testid="virtual-browser-scroll"
    >
      {isWide && (
        <div
          className="amgi-table-head"
          style={{ gridTemplateColumns }}
          role="row"
        >
          <div className="amgi-table-cell center">
            <span className="amgi-sr-only">선택</span>
          </div>
          {effectiveColumns.map((colKey) => {
            const meta = colMetaMap.get(colKey);
            const label = columnLabel(meta, colKey, isNotesMode);
            const sortingMode = isNotesMode
              ? meta?.sortingNotes
              : meta?.sortingCards;
            const sortable =
              sortingMode !== undefined &&
              sortingMode !== ankiProto.search.BrowserColumns.Sorting.SORTING_NONE;
            const isSorted = sortColumn === colKey;
            return (
              <button
                key={colKey}
                type="button"
                className="amgi-table-head-cell"
                disabled={!sortable}
                onClick={() => sortable && onSortColumn(colKey)}
              >
                <span>{label}</span>
                {isSorted && (
                  <span aria-hidden="true">{sortReverse ? '▼' : '▲'}</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {showEmpty && (
        // Rendered inside the (still mounted) scroller so its ResizeObserver and scroll
        // offset stay valid when results come back.
        <div className="amgi-browser-empty">
          <div className="amgi-browser-empty-title">
            조건에 맞는 {isNotesMode ? '노트' : '카드'}가 없습니다
          </div>
          <div className="amgi-browser-empty-body">
            검색어나 필터 조건을 바꾸어 다시 찾아보세요.
          </div>
        </div>
      )}

      <div
        className="amgi-vlist-canvas"
        style={{ height: totalHeight }}
      >
        <div
          className="amgi-vlist-window"
          style={{ transform: `translateY(${startIdx * rowHeight}px)` }}
        >
          {visibleIds.map((id, localIdx) => {
            if (failures.has(id)) return (
              <button key={id} type="button" className="amgi-btn amgi-btn-secondary"
                style={{ height: rowHeight, width: '100%' }}
                onClick={() => {
                  columns.retry();
                  setRetry(n => n + 1);
                }}>
                항목을 불러오지 못했어요 · 다시 시도
              </button>
            );
            const entry = cacheRef.current.get(id);
            const row = entry?.row;
            // Touch LRU order gently on read
            if (entry) {
              cacheRef.current.delete(id);
              cacheRef.current.set(id, entry);
            }
            const status = getRowStatusInfo(row?.color);
            const isSelected = selectedIds.has(id);
            const isActive = activeItemId === id;

            const cellText = (key: string): string => {
              const idx = colIndexMap.get(key);
              if (idx === undefined || !row?.cells?.[idx]) return '';
              return stripBidiIsolates(row.cells[idx].text);
            };

            if (!isWide) {
              // Mobile 3-line list row: question, answer, and subtle deck · due metadata subline
              const qText = cellText('question') || cellText('noteFld') || '(내용 없음)';
              const aText = cellText('answer');
              const deckLabel = formatShortDeckLabel(cellText('deck'));
              const dueLabel = isNotesMode
                ? cellText('cardDue') || cellText('note')
                : cellText('cardDue');
              // Right-edge badge only for states the row tint/bar cannot carry alone.
              const hasStateBadge = status.flagNum > 0 || status.isSuspended || status.isBuried;

              const flagClass = status.flagNum > 0 ? `has-flag flag-${status.flagNum}` : '';
              return (
                <div
                  key={id}
                  role="button"
                  tabIndex={0}
                  data-row-id={id}
                  data-row-index={startIdx + localIdx}
                  aria-pressed={selectionMode ? isSelected : undefined}
                  className={`amgi-brow ${status.className} ${flagClass} ${
                    isSelected ? 'is-selected' : ''
                  } ${isActive ? 'is-active' : ''}`.replace(/\s+/g, ' ').trim()}
                  onPointerDown={(e) => {
                    if (e.pointerType === 'mouse' && e.button !== 0) return;
                    longPressFiredRef.current = false;
                    clearLongPress();
                    longPressOriginRef.current = { x: e.clientX, y: e.clientY };
                    longPressTimerRef.current = window.setTimeout(() => {
                      longPressFiredRef.current = true;
                      longPressOriginRef.current = null;
                      onEnterSelectionMode(id);
                    }, 450);
                  }}
                  onPointerMove={(e) => {
                    const origin = longPressOriginRef.current;
                    if (
                      origin &&
                      exceededLongPressSlop(origin.x, origin.y, e.clientX, e.clientY, 10)
                    ) {
                      clearLongPress();
                    }
                  }}
                  onPointerUp={clearLongPress}
                  onPointerCancel={clearLongPress}
                  onClick={(e) => {
                    if (longPressFiredRef.current) {
                      longPressFiredRef.current = false;
                      return;
                    }
                    if (selectionMode) {
                      onToggleSelect(id, e.shiftKey);
                    } else {
                      onTapItem(id, e);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (selectionMode) {
                        onToggleSelect(id, e.shiftKey);
                      } else {
                        onTapItem(id, e as unknown as MouseEvent);
                      }
                    }
                  }}
                >
                  {selectionMode && (
                    <span
                      className="amgi-brow-check"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSelect(id, e.shiftKey);
                      }}
                    >
                      <span
                        className={`amgi-browser-checkbox ${isSelected ? 'checked' : ''}`}
                      >
                        {isSelected && <IconCheck size={14} />}
                      </span>
                    </span>
                  )}
                  {!row ? (
                    <div className="amgi-brow-main">
                      <div className="amgi-skeleton-line is-q" />
                      <div className="amgi-skeleton-line is-a" />
                      <div className="amgi-skeleton-line is-meta" />
                    </div>
                  ) : (
                    <>
                      <div className="amgi-brow-main">
                        <div className="amgi-brow-q">
                          {status.isMarked && (
                            <span className="amgi-brow-star" aria-label="별표">
                              ★
                            </span>
                          )}
                          <span className="amgi-brow-q-text">{qText}</span>
                        </div>
                        <div className="amgi-brow-a">{aText || '—'}</div>
                        {(deckLabel || dueLabel) && (
                          <div className="amgi-brow-meta tabular">
                            {deckLabel && <span className="amgi-brow-deck">{deckLabel}</span>}
                            {deckLabel && dueLabel && (
                              <span className="amgi-brow-sep" aria-hidden="true">
                                ·
                              </span>
                            )}
                            {dueLabel && <span className="amgi-brow-due">{dueLabel}</span>}
                          </div>
                        )}
                      </div>
                      {hasStateBadge && (
                        <div className="amgi-brow-aside tabular">
                          <span className="amgi-brow-state">
                            {status.flagNum > 0 && (
                              <span
                                className={`amgi-flag-badge amgi-flag-${status.flagNum} amgi-brow-flagnum`}
                              >
                                {status.flagNum}
                              </span>
                            )}
                            {status.isSuspended ? (
                              <span className="amgi-state-pill suspended">일시중단</span>
                            ) : status.isBuried ? (
                              <span className="amgi-state-pill buried">내일로 미룸</span>
                            ) : null}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            }

            // Wide multi-column virtualized row
            return (
              <div
                key={id}
                role="row"
                data-row-id={id}
                data-row-index={startIdx + localIdx}
                className={`amgi-table-row ${status.className} ${
                  status.flagNum > 0 ? `has-flag flag-${status.flagNum}` : ''
                } ${isSelected ? 'is-selected' : ''} ${isActive ? 'is-active' : ''}`
                  .replace(/\s+/g, ' ')
                  .trim()}
                style={{ gridTemplateColumns }}
                onClick={(e) => onTapItem(id, e)}
              >
                <div
                  className="amgi-table-cell center"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleSelect(id, e.shiftKey);
                  }}
                >
                  <span
                    role="checkbox"
                    aria-checked={isSelected}
                    className={`amgi-browser-checkbox ${isSelected ? 'checked' : ''}`}
                  >
                    {isSelected && <IconCheck size={14} />}
                  </span>
                </div>
                {effectiveColumns.map((colKey, cIdx) => {
                  const text = row ? cellText(colKey) : '';
                  const isNumericCol =
                    colKey === 'cardDue' ||
                    colKey === 'cardIvl' ||
                    colKey === 'cardEase' ||
                    colKey === 'cardReps' ||
                    colKey === 'cardLapses' ||
                    colKey === 'originalPosition' ||
                    colKey === 'difficulty' ||
                    colKey === 'stability' ||
                    colKey === 'retrievability';
                  return (
                    <div
                      key={colKey}
                      className={`amgi-table-cell ${isNumericCol ? 'tabular' : ''}`.trim()}
                    >
                      {!row ? (
                        <div className="amgi-skeleton-line is-cell" />
                      ) : (
                        <>
                          {cIdx === 0 && status.flagNum > 0 && (
                            <span
                              className={`amgi-flag-badge amgi-flag-${status.flagNum} amgi-brow-flagnum`}
                            >
                              {status.flagNum}
                            </span>
                          )}
                          {cIdx === 0 && status.isMarked && (
                            <span className="amgi-brow-star" aria-label="별표">
                              ★
                            </span>
                          )}
                          {cIdx === 0 && status.isSuspended && (
                            <span className="amgi-state-pill suspended">일시중단</span>
                          )}
                          {cIdx === 0 && status.isBuried && (
                            <span className="amgi-state-pill buried">내일로 미룸</span>
                          )}
                          <span className="amgi-table-cell-text">
                            {text || (cIdx === 0 ? '(내용 없음)' : '')}
                          </span>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
