import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useLayoutEffect, useRef, useState } from 'react';
import * as anki from './anki';
import { AppProvider, useApp, useAppSync } from './context/AppContext';
import { markTabEntry } from './context/backStep';
import { copy } from './copy/remaining';
import { SETTLE_MS } from './ui/useSteadyTaps';
import { useReviewGame, useStudyGame } from './gameGate';
import { host, signalUiReady } from './host';
import {
  ActionMenu,
  type ActionMenuItem,
  IconArrowLeft,
  IconClose,
  IconDownload,
  IconDeck,
  IconMore,
  IconPlus,
  IconRedo,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconSpark,
  IconStats,
  IconSync,
  IconTag,
  IconUndo,
  IconUpload,
  LoadingState,
  SheetOrDialog,
  ToastProvider,
  useToast,
  BP_SPLIT,
  useHomeStreak,
  useMinWidth,
  keyHint,
} from './ui';
import { StreakDetails } from './components/study/StreakDetails';
import { invalidatePlan, useTodayView } from './jlpt/availability';
import { START_HASH } from './jlpt/startOnce';
import { DeckListView } from './components/decks/DeckListView';
import { DeckOverviewPane } from './components/decks/DeckOverviewPane';
import { AddActionSheet } from './components/decks/AddActionSheet';
import { parseSettingsSubPath, settingsPageTitle } from './components/settings/settingsPages';
import { SyncSheet } from './components/sync/SyncSheet';
import { formatMediaProgressText, formatSyncProgressText } from './components/sync/SyncCard';
import { FullSyncDialog } from './components/sync/FullSyncDialog';
import { choiceNeeded, choiceText } from './components/sync/fullSyncText';
import type { StudyViewProps } from './components/study/StudyView';
import { reviewerMode, type ReviewerMode } from './components/study/studyPath';
import { EmptyCardsSummary } from './components/shared/EmptyCardsSummary';
import { useDraftNotice } from './components/editor/useNoteDraft';
import { ConfirmEmptyCards } from './components/shared/ConfirmDelete';
import { useCollectionExport } from './components/shared/useCollectionExport';
import { useUpdateNotice } from './useUpdateNotice';
import { AppErrorBoundary, GlobalErrorToaster, lazyRoute } from './ErrorBoundary';

// React.lazy still suspends on a first render when only import() was prefetched.
// Use the resolved component on warm entries. Keep one type for the entire study
// session, even when the idle fetch finishes during a cold entry.
let prefetchedStudy: typeof import('./components/study/StudyView').StudyView | undefined;
async function loadStudyView() {
  const { StudyView } = await import('./components/study/StudyView');
  prefetchedStudy = StudyView;
  return { default: StudyView };
}
const LazyStudyView = lazy(loadStudyView);
function JlptView(props: React.ComponentProps<typeof import('./jlpt/JlptView').default>) {
  const View = useTodayView();
  return <View {...props} />;
}
const studyWait = <div className="amgi-study-wait"><LoadingState fill /></div>;
function StudyView(props: StudyViewProps) {
  useEffect(invalidatePlan, []);
  const [entry] = useState(() => prefetchedStudy ?? LazyStudyView);
  const game = useReviewGame();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!game) return;
    let live = true;
    void game.beginReview().finally(() => { if (live) setReady(true); });
    return () => { live = false; void game.endReview(); };
  }, [game]);
  // Allow the existing loading indicator to paint before mounting the card frame.
  const Screen = useDeferredValue(entry, null);
  return Screen && (game === null || ready) ? <Screen {...props} /> : studyWait;
}
const BrowserView = lazyRoute(() =>
  import('./components/browser/BrowserView').then((m) => ({ default: m.BrowserView }))
);
const NoteEditorView = lazy(() =>
  import('./components/editor/NoteEditorView').then((m) => ({ default: m.NoteEditorView }))
);
const NoteTypeListView = lazyRoute(() =>
  import('./components/notetypes/NoteTypeListView').then((m) => ({ default: m.NoteTypeListView }))
);
const NoteTypeEditorView = lazy(() =>
  import('./components/notetypes/NoteTypeEditorView').then((m) => ({
    default: m.NoteTypeEditorView,
  }))
);
const DeckOptionsView = lazy(() =>
  import('./components/options/DeckOptionsView').then((m) => ({ default: m.DeckOptionsView }))
);
const StatsView = lazyRoute(() =>
  import('./components/stats/StatsView').then((m) => ({ default: m.StatsView }))
);
const SettingsView = lazyRoute(() =>
  import('./components/settings/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const AnkiIframeView = lazyRoute(() =>
  import('./components/shared/AnkiIframeView').then((m) => ({ default: m.AnkiIframeView }))
);
const TagManagerSheet = lazy(() =>
  import('./components/shared/TagManagerSheet').then((m) => ({ default: m.TagManagerSheet }))
);
const CommandPalette = lazy(() =>
  import('./components/shared/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);

type RootTab = 'decks' | 'browse' | 'stats' | 'extension' | 'settings';

type ParsedRoute =
  | { kind: 'decks' }
  | { kind: 'deck'; deckId: number }
  | { kind: 'study'; deckId: number; mode: ReviewerMode; planned: boolean; today?: boolean }
  | { kind: 'jlpt'; progress?: boolean; questions?: boolean; practice?: 'daily' | 'retry' }
  | { kind: 'browse'; query?: string }
  | { kind: 'noteNew'; deckId?: number }
  | { kind: 'noteEdit'; noteId: number }
  | { kind: 'notetypes' }
  | { kind: 'notetypeEdit'; notetypeId: string }
  | { kind: 'stats' }
  | { kind: 'extension' }
  | { kind: 'deckOptions'; deckId: number }
  | { kind: 'settings'; sub: string }
  | { kind: 'ankiIframe'; path: string; title: string };

export function parseHashRoute(rawHash: string): ParsedRoute {
  const cleaned = rawHash.trim().replace(/^#/, '');
  if (!cleaned || cleaned === '/') {
    return { kind: 'decks' };
  }
  const normalized = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  const qIdx = normalized.indexOf('?');
  const pathname = qIdx >= 0 ? normalized.slice(0, qIdx) : normalized;
  const searchStr = qIdx >= 0 ? normalized.slice(qIdx + 1) : '';
  const params = new URLSearchParams(searchStr);

  if (pathname === '/decks') {
    return { kind: 'decks' };
  }
  if (pathname === '/jlpt') return { kind: 'jlpt', progress: params.get('tab') === 'progress' };
  if (pathname === '/jlpt/questions') {
    const practice = params.get('set');
    return { kind: 'jlpt', questions: true, practice: practice === 'daily' || practice === 'retry' ? practice : undefined };
  }

  const deckMatch = /^\/deck\/(\d+)\/?$/.exec(pathname);
  if (deckMatch) {
    const deckId = Number(deckMatch[1]);
    return Number.isSafeInteger(deckId) ? { kind: 'deck', deckId } : { kind: 'decks' };
  }

  const studyMatch = /^\/study\/(\d+)\/?$/.exec(pathname);
  if (studyMatch) {
    const deckId = Number(studyMatch[1]);
    if (!Number.isSafeInteger(deckId)) return { kind: 'decks' };
    return { kind: 'study', deckId, mode: reviewerMode(params),
      ...(params.get('jlpt') === '1' && params.has('today') && { today: true }),
      planned: params.get('jlpt') === '1' && params.has('loop') };
  }

  if (pathname === '/browse' || pathname === '/browse/') {
    const q = params.get('q') ?? undefined;
    return { kind: 'browse', query: q };
  }

  if (pathname === '/note/new' || pathname === '/note/new/') {
    const deckRaw = params.get('deck');
    const deckId = deckRaw && /^\d+$/.test(deckRaw) ? Number(deckRaw) : undefined;
    if (deckId !== undefined && !Number.isSafeInteger(deckId)) return { kind: 'decks' };
    return { kind: 'noteNew', deckId };
  }

  const noteMatch = /^\/note\/(\d+)\/?$/.exec(pathname);
  if (noteMatch) {
    const noteId = Number(noteMatch[1]);
    return Number.isSafeInteger(noteId) ? { kind: 'noteEdit', noteId } : { kind: 'decks' };
  }

  if (pathname === '/notetypes' || pathname === '/notetypes/') {
    return { kind: 'notetypes' };
  }

  const ntMatch = /^\/notetype\/(\d+)\/?$/.exec(pathname);
  if (ntMatch) {
    return { kind: 'notetypeEdit', notetypeId: ntMatch[1] };
  }

  if (pathname === '/stats' || pathname.startsWith('/stats/')) {
    return { kind: 'stats' };
  }

  const optsMatch = /^\/deck-options\/(\d+)\/?$/.exec(pathname);
  if (optsMatch) {
    const deckId = Number(optsMatch[1]);
    return Number.isSafeInteger(deckId) ? { kind: 'deckOptions', deckId } : { kind: 'decks' };
  }

  if (pathname === '/settings' || pathname.startsWith('/settings/')) {
    // `/settings` = category list, `/settings/<id>` = one category's page.
    return { kind: 'settings', sub: pathname.slice('/settings'.length).replace(/^\/+|\/+$/g, '') };
  }

  if (pathname.startsWith('/card-info')) {
    return { kind: 'ankiIframe', path: normalized, title: '카드 상세 정보' };
  }
  if (pathname.startsWith('/import-anki-package')) {
    return { kind: 'ankiIframe', path: normalized, title: 'Anki 패키지 가져오기' };
  }
  if (pathname.startsWith('/import-csv')) {
    return { kind: 'ankiIframe', path: normalized, title: '텍스트/CSV 가져오기' };
  }
  if (pathname.startsWith('/import-page')) {
    return { kind: 'ankiIframe', path: normalized, title: '파일 가져오기' };
  }
  if (pathname.startsWith('/change-notetype')) {
    return { kind: 'ankiIframe', path: normalized, title: '노트 유형 바꾸기' };
  }
  if (pathname.startsWith('/image-occlusion')) {
    return { kind: 'ankiIframe', path: normalized, title: '이미지 가리기' };
  }
  if (pathname.startsWith('/anki/')) {
    const subPath = normalized.slice('/anki'.length);
    return { kind: 'ankiIframe', path: subPath, title: 'Anki 도구' };
  }

  return { kind: 'decks' };
}

function useSyncPress() {
  const {
    refreshSyncStatus,
    startBackgroundSync,
    openSyncSheet,
    openFullSyncDialog,
  } = useApp();
  const { syncStatus } = useAppSync();
  const { showToast } = useToast();

  return useCallback(async () => {
    let status = syncStatus;
    if (!status) {
      // Status not loaded yet (first call failed or still pending): fetch it before
      // deciding, instead of treating "unknown" as "logged out".
      try {
        status = await refreshSyncStatus();
      } catch (err) {
        showToast(
          err instanceof Error && err.message
            ? `동기화 상태를 확인하지 못했습니다: ${err.message}`
            : '동기화 상태를 확인하지 못했습니다.',
          'error'
        );
        return;
      }
    }
    const syncStatusNow = status;
    if (!syncStatusNow.loggedIn) {
      openSyncSheet();
      return;
    }
    if (syncStatusNow.running || syncStatusNow.mediaRunning) {
      openSyncSheet();
      return;
    }
    if (syncStatusNow.needsFullSync) {
      openFullSyncDialog();
      return;
    }
    // After a failed sync the button does what it says: it tries again. The sheet explains a media error.
    if (!syncStatusNow.lastError && syncStatusNow.mediaError) {
      openSyncSheet();
      return;
    }
    startBackgroundSync('normal');
  }, [
    syncStatus,
    refreshSyncStatus,
    showToast,
    openSyncSheet,
    openFullSyncDialog,
    startBackgroundSync,
  ]);
}

function TopBarSyncButton() {
  const { syncStatus, unsynced } = useAppSync();
  const handleSyncPress = useSyncPress();

  const isCollectionSyncing = Boolean(syncStatus?.running);
  const isMediaSyncing = Boolean(syncStatus?.mediaRunning);
  const isMediaOnlyBar = !isCollectionSyncing && isMediaSyncing;
  const needsFullSync = Boolean(syncStatus?.needsFullSync);
  const hasSyncError = Boolean(syncStatus?.lastError);
  const hasMediaError = Boolean(syncStatus?.mediaError);
  const isLoggedOut = syncStatus !== null && !syncStatus.loggedIn;
  const isPending = unsynced && !isMediaSyncing && !needsFullSync && !hasSyncError && !hasMediaError;
  const needsChoice = needsFullSync && !isLoggedOut && !isCollectionSyncing && !isMediaSyncing;
  const words = isPending ? copy['sync.pending.label'] : needsChoice ? choiceNeeded : '';

  // The words widen the button towards its neighbour. A finger already on its way there
  // meant the neighbour (useSteadyTaps leaves the top bar to itself).
  const resizedAt = useRef(-Infinity);
  useLayoutEffect(() => { resizedAt.current = performance.now(); }, [words]);

  const syncAriaLabel = isCollectionSyncing
    ? '동기화 중'
    : isMediaSyncing
      ? '미디어 백그라운드 동기화 중'
      : needsFullSync
        ? '전체 동기화 필요'
        : hasSyncError
          ? '동기화 오류'
          : hasMediaError
            ? '미디어 동기화 오류'
            : isLoggedOut
              ? '동기화 로그인 필요'
              : '동기화';

  return (
    <button
      type="button"
      className={`amgi-sync-btn ${isCollectionSyncing ? 'is-syncing' : ''} ${
        isMediaOnlyBar ? 'is-media-syncing' : ''
      } ${words ? 'is-pending' : ''}`.trim()}
      aria-label={words ? undefined : syncAriaLabel}
      title={isPending ? copy['sync.pending.title'] : needsChoice ? choiceText : syncAriaLabel}
      onClick={(event) => {
        if (event.detail > 0 && performance.now() - resizedAt.current < SETTLE_MS) return;
        void handleSyncPress();
      }}
    >
      <IconSync size={24} />
      <span className="amgi-sync-chip">동기화 중</span>
      {words && <span className="amgi-sync-pending">{words}</span>}
      {!isCollectionSyncing && isMediaSyncing && (
        <span className="amgi-sync-dot is-media" aria-hidden="true" />
      )}
      {!isCollectionSyncing && !isMediaSyncing && !needsChoice && hasSyncError && (
        <span className="amgi-sync-badge-error" aria-hidden="true">
          !
        </span>
      )}
      {!isCollectionSyncing &&
        !isMediaSyncing &&
        !hasSyncError &&
        !needsChoice &&
        (needsFullSync || hasMediaError) && (
          <span className="amgi-sync-dot is-warn" aria-hidden="true" />
        )}
      {!isCollectionSyncing &&
        !isMediaSyncing &&
        !hasSyncError &&
        !needsFullSync &&
        !hasMediaError &&
        isLoggedOut && <span className="amgi-sync-dot" aria-hidden="true" />}
    </button>
  );
}

function SyncProgressBanner() {
  const { resolvedTheme, syncSheetOpen, openSyncSheet, abortMediaSync } = useApp();
  const { syncStatus, syncProgress, mediaSyncProgress } = useAppSync();
  const [mediaBarDismissed, setMediaBarDismissed] = useState(false);

  const isCollectionSyncing = Boolean(syncStatus?.running);
  const isMediaSyncing = Boolean(syncStatus?.mediaRunning);

  useEffect(() => {
    if (isMediaSyncing) {
      setMediaBarDismissed(false);
    }
  }, [isMediaSyncing]);

  const showSyncBar =
    !syncSheetOpen && (isCollectionSyncing || (isMediaSyncing && !mediaBarDismissed));
  if (!showSyncBar) return null;

  const isMediaOnlyBar = !isCollectionSyncing && isMediaSyncing;

  return (
    <div className="amgi-bg-sync-wrap">
      <div
        className={`amgi-bg-sync-bar ${isMediaOnlyBar ? 'amgi-bg-sync-bar--media' : ''}`.trim()}
        role="status"
        aria-live="polite"
      >
        <button
          type="button"
          className="amgi-bg-sync-bar-main"
          onClick={openSyncSheet}
          data-compact="true"
        >
          <span className="amgi-bg-sync-indicator" aria-hidden="true">
            {isCollectionSyncing ? (
              <IconSync
                size={16}
                className={resolvedTheme === 'eink' ? undefined : 'amgi-spin'}
              />
            ) : (
              <span className="amgi-bg-sync-dot" />
            )}
          </span>
          <span className="amgi-bg-sync-bar-text">
            {isCollectionSyncing
              ? formatSyncProgressText(syncStatus, syncProgress, mediaSyncProgress)
              : formatMediaProgressText(syncStatus, mediaSyncProgress)}
          </span>
        </button>
        <div className="amgi-bg-sync-bar-actions">
          <button
            type="button"
            className="amgi-bg-sync-bar-stop"
            onClick={() => {
              if (isCollectionSyncing) {
                void host.syncAbort().catch(() => undefined);
              } else {
                void abortMediaSync();
              }
            }}
            data-compact="true"
          >
            중단
          </button>
          {isMediaOnlyBar && (
            <button
              type="button"
              className="amgi-bg-sync-bar-hide"
              onClick={() => setMediaBarDismissed(true)}
              aria-label="미디어 동기화 상태 숨기기"
              title="숨기기"
              data-compact="true"
            >
              <IconClose size={18} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function UpdateNoticeBanner({ update }: { update: ReturnType<typeof useUpdateNotice> }) {
  if (!update.notice) return null;

  return (
    <div className="amgi-update-banner-wrap">
      <div className="amgi-update-banner" role="status" aria-live="polite">
        <span className="amgi-update-banner-icon" aria-hidden="true">
          <IconDownload size={20} />
        </span>
        <span className="amgi-update-banner-text">
          {update.status ??
            (update.notice.kind === 'apk'
              ? `새 버전 ${update.notice.version} 업데이트가 있습니다`
              : `새 화면 ${update.notice.version} 업데이트가 있습니다`)}
        </span>
        <button
          type="button"
          className="amgi-update-banner-action"
          disabled={update.busy}
          onClick={update.apply}
        >
          {update.busy ? '진행 중' : '업데이트'}
        </button>
        <button
          type="button"
          className="amgi-update-banner-close"
          aria-label="업데이트 알림 닫기"
          disabled={update.busy}
          onClick={update.dismiss}
        >
          <IconClose size={18} />
        </button>
      </div>
    </div>
  );
}

function CommandPaletteSlot({
  onClose,
  onOpenTags,
}: {
  onClose: () => void;
  onOpenTags: () => void;
}) {
  const handleSyncPress = useSyncPress();
  return (
    <Suspense fallback={null}>
      <CommandPalette
        open
        onClose={onClose}
        onOpenTags={onOpenTags}
        onRunSync={() => void handleSyncPress()}
      />
    </Suspense>
  );
}

function AppShell() {
  const {
    prefs,
    resolvedTheme,
    closeSyncSheet,
    syncSheetOpen,
    closeFullSyncDialog,
    fullSyncOpen,
    openAddSheet,
    closeAddSheet,
    addSheetOpen,
    collectionVersion,
    bumpCollection,
    navigate,
    goBack,
  } = useApp();
  const game = useStudyGame();
  const { showToast } = useToast();

  const destination = game?.tab;
  const [hash, setHash] = useState(() =>
    typeof window !== 'undefined' ? window.location.hash || '#/decks' : '#/decks'
  );
  const isWideSplit = useMinWidth(BP_SPLIT);
  const homeStreak = useHomeStreak();
  const mainRef = useRef<HTMLElement>(null);

  const [overflowOpen, setOverflowOpen] = useState(false);
  const [streakHubOpen, setStreakHubOpen] = useState(false);
  const [undoInfo, setUndoInfo] = useState<{ undoLabel?: string; redoLabel?: string } | null>(
    null
  );
  const [tagManagerOpen, setTagManagerOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [emptyCardsReport, setEmptyCardsReport] = useState<anki.EmptyCardsReport | null>(
    null
  );
  const [checkingEmpty, setCheckingEmpty] = useState(false);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [cleaningEmpty, setCleaningEmpty] = useState(false);

  // Tell the native shell (watchdog) that the UI mounted. Once per page load.
  useEffect(() => {
    signalUiReady();
  }, []);

  useEffect(() => {
    const onHashChange = (event: HashChangeEvent) => {
      const next = window.location.hash || '#/decks';
      if (destination && next !== destination.hash && !destination.canLeave(next)) {
        history.replaceState(history.state, '', event.oldURL);
        event.stopImmediatePropagation();
        return;
      }
      setHash(next);
      closeAddSheet();
      closeSyncSheet();
      setOverflowOpen(false);
      setStreakHubOpen(false);
      setTagManagerOpen(false);
      setCommandOpen(false);
      setEmptyCardsReport(null);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [closeAddSheet, closeSyncSheet, destination]);

  useEffect(() => {
    if (!overflowOpen) return;
    let cancelled = false;
    anki
      .undoStatus()
      .then((status) => {
        if (cancelled) return;
        setUndoInfo({
          undoLabel: status.undo || undefined,
          redoLabel: status.redo || undefined,
        });
      })
      .catch(() => {
        if (!cancelled) setUndoInfo(null);
      });
    return () => {
      cancelled = true;
    };
  }, [overflowOpen, collectionVersion]);

  const route = useMemo<ParsedRoute>(() =>
    destination && hash.split('?')[0].replace(/\/$/, '') === destination.hash
      ? { kind: 'extension' } : parseHashRoute(hash), [hash, destination]);
  const extra = !!destination && route.kind === 'extension';
  const isStudy = route.kind === 'study';
  // Session progress and Today history can survive trips to other routes.
  // Until this document ends we cannot assume it is safe to discard them.
  const visitedStudy = useRef(false);
  useEffect(() => {
    if (route.kind === 'study' || (route.kind === 'jlpt' && route.questions)) visitedStudy.current = true;
  }, [route]);

  // The session opens as soon as the plan is read.
  useEffect(() => {
    if (hash === START_HASH && !prefetchedStudy) void loadStudyView().catch(() => undefined);
  }, [hash]);

  // Don't compete with the initial deck tree and graph requests for the home screen.
  const canPrefetchStudy = route.kind === 'deck' || (route.kind === 'decks' && homeStreak !== null);
  useEffect(() => {
    if (!canPrefetchStudy || prefetchedStudy) return;
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(() => void loadStudyView(), { timeout: 2500 });
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => void loadStudyView(), 1500);
    return () => window.clearTimeout(timer);
  }, [canPrefetchStudy]);

  const handleGlobalUndo = useCallback(async () => {
    try {
      const status = await anki.undoStatus();
      if (!status.undo) {
        showToast('되돌릴 수 있는 작업이 없습니다.', 'info');
        return;
      }
      await anki.undo();
      bumpCollection();
      showToast(`되돌림: ${status.undo}`, 'info');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '작업을 되돌리지 못했습니다.',
        'error'
      );
    }
  }, [bumpCollection, showToast]);

  const handleGlobalRedo = useCallback(async () => {
    try {
      const status = await anki.undoStatus();
      if (!status.redo) {
        showToast('다시 실행할 작업이 없습니다.', 'info');
        return;
      }
      await anki.redo();
      bumpCollection();
      showToast(`다시 실행: ${status.redo}`, 'info');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '다시 실행하지 못했습니다.',
        'error'
      );
    }
  }, [bumpCollection, showToast]);

  // Global keyboard shortcuts: Ctrl+K Quick Switcher, Ctrl+Z / Ctrl+Shift+Z outside Study/inputs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || isStudy || extra) return;
      const hasMod = e.ctrlKey || e.metaKey;
      if (hasMod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((v) => !v);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (hasMod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        void handleGlobalUndo();
      } else if (
        (hasMod && e.key.toLowerCase() === 'z' && e.shiftKey) ||
        (hasMod && e.key.toLowerCase() === 'y')
      ) {
        e.preventDefault();
        void handleGlobalRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isStudy, extra, handleGlobalUndo, handleGlobalRedo]);

  // Determine whether the outer AppShell topbar should render (avoid double topbar!)
  const hasOwnTopbar = extra ||
    route.kind === 'jlpt' ||
    route.kind === 'noteNew' ||
    route.kind === 'noteEdit' ||
    route.kind === 'notetypes' ||
    route.kind === 'notetypeEdit' ||
    route.kind === 'deckOptions' ||
    route.kind === 'ankiIframe';

  const activeTab: RootTab | null = useMemo(() => {
    if (extra) return destination.id;
    switch (route.kind) {
      case 'decks':
      case 'deck':
        return 'decks';
      case 'browse':
        return 'browse';
      case 'stats':
        return 'stats';
      case 'settings':
        return 'settings';
      default:
        return null;
    }
  }, [route.kind, extra, destination]);

  // Study replaces the entire chrome. Keep the controller alive across that transition.
  const updateActive = activeTab !== null && !extra && (route.kind !== 'settings' || !route.sub);
  // What a round, a question set or a search in Browse holds is only in this document too.
  const studied = useRef(false);
  if (!['decks', 'deck', 'settings'].includes(route.kind)) studied.current = true;
  const update = useUpdateNotice(updateActive ? hash : null, studied.current);
  useDraftNotice();

  const showTopBar = !isStudy && !hasOwnTopbar;
  const showNavChrome = activeTab !== null;
  const isDecksRoot =
    route.kind === 'decks' || (route.kind === 'deck' && isWideSplit);

  // A sync, global undo or import changes collectionVersion. Individual ratings don't.
  const lastCheck = useRef<{ home: boolean; studying: boolean; version: number } | null>(null);
  useEffect(() => {
    if (!game) return;
    const last = lastCheck.current;
    lastCheck.current = { home: isDecksRoot, studying: isStudy, version: collectionVersion };
    if (!isStudy && !last?.studying && (!extra || (last && last.version !== collectionVersion)) && (!last || last.version !== collectionVersion || (isDecksRoot && !last.home))) {
      void game.settle();
    }
  }, [game, isDecksRoot, isStudy, collectionVersion, extra]);

  // A deck question set keeps its buttons at the bottom like the reviewer.
  const toastLayout = isStudy || (route.kind === 'jlpt' && route.questions) ? 'study' : showNavChrome ? 'nav' : 'plain';
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.toastLayout = toastLayout;
    return () => {
      delete root.dataset.toastLayout;
    };
  }, [toastLayout]);

  // The deck list has a separate scroll container and restores it in useKeptScroll.
  // Resetting it in a later effect would undo the restore on a cached return.
  const screenKey = isDecksRoot
    ? 'decks'
    : route.kind === 'settings'
      ? `settings/${parseSettingsSubPath(route.sub).page ?? ''}`
      : route.kind;
  useEffect(() => {
    if (screenKey !== 'decks') mainRef.current?.scrollTo({ top: 0 });
  }, [screenKey]);

  const topbarMeta = useMemo((): { title: string; showBack: boolean; backFallback?: string } => {
    switch (route.kind) {
      case 'decks':
        return { title: 'myAmgi', showBack: false };
      case 'deck':
        return isWideSplit
          ? { title: 'myAmgi', showBack: false }
          : { title: '덱 정보', showBack: true };
      case 'browse':
        return { title: '찾아보기', showBack: false };
      case 'stats':
        return { title: '통계', showBack: false };
      case 'settings': {
        // Category pages: own title + back to the list (SettingsView's back handler
        // also covers deep links that have no list entry in history).
        const page = parseSettingsSubPath(route.sub).page;
        return page
          ? { title: settingsPageTitle(page), showBack: true, backFallback: '#/settings' }
          : { title: '설정', showBack: false };
      }
      default:
        return { title: 'myAmgi', showBack: false };
    }
  }, [route, isWideSplit]);

  const handleCheckEmptyCards = useCallback(async () => {
    if (checkingEmpty) return;
    setCheckingEmpty(true);
    try {
      const report = await anki.getEmptyCards();
      setEmptyCardsReport(report);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '빈 카드를 확인하지 못했습니다.',
        'error'
      );
    } finally {
      setCheckingEmpty(false);
    }
  }, [checkingEmpty, showToast]);

  const handleDeleteEmptyCards = useCallback(async () => {
    if (!emptyCardsReport || cleaningEmpty) return;
    if (anki.planEmptyCardsRemoval(emptyCardsReport).cardIds.length === 0) {
      setEmptyCardsReport(null);
      return;
    }
    setCleaningEmpty(true);
    try {
      // Keeps the first card of notes whose cards are all empty (Anki "keep notes").
      const plan = await anki.removeEmptyCards(emptyCardsReport);
      setEmptyCardsReport(null);
      bumpCollection();
      showToast(`빈 카드 ${plan.cardIds.length}장을 삭제했습니다.`, 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '빈 카드를 삭제하지 못했습니다.',
        'error'
      );
    } finally {
      setCleaningEmpty(false);
    }
  }, [emptyCardsReport, cleaningEmpty, bumpCollection, showToast]);

  const { exporting: exportingColpkg, exportCollection: handleExportCollection } = useCollectionExport();

  const overflowItems = useMemo<ActionMenuItem[]>(
    () => [
      {
        id: 'undo',
        label: undoInfo?.undoLabel ? `되돌리기: ${undoInfo.undoLabel}` : '방금 작업 되돌리기',
        description: '최근 덱/카드 변경을 취소합니다' + keyHint(' (Ctrl+Z)'),
        icon: <IconUndo size={18} />,
        onSelect: () => void handleGlobalUndo(),
      },
      ...(undoInfo?.redoLabel
        ? [
            {
              id: 'redo',
              label: `다시 실행: ${undoInfo.redoLabel}`,
              description: '되돌린 작업을 다시 적용합니다' + keyHint(' (Ctrl+Shift+Z)'),
              icon: <IconRedo size={18} />,
              onSelect: () => void handleGlobalRedo(),
            },
          ]
        : []),
      {
        id: 'quick-switcher',
        label: '빠른 이동',
        description: '덱, 화면, 명령을 검색해 바로 이동' + keyHint(' (Ctrl+K)'),
        icon: <IconSearch size={18} />,
        onSelect: () => setCommandOpen(true),
      },
      {
        id: 'notetypes',
        label: '노트 유형 관리',
        description: '필드, 카드 템플릿 및 스타일 편집',
        icon: <IconSpark size={18} />,
        onSelect: () => navigate('#/notetypes'),
      },
      {
        id: 'tags',
        label: '태그 관리',
        description: '태그 검색, 이름 바꾸기, 미사용 태그 정리',
        icon: <IconTag size={18} />,
        onSelect: () => setTagManagerOpen(true),
      },
      {
        id: 'empty-cards',
        label: checkingEmpty ? '빈 카드 확인 중...' : '빈 카드 정리',
        description: '앞면이 비어 있는 카드를 찾아 삭제합니다',
        icon: <IconDeck size={18} />,
        disabled: checkingEmpty,
        onSelect: () => void handleCheckEmptyCards(),
      },
      {
        id: 'export-colpkg',
        label: exportingColpkg ? '내보내는 중...' : '전체 컬렉션 내보내기 (.colpkg)',
        description: '모든 덱, 학습 기록, 미디어를 하나로 백업',
        icon: <IconUpload size={18} />,
        disabled: exportingColpkg,
        onSelect: () => void handleExportCollection(),
      },
      {
        id: 'refresh',
        label: '새로고침',
        description: '덱 카운트와 화면을 다시 불러옵니다',
        icon: <IconRefresh size={18} />,
        onSelect: () => bumpCollection(),
      },
    ],
    [
      undoInfo,
      checkingEmpty,
      exportingColpkg,
      navigate,
      handleGlobalUndo,
      handleGlobalRedo,
      handleCheckEmptyCards,
      handleExportCollection,
      bumpCollection,
    ]
  );

  // Per-route boundary: a crashing screen shows an error card instead of a blank
  // page, and navigating elsewhere clears it.
  const renderRouteContent = () => (
    <AppErrorBoundary resetOnHashChange routeHash={visitedStudy.current ? undefined : hash}>
      <Suspense fallback={isStudy || hash === START_HASH ? studyWait : <LoadingState fill />}>{renderRouteSwitch()}</Suspense>
    </AppErrorBoundary>
  );

  const renderRouteSwitch = () => {
    if (extra) return <destination.View />;
    switch (route.kind) {
      case 'decks':
        return <DeckListView onShowStreak={() => setStreakHubOpen(true)} />;
      case 'deck':
        if (isWideSplit) {
          return <DeckListView onShowStreak={() => setStreakHubOpen(true)} initialSelectedDeckId={route.deckId} />;
        }
        return <DeckOverviewPane deckId={route.deckId} standalone />;
      case 'study':
        return <StudyView key={`${route.deckId}/${route.mode}/${route.today ? 'today' : route.planned}`} deckId={route.deckId}
          reviewerMode={route.mode} planned={route.planned} today={route.today} />;
      case 'jlpt':
        return <JlptView progress={route.progress} questions={route.questions} practice={route.practice} />;
      case 'browse':
        return <BrowserView initialQuery={route.query} />;
      case 'noteNew':
        return <NoteEditorView defaultDeckId={route.deckId} />;
      case 'noteEdit':
        return <NoteEditorView noteId={route.noteId} />;
      case 'notetypes':
        return <NoteTypeListView />;
      case 'notetypeEdit':
        return <NoteTypeEditorView key={route.notetypeId} notetypeId={route.notetypeId} />;
      case 'stats':
        return <StatsView />;
      case 'deckOptions':
        return <DeckOptionsView deckId={route.deckId} />;
      case 'settings':
        return <SettingsView subPath={route.sub} />;
      case 'ankiIframe':
        return <AnkiIframeView path={route.path} title={route.title} />;
    }
  };

  if (isStudy) {
    return (
      <>
        {renderRouteContent()}
        <AddActionSheet open={addSheetOpen} onClose={closeAddSheet} />
        <SyncSheet open={syncSheetOpen} onClose={closeSyncSheet} />
        <FullSyncDialog open={fullSyncOpen} onClose={closeFullSyncDialog} />
      </>
    );
  }

  const openTab = (hash: string) => {
    navigate(hash);
    markTabEntry(hash);
  };

  const navTabs: Array<{ id: RootTab; label: string; hash: string; icon: typeof IconDeck }> = [
    { id: 'decks', label: '학습', hash: '#/decks', icon: IconDeck },
    { id: 'browse', label: '찾아보기', hash: '#/browse', icon: IconSearch },
    { id: 'stats', label: '통계', hash: '#/stats', icon: IconStats },
    { id: 'settings', label: '설정', hash: '#/settings', icon: IconSettings },
  ];

  if (destination) navTabs.splice(3, 0, destination);

  const fullWidthContainer = extra ||
    route.kind === 'jlpt' ||
    route.kind === 'browse' ||
    route.kind === 'noteNew' ||
    route.kind === 'noteEdit' ||
    route.kind === 'notetypes' ||
    route.kind === 'notetypeEdit' ||
    route.kind === 'deckOptions' ||
    route.kind === 'ankiIframe';

  const emptyCardsPlan = anki.planEmptyCardsRemoval(emptyCardsReport);
  const emptyCardTotal = emptyCardsPlan.cardIds.length;
  const streakAtRisk = homeStreak && !homeStreak.studiedToday;
  const streakLabel = homeStreak ? homeStreak.days + (homeStreak.capped ? '+' : '') + '일' : '';
  const streakAriaLabel = '연속 학습 ' + streakLabel + (streakAtRisk ? ', 오늘 학습 전' : ', 오늘 학습 완료') + '. 기록 보기';

  return (
    <div
      className={[
        'amgi-shell',
        destination?.shell,
        showTopBar ? 'has-topbar' : '',
        showNavChrome ? 'has-bottomnav' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-theme={resolvedTheme}
    >
      {showTopBar && (
        <header className={`amgi-topbar ${topbarMeta.showBack ? 'has-back' : ''}`.trim()}>
          <div className="amgi-topbar-left">
            {topbarMeta.showBack && (
              <button
                type="button"
                className="amgi-btn amgi-btn-ghost amgi-btn-icon"
                aria-label="뒤로 가기"
                onClick={() => goBack(topbarMeta.backFallback ?? '#/decks')}
              >
                <IconArrowLeft size={24} />
              </button>
            )}
            {isDecksRoot ? (
              <h1 className="amgi-wordmark">
                <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
                  <rect x="2" y="6" width="21" height="25" rx="6" transform="rotate(-10 2 6)" fill="var(--blue)" />
                  <rect x="9" y="2" width="21" height="25" rx="6" transform="rotate(8 9 2)" fill="var(--green)" stroke="var(--surface)" strokeWidth="2" />
                  <path fill="var(--on-primary)" d="m18 9 1.7 4.6 4.7 2-4.7 1.5-2.5 4.5-1.4-4.8-4.8-2 4.8-1.6z"/>
                </svg>
                myAmgi
              </h1>
            ) : (
              <h1 className="amgi-topbar-title">{topbarMeta.title}</h1>
            )}
          </div>

          <div className="amgi-topbar-right">
            {game && isDecksRoot && homeStreak && <game.Button key={homeStreak.dayKey} placement="home" streak={homeStreak} />}
            {isDecksRoot && homeStreak && (
              <button
                type="button"
                className={game ? `amgi-streak ${streakAtRisk ? 'is-at-risk' : ''}`.trim() : 'amgi-record-link'}
                data-compact="true"
                aria-label={streakAriaLabel}
                title="연속 학습 기록 보기"
                onClick={() => setStreakHubOpen(true)}
              >
                {game ? (homeStreak.studiedToday ? <game.FlameFilled size={22} /> : <game.Flame size={22} />) : '연속'}
                <span aria-hidden="true">
                  {streakLabel}
                </span>
              </button>
            )}

            <TopBarSyncButton />

            {isDecksRoot && (
              <button
                type="button"
                className="amgi-btn amgi-btn-ghost amgi-btn-icon"
                aria-label="더보기 메뉴"
                onClick={() => setOverflowOpen(true)}
              >
                <IconMore size={24} />
              </button>
            )}
          </div>
        </header>
      )}

      {updateActive && <UpdateNoticeBanner update={update} />}

      <SyncProgressBanner />

      <div className="amgi-shell-body">
        {showNavChrome && (
          <nav className="amgi-rail" aria-label="기본 탐색">
            <button
              type="button"
              className="amgi-btn amgi-btn-blue amgi-rail-cta"
              onClick={openAddSheet}
              aria-label="추가"
              title="추가"
            >
              <IconPlus size={28} strokeWidth={3} />
            </button>

            {navTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  className={`amgi-nav-item ${isActive ? 'active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => openTab(tab.hash)}
                >
                  <span className="amgi-nav-icon" aria-hidden="true">
                    <Icon size={24} />
                  </span>
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        )}

        <main key={isDecksRoot ? 'decks' : 'other'} ref={mainRef} className="amgi-main">
          <div
            className={[
              'amgi-main-inner',
              fullWidthContainer ? 'amgi-main-inner--full' : '',
              !fullWidthContainer && isDecksRoot && isWideSplit ? 'amgi-main-inner--wide' : '',
              !fullWidthContainer && route.kind === 'stats' ? 'amgi-main-inner--stats' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {renderRouteContent()}
          </div>
        </main>
      </div>

      {showNavChrome && (
        <nav className="amgi-bottomnav" aria-label="하단 탐색">
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className={`amgi-nav-item ${isActive ? 'active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => openTab(tab.hash)}
              >
                <span className="amgi-nav-icon" aria-hidden="true">
                  <Icon size={24} />
                </span>
                <span>{tab.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            className={`amgi-btn amgi-btn-blue amgi-nav-add ${prefs['study.leftHanded'] === true ? 'is-left' : ''}`}
            onClick={openAddSheet}
            aria-label="추가"
            title="추가"
          >
            <IconPlus size={26} strokeWidth={3} />
          </button>
        </nav>
      )}

      <ActionMenu
        open={overflowOpen}
        onClose={() => setOverflowOpen(false)}
        title="도구 및 관리"
        items={overflowItems}
      />

      <SheetOrDialog
        open={streakHubOpen}
        onClose={() => setStreakHubOpen(false)}
        title="연속 학습 기록"
        maxWidth={440}
        footer={
          <button
            type="button"
            className="amgi-btn amgi-btn-primary"
            onClick={() => {
              setStreakHubOpen(false);
              navigate('#/stats');
            }}
          >
            <IconStats size={18} />
            <span>통계 자세히 보기</span>
          </button>
        }
      >
        {homeStreak && <StreakDetails streak={homeStreak} />}
      </SheetOrDialog>

      <SheetOrDialog
        open={emptyCardsReport !== null}
        onClose={() => setEmptyCardsReport(null)}
        dismissible={!cleaningEmpty}
        title="빈 카드 정리"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={cleaningEmpty}
              onClick={() => setEmptyCardsReport(null)}
            >
              닫기
            </button>
            {emptyCardTotal > 0 && (
              <button
                type="button"
                className="amgi-btn amgi-btn-danger"
                disabled={cleaningEmpty}
                onClick={() => setConfirmEmpty(true)}
              >
                {cleaningEmpty
                  ? '삭제 중...'
                  : `빈 카드 ${emptyCardTotal}장 삭제`}
              </button>
            )}
          </>
        }
      >
        <div className="amgi-stack">
          <EmptyCardsSummary plan={emptyCardsPlan} />
          {emptyCardTotal > 0 && emptyCardsReport?.report && (
            <pre className="amgi-error-detail">{emptyCardsReport.report}</pre>
          )}
        </div>
      </SheetOrDialog>

      <ConfirmEmptyCards
        open={confirmEmpty}
        count={emptyCardTotal}
        onCancel={() => setConfirmEmpty(false)}
        onConfirm={() => {
          setConfirmEmpty(false);
          void handleDeleteEmptyCards();
        }}
      />

      <AddActionSheet
        open={addSheetOpen}
        onClose={closeAddSheet}
        defaultDeckId={route.kind === 'deck' ? route.deckId : undefined}
      />
      <SyncSheet open={syncSheetOpen} onClose={closeSyncSheet} />
      <FullSyncDialog open={fullSyncOpen} onClose={closeFullSyncDialog} />
      {tagManagerOpen && (
        <Suspense fallback={null}>
          <TagManagerSheet open={tagManagerOpen} onClose={() => setTagManagerOpen(false)} />
        </Suspense>
      )}
      {commandOpen && (
        <CommandPaletteSlot
          onClose={() => setCommandOpen(false)}
          onOpenTags={() => setTagManagerOpen(true)}
        />
      )}
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <GlobalErrorToaster />
      <AppProvider>
        <AppShell />
      </AppProvider>
    </ToastProvider>
  );
}

export default App;
