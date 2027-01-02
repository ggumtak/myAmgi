import { withReadDeadline } from '../anki/readDeadline';

// Keep an active form mounted across a refresh of the same collection.
export function duringRefresh<T>(value: T | undefined, pending: boolean | undefined,
  stamp: string | undefined, last?: { stamp: string; value: T }) {
  return value ?? (pending && last?.stamp === stamp ? last?.value : undefined);
}

// UI deadline for optional reads, measured from submission including engine queue time.
// Generous on purpose: a phone under engine contention is several times slower
// than the desktop gate, and a missed deadline turns slow-but-working into a
// retry button. This only exists to bound genuine hangs.
export const OPTIONAL_DEADLINE_MS = 8000;

export class DeadlineError extends Error {
  constructor() {
    super('optional read deadline');
    this.name = 'DeadlineError';
  }
}

// Settles within the deadline even if `work` ignores its signal. The child signal
// aborts on the deadline or when the parent aborts. A late result is dropped.
export function optionalDeadline<T>(work: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal): Promise<T> {
  return withReadDeadline(parent, work, OPTIONAL_DEADLINE_MS, DeadlineError);
}

// `failed` covers every unusable outcome; `reason` tells them apart. A failed
// refresh keeps the previous value of the same read, marked stale.
export type ReadState<T> = {
  pending: boolean; failed: boolean; value?: T; stale?: boolean;
  reason?: 'timeout' | 'error' | 'empty';
};

// A snapshot owns one read per feature. Share results across routes, including
// failures, until the user retries or the collection or study day changes.
export function optionalRead<T>(read: (signal: AbortSignal) => Promise<T | null>, initial?: T | null) {
  const listeners = new Set<() => void>();
  // undefined means unread. A supplied null is a completed, unsuccessful read.
  function settled(value: T | null): ReadState<T> {
    return value === null
      ? { pending: false, failed: true, reason: 'empty' }
      : { pending: false, failed: false, value };
  }
  let state: ReadState<T> = initial === undefined ? { pending: true, failed: false } : settled(initial);
  let started = initial !== undefined;
  let generation = 0;
  let pending: AbortController | undefined;
  let handingOff = false;

  function publish(next: ReadState<T>) {
    if (!next.pending) handingOff = false;
    state = next;
    listeners.forEach(listener => listener());
  }

  async function load() {
    if (started) return;
    started = true;
    const id = ++generation;
    const previous = state.value;
    const controller = new AbortController();
    pending = controller;
    if (!state.pending) publish({ pending: true, failed: false, ...(previous !== undefined && { value: previous, stale: true }) });
    try {
      const value = await optionalDeadline(read, controller.signal);
      if (id !== generation) return;
      publish(settled(value));
    } catch (error) {
      if (id !== generation) return;
      publish({ pending: false, failed: true, reason: error instanceof DeadlineError ? 'timeout' : 'error',
        ...(previous !== undefined && { value: previous, stale: true }) });
    } finally {
      if (pending === controller) pending = undefined;
    }
  }

  function cancel() {
    if (!pending) return;
    handingOff = false;
    generation++;
    pending.abort();
    pending = undefined;
    started = false;
  }

  return {
    get: () => state,
    // Bridge the gap between Home's last subscriber and Today's first.
    // With no taker the existing read deadline still releases the hold.
    handOff() {
      if (!state.pending && !state.failed) return;
      handingOff = true;
      if (state.failed) started = false;
      void load();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      handingOff = false;
      return () => {
        listeners.delete(listener);
        if (!listeners.size && !handingOff && state.pending) cancel();
      };
    },
    load,
    cancel,
    refresh() {
      if (state.pending) return;
      started = false;
      return load();
    },
    retry() {
      if (!state.failed) return;
      started = false;
      return load();
    },
  };
}

// Invalidate visible data once per expiry. If the engine returns the same
// expired snapshot again, do not keep submitting another read.
export function snapshotExpiry() {
  let expired: number | undefined;
  return (at: number, invalidate: () => void, minimumDelay = 0) => {
    if (!Number.isFinite(at) || (at === expired && at <= Date.now())) return;
    const timer = setTimeout(() => {
      expired = at;
      invalidate();
    }, Math.max(minimumDelay, at - Date.now()));
    return () => clearTimeout(timer);
  };
}

// Returning to the app fires focus and visibilitychange together. Both go through one handler
// that runs a single refresh on the next task, and none while the last successful load is
// younger than `gap`. Collection, plan and day changes reload through their own keys.
export const RETURN_REFRESH_GAP_MS = 30_000;
// A null timestamp marks a live request, undefined a missing or failed one.
export function returnRefresh(run: () => void, loadedAt: () => number | null | undefined,
  hidden = () => typeof document !== 'undefined' && document.hidden, gap = RETURN_REFRESH_GAP_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const needed = () => {
    if (hidden()) return false;
    const at = loadedAt();
    if (at == null) return at === undefined;
    const age = Date.now() - at;
    return age < 0 || age >= gap;
  };
  const handler = () => {
    if (timer !== undefined || !needed()) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (needed()) run();
    }, 0);
  };
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  return { handler, cancel };
}
