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
