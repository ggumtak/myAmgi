import { useEffect } from 'react';
import { host } from './host';

/** A file waits at `path` for a yes. Once it no longer does, the app's copy is deleted. */
export function useDroppedImport(path: string | undefined) {
  useEffect(() => path ? () => void host.importDiscard(path) : undefined, [path]);
}

const importPath = (hash: string) => {
  const encoded = /^#\/import-(?:anki-package|csv)\/([^/?]+)/.exec(hash)?.[1];
  try {
    return encoded && decodeURIComponent(encoded);
  } catch {
    return undefined;
  }
};

/** Deletes the copy when its import page is left. After an import it is already gone. */
export function useLeftImportPage() {
  useEffect(() => {
    let path = importPath(window.location.hash || '');
    const moved = () => {
      const next = importPath(window.location.hash || '');
      if (path && path !== next) void host.importDiscard(path);
      path = next;
    };
    window.addEventListener('hashchange', moved);
    return () => window.removeEventListener('hashchange', moved);
  }, []);
}
