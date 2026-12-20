import type { SyncStatus } from '../host';

/**
 * Automatic sync often starts at a moment the network is not usable yet: the device just
 * woke up, or the app is being sent to the background. Such a failure is retried on this
 * schedule instead of waiting for the owner to press sync.
 */
const AUTO_SYNC_RETRY_DELAYS_MS = [3_000, 8_000, 20_000, 45_000, 90_000];

/** Delay before retry number `attempt` (0-based), or null once the schedule is used up. */
export function autoSyncRetryDelayMs(attempt: number): number | null {
  return AUTO_SYNC_RETRY_DELAYS_MS[attempt] ?? null;
}

// A sync started before the latest save may not carry it. All intervening
// saves share one check for an idle engine. Never repeat a submitted upload.
export function deckOptionsSync(status: () => Pick<SyncStatus, 'loggedIn' | 'running' | 'needsFullSync'> | null,
  inFlight: () => boolean, sync: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }
  function request(attempt = 0) {
    cancel();
    const st = status();
    if (!st?.loggedIn || st.needsFullSync) return;
    if (!st.running && !inFlight()) return sync();
    if (attempt < 10) timer = setTimeout(() => request(attempt + 1), 3000);
  }
  return { request, cancel };
}
