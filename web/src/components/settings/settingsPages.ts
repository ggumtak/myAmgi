/**
 * Settings is two levels: `#/settings` = the category list, `#/settings/<id>` = one
 * category's page. `#/settings/update` (startup update toast) = the settings home with the
 * update sheet open.
 */

export type SettingsPageId = 'sync' | 'study' | 'keys' | 'display' | 'backup' | 'tools' | 'about';

export const SETTINGS_PAGES: ReadonlyArray<{ id: SettingsPageId; title: string }> = [
  { id: 'sync', title: '동기화' },
  { id: 'study', title: '학습' },
  { id: 'keys', title: '키보드·리모컨' },
  { id: 'display', title: '화면' },
  { id: 'backup', title: '백업' },
  { id: 'tools', title: '도구' },
  { id: 'about', title: '정보' },
];

export const SETTINGS_LIST_HASH = '#/settings';

export function settingsPageHash(id: SettingsPageId): string {
  return `#/settings/${id}`;
}

export interface SettingsLocation {
  /** null = the category list. */
  page: SettingsPageId | null;
  /** `#/settings/update`: open the update sheet on the settings home. */
  openUpdate: boolean;
  /** True when `sub` carries `?from=study`. */
  fromStudy: boolean;
}

/**
 * `sub` = the path after `/settings/` (may be empty, undefined, or include `?from=study`).
 */
export function parseSettingsSubPath(sub: string | null | undefined): SettingsLocation {
  const raw = sub ?? '';
  const qIdx = raw.indexOf('?');
  const pathPart = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
  const queryPart = qIdx >= 0 ? raw.slice(qIdx + 1) : '';
  const fromStudy = queryPart ? new URLSearchParams(queryPart).get('from') === 'study' : false;
  const id = pathPart.replace(/^\/+|\/+$/g, '').split('/')[0] ?? '';
  if (id === 'update') return { page: null, openUpdate: true, fromStudy };
  const known = SETTINGS_PAGES.find((p) => p.id === id);
  return { page: known ? known.id : null, openUpdate: false, fromStudy };
}

/**
 * Checks whether the current settings route was opened directly from Study (`?from=study`).
 * Checks both `subPath` (if raw query params were passed) and `hash` (since `App.tsx` strips
 * query parameters from `route.sub` before passing it down).
 */
export function isSettingsFromStudy(
  subPath?: string | null,
  hash?: string | null
): boolean {
  if (parseSettingsSubPath(subPath).fromStudy) return true;
  const effectiveHash =
    hash !== undefined ? hash ?? '' : typeof window !== 'undefined' ? window.location.hash : '';
  const qIdx = effectiveHash.indexOf('?');
  if (qIdx < 0) return false;
  return new URLSearchParams(effectiveHash.slice(qIdx + 1)).get('from') === 'study';
}

export function settingsPageTitle(page: SettingsPageId | null): string {
  if (!page) return '설정';
  return SETTINGS_PAGES.find((p) => p.id === page)?.title ?? '설정';
}

/**
 * History marker: the entry of a category page opened from the list carries it, so back
 * from that page is a plain history back. A page reached any other way (deep link, update
 * toast, restored tab) goes back by replacing the hash with the list instead, which keeps
 * Android back inside the app.
 */
const FROM_LIST_STATE_KEY = 'amgiSettingsFromList';

export function markEnteredFromList(): void {
  try {
    const prev =
      window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as Record<string, unknown>)
        : {};
    window.history.replaceState({ ...prev, [FROM_LIST_STATE_KEY]: true }, '');
  } catch {
    // replaceState can throw in sandboxed frames; back then falls back to replace.
  }
}

export function enteredFromList(): boolean {
  try {
    const st = window.history.state as Record<string, unknown> | null;
    return Boolean(st && st[FROM_LIST_STATE_KEY] === true);
  } catch {
    return false;
  }
}

/** Back from a category page (top bar arrow and Android back). */
export function backToSettingsList(opts?: { fromStudy?: boolean }): void {
  if ((opts?.fromStudy || enteredFromList()) && window.history.length > 1) {
    window.history.back();
    return;
  }
  window.location.replace(SETTINGS_LIST_HASH);
}
