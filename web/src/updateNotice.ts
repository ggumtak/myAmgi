import type { UpdateStatusResponse } from './host';
import { isStoring, storingDone } from './pendingOperations';

/** An update the owner has not installed yet, shown as the banner above the screen. */
export interface UpdateNotice {
  /** `apk`: the app itself (download + Android's installer). `ui`: the screens only (reload). */
  kind: 'apk' | 'ui';
  version: string;
  reloadReady?: boolean;
}

/** What an `update.check` answer means for the banner. APK first, as `update.apply` does. */
export function checkSucceeded(res: Pick<UpdateStatusResponse, 'error' | 'inProgress'> | null | undefined) {
  return !!res && !res.inProgress && !res.error;
}

export function noticeFromCheck(res: UpdateStatusResponse | null | undefined): UpdateNotice | null {
  if (!res || res.inProgress || res.supported === false || !res.available) return null;
  if (res.apkAvailable) return { kind: 'apk', version: String(res.version || '') };
  if (res.uiAvailable) return { kind: 'ui', version: String(res.remoteUiVersion || res.version || '') };
  return null;
}

/** A stale check result must not recreate the banner after admission was refused. */
export function uiApplyResult(res: UpdateStatusResponse, safeToReload = true) {
  if (res?.inProgress || (res?.available === false && !res.applied && !res.error)) return 'dismiss';
  if (!res?.applied || !res.reloadRequired) return 'failed';
  return safeToReload ? 'reload' : 'defer';
}

/** Retry only rejected admission. An admitted APK download has a complete status of its own. */
export async function readUpdateStatus(
  read: () => Promise<UpdateStatusResponse>,
  cancelled: () => boolean,
  delayMs = 1000
): Promise<UpdateStatusResponse | null> {
  while (!cancelled()) {
    const status = await read();
    if (cancelled()) return null;
    if (!status?.inProgress || status.supported != null) return status;
    await new Promise(resolve => setTimeout(resolve, delayMs));
  }
  return null;
}

/** A refused check or apply may observe the winner, but must never replay the action. */
export async function resolveUpdateAction(
  result: UpdateStatusResponse,
  read: () => Promise<UpdateStatusResponse>,
  cancelled: () => boolean,
  delayMs = 1000
) {
  if (cancelled()) return null;
  return result.inProgress && result.supported == null
    ? readUpdateStatus(read, cancelled, delayMs)
    : result;
}

export function scheduleSettingsReload(cancelled: () => boolean) {
  const hash = window.location.hash;
  const reload = () => {
    if (!cancelled() && window.location.hash === hash) window.location.reload();
  };
  window.setTimeout(() => {
    if (isStoring()) void storingDone().then(reload);
    else reload();
  }, 1200);
}

export function busyUpdateMessage(res: UpdateStatusResponse): string {
  return res.message || '업데이트 중...';
}

export function noticeKey(notice: UpdateNotice): string {
  return `${notice.kind}:${notice.version}`;
}

/** Leaves out a glance at another app. */
export const AWAY_SETTLE_MS = 5_000;
/** After this long nobody misses the session numbers and Today history that live in this document. */
export const AWAY_LONG_MS = 30 * 60_000;

export interface PageState {
  auto: boolean;
  /** This version was already applied in this session. Doing it again could go on forever. */
  tried: boolean;
  /** A file picker or the camera is what took the page out of sight. */
  picker: boolean;
  /** Milliseconds out of sight. */
  away: number;
  /** In sight again, before the first touch. */
  back: boolean;
  /** Home, a deck or the settings list, scrolled to a place a reload can give back. */
  quiet: boolean;
  sheet: boolean;
  /** A focused or filled field. */
  typing: boolean;
  /** A message whose button still works. */
  undo: boolean;
  /** Practice time is being measured. */
  timer: boolean;
  storing: boolean;
  /** Answers the device could not store yet. */
  unstored: boolean;
  /** Also when it is not known yet. */
  syncing: boolean;
  /** Anything but Home, a deck or Settings was opened in this document. */
  studied: boolean;
}
export type WaitReason = Exclude<keyof PageState, 'auto' | 'back' | 'quiet'> | 'off' | 'screen';

/**
 * Why downloaded screens must not replace this page by themselves now, or null when nobody is
 * using it. `storing` and `syncing` end soon, `studied` ends with a long absence. The rest
 * waits for the next time the page is left.
 */
export function waitReason(page: PageState): WaitReason | null {
  if (!page.auto) return 'off';
  if (page.tried) return 'tried';
  if (page.picker) return 'picker';
  if (page.away < (page.back ? AWAY_LONG_MS : AWAY_SETTLE_MS)) return 'away';
  if (!page.quiet) return 'screen';
  for (const reason of ['sheet', 'typing', 'undo', 'timer', 'unstored', 'storing', 'syncing'] as const) {
    if (page[reason]) return reason;
  }
  return page.studied && page.away < AWAY_LONG_MS ? 'studied' : null;
}

/** Minimum time between two automatic checks, by what triggered the check. */
export const CHECK_MIN_INTERVAL_MS = {
  /** Every launch checks; the short floor only stops a reload from checking twice in a row. */
  launch: 60_000,
  /** Coming back to an app that was left running. */
  resume: 30 * 60_000,
} as const;

export function isCheckDue(
  trigger: keyof typeof CHECK_MIN_INTERVAL_MS,
  lastCheck: unknown,
  now: number
): boolean {
  if (typeof lastCheck !== 'number' || lastCheck <= 0 || lastCheck > now) return true;
  return now - lastCheck >= CHECK_MIN_INTERVAL_MS[trigger];
}
