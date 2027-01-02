import { timings } from '../phoneTimings';
import { invalidateHome } from '../home/snapshot';
import { setHomeStreak } from '../ui/homeStreak';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  host,
  HostApiError,
  subscribeHostEvents,
  watchCollectionTransfer,
  type AnkiPageEvent,
  type HostInfo,
  type HostKeyEvent,
  type HostPrefs,
  type OpenFileEvent,
  type ProgressEvent,
  type SyncStatus,
} from '../host';
import { prepareStudy } from '../studyCode';
import { importErrorMessage, ImportProgressSheet, type ImportProgressState } from '../components/decks/ImportProgressSheet';
import { leavesNothingBehind, openedFileOutcome } from '../importFile';
import { closeTopModal, hasOpenModal, SheetOrDialog, useToast } from '../ui';
import { transferReload } from '../transferSession';
import { autoSyncRetryDelayMs, deckOptionsSync } from './autoSyncRetry';
import { backStep } from './backStep';
import { createPrefsQueue } from './prefsQueue';
import { decideHidden, shouldFlush } from './studySync';
import { useDroppedImport, useLeftImportPage } from '../useDroppedImport';
import { useUnsynced } from './unsynced';
import { hasWaitingSave, subscribeWaitingSaves, waitingSave } from './waitingSaves';

export type ResolvedTheme = 'light' | 'dark' | 'eink';
export type PrefTheme = 'auto' | 'light' | 'dark' | 'eink';
export type { HostKeyEvent };

export interface AppSyncContextValue {
  syncStatus: SyncStatus | null;
  /** Logged in, no sync running, and this device has changes AnkiWeb does not have. */
  unsynced: boolean;
  syncProgress: ProgressEvent | null;
  mediaSyncProgress: ProgressEvent | null;
  /** Last `progress` event with `op: "update"` (APK download / UI bundle apply), or null. */
  updateProgress: ProgressEvent | null;
}

export interface AppContextValue {
  info: HostInfo | null;
  prefs: HostPrefs;
  prefTheme: PrefTheme;
  resolvedTheme: ResolvedTheme;
  setPref: (key: string, value: unknown) => Promise<void>;
  setPrefs: (patch: Record<string, unknown>) => Promise<boolean>;
  /** True after host prefs loaded or were written successfully, false when the first load failed. */
  prefsHydrated: boolean | undefined;
  retryPrefs: () => void;
  /**
   * Read-modify-write through the same serialized queue as `setPrefs`. `make` sees the newest
   * prefs after earlier queued writes; an empty patch writes nothing. Resolves false without
   * writing until prefs are hydrated, and false on a failed write (no toast, no retry).
   */
  patchPrefsFromLatest: (make: (prefs: HostPrefs) => HostPrefs) => Promise<boolean>;
  /** Fetches `sync.status`, stores it and returns it. Rejects on failure. */
  refreshSyncStatus: () => Promise<SyncStatus>;
  startBackgroundSync: (
    mode?: 'normal' | 'upload' | 'download',
    opts?: { silentStartToast?: boolean; forceMedia?: boolean }
  ) => void;
  startMediaSync: () => void;
  abortMediaSync: () => Promise<void>;
  openSyncSheet: () => void;
  closeSyncSheet: () => void;
  syncSheetOpen: boolean;
  openFullSyncDialog: () => void;
  closeFullSyncDialog: () => void;
  fullSyncOpen: boolean;
  openAddSheet: () => void;
  closeAddSheet: () => void;
  addSheetOpen: boolean;
  collectionVersion: number;
  bumpCollection: () => void;
  /**
   * Something was studied or edited on this device: the next time the app is hidden, the
   * automatic sync uploads it after the short interval instead of the long one.
   */
  markLocalActivity: () => void;
  /**
   * Skips the next hide-time auto-sync if the page becomes hidden within `windowMs`
   * (used for brief in-study overlays like Hanja lookup so they do not wipe Anki's undo stack).
   */
  suppressNextHiddenSync: (windowMs?: number) => void;
  navigate: (hash: string) => void;
  /**
   * Android/app back. Registered back handlers run first (top-most first) unless
   * `opts.force` is set, which skips them and navigates immediately.
   */
  goBack: (fallback?: string, opts?: { force?: boolean }) => void;
  registerBackHandler: (fn: () => boolean) => () => void;
  registerKeyHandler: (fn: (ev: HostKeyEvent) => boolean) => () => void;
  /**
   * Report focus of an input that lives inside a card iframe (type-answer box).
   * OR-ed into the `isInputFocused` flag sent to `AndroidShell.setStudyState`.
   */
  setCardInputFocused: (focused: boolean) => void;
  /**
   * Subscribe to `anki-page` events on the app's single host event stream
   * (embedded official pages). Returns an unsubscribe function.
   */
  subscribeAnkiPage: (fn: (ev: AnkiPageEvent) => void) => () => void;
}

/** Network-level failure (host unreachable, AnkiWeb unreachable): not worth a toast for auto-sync. */
function isNetworkError(err: unknown): boolean {
  if (err instanceof HostApiError) {
    return err.status === 502 || err.status === 503 || err.status === 504;
  }
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  return err instanceof TypeError;
}

/** The sync server answered with an error (another device is syncing, maintenance) or the exchange broke. */
const isServerError = (err: unknown) => err instanceof HostApiError && err.status === 500;

const HIDDEN_SYNC_MIN_INTERVAL_MS = 10 * 60_000;
const HIDDEN_SYNC_AFTER_ACTIVITY_MIN_INTERVAL_MS = 60_000;
/** Android lets a hidden app start its sync service for only a few seconds. */
const UNSENT_WORK_DELAY_MS = 3_000;
/**
 * How long an automatic sync may hold the cards once the owner needs them. Long enough for a slow
 * connection to finish: studying before it does can repeat cards another device has done.
 */
const STUDY_SYNC_GRACE_MS = 10_000;
/** Coming back to the app fetches what other devices changed, at most this often. */
const RESUME_SYNC_MIN_INTERVAL_MS = 60_000;
/** The copy of an opened file reports several times a second. */
const COPY_SILENT_MS = 15_000;
const deferStudySync = (prefs: HostPrefs) => prefs['sync.deferWhileStudying'] === true;

/**
 * Screens where a sync on return is welcome: the deck list and a deck's page, where the
 * owner looks at counts and opens deck options. Not the reviewer (a sync discards Anki's
 * undo history) and not an editor with unsaved text.
 */
function isResumeSyncScreen(hash: string): boolean {
  return /^(#\/?|#\/decks|#\/deck\/\d+|#\/jlpt(?:\?.*)?)?$/.test(hash);
}

// An SSE event or an explicit status refresh can finish before startup.
// The initial response must never sign the UI back in after a logout.
export function startupSync(current: SyncStatus | null, loaded: SyncStatus | null, prefs: HostPrefs, hash: string) {
  const status = current ?? loaded;
  if (!status) return null;
  const start = prefs['sync.auto'] === true && status.loggedIn && !status.running &&
    !status.needsFullSync && isResumeSyncScreen(hash);
  return { status, start };
}

// Resume status is advisory. An intervening sync event, logout or later return
// takes precedence even when a transport ignores our abort signal.
export function resumeStatusReader(
  current: () => SyncStatus | null,
  apply: (status: SyncStatus, seq: number) => void,
  begin: () => number,
) {
  let pending: AbortController | undefined;
  return {
    get reading() { return !!pending; },
    async refresh(onSkipped?: () => void) {
      pending?.abort();
      const request = new AbortController();
      pending = request;
      const before = current();
      const seq = begin();
      try {
        const status = await host.syncStatus(request.signal);
        if (!request.signal.aborted && current() === before) return apply(status, seq);
      } catch {
        // Keep the last known state until an event or the next resume.
      } finally {
        if (pending === request) pending = undefined;
      }
      // A newer event or a failed read may have overtaken a route change.
      if (!request.signal.aborted) onSkipped?.();
    },
    cancel: () => pending?.abort(),
  };
}

const AppContext = createContext<AppContextValue | null>(null);
const AppSyncContext = createContext<AppSyncContextValue | null>(null);

function normalizePrefTheme(raw: unknown): PrefTheme {
  if (raw === 'light' || raw === 'dark' || raw === 'eink' || raw === 'auto') {
    return raw;
  }
  return 'auto';
}

function getSystemPrefersDark(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    );
  } catch {
    return false;
  }
}

function resolveTheme(pref: PrefTheme, systemDark: boolean): ResolvedTheme {
  if (pref === 'light' || pref === 'dark' || pref === 'eink') {
    return pref;
  }
  return systemDark ? 'dark' : 'light';
}

function normalizeHashTarget(hash: string): string {
  const trimmed = hash.trim();
  if (!trimmed) return '#/decks';
  if (trimmed.startsWith('#/')) return trimmed;
  if (trimmed.startsWith('#')) return `#/${trimmed.slice(1).replace(/^\/+/, '')}`;
  if (trimmed.startsWith('/')) return `#${trimmed}`;
  return `#/${trimmed}`;
}

function isRootHash(hash: string): boolean {
  const normalized = normalizeHashTarget(hash);
  return normalized === '#/decks' || normalized === '#/';
}

export function AppProvider({ children }: { children: ReactNode }) {
  const { showToast } = useToast();

  const [info, setInfo] = useState<HostInfo | null>(null);
  const [prefs, setPrefsState] = useState<HostPrefs>({});
  const [prefsReady, setPrefsReady] = useState<boolean>();
  const [systemDark, setSystemDark] = useState<boolean>(getSystemPrefersDark);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncProgress, setSyncProgress] = useState<ProgressEvent | null>(null);
  const [mediaSyncProgress, setMediaSyncProgress] = useState<ProgressEvent | null>(null);
  const [updateProgress, setUpdateProgress] = useState<ProgressEvent | null>(null);
  const [syncSheetOpen, setSyncSheetOpen] = useState(false);
  const [fullSyncOpen, setFullSyncOpen] = useState(false);
  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const [collectionVersion, setCollectionVersion] = useState(0);
  const collectionChanged = useCallback(() => {
    invalidateHome();
    setHomeStreak(null);
    setCollectionVersion(v => v + 1);
  }, []);
  const [pendingColpkg, setPendingColpkg] = useState<OpenFileEvent | null>(null);
  const [colpkgReplacing, setColpkgReplacing] = useState(false);
  // A file opened with the app from outside: being looked at, and waiting for a yes to leave a screen.
  const [openedFile, setOpenedFile] = useState<ImportProgressState | null>(null);
  const [askImport, setAskImport] = useState<{ path: string; route: string; name: string } | null>(null);
  const openedRef = useRef(0);
  const openedPathRef = useRef('');
  const askPathRef = useRef<string | undefined>(undefined);
  // The copy sheet is still in the stack when the file arrives right behind the last progress event.
  const ownSheetsRef = useRef(0);
  useEffect(() => {
    ownSheetsRef.current = (openedFile ? 1 : 0) + (askImport ? 1 : 0);
  }, [openedFile, askImport]);
  useDroppedImport(pendingColpkg?.path);
  useLeftImportPage();
  const cancelAsk = () => {
    if (askImport) void host.importDiscard(askImport.path);
    askPathRef.current = undefined;
    setAskImport(null);
  };
  const copyTimerRef = useRef<number | undefined>(undefined);

  const volumeKeyStudy = prefs['study.volumeKeys'] === true;
  const volumeKeyStudyRef = useRef(volumeKeyStudy);
  volumeKeyStudyRef.current = volumeKeyStudy;
  const cardInputFocusedRef = useRef(false);
  const lastSentStudyStateRef = useRef<{
    inStudy: boolean;
    volumeKeyStudy: boolean;
    isInputFocused: boolean;
  } | null>(null);

  const pushStudyState = useCallback(() => {
    const hash = window.location.hash || '#/decks';
    const inStudy = hash.startsWith('#/study/');
    const volKeys = volumeKeyStudyRef.current;
    const active = document.activeElement;
    const tag = active?.tagName?.toLowerCase();
    const isInputFocused =
      cardInputFocusedRef.current ||
      Boolean(
        active &&
          (tag === 'input' ||
            tag === 'textarea' ||
            tag === 'select' ||
            (active as HTMLElement).isContentEditable)
      );
    const last = lastSentStudyStateRef.current;
    if (
      last &&
      last.inStudy === inStudy &&
      last.volumeKeyStudy === volKeys &&
      last.isInputFocused === isInputFocused
    ) {
      return;
    }
    lastSentStudyStateRef.current = { inStudy, volumeKeyStudy: volKeys, isInputFocused };
    try {
      const shell = (
        window as unknown as {
          AndroidShell?: {
            setStudyState?: (
              inStudy: boolean,
              volumeKeyStudy: boolean,
              isInputFocused: boolean
            ) => void;
          };
        }
      ).AndroidShell;
      shell?.setStudyState?.(inStudy, volKeys, isInputFocused);
    } catch {
      // Ignore shell bridge errors
    }
  }, []);

  const setCardInputFocused = useCallback(
    (focused: boolean) => {
      cardInputFocusedRef.current = Boolean(focused);
      pushStudyState();
    },
    [pushStudyState]
  );

  const backHandlersRef = useRef<Set<() => boolean>>(new Set());
  const keyHandlersRef = useRef<Set<(ev: HostKeyEvent) => boolean>>(new Set());
  const autoSyncAttemptedRef = useRef(transferReload);
  useEffect(() => {
    if (transferReload && window.history.state?.myAmgiTransfer) {
      window.history.replaceState(null, '');
      showToast('모두 옮겼어요. 필요하면 백업 화면에서 되돌릴 수 있어요.', 'success');
    }
  }, [showToast]);
  const ankiPageSubscribersRef = useRef<Set<(ev: AnkiPageEvent) => void>>(new Set());
  const prefsRef = useRef<HostPrefs>({});
  const syncStatusRef = useRef<SyncStatus | null>(null);
  syncStatusRef.current = syncStatus;
  const autoSyncErrorShownRef = useRef(false);
  const deferredHide = useRef(false);
  /** A network failure of an automatic sync that still has to be made up for. */
  const autoSyncRetryRef = useRef<{
    pending: boolean; attempt: number; timer?: number; blockedByTransfer?: boolean;
  }>({ pending: false, attempt: 0 });
  const clearAutoSyncRetry = useCallback(() => {
    const retry = autoSyncRetryRef.current;
    if (retry.timer !== undefined) window.clearTimeout(retry.timer);
    autoSyncRetryRef.current = { pending: false, attempt: 0 };
  }, []);
  const transfers = useRef(0);
  const resumeReader = useRef<ReturnType<typeof resumeStatusReader> | null>(null);
  const resumeSyncRef = useRef<(st: SyncStatus, deferredOnly?: boolean) => void>(() => undefined);
  const recheckDeferred = useCallback(() => {
    const reader = resumeReader.current;
    const st = syncStatusRef.current;
    if (deferredHide.current && reader && !reader.reading && st && !document.hidden) {
      resumeSyncRef.current(st, true);
    }
  }, []);
  useEffect(() => watchCollectionTransfer((operation, replaces) => {
    if (!deferStudySync(prefsRef.current)) return;
    transfers.current++;
    const finish = () => {
      if (--transfers.current !== 0) return;
      const retry = autoSyncRetryRef.current;
      const blocked = retry.blockedByTransfer;
      retry.blockedByTransfer = false;
      // Settlement must neither shorten backoff nor start an unrelated retry.
      if (!deferStudySync(prefsRef.current) || retry.timer !== undefined) return;
      if (blocked) retryAutoSyncRef.current();
      else recheckDeferred();
    };
    void operation.then(() => {
      if (replaces) {
        // Discard the old collection's work even when another transfer finishes last.
        deferredHide.current = false;
        clearAutoSyncRetry();
      }
      finish();
    }, finish);
  }), [clearAutoSyncRetry, recheckDeferred]);

  /** Study was opened since the last completed sync (cheap heuristic). */
  const localActivityRef = useRef(false);
  /*
   * Studied or edited work: how much was done, and how much of it the last completed sync
   * can have carried. A sync only covers what was done before it was sent, so a grade given
   * while it runs stays unsent. Work of unknown standing counts as unsent: that costs one
   * empty exchange, the opposite would leave it on this device.
   */
  const workRef = useRef<{ done: number; sent: number; hostRun?: number; from?: number }>({ done: 0, sent: 0 });
  /** The current hide, unless a file picker or lookup caused it. `extra`: its one follow-up is spent. */
  const hideRef = useRef<{ at: number; extra: boolean; timer?: number } | null>(null);
  const syncUnsentRef = useRef<() => void>(() => undefined);
  const syncInFlightRef = useRef(false);

  const markLocalActivity = useCallback(() => {
    workRef.current.done += 1;
    // A grade tapped just before leaving is saved after the page is hidden.
    if (hideRef.current) syncUnsentRef.current();
  }, []);

  const bumpCollection = useCallback(() => {
    markLocalActivity();
    collectionChanged();
  }, [markLocalActivity]);

  const suppressHiddenSyncUntilRef = useRef(0);
  const suppressNextHiddenSync = useCallback((windowMs = 5000) => {
    suppressHiddenSyncUntilRef.current = Date.now() + Math.max(0, windowMs);
  }, []);

  /*
   * One finished sync must refresh lists exactly once. The completion is observed
   * through several channels (sync.run result, SSE progress/sync-state, status
   * refreshes), so the bump is keyed on `lastSync`, which the host only advances
   * after a successful collection sync.
   */
  const lastSyncSeenRef = useRef<number | null | undefined>(undefined);
  const observeLastSync = useCallback((lastSync: number | null | undefined) => {
    const cur = typeof lastSync === 'number' && lastSync > 0 ? lastSync : null;
    const prev = lastSyncSeenRef.current;
    if (prev === undefined) {
      lastSyncSeenRef.current = cur; // baseline, no bump
      return;
    }
    if (cur !== null && (prev === null || cur > prev)) {
      deferredHide.current = false;
      autoSyncErrorShownRef.current = false;
      lastSyncSeenRef.current = cur;
      localActivityRef.current = false;
      if (!window.location.hash || window.location.hash === '#/decks') timings.synced();
      collectionChanged();
    }
  }, []);

  /*
   * The host answers a status read while the sync that asked for it is still ending, and
   * that answer can arrive after the final state event. Every application takes a number,
   * a read takes its number when it is sent, and an answer older than what is shown is dropped.
   */
  const statusSeqRef = useRef(0);
  const appliedStatusRef = useRef(0);
  const applySyncStatus = useCallback(
    (st: SyncStatus, seq = ++statusSeqRef.current) => {
      if (seq < appliedStatusRef.current) return;
      appliedStatusRef.current = seq;
      const previous = syncStatusRef.current;
      if (!st.loggedIn || st.needsFullSync || previous?.user !== st.user || previous?.endpoint !== st.endpoint) {
        deferredHide.current = false;
      }
      syncStatusRef.current = st;
      setSyncStatus(st);
      timings.syncState(!!st.running, !!st.mediaRunning);
      // A missed progress end event must not leak counters into the next run.
      if (!st.running) setSyncProgress(null);
      if (!st.mediaRunning) setMediaSyncProgress(null);
      observeLastSync(st.lastSync);
      // A sync this page did not start (it was reopened meanwhile) is followed by its events.
      const work = workRef.current;
      if (st.running && !previous?.running) {
        work.hostRun = syncInFlightRef.current ? undefined : work.done;
        work.from = st.lastSync ?? 0;
      }
      if (previous?.running && !st.running) {
        const { hostRun } = work;
        work.hostRun = undefined;
        // Not the previous event's: a media sync announces the new time while still running.
        if ((st.lastSync ?? 0) > (work.from ?? 0)) {
          if (hostRun !== undefined) work.sent = Math.max(work.sent, hostRun);
          syncUnsentRef.current();
        }
        recheckDeferred();
      }
    },
    [observeLastSync, recheckDeferred]
  );

  const navigate = useCallback((hash: string) => {
    setAddSheetOpen(false);
    setSyncSheetOpen(false);
    const next = normalizeHashTarget(hash);
    if (window.location.hash !== next) {
      if (next.startsWith('#/study/')) prepareStudy();
      if (next === '#/decks' && window.location.hash?.startsWith('#/study/')) timings.leave();
      window.location.hash = next;
    }
  }, []);

  const goBack = useCallback((fallback = '#/decks', opts?: { force?: boolean }) => {
    if (!opts?.force) {
      // The top-most open sheet/dialog always takes the back press first.
      if (closeTopModal()) return;
      const handlers = Array.from(backHandlersRef.current);
      for (let i = handlers.length - 1; i >= 0; i--) {
        try {
          if (handlers[i]()) {
            return;
          }
        } catch {
          // Ignore faulty handler and try next
        }
      }
    }

    const step = backStep(isRootHash(window.location.hash || '#/decks'), window.history);
    if (step === 'exit') {
      void host.platformExit().catch(() => undefined);
      return;
    }
    if (step === 'home') {
      window.location.replace('#/decks');
      return;
    }
    if (step === 'history') {
      window.history.back();
      return;
    }

    const target = normalizeHashTarget(fallback);
    if (window.location.hash !== target) {
      window.location.hash = target;
    }
  }, []);

  const registerBackHandler = useCallback((fn: () => boolean) => {
    backHandlersRef.current.add(fn);
    return () => {
      backHandlersRef.current.delete(fn);
    };
  }, []);

  const registerKeyHandler = useCallback((fn: (ev: HostKeyEvent) => boolean) => {
    keyHandlersRef.current.add(fn);
    return () => {
      keyHandlersRef.current.delete(fn);
    };
  }, []);

  const [prefsQueue] = useState(() => createPrefsQueue((next, ready) => {
    if (!deferStudySync(next) || next['sync.auto'] !== true) deferredHide.current = false;
    prefsRef.current = next;
    setPrefsState(next);
    setPrefsReady(ready);
  }, err => {
    showToast(
      err instanceof Error && err.message
        ? `설정을 저장하지 못했습니다: ${err.message}`
        : '설정을 저장하지 못했습니다.',
      'error'
    );
  }));
  const { setPrefs, patchPrefsFromLatest, retryPrefs } = prefsQueue;

  const setPref = useCallback(
    async (key: string, value: unknown) => {
      await setPrefs({ [key]: value });
    },
    [setPrefs]
  );

  const refreshSyncStatus = useCallback(async () => {
    const seq = ++statusSeqRef.current;
    const status = await host.syncStatus();
    applySyncStatus(status, seq);
    return syncStatusRef.current ?? status;
  }, [applySyncStatus]);

  const startBackgroundSync = useCallback(
    (
      mode: 'normal' | 'upload' | 'download' = 'normal',
      opts?: { silentStartToast?: boolean; forceMedia?: boolean }
    ) => {
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      const carried = workRef.current.done;
      let sent = false;

      setSyncStatus((prev) =>
        prev
          ? {
              ...prev,
              running: true,
              phase: mode === 'download' ? 'download' : mode === 'upload' ? 'upload' : 'collection',
              lastError: null,
            }
          : prev
      );

      if (!opts?.silentStartToast) {
        const startMsg =
          mode === 'download'
            ? '백그라운드에서 서버 데이터를 가져옵니다. 다른 화면을 보셔도 계속 진행됩니다.'
            : mode === 'upload'
              ? '백그라운드에서 서버로 업로드합니다. 다른 화면을 보셔도 계속 진행됩니다.'
              : '동기화를 시작했습니다.';
        showToast(startMsg, 'info');
      }

      const runOpts =
        opts?.forceMedia !== undefined ? { forceMedia: opts.forceMedia } : undefined;

      void host
        .syncRun(mode, undefined, runOpts)
        .then(async (res) => {
          if (res.ok || res.needsFullSync) deferredHide.current = false;
          if (res.ok) {
            sent = true;
            workRef.current.sent = Math.max(workRef.current.sent, carried);
          }
          await refreshSyncStatus().catch(() => undefined);
          if (res.needsFullSync) {
            setFullSyncOpen(true);
            return;
          }
          if (res.ok) {
            clearAutoSyncRetry();
            observeLastSync(res.lastSync);
            const doneMsg =
              mode === 'download'
                ? res.mediaSyncStarted
                  ? '서버 카드를 가져왔습니다 · 미디어는 백그라운드에서 이어서 맞춥니다.'
                  : '서버에서 카드와 학습 설정을 모두 가져왔습니다.'
                : mode === 'upload'
                  ? res.mediaSyncStarted
                    ? '서버로 업로드했습니다 · 미디어는 백그라운드에서 이어서 맞춥니다.'
                    : '이 기기의 카드와 기록을 서버로 보냈습니다.'
                  : res.mediaSyncStarted
                    ? '카드 동기화 완료 · 미디어는 백그라운드에서 이어서 맞춥니다.'
                    : '동기화를 마쳤습니다.';
            showToast(doneMsg, 'success');
          }
        })
        .catch(async (err) => {
          await refreshSyncStatus().catch(() => undefined);
          if (err instanceof HostApiError && err.status === 409) {
            if (err.detail === 'aborted') {
              // Card calls were refused while the download was being prepared.
              if (mode !== 'upload') bumpCollection();
              showToast('동기화를 중단했습니다.', 'info');
            } else if (err.detail === 'busy') {
              showToast('이미 동기화가 진행 중입니다.', 'info');
            } else {
              showToast(err.message || '동기화를 중단했습니다.', 'info');
            }
          } else {
            // A download may have replaced the collection before it failed.
            if (mode !== 'upload') bumpCollection();
            showToast(
              err instanceof Error ? err.message : '동기화를 끝내지 못했습니다.',
              'error',
              { label: '동기화 열기', onClick: () => setSyncSheetOpen(true) }
            );
          }
        })
        .finally(() => {
          syncInFlightRef.current = false;
          recheckDeferred();
          if (sent) syncUnsentRef.current();
        });
    },
    [bumpCollection, clearAutoSyncRetry, refreshSyncStatus, observeLastSync, showToast, recheckDeferred]
  );

  const mediaSyncInFlightRef = useRef(false);
  const startMediaSync = useCallback(() => {
    if (mediaSyncInFlightRef.current) return;
    mediaSyncInFlightRef.current = true;

    setSyncStatus((prev) =>
      prev
        ? {
            ...prev,
            mediaRunning: true,
            mediaError: null,
          }
        : prev
    );

    const seq = ++statusSeqRef.current;
    void host
      .syncMediaRun()
      .then((st) => {
        applySyncStatus(st, seq);
        if (st.mediaRunning) {
          showToast('백그라운드에서 미디어 확인을 시작했습니다.', 'info');
        } else if (st.mediaError) {
          showToast(st.mediaError, 'error');
        } else if (st.mediaSkipped) {
          showToast('미디어가 이미 최신 상태라 확인을 건너뛰었습니다.', 'info');
        } else {
          showToast('미디어 확인을 마쳤습니다.', 'success');
        }
      })
      .catch(async (err) => {
        await refreshSyncStatus().catch(() => undefined);
        if (err instanceof HostApiError && err.status === 409) {
          showToast('이미 미디어 동기화가 진행 중입니다.', 'info');
        } else {
          showToast(
            err instanceof Error ? err.message : '미디어 동기화를 시작하지 못했습니다.',
            'error'
          );
        }
      })
      .finally(() => {
        mediaSyncInFlightRef.current = false;
      });
  }, [applySyncStatus, refreshSyncStatus, showToast]);

  const abortMediaSync = useCallback(async () => {
    try {
      await host.syncMediaAbort();
      setMediaSyncProgress(null);
      await refreshSyncStatus().catch(() => undefined);
      showToast('미디어 동기화를 중단했습니다.', 'info');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '미디어 동기화를 중단하지 못했습니다.',
        'error'
      );
    }
  }, [refreshSyncStatus, showToast]);

  const lastResumeAtRef = useRef(0);
  useEffect(() => {
    let hadDeferredHide = false;
    const reader = resumeStatusReader(() => syncStatusRef.current, (st, seq) => {
      applySyncStatus(st, seq);
      // A replacement or equivalent sync may have consumed the hide during the read.
      if (!document.hidden && (!hadDeferredHide || deferredHide.current)) resumeSyncRef.current(st);
    }, () => ++statusSeqRef.current);
    resumeReader.current = reader;
    const onResume = () => {
      timings.visibility(document.visibilityState === 'hidden');
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      const age = now - lastResumeAtRef.current;
      const debounced = age >= 0 && age < 1000;
      if (debounced && (!deferredHide.current || reader.reading || !isResumeSyncScreen(window.location.hash))) return;
      if (!debounced) lastResumeAtRef.current = now;
      hadDeferredHide = deferredHide.current;
      void reader.refresh(recheckDeferred);
    };
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('focus', onResume);
    window.addEventListener('hashchange', recheckDeferred);
    return () => {
      resumeReader.current = null;
      reader.cancel();
      window.removeEventListener('hashchange', recheckDeferred);
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('focus', onResume);
    };
  }, [applySyncStatus, recheckDeferred]);

  const openSyncSheet = useCallback(() => setSyncSheetOpen(true), []);
  const closeSyncSheet = useCallback(() => setSyncSheetOpen(false), []);
  const openFullSyncDialog = useCallback(() => setFullSyncOpen(true), []);
  const closeFullSyncDialog = useCallback(() => setFullSyncOpen(false), []);
  const openAddSheet = useCallback(() => setAddSheetOpen(true), []);
  const closeAddSheet = useCallback(() => setAddSheetOpen(false), []);

  // Close global sheets whenever the hash route changes
  useEffect(() => {
    const onHashChange = () => {
      setAddSheetOpen(false);
      setSyncSheetOpen(false);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Track OS color scheme changes when prefTheme === 'auto'
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  const prefTheme = normalizePrefTheme(prefs['theme']);

  const resolvedTheme = useMemo<ResolvedTheme>(
    () => resolveTheme(prefTheme, systemDark),
    [prefTheme, systemDark]
  );

  // Sync theme to document root & Android system bars
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.classList.toggle('night_mode', resolvedTheme === 'dark');

    const bgHex =
      resolvedTheme === 'dark'
        ? '#131F24'
        : resolvedTheme === 'eink'
          ? '#FFFFFF'
          : '#FFFFFF';
    const isLight = resolvedTheme !== 'dark';
    const themeColorMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.content = bgHex;
    }
    try {
      const shell = (
        window as unknown as {
          AndroidShell?: { setSystemBars?: (bg: string, light: boolean) => void };
        }
      ).AndroidShell;
      shell?.setSystemBars?.(bgHex, isLight);
    } catch {
      // Ignore shell bridge errors
    }
  }, [resolvedTheme]);

  // Sync study & volume-key state to AndroidShell only when values actually change
  useEffect(() => {
    pushStudyState();
  }, [volumeKeyStudy, pushStudyState]);

  useEffect(() => {
    const onHashChange = () => {
      // A card iframe that unmounts may never report its blur.
      cardInputFocusedRef.current = false;
      pushStudyState();
    };
    window.addEventListener('hashchange', onHashChange);
    document.addEventListener('focusin', pushStudyState);
    document.addEventListener('focusout', pushStudyState);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      document.removeEventListener('focusin', pushStudyState);
      document.removeEventListener('focusout', pushStudyState);
    };
  }, [pushStudyState]);

  /*
   * Automatic sync ("sync.auto"): once at startup and, best effort, when the page is
   * hidden (app closed / switched away). Network failures stay silent; a sync server
   * that is busy or down gets one silent retry first; any other failure (e.g. expired
   * login) shows one toast until a sync succeeds again.
   */
  const lastAutoSyncAtRef = useRef(0);
  /** The automatic run in flight. `yielded`: it was stopped for study or for a waiting save. */
  const autoRunRef = useRef<{ yielded?: 'study' | 'save' } | null>(null);
  const watchStallRef = useRef<(restart?: boolean) => void>(() => undefined);
  const retryAutoSyncRef = useRef<(restart?: boolean) => void>(() => undefined);
  const runAutoSync = useCallback(() => {
    if (syncInFlightRef.current) return;
    // Once submitted, only the existing automatic retry policy owns the work.
    deferredHide.current = false;
    syncInFlightRef.current = true;
    const previousAutoSyncAt = lastAutoSyncAtRef.current;
    lastAutoSyncAtRef.current = Date.now();
    const carried = workRef.current.done;
    let sent = false;
    const autoRun: NonNullable<typeof autoRunRef.current> = {};
    autoRunRef.current = autoRun;
    watchStallRef.current(true);
    const scheduleRetry = () => {
      const retry = autoSyncRetryRef.current;
      retry.pending = true;
      if (retry.timer !== undefined) window.clearTimeout(retry.timer);
      retry.timer = undefined;
      const delay = autoSyncRetryDelayMs(retry.attempt);
      if (delay !== null) {
        retry.attempt += 1;
        retry.timer = window.setTimeout(() => {
          autoSyncRetryRef.current.timer = undefined;
          retryAutoSyncRef.current();
        }, delay);
      }
      return retry;
    };
    host
      .syncRun('normal')
      .then(async (res) => {
        clearAutoSyncRetry();
        if (res.needsFullSync) {
          setFullSyncOpen(true);
        } else if (res.ok) {
          sent = true;
          workRef.current.sent = Math.max(workRef.current.sent, carried);
          autoSyncErrorShownRef.current = false;
          observeLastSync(res.lastSync);
        }
        await refreshSyncStatus().catch(() => undefined);
      })
      .catch(async (err) => {
        await refreshSyncStatus().catch(() => undefined);
        if (autoRun.yielded && err instanceof HostApiError && err.status === 409) {
          // Still owed: goes out on the next safe screen or when the app is left.
          lastAutoSyncAtRef.current = previousAutoSyncAt;
          if (autoRun.yielded === 'save') scheduleRetry();
          else {
            clearAutoSyncRetry();
            autoSyncRetryRef.current.pending = true;
          }
          return;
        }
        const serverError = isServerError(err);
        if (serverError || isNetworkError(err)) {
          // Not a sync: the interval limits of the resume/hide triggers must not count it.
          lastAutoSyncAtRef.current = previousAutoSyncAt;
          const retry = scheduleRetry();
          // Another device syncing at this moment is over by the next attempt. Without
          // "sync.auto" (saved deck options) there is no next attempt, so say it now.
          if (!serverError || (retry.attempt <= 1 && prefsRef.current['sync.auto'] === true)) return;
        } else clearAutoSyncRetry();
        if (err instanceof HostApiError && err.status === 409) return; // busy / aborted
        if (autoSyncErrorShownRef.current) return;
        autoSyncErrorShownRef.current = true;
        showToast(
          `자동 동기화를 하지 못했습니다: ${
            err instanceof Error && err.message ? err.message : '알 수 없는 오류'
          }`,
          'error',
          { label: '동기화 열기', onClick: () => setSyncSheetOpen(true) }
        );
      })
      .finally(() => {
        syncInFlightRef.current = false;
        if (autoRunRef.current === autoRun) autoRunRef.current = null;
        if (sent) syncUnsentRef.current();
        // The owner may already be back on a screen where it can go out.
        else if (autoRun.yielded === 'study') retryAutoSyncRef.current();
      });
  }, [clearAutoSyncRetry, observeLastSync, refreshSyncStatus, showToast]);

  /*
   * A sync holds the collection for the whole exchange, so on a connection that carries
   * nothing the reviewer waits about 30 s for its first card. An automatic normal sync
   * gives way; Anki rolls an aborted exchange back. One the owner started, a full sync and
   * a media sync are left alone (the host's abort would stop media as well).
   * The question set reads and saves through the same lock, and so does every save the
   * owner is waiting for elsewhere (practice, mock exam, goal).
   */
  useEffect(() => {
    let timer: number | undefined;
    const onCards = () => /^#\/?(?:study\/|jlpt\/questions(?:\?|$))/.test(window.location.hash || '');
    const waiting = () => autoRunRef.current && !document.hidden &&
      (onCards() || hasWaitingSave()) ? autoRunRef.current : null;
    const watch = (restart = false) => {
      if (restart || !waiting()) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      if (waiting()) timer ??= window.setTimeout(giveWay, STUDY_SYNC_GRACE_MS);
    };
    const giveWay = async () => {
      const run = waiting();
      const own = timer;
      const st = run && prefsRef.current['sync.auto'] === true
        ? await host.syncStatus().catch(() => null) : null;
      if (timer !== own) return;
      timer = undefined;
      if (run && waiting() === run && st?.running && st.phase === 'collection' && !st.mediaRunning) {
        run.yielded = onCards() ? 'study' : 'save';
        await host.syncAbort().catch(() => undefined);
      } else watch();
    };
    watchStallRef.current = watch;
    const check = () => watch();
    const unsubscribe = subscribeWaitingSaves(check);
    window.addEventListener('hashchange', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      watchStallRef.current = () => undefined;
      unsubscribe();
      window.clearTimeout(timer);
      timer = undefined;
      window.removeEventListener('hashchange', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  /*
   * Work the due hide-time sync did not carry: done less than a minute after a sync, or
   * while one was running. At most one run per hide, whatever its outcome. The reviewer and
   * editors get a few seconds first: a sync drops Anki's undo history, and the owner may only
   * have glanced at another app. The other screens send at once: Back on Home closes the page.
   */
  syncUnsentRef.current = () => {
    const hide = hideRef.current;
    if (!hide || hide.extra || !document.hidden) return;
    if (workRef.current.done === workRef.current.sent) return;
    window.clearTimeout(hide.timer);
    const hash = window.location.hash || '';
    const wait = isResumeSyncScreen(hash) ? 0 : hide.at + UNSENT_WORK_DELAY_MS - Date.now();
    if (wait > 0) {
      hide.timer = window.setTimeout(() => syncUnsentRef.current(), wait);
      return;
    }
    const st = syncStatusRef.current;
    if (prefsRef.current['sync.auto'] !== true) return;
    if (!st || !st.loggedIn || st.running || st.needsFullSync || syncInFlightRef.current) return;
    const defer = deferStudySync(prefsRef.current);
    if (decideHidden(true, hash, defer) !== 'run' || (defer && transfers.current)) return;
    hide.extra = true;
    runAutoSync();
  };

  /*
   * Makes up for an automatic sync that failed on the network or on a busy server. Runs from
   * the retry timer, on coming back to the app (`restart`: a fresh schedule) and on reaching
   * a screen where a sync is welcome. A retry that finds the app on another screen stays
   * pending; one that finds it hidden may use that hide's single follow-up.
   */
  retryAutoSyncRef.current = (restart = false) => {
    const retry = autoSyncRetryRef.current;
    if (!retry.pending) return;
    const st = syncStatusRef.current;
    if (prefsRef.current['sync.auto'] !== true || !st || !st.loggedIn || st.needsFullSync) {
      clearAutoSyncRetry();
      return;
    }
    if (document.visibilityState === 'hidden') return syncUnsentRef.current();
    if (!isResumeSyncScreen(window.location.hash || '')) return;
    if (st.running || syncInFlightRef.current) return;
    if (deferStudySync(prefsRef.current) && transfers.current) {
      retry.blockedByTransfer = retry.timer === undefined;
      return;
    }
    // Only the successful read calls with restart. Timers and hash changes
    // must wait for it or the skipped-read callback to recheck the hide.
    if (!restart && deferredHide.current && resumeReader.current?.reading) return;
    if (restart) retry.attempt = 0;
    if (retry.timer !== undefined) window.clearTimeout(retry.timer);
    retry.timer = undefined;
    runAutoSync();
  };

  useEffect(() => {
    const onHash = () => retryAutoSyncRef.current();
    window.addEventListener('hashchange', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      clearAutoSyncRetry();
    };
  }, [clearAutoSyncRetry]);

  /*
   * Deck options are part of the collection, so they reach the owner's other devices with
   * the ordinary AnkiWeb sync; what was missing was a sync at the right moments.
   * - Saving deck options uploads them at once (whenever logged in, "sync.auto" or not):
   *   closing the app soon after no longer leaves them on this device only.
   * - Coming back to an app that was left running fetches what the other devices changed
   *   ("sync.auto" only). Until now a running app synced only when it was hidden.
   */
  const deckOptions = useMemo(() => deckOptionsSync(
    () => syncStatusRef.current, () => syncInFlightRef.current, runAutoSync
  ), [runAutoSync]);
  useEffect(() => deckOptions.cancel, [deckOptions]);

  resumeSyncRef.current = (st: SyncStatus, deferredOnly = false) => {
    if (prefsRef.current['sync.auto'] !== true) return;
    if (!st.loggedIn || st.running || st.needsFullSync || syncInFlightRef.current) return;
    const safe = isResumeSyncScreen(window.location.hash || '');
    if (!safe) return;
    if (autoSyncRetryRef.current.pending) {
      retryAutoSyncRef.current(!deferredOnly);
      return;
    }
    if (deferStudySync(prefsRef.current) && transfers.current) return;
    const lastAt = Math.max(lastAutoSyncAtRef.current, st.lastSync ?? 0);
    const elapsed = Date.now() - lastAt;
    if (deferredOnly) {
      if (!shouldFlush(deferredHide.current, !document.hidden, safe, elapsed >= RESUME_SYNC_MIN_INTERVAL_MS)) return;
    } else if (elapsed < RESUME_SYNC_MIN_INTERVAL_MS) return;
    runAutoSync();
  };

  const finishStartupSync = useCallback((loaded: SyncStatus | null) => {
    const current = syncStatusRef.current;
    const decision = startupSync(current, loaded, prefsRef.current, window.location.hash);
    if (!decision) return false;
    if (!current) applySyncStatus(decision.status);
    if (!autoSyncAttemptedRef.current) {
      autoSyncAttemptedRef.current = true;
      // A resume may have finished a sync while the initial request was pending.
      if (decision.start && !syncInFlightRef.current && !lastAutoSyncAtRef.current &&
          !autoSyncRetryRef.current.pending && !document.hidden) runAutoSync();
    }
    return true;
  }, [applySyncStatus, runAutoSync]);

  // Initial load: info, prefs, syncStatus (+ conditional auto-sync)
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    let retryTimer: number | undefined;

    // `syncStatus === null` means "not loaded yet": keep retrying with backoff so the
    // sync button never treats a failed first call as "logged out".
    const retrySyncStatus = (attempt: number) => {
      const delay = Math.min(30_000, 1000 * 2 ** attempt);
      retryTimer = window.setTimeout(() => {
        if (cancelled) return;
        if (finishStartupSync(null)) return;
        void host.syncStatus(controller.signal).catch(() => null).then(st => {
          if (!cancelled && !finishStartupSync(st)) retrySyncStatus(attempt + 1);
        });
      }, delay);
    };

    // Hydrate info and prefs without waiting for sync status: screens that
    // wait for prefs (JLPT plan, home summary) must never hang behind sync.
    const hydrated = Promise.all([
      host.info(controller.signal).catch(() => null),
      host.prefsGet(controller.signal).catch(error => {
        if (!cancelled && error instanceof HostApiError && error.detail === 'prefs-damaged')
          showToast(error.message, 'error');
        return null;
      }),
    ]).then(([loadedInfo, loadedPrefs]) => {
      if (cancelled) return;
      if (loadedInfo) setInfo(loadedInfo);
      prefsQueue.hydrate(loadedPrefs);
      timings.mark('L', 'prefs');
    });
    Promise.all([
      hydrated,
      host.syncStatus(controller.signal).catch(() => null),
    ]).then(([, loadedSync]) => {
      if (cancelled) return;
      if (!finishStartupSync(loadedSync)) retrySyncStatus(0);
    });

    return () => {
      cancelled = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      controller.abort();
    };
  }, [finishStartupSync, prefsQueue, showToast]);

  // Studying counts as local activity for the hide-time auto-sync heuristic.
  useEffect(() => {
    const onHash = () => {
      if ((window.location.hash || '').startsWith('#/study/')) {
        localActivityRef.current = true;
      }
    };
    onHash();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Best-effort auto-sync when the app is closed or sent to the background. The host
  // runs the sync itself (foreground service on Android), so it continues while hidden.
  useEffect(() => {
    const endHide = () => {
      window.clearTimeout(hideRef.current?.timer);
      hideRef.current = null;
    };
    const onHidden = () => {
      endHide();
      if (document.visibilityState !== 'hidden') return;
      if (Date.now() <= suppressHiddenSyncUntilRef.current) {
        suppressHiddenSyncUntilRef.current = 0;
        return;
      }
      hideRef.current = { at: Date.now(), extra: false };
      const st = syncStatusRef.current;
      if (prefsRef.current['sync.auto'] !== true) return;
      if (!st || !st.loggedIn || st.running || st.needsFullSync) return;
      if (syncInFlightRef.current) return;
      const lastAt = Math.max(lastAutoSyncAtRef.current, st.lastSync ?? 0);
      const since = Date.now() - lastAt;
      const due = localActivityRef.current || workRef.current.done !== workRef.current.sent
        ? since >= HIDDEN_SYNC_AFTER_ACTIVITY_MIN_INTERVAL_MS
        : since >= HIDDEN_SYNC_MIN_INTERVAL_MS;
      const defer = deferStudySync(prefsRef.current);
      const hash = defer ? window.location.hash : '';
      const decision = decideHidden(due, hash, defer);
      if (decision === 'ignore') return syncUnsentRef.current();
      if (decision === 'defer' || (defer && transfers.current)) {
        deferredHide.current = true;
      } else {
        runAutoSync();
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      endHide();
    };
  }, [runAutoSync]);

  const subscribeAnkiPage = useCallback((fn: (ev: AnkiPageEvent) => void) => {
    ankiPageSubscribersRef.current.add(fn);
    return () => {
      ankiPageSubscribersRef.current.delete(fn);
    };
  }, []);

  const showImport = useCallback((route: string) => {
    // A finished import page has no file any more, so Back must not lead there.
    if (/^#\/import-/.test(window.location.hash || '')) window.location.replace(`#${route}`);
    else navigate(route);
  }, [navigate]);

  const openImport = useCallback(async (ev: OpenFileEvent) => {
    const mine = ++openedRef.current;
    openedPathRef.current = ev.path;
    const current = () => mine === openedRef.current;
    setAskImport(null);
    const fileName = ev.name ?? '';
    const covered = hasOpenModal(ownSheetsRef.current);
    const left = askPathRef.current;
    if (left && left !== ev.path) void host.importDiscard(left);
    askPathRef.current = undefined;
    // Usually instant. Right after the app starts it waits for the first reads and the sync.
    const slow = window.setTimeout(() => {
      if (current()) setOpenedFile({ fileName, size: 0, stage: 'prepare' });
    }, 400);
    try {
      const outcome = await waitingSave(openedFileOutcome(ev, current));
      if (!current()) return;
      setOpenedFile(null);
      if (outcome.kind === 'colpkgConfirm') {
        setPendingColpkg({ path: outcome.path, name: outcome.name });
      } else if (outcome.kind === 'route') {
        if (leavesNothingBehind(window.location.hash || '') && !covered) showImport(outcome.route);
        else {
          askPathRef.current = ev.path;
          setAskImport({ path: ev.path, route: outcome.route, name: fileName });
        }
      }
    } catch (err) {
      if (current()) {
        void host.importDiscard(ev.path);
        showToast(importErrorMessage(err), 'error');
      }
    } finally {
      window.clearTimeout(slow);
      if (current()) setOpenedFile(null);
    }
  }, [showImport, showToast]);

  // Subscribe to host SSE stream
  useEffect(() => {
    const unsubscribe = subscribeHostEvents({
      syncState: (ev) => applySyncStatus(ev),
      progress: (ev) => {
        if (ev.op === 'sync') {
          if (ev.phase === 'done' || ev.phase === 'error') {
            setSyncProgress(null);
            // Collection refresh happens once via observeLastSync (lastSync advanced).
            if (ev.phase === 'done') {
              void refreshSyncStatus().catch(() => undefined);
            }
          } else {
            setSyncProgress(ev);
          }
        } else if (ev.op === 'media-sync') {
          if (ev.phase === 'done' || ev.phase === 'error') {
            setMediaSyncProgress(null);
            void refreshSyncStatus().catch(() => undefined);
          } else {
            setMediaSyncProgress(ev);
            setSyncStatus((prev) =>
              prev
                ? {
                    ...prev,
                    mediaRunning: true,
                    ...(ev.checked !== undefined ? { mediaChecked: String(ev.checked) } : {}),
                    ...(ev.added !== undefined ? { mediaAdded: String(ev.added) } : {}),
                    ...(ev.removed !== undefined ? { mediaRemoved: String(ev.removed) } : {}),
                  }
                : prev
            );
          }
        } else if (ev.op === 'update') {
          setUpdateProgress(ev);
        } else if (ev.op === 'open-file') {
          window.clearTimeout(copyTimerRef.current);
          const copying = ev.phase === 'start' || ev.phase === 'running';
          setOpenedFile(copying
            ? { fileName: ev.text ?? '', size: ev.total ?? 0, stage: 'upload', loaded: ev.transferred } : null);
          // The end can get lost with the connection. The sheet has no close button.
          if (copying) copyTimerRef.current = window.setTimeout(() => setOpenedFile(null), COPY_SILENT_MS);
        } else if (ev.op === 'import' || ev.op === 'restore') {
          if (ev.phase === 'done') {
            deferredHide.current = false;
            collectionChanged();
          }
        }
      },
      back: () => {
        goBack();
      },
      openFile: (ev) => void openImport(ev),
      ankiPage: (ev) => {
        if (ev.close) {
          bumpCollection();
          // Sent for our own deck options screen and for Anki's official page alike.
          if (ev.method === 'updateDeckConfigs') deckOptions.request();
        }
        for (const fn of Array.from(ankiPageSubscribersRef.current)) {
          try {
            fn(ev);
          } catch {
            // Ignore subscriber failure
          }
        }
      },
      key: (ev) => {
        const handlers = Array.from(keyHandlersRef.current);
        for (let i = handlers.length - 1; i >= 0; i--) {
          try {
            if (handlers[i](ev)) {
              return;
            }
          } catch {
            // Ignore handler failure
          }
        }
      },
    });

    return unsubscribe;
  }, [
    applySyncStatus,
    goBack,
    openImport,
    refreshSyncStatus,
    deckOptions,
  ]);

  const handleConfirmColpkg = async () => {
    if (!pendingColpkg || colpkgReplacing) return;
    setColpkgReplacing(true);
    try {
      await host.importFile({
        path: pendingColpkg.path,
        name: pendingColpkg.name,
        replace: true,
      });
      setPendingColpkg(null);
      bumpCollection();
      showToast('컬렉션 패키지(.colpkg)를 가져왔습니다.', 'success');
      navigate('#/decks');
    } catch (err) {
      bumpCollection();
      showToast(
        err instanceof Error ? err.message : '컬렉션 가져오기에 실패했습니다.',
        'error'
      );
    } finally {
      setColpkgReplacing(false);
    }
  };

  const value = useMemo<AppContextValue>(
    () => ({
      info,
      prefs,
      prefTheme,
      resolvedTheme,
      setPref,
      setPrefs,
      prefsHydrated: prefsReady,
      retryPrefs,
      patchPrefsFromLatest,
      refreshSyncStatus,
      startBackgroundSync,
      startMediaSync,
      abortMediaSync,
      openSyncSheet,
      closeSyncSheet,
      syncSheetOpen,
      openFullSyncDialog,
      closeFullSyncDialog,
      fullSyncOpen,
      openAddSheet,
      closeAddSheet,
      addSheetOpen,
      collectionVersion,
      bumpCollection,
      markLocalActivity,
      suppressNextHiddenSync,
      navigate,
      goBack,
      registerBackHandler,
      registerKeyHandler,
      setCardInputFocused,
      subscribeAnkiPage,
    }),
    [
      info,
      prefs,
      prefTheme,
      resolvedTheme,
      setPref,
      setPrefs,
      prefsReady,
      retryPrefs,
      patchPrefsFromLatest,
      refreshSyncStatus,
      startBackgroundSync,
      startMediaSync,
      abortMediaSync,
      openSyncSheet,
      closeSyncSheet,
      syncSheetOpen,
      openFullSyncDialog,
      closeFullSyncDialog,
      fullSyncOpen,
      openAddSheet,
      closeAddSheet,
      addSheetOpen,
      collectionVersion,
      bumpCollection,
      markLocalActivity,
      suppressNextHiddenSync,
      navigate,
      goBack,
      registerBackHandler,
      registerKeyHandler,
      setCardInputFocused,
      subscribeAnkiPage,
    ]
  );

  const unsynced = useUnsynced(syncStatus, collectionVersion);

  const syncValue = useMemo<AppSyncContextValue>(
    () => ({
      syncStatus,
      unsynced,
      syncProgress,
      mediaSyncProgress,
      updateProgress,
    }),
    [syncStatus, unsynced, syncProgress, mediaSyncProgress, updateProgress]
  );

  return (
    <AppContext.Provider value={value}>
      <AppSyncContext.Provider value={syncValue}>
        {children}
        <SheetOrDialog
          open={pendingColpkg !== null}
          onClose={() => {
            if (!colpkgReplacing) setPendingColpkg(null);
          }}
          title="컬렉션 바꾸기 (.colpkg)"
          subtitle={pendingColpkg?.name || pendingColpkg?.path}
          footer={
            <>
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary"
                disabled={colpkgReplacing}
                onClick={() => setPendingColpkg(null)}
              >
                취소
              </button>
              <button
                type="button"
                className="amgi-btn amgi-btn-danger"
                disabled={colpkgReplacing}
                onClick={handleConfirmColpkg}
              >
                {colpkgReplacing ? '가져오는 중...' : '백업 후 교체'}
              </button>
            </>
          }
        >
          <p className="amgi-prose" style={{ margin: 0 }}>
            <strong>{pendingColpkg?.name || '선택한 파일'}</strong>로 현재 전체 컬렉션을
            교체합니다. 교체하기 전에 현재 컬렉션의 안전 백업이 자동으로 생성됩니다.
          </p>
        </SheetOrDialog>
        <SheetOrDialog
          open={askImport !== null}
          onClose={cancelAsk}
          title="이 파일을 가져올까요?"
          subtitle={askImport?.name}
          footer={
            <>
              <button type="button" className="amgi-btn amgi-btn-secondary" onClick={cancelAsk}>
                취소
              </button>
              <button
                type="button"
                className="amgi-btn amgi-btn-primary"
                onClick={() => {
                  if (!askImport) return;
                  askPathRef.current = undefined;
                  setAskImport(null);
                  if (!colpkgReplacing) setPendingColpkg(null);
                  showImport(askImport.route);
                }}
              >
                가져오기 화면 열기
              </button>
            </>
          }
        >
          <p className="amgi-prose" style={{ margin: 0 }}>
            가져오기 화면이 열리면 현재 화면(학습, 편집, 진행 중인 가져오기)에서 나가며 저장되지 않은 내용이
            사라질 수 있습니다. 취소하고 하던 작업을 마친 뒤 파일을 다시 열 수 있습니다.
          </p>
        </SheetOrDialog>
        <ImportProgressSheet
          state={openedFile}
          onCancel={openedFile?.stage === 'prepare' ? () => {
            openedRef.current++;
            setOpenedFile(null);
            if (openedPathRef.current) void host.importDiscard(openedPathRef.current);
          } : undefined}
        />
      </AppSyncContext.Provider>
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return ctx;
}

export function useAppSync(): AppSyncContextValue {
  const ctx = useContext(AppSyncContext);
  if (!ctx) {
    throw new Error('useAppSync must be used within an AppProvider');
  }
  return ctx;
}
