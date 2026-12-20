import type { UpdateStatusResponse } from './host';

/** An update the owner has not installed yet, shown as the banner above the screen. */
export interface UpdateNotice {
  /** `apk`: the app itself (download + Android's installer). `ui`: the screens only (reload). */
  kind: 'apk' | 'ui';
  version: string;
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
  return safeToReload ? 'reload' : 'dismiss';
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
