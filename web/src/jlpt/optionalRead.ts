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
export function optionalDeadline<T>(work: (signal: AbortSignal) => Promise<T>, parent: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const forward = () => controller.abort(parent.reason);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<never>((_, reject) => {
    const fail = () => reject(controller.signal.reason);
    if (parent.aborted) {
      forward();
      fail();
      return;
    }
    parent.addEventListener('abort', forward, { once: true });
    controller.signal.addEventListener('abort', fail, { once: true });
    timer = setTimeout(() => controller.abort(new DeadlineError()), OPTIONAL_DEADLINE_MS);
  });
  const run = controller.signal.aborted ? stopped : Promise.race([work(controller.signal), stopped]);
  return run.finally(() => {
    clearTimeout(timer);
    parent.removeEventListener('abort', forward);
  });
}

// `failed` covers every unusable outcome; `reason` tells them apart. A failed
// refresh keeps the previous value of the same read, marked stale.
export type ReadState<T> = {
  pending: boolean; failed: boolean; value?: T; stale?: boolean;
  reason?: 'timeout' | 'error' | 'empty';
};

// A snapshot owns one read per feature. Share results across routes, including
// failures, until the user retries or the collection or study day changes.
export function optionalRead<T>(read: (signal: AbortSignal) => Promise<T | null>) {
  const listeners = new Set<() => void>();
  let state: ReadState<T> = { pending: true, failed: false };
  let started = false;
  let generation = 0;
  let pending: AbortController | undefined;

  function publish(next: ReadState<T>) {
    state = next;
    listeners.forEach(listener => listener());
  }

  async function load() {
    if (started) return;
    started = true;
    const id = ++generation;
    const previous = state.value;
    if (state.failed) publish({ pending: true, failed: false, ...(previous !== undefined && { value: previous, stale: true }) });
    const controller = new AbortController();
    pending = controller;
    try {
      const value = await optionalDeadline(read, controller.signal);
      if (id !== generation) return;
      publish(value === null
        ? { pending: false, failed: true, reason: 'empty' }
        : { pending: false, failed: false, value });
    } catch (error) {
      if (id !== generation) return;
      publish({ pending: false, failed: true, reason: error instanceof DeadlineError ? 'timeout' : 'error',
        ...(previous !== undefined && { value: previous, stale: true }) });
    } finally {
      if (pending === controller) pending = undefined;
    }
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    load,
    // Supersedes the running read. Its state stays as it was until the next load.
    cancel() {
      if (!pending) return;
      generation++;
      pending.abort();
      pending = undefined;
      started = false;
    },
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

// Returning to the app fires focus and visibilitychange together. Both go through one handler
// that runs a single refresh on the next task, and none while the last successful load is
// younger than `gap`. Collection, plan and day changes reload through their own keys.
export const RETURN_REFRESH_GAP_MS = 30_000;
export function returnRefresh(run: () => void, loadedAt: () => number | undefined,
  hidden = () => typeof document !== 'undefined' && document.hidden, gap = RETURN_REFRESH_GAP_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const handler = () => {
    if (hidden() || timer !== undefined) return;
    const at = loadedAt();
    if (at !== undefined && Date.now() - at < gap) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (!hidden()) run();
    }, 0);
  };
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  return { handler, cancel };
}
