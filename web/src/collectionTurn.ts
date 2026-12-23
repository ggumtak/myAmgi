let last: Promise<unknown> | undefined;

/** Work runs or waits for its turn. */
export const turnPending = () => last !== undefined;

/**
 * Runs work that reads something from the collection and writes it back, and work that replaces
 * the collection (restore, import, sync), one after another. A value read before a restore can
 * then never be written into the restored collection.
 */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = last ? last.then(work) : work();
  const done = run.catch(() => undefined).then(() => {
    if (last === done) last = undefined;
  });
  last = done;
  return run;
}
