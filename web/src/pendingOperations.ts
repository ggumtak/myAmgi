import { turnPending } from './collectionTurn';

// Observe, never cancel or replay. Unclassified requests may be writes.
let pending = 0;
const listeners = new Set<() => void>();

export function hasPendingOperations() { return pending !== 0; }

export function subscribeOperations(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Something is being stored or waits to be. A reload would drop what waits. */
export const isStoring = () => turnPending() || hasPendingOperations();

export async function storingDone() {
  while (isStoring()) await new Promise(resolve => setTimeout(resolve, 100));
}

export function observeOperation<T>(operation: Promise<T>): Promise<T> {
  if (++pending === 1) listeners.forEach(listener => listener());
  const finish = () => {
    if (--pending === 0) listeners.forEach(listener => listener());
  };
  operation.then(finish, finish);
  return operation;
}
