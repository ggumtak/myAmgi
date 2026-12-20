import { copy } from '../copy/remaining';

// Transport bound for audited, side-effect-free reads only. Writes, answers,
// history operations, sync, import, export and recovery never pass through here.
// The engine keeps running a timed-out request; this only frees the caller.
// Long enough to outlast a startup auto-sync holding the engine lock on a phone.
export const READ_TIMEOUT_MS = 30_000;

export class ReadTimeoutError extends Error {
  constructor() {
    super(copy['read.timeout']);
    this.name = 'ReadTimeoutError';
  }
}

// Races the read, including its body consumption, against the timeout so a
// reader that ignores the signal still settles. Caller aborts pass through.
export function withReadTimeout<T>(signal: AbortSignal | undefined,
  read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  return withReadDeadline(signal, read, READ_TIMEOUT_MS, ReadTimeoutError);
}

// Reject independently of the transport: a body reader can ignore abort or
// replace the reason with a generic error. Do not allocate errors on success.
export async function withReadDeadline<T>(parent: AbortSignal | undefined,
  read: (signal: AbortSignal) => Promise<T>, ms: number, Timeout: new () => Error): Promise<T> {
  if (parent?.aborted) throw parent.reason;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let forward: (() => void) | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      const controller = new AbortController();
      const stop = (reason: unknown) => {
        reject(reason);
        controller.abort(reason);
      };
      if (parent) {
        forward = () => stop(parent.reason);
        parent.addEventListener('abort', forward, { once: true });
      }
      timer = setTimeout(() => stop(new Timeout()), ms);
      // A failed Promise.all can leave other readers queuing work on the engine.
      try {
        read(controller.signal).then(resolve, stop);
      } catch (error) {
        stop(error);
      }
    });
  } finally {
    clearTimeout(timer);
    if (forward) parent?.removeEventListener('abort', forward);
  }
}
