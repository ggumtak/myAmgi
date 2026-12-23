import { useEffect, useRef, useState } from 'react';
import { rows } from '../anki/noteFields';
import { subscribeWrites } from '../anki/rpc';
import type { SyncStatus } from '../host';

/**
 * Anki stamps the collection (`mod`) on every change and sets the last sync time (`ls`) to
 * the same value when a sync completes, whichever way it went. Any difference is a change
 * AnkiWeb does not have. Not `mod > ls`: `ls` is the server's clock, so a device a few
 * seconds behind would hide what was studied right after a sync.
 */
export async function hasUnsyncedChanges(signal?: AbortSignal): Promise<boolean> {
  const [row] = await rows<[number]>('select mod <> ls from col', [], signal);
  return Boolean(row?.[0]);
}

/** Behind the screen's own reads: this mark must never make Home slower. */
export const UNSYNCED_CHECK_DELAY_MS = 500;

/**
 * Latest-wins reader. A result only counts when nothing asked again meanwhile, so an answer
 * read before a sync (or before one more review) never overwrites the newer one.
 */
export function unsyncedReader(
  read: (signal: AbortSignal) => Promise<boolean>,
  allowed: () => boolean,
  apply: (pending: boolean) => void
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let request: AbortController | undefined;
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
    request?.abort();
    request = undefined;
  };
  return {
    cancel,
    check() {
      cancel();
      timer = setTimeout(() => {
        timer = undefined;
        if (!allowed()) return;
        const current = new AbortController();
        request = current;
        read(current.signal).then(pending => {
          if (request !== current) return;
          request = undefined;
          apply(pending);
        }, () => {
          // Unknown is not "synced" and not "pending": keep what was shown.
          if (request === current) request = undefined;
        });
      }, UNSYNCED_CHECK_DELAY_MS);
    },
  };
}

/** The mark is not on the study screen, and one read per graded card would be waste. */
const showsMark = () => !document.hidden && !(window.location.hash || '').startsWith('#/study/');

export function useUnsynced(status: SyncStatus | null, collectionVersion: number) {
  const [pending, setPending] = useState(false);
  const ready = Boolean(status?.loggedIn) && !status?.running;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const [reader] = useState(() =>
    unsyncedReader(hasUnsyncedChanges, () => readyRef.current && showsMark(), setPending));

  useEffect(() => {
    if (ready) {
      reader.check();
      return;
    }
    // A sync just started (or the account left): what was read before says nothing about
    // what is true when it ends, and the mark must not blink back until that is read.
    reader.cancel();
    setPending(false);
  }, [reader, ready, status?.lastSync, status?.user, collectionVersion]);

  useEffect(() => {
    // No list of what counts as a change: every write goes through the engine calls.
    const check = () => { if (showsMark()) reader.check(); };
    const unsubscribe = subscribeWrites(check);
    window.addEventListener('hashchange', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      unsubscribe();
      window.removeEventListener('hashchange', check);
      document.removeEventListener('visibilitychange', check);
      reader.cancel();
    };
  }, [reader]);

  return ready && pending;
}
