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
