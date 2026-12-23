export interface MediaJob {
  /** False once the editor moved on. The result must not be inserted then. */
  readonly current: boolean;
  done(inserted?: boolean): void;
}

/** Pictures and sound on their way into the note. Saving waits for them. */
export function pendingMedia(onChange: (busy: boolean) => void) {
  const open = new Set<MediaJob>();
  let failed = false;
  let waiting: ((ok: boolean) => void)[] = [];
  const settle = (ok: boolean) => {
    onChange(false);
    const told = waiting;
    waiting = [];
    told.forEach(tell => tell(ok));
  };
  return {
    get busy() { return open.size > 0; },
    start(): MediaJob {
      const job: MediaJob = {
        get current() { return open.has(job); },
        done(inserted = true) {
          if (!open.delete(job)) return;
          if (!inserted) failed = true;
          if (!open.size) settle(!failed);
        },
      };
      open.add(job);
      onChange(true);
      return job;
    },
    /** Resolves when nothing is on its way, to false when something could not be put in. */
    async settled(): Promise<boolean> {
      if (!open.size) return true;
      if (!waiting.length) failed = false;
      return new Promise(tell => waiting.push(tell));
    },
    reset() {
      if (!open.size) return;
      open.clear();
      settle(false);
    },
  };
}
