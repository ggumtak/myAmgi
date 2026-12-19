// Transport bound for audited, side-effect-free reads only. Writes, answers,
// history operations, sync, import, export and recovery never pass through here.
// The engine keeps running a timed-out request; this only frees the caller.
export const READ_TIMEOUT_MS = 10_000;

export class ReadTimeoutError extends Error {
  constructor() {
    super('read timed out');
    this.name = 'ReadTimeoutError';
  }
}

// Races the read, including its body consumption, against the timeout so a
// reader that ignores the signal still settles. Caller aborts pass through.
export async function withReadTimeout<T>(signal: AbortSignal | undefined,
  read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timeout = new ReadTimeoutError();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const forward = () => controller.abort(signal?.reason);
  if (signal?.aborted) forward();
  else signal?.addEventListener('abort', forward, { once: true });
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort(timeout);
      reject(timeout);
    }, READ_TIMEOUT_MS);
  });
  try {
    return await Promise.race([read(controller.signal), expired]);
  } catch (error) {
    throw controller.signal.reason === timeout ? timeout : error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forward);
  }
}
