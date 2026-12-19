export type ReadState<T> = { pending: boolean; failed: boolean; value?: T };

// A snapshot owns one read per feature. Share results across routes, including
// failures, until the user retries or the collection or study day changes.
export function optionalRead<T>(read: () => Promise<T | null>) {
  const listeners = new Set<() => void>();
  let state: ReadState<T> = { pending: true, failed: false };
  let started = false;

  function publish(next: ReadState<T>) {
    state = next;
    listeners.forEach(listener => listener());
  }

  async function load() {
    if (started) return;
    started = true;
    if (state.failed) publish({ pending: true, failed: false });
    try {
      const value = await read();
      publish(value === null ? { pending: false, failed: true } : { pending: false, failed: false, value });
    } catch {
      publish({ pending: false, failed: true });
    }
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    load,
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
