// Keep an active form mounted across a refresh of the same collection.
export function duringRefresh<T>(value: T | undefined, pending: boolean | undefined,
  stamp: string | undefined, last?: { stamp: string; value: T }) {
  return value ?? (pending && last?.stamp === stamp ? last?.value : undefined);
}

export type ReadState<T> = { pending: boolean; failed: boolean; value?: T };

// A snapshot owns one read per feature. Share results across routes, including
// failures, until the user retries or the collection or study day changes.
export function optionalRead<T>(read: (signal: AbortSignal) => Promise<T | null>) {
  const listeners = new Set<() => void>();
  let state: ReadState<T> = { pending: true, failed: false };
  let started = false;
  let pending: AbortController | undefined;

  function publish(next: ReadState<T>) {
    state = next;
    listeners.forEach(listener => listener());
  }

  async function load() {
    if (started) return;
    started = true;
    if (state.failed) publish({ pending: true, failed: false });
    const controller = new AbortController();
    pending = controller;
    try {
      const value = await read(controller.signal);
      if (controller.signal.aborted) return;
      publish(value === null ? { pending: false, failed: true } : { pending: false, failed: false, value });
    } catch {
      if (!controller.signal.aborted) publish({ pending: false, failed: true });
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
    cancel() {
      if (!pending) return;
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
