// Saves the owner is looking at a busy button for. A sync holds the collection for the
// whole exchange, so an automatic one that is stuck gives way to them.
let waiting = 0;
const listeners = new Set<() => void>();

export const hasWaitingSave = () => waiting > 0;

export function subscribeWaitingSaves(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function waitingSave<T>(save: Promise<T>): Promise<T> {
  if (++waiting === 1) listeners.forEach(listener => listener());
  const done = () => {
    if (--waiting === 0) listeners.forEach(listener => listener());
  };
  save.then(done, done);
  return save;
}
