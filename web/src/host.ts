import { timings } from './phoneTimings';
import { inTurn } from './collectionTurn';
import { requireCurrentSession, retireSession } from './transferSession';
import { observeOperation } from './pendingOperations';
import { withReadTimeout } from './anki/readDeadline';

export class HostApiError extends Error {
  readonly status: number;
  readonly fn: string;
  readonly detail?: string;

  constructor(fn: string, status: number, message: string, detail?: string) {
    super(message || `호스트 요청에 실패했습니다 (${fn}: HTTP ${status}).`);
    this.name = 'HostApiError';
    this.fn = fn;
    this.status = status;
    this.detail = detail;
  }
}

export interface HostInfo {
  appVersion: string;
  build: number;
  flavor: string;
  platform: 'android' | 'desktop' | string;
  device: string;
  uiVersion: string | null;
  backendVersion: string;
  studyReminders?: boolean;
  offlineTransfer?: boolean;
  profileProtocol?: number;
  /** The engine can put reviews first in Today, whatever the deck preset says. */
  todayReviewsFirstV1?: boolean;
  /** The host also installs a new app by itself on this version of Android. */
  autoInstall?: boolean;
  /** Page with the source and licences of a modified engine. Absent for the public build. */
  engineSource?: string | null;
}

export interface ReminderStatus {
  enabled: boolean;
  minuteOfDay: number;
  allowed: boolean;
}

export type HostPrefs = Record<string, unknown>;

export interface CollectionStatus {
  open: boolean;
  path: string | null;
  size: number;
  mediaDir: string | null;
  lastError: string | null;
}

export interface SyncStatus {
  loggedIn: boolean;
  user: string | null;
  endpoint: string | null;
  running: boolean;
  phase: 'idle' | 'collection' | 'backup' | 'download' | 'upload' | 'media' | string;
  needsFullSync: boolean;
  lastSync: number | null;
  lastError: string | null;
  mediaRunning?: boolean;
  mediaChecked?: string | null;
  mediaAdded?: string | null;
  mediaRemoved?: string | null;
  mediaLastSync?: number | null;
  mediaError?: string | null;
  mediaSkipped?: boolean;
}

export interface SyncRunResult {
  ok: boolean;
  needsFullSync: boolean;
  serverMessage?: string;
  lastSync?: number;
  mediaSyncStarted?: boolean;
  mediaSyncSkipped?: boolean;
}

export interface BackupEntry {
  name: string;
  size: number;
  time: number;
  /** Made by the app itself, once a day. */
  auto?: boolean;
}

export interface BackupListResponse {
  keep: number;
  backups: BackupEntry[];
  /** How many automatic backups are kept. Missing on APK 97 and older, which make none. */
  autoKeep?: number;
  autoFailedAt?: number | null;
}

export interface BackupRestoreResponse {
  ok: boolean;
  safetyBackup: string;
}

export interface TransferPreview {
  id: string;
  format: 'myAmgi';
  version: 1;
  created: number;
  flavor: string;
  decks: number;
  cards: number;
  notes: number;
  media: number;
  fsrs: boolean;
  settings: number;
}

export interface UploadResult {
  path: string;
  name: string;
  size: number;
}

export interface ImportFileResult {
  kind: 'apkg' | 'colpkg' | 'csv';
  path: string;
  route: string | null;
  needsConfirm?: boolean;
  imported?: boolean;
  safetyBackup?: string;
  detectedEncoding?: string;
}

export interface ExportResult {
  path: string;
  name: string;
  size: number;
  notes?: number;
}

export interface LogSnapshot {
  lines: string[];
  errors: string[];
  text: string;
}

/** Shape of `update.status` / `update.check` / `update.apply` (see AndroidHost.buildUpdatePayload). */
export interface UpdateStatusResponse {
  inProgress?: boolean;
  supported?: boolean;
  checking?: boolean;
  available?: boolean;
  /** Which update `update.apply` would install: APK first, then the UI bundle. */
  kind?: 'apk' | 'ui' | 'none' | string;
  version?: string;
  currentVersion?: string;
  uiVersion?: string | null;
  remoteUiVersion?: string | null;
  apkAvailable?: boolean;
  uiAvailable?: boolean;
  sizeBytes?: number;
  isDeltaPatch?: boolean;
  /** `update.apply`: an install/download was started. */
  started?: boolean;
  /** `update.apply`: the UI bundle was written to the OTA directory. */
  applied?: boolean;
  /** `update.apply`: the page must reload to use the applied UI bundle. */
  reloadRequired?: boolean;
  needsPermission?: boolean;
  message?: string;
  error?: string | null;
  notes?: string;
  [key: string]: unknown;
}

declare global {
  interface Window {
    /** Android WebView bridge (absent on desktop/browser). All members optional. */
    AndroidShell?: {
      openFocusSettings?: () => void;
      setSystemBars?: (bg: string, light: boolean) => void;
      setStudyState?: (inStudy: boolean, volumeKeyStudy: boolean, isInputFocused: boolean) => void;
      setKeepScreenOn?: (enabled: boolean) => void;
      /** Signals that the UI shell mounted (native watchdog). */
      uiReady?: () => void;
      [key: string]: unknown;
    };
  }
}

/** Calls `AndroidShell.uiReady()` at most once per page load. */
let uiReadySignalled = false;
export function signalUiReady(): void {
  if (uiReadySignalled) return;
  uiReadySignalled = true;
  try {
    window.AndroidShell?.uiReady?.();
  } catch {
    // Ignore shell bridge errors
  }
}

export interface ProgressEvent {
  op: string;
  phase: 'start' | 'running' | 'done' | 'error';
  kind?: string;
  text?: string;
  stage?: string;
  added?: string | number;
  removed?: string | number;
  checked?: string | number;
  transferred?: number;
  total?: number;
  current?: number;
  error?: string;
}

export interface AnkiPageEvent {
  method: string;
  close: boolean;
}

export interface OpenFileEvent {
  path: string;
  name?: string;
  kind?: string;
  route?: string | null;
}

export interface HostKeyEvent {
  repeat?: boolean;
  alt?: boolean;
  key?: string;
  action?: string;
  shift?: boolean;
  ctrl?: boolean;
}

export interface HostEventHandlers {
  progress?: (ev: ProgressEvent) => void;
  syncState?: (ev: SyncStatus) => void;
  back?: (ev: unknown) => void;
  openFile?: (ev: OpenFileEvent) => void;
  ankiPage?: (ev: AnkiPageEvent) => void;
  key?: (ev: HostKeyEvent) => void;
  error?: (ev: Event) => void;
}

let hostBaseUrl = '';
let hostHeaders: Record<string, string> = {};

export function configureHostApi(options: {
  baseUrl?: string;
  headers?: Record<string, string>;
}): void {
  if (options.baseUrl !== undefined) {
    hostBaseUrl = options.baseUrl.replace(/\/+$/, '');
  }
  if (options.headers !== undefined) {
    hostHeaders = { ...options.headers };
  }
}

// Observe the entire operation, including time waiting for the host.
// Offline transfers have no sync-state event. Keep the original promise intact.
type TransferObserver = (operation: Promise<unknown>, replaces: boolean) => void;
let transferObserver: TransferObserver | undefined;
export function watchCollectionTransfer(observer: TransferObserver) {
  transferObserver = observer;
  return () => { if (transferObserver === observer) transferObserver = undefined; };
}

// A normal sync can turn into a full download. Keep it in the same queue
// as replacements, transfer snapshots and collection read-modify-writes.
const IN_TURN = new Set([
  'sync.run', 'backup.restore', 'import.file', 'transfer.apply', 'transfer.preview', 'transfer.export',
]);

async function applyTransfer<T>(send: () => Promise<T>): Promise<T> {
  requireCurrentSession();
  try {
    const result = await send();
    if ((result as BackupRestoreResponse | null)?.ok !== true) throw new TypeError();
    retireSession(true);
    return result;
  } catch (error) {
    // A definite rejection still leaves the old collection usable.
    if (!(error instanceof HostApiError)) retireSession(false);
    throw error;
  }
}

function postHost<TReq extends object | undefined, TRes>(
  fn: string, args?: TReq, signal?: AbortSignal
): Promise<TRes> {
  // Observe the whole turn, including time spent waiting, exactly once.
  const send = () => fetchHost<TReq, TRes>(fn, args, signal);
  const operation = IN_TURN.has(fn)
    ? observeOperation(inTurn(fn === 'transfer.apply' ? () => applyTransfer(send) : send))
    : sendHost<TReq, TRes>(fn, args, signal);
  const { mode, replace } = (args ?? {}) as { mode?: string; replace?: boolean };
  if (fn === 'transfer.apply' || fn === 'backup.restore' || (fn === 'import.file' && replace)
      || (fn === 'sync.run' && mode === 'download')) {
    transferObserver?.(operation, true);
  } else if (fn === 'transfer.export' || fn === 'transfer.preview' || fn === 'transfer.cancel') {
    transferObserver?.(operation, false);
  }
  return operation;
}

// Audited host reads that get the transport timeout. Writes, sync, transfer,
// import, export, backup and recovery keep their existing semantics.
const AUDITED_HOST_READS = new Set(['info', 'prefs.get', 'sync.status']);

export function sendHost<TReq extends object | undefined, TRes>(
  fn: string,
  args?: TReq,
  signal?: AbortSignal
): Promise<TRes> {
  return AUDITED_HOST_READS.has(fn)
    ? withReadTimeout(signal, s => fetchHost<TReq, TRes>(fn, args, s))
    : observeOperation(fetchHost<TReq, TRes>(fn, args, signal));
}

async function fetchHost<TReq extends object | undefined, TRes>(
  fn: string,
  args?: TReq,
  signal?: AbortSignal
): Promise<TRes> {
  requireCurrentSession();
  const end = timings.rpc(fn);
  let response: Response | undefined;
  let ok = false;
  try {
    response = await fetch(`${hostBaseUrl}/api/host/${fn}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...hostHeaders,
      },
      body: JSON.stringify(args ?? {}),
      signal,
    });

    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const errObj = (parsed && typeof parsed === 'object' ? parsed : {}) as {
        error?: string;
        detail?: string;
      };
      throw new HostApiError(
        fn,
        response.status,
        errObj.error || text || `호스트 호출에 실패했습니다 (${fn}, HTTP ${response.status}).`,
        errObj.detail
      );
    }

    if (fn.startsWith('update.')) {
      const status = parsed as UpdateStatusResponse | null;
      // Refused admission only returns inProgress. An idle updater reports availability.
      if (!status?.inProgress && status?.supported !== false && !status?.error &&
          typeof status?.available !== 'boolean') throw new TypeError();
    }
    ok = true;
    return parsed as TRes;
  } finally {
    end?.(() => response?.headers.get('Server-Timing'), ok);
  }
}

export function uploadHostFile(file: File | Blob, name: string, signal?: AbortSignal) {
  return observeOperation(upload(file, name, signal));
}

async function upload(
  file: File | Blob,
  name: string,
  signal?: AbortSignal
): Promise<UploadResult> {
  requireCurrentSession();
  const encodedName = encodeURIComponent(name);
  const response = await fetch(`${hostBaseUrl}/api/host/upload?name=${encodedName}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/octet-stream',
      ...hostHeaders,
    },
    body: file,
    signal,
  });

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const errObj = (parsed && typeof parsed === 'object' ? parsed : {}) as {
      error?: string;
      detail?: string;
    };
    throw new HostApiError(
      'upload',
      response.status,
      errObj.error || text || '파일을 올리지 못했습니다.',
      errObj.detail
    );
  }

  return parsed as UploadResult;
}

export function getHostDownloadUrl(path: string, name: string): string {
  const params = new URLSearchParams({ path, name });
  return `${hostBaseUrl}/api/host/download?${params.toString()}`;
}

export function subscribeHostEvents(handlers: HostEventHandlers): () => void {
  if (typeof EventSource === 'undefined') {
    return () => undefined;
  }
  const source = new EventSource(`${hostBaseUrl}/api/host/events`, {
    withCredentials: true,
  });

  const bind = <T>(eventName: string, cb?: (data: T) => void) => {
    if (!cb) return;
    source.addEventListener(eventName, (event) => {
      const msg = event as MessageEvent<string>;
      try {
        cb(JSON.parse(msg.data) as T);
      } catch {
        // Ignore malformed SSE payload
      }
    });
  };

  bind<ProgressEvent>('progress', handlers.progress);
  bind<SyncStatus>('sync-state', handlers.syncState);
  bind<unknown>('back', handlers.back);
  bind<OpenFileEvent>('open-file', handlers.openFile);
  bind<AnkiPageEvent>('anki-page', handlers.ankiPage);
  bind<HostKeyEvent>('key', handlers.key);

  if (handlers.error) {
    source.onerror = handlers.error;
  }

  return () => {
    source.close();
  };
}

export const host = {
  info: (signal?: AbortSignal) => postHost<Record<string, never>, HostInfo>('info', {}, signal),

  reminderStatus: () =>
    postHost<Record<string, never>, ReminderStatus>('reminder.status', {}),

  setReminder: (enabled: boolean, minuteOfDay: number) =>
    postHost<{enabled: boolean; minuteOfDay: number}, ReminderStatus>(
      'reminder.set', { enabled, minuteOfDay }
    ),

  openReminderSettings: () =>
    postHost<Record<string, never>, {ok: boolean}>('reminder.settings', {}),

  prefsGet: (signal?: AbortSignal) =>
    postHost<Record<string, never>, HostPrefs>('prefs.get', {}, signal),

  prefsSet: (changes: Record<string, unknown>, signal?: AbortSignal) =>
    postHost<Record<string, unknown>, HostPrefs>('prefs.set', changes, signal),

  collectionStatus: (signal?: AbortSignal) =>
    postHost<Record<string, never>, CollectionStatus>('collection.status', {}, signal),

  syncStatus: (signal?: AbortSignal) =>
    postHost<Record<string, never>, SyncStatus>('sync.status', {}, signal),

  syncLogin: (
    args: { user: string; password: string; endpoint?: string },
    signal?: AbortSignal
  ) => postHost<typeof args, SyncStatus>('sync.login', args, signal),

  syncLogout: (signal?: AbortSignal) =>
    postHost<Record<string, never>, SyncStatus>('sync.logout', {}, signal),

  syncRun: (
    mode: 'normal' | 'upload' | 'download' = 'normal',
    signal?: AbortSignal,
    opts?: { forceMedia?: boolean }
  ) => {
    const end = timings.sync();
    const run = postHost<{ mode: string; forceMedia?: boolean }, SyncRunResult>(
      'sync.run',
      opts?.forceMedia !== undefined ? { mode, forceMedia: opts.forceMedia } : { mode },
      signal
    );
    void run.then(result => end?.(result?.ok, result?.mediaSyncStarted), () => end?.(false));
    return run;
  },

  syncAbort: (signal?: AbortSignal) =>
    postHost<Record<string, never>, SyncStatus>('sync.abort', {}, signal),

  syncMediaRun: (signal?: AbortSignal) =>
    postHost<Record<string, never>, SyncStatus>('sync.mediaRun', {}, signal),

  syncMediaAbort: (signal?: AbortSignal) =>
    postHost<Record<string, never>, SyncStatus>('sync.mediaAbort', {}, signal),

  backupCreate: (signal?: AbortSignal) =>
    postHost<Record<string, never>, BackupEntry>('backup.create', {}, signal),

  backupList: (signal?: AbortSignal) =>
    postHost<Record<string, never>, BackupListResponse>('backup.list', {}, signal),

  backupRestore: (name: string, signal?: AbortSignal) =>
    postHost<{ name: string }, BackupRestoreResponse>('backup.restore', { name }, signal),

  transferExport: () => postHost<Record<string, never>, ExportResult>('transfer.export'),

  transferList: () => postHost<Record<string, never>, { backups: BackupEntry[] }>('transfer.list'),

  transferPreview: (source: { path: string } | { backup: string }) =>
    postHost<typeof source, TransferPreview>('transfer.preview', source),

  transferCancel: (id: string) =>
    postHost<{ id: string }, { ok: boolean }>('transfer.cancel', { id }),

  transferApply: (args: { id: string; replace: true }) =>
    postHost<typeof args, BackupRestoreResponse>('transfer.apply', args),

  importFile: (
    args: { path: string; name?: string; replace?: boolean },
    signal?: AbortSignal
  ) => postHost<typeof args, ImportFileResult>('import.file', args, signal),

  /** Deletes the app's copy of a file that will not be imported. Apps before 100 clean up by themselves later. */
  importDiscard: (path: string) =>
    postHost<{ path: string }, { ok: boolean }>('import.discard', { path }).then(() => undefined, () => undefined),

  exportPackage: (
    args: {
      deckId?: number;
      withScheduling?: boolean;
      withMedia?: boolean;
      legacy?: boolean;
    } = {},
    signal?: AbortSignal
  ) => postHost<typeof args, ExportResult>('export.package', args, signal),

  exportCollection: (
    args: { withMedia?: boolean; legacy?: boolean } = {},
    signal?: AbortSignal
  ) => postHost<typeof args, ExportResult>('export.collection', args, signal),

  logGet: (signal?: AbortSignal) =>
    postHost<Record<string, never>, LogSnapshot>('log.get', {}, signal),

  platformShare: (args: { path: string; name?: string }, signal?: AbortSignal) =>
    postHost<typeof args, { ok: boolean }>('platform.share', args, signal),

  platformOpenExternal: (url: string, signal?: AbortSignal) =>
    postHost<{ url: string }, { ok: boolean }>('platform.openExternal', { url }, signal),

  platformTts: (
    args: { text: string; lang?: string; rate?: number },
    signal?: AbortSignal
  ) => postHost<typeof args, { ok: boolean }>('platform.tts', args, signal),

  platformTtsStop: (signal?: AbortSignal) =>
    postHost<Record<string, never>, { ok: boolean }>('platform.ttsStop', {}, signal),

  platformClipboardWrite: (text: string, signal?: AbortSignal) =>
    postHost<{ text: string }, { ok: boolean }>('platform.clipboardWrite', { text }, signal),

  platformExit: (signal?: AbortSignal) =>
    postHost<Record<string, never>, { ok: boolean }>('platform.exit', {}, signal),

  hanjaLookup: (
    args: { text: string; sentence?: string },
    signal?: AbortSignal
  ) => postHost<typeof args, { ok: boolean }>('hanja.lookup', args, signal),

  updateStatus: (signal?: AbortSignal) =>
    postHost<Record<string, never>, UpdateStatusResponse>('update.status', {}, signal),

  updateCheck: (signal?: AbortSignal) =>
    postHost<Record<string, never>, UpdateStatusResponse>('update.check', {}, signal),

  updateApply: (signal?: AbortSignal) =>
    postHost<Record<string, never>, UpdateStatusResponse>('update.apply', {}, signal),

  upload: uploadHostFile,
  downloadUrl: getHostDownloadUrl,
  subscribeEvents: subscribeHostEvents,
};

export default host;
