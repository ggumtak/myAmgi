import { host, HostApiError, type OpenFileEvent } from './host';

export type ImportFileOutcome =
  | { kind: 'route'; route: string }
  | { kind: 'colpkgConfirm'; path: string; name: string }
  | { kind: 'none' };

const RETRY_MS = 300;
/** A first sync over a slow connection holds the collection this long and longer. */
const BUSY_LIMIT_MS = 60_000;

/**
 * Asks the host how to import a file it already holds. Nothing is imported yet. The host refuses
 * while cards are read or a sync runs, which is what a just opened app does, so a refusal is
 * tried again for a while.
 */
export async function importOutcome(path: string, name?: string): Promise<ImportFileOutcome> {
  const until = Date.now() + BUSY_LIMIT_MS;
  for (;;) {
    try {
      const res = await host.importFile({ path, name });
      if (res.kind === 'colpkg' && res.needsConfirm) {
        return { kind: 'colpkgConfirm', path: res.path, name: name ?? '' };
      }
      if (res.route) return { kind: 'route', route: res.route };
      if (res.kind === 'apkg') {
        return { kind: 'route', route: `/import-anki-package/${encodeURIComponent(res.path)}` };
      }
      if (res.kind === 'csv') {
        return { kind: 'route', route: `/import-csv/${encodeURIComponent(res.path)}` };
      }
      return { kind: 'none' };
    } catch (err) {
      if (!(err instanceof HostApiError && err.status === 409) || Date.now() >= until) throw err;
      await new Promise(resolve => setTimeout(resolve, RETRY_MS));
    }
  }
}

/** Android sends only `path` and `name` for a file opened with the app. */
export async function openedFileOutcome(ev: OpenFileEvent): Promise<ImportFileOutcome> {
  if (ev.route) return { kind: 'route', route: ev.route };
  if (ev.kind === 'colpkg') return { kind: 'colpkgConfirm', path: ev.path, name: ev.name ?? '' };
  return importOutcome(ev.path, ev.name);
}

/**
 * Screens an opened file may replace right away. Everywhere else something may be unfinished
 * (an editor, a question set, an import that is still running), so the owner is asked first.
 */
export const leavesNothingBehind = (hash: string) =>
  /^(#\/?|#\/(decks|deck\/\d+|browse|stats|extension|jlpt|settings)([/?].*)?)?$/.test(hash)
  && !/^#\/jlpt\/questions/.test(hash);
