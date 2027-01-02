import { optionalDeadline } from '../jlpt/optionalRead';

export type Priority = 'study' | 'visible' | 'background';
export type ReadJob<T> = {
  // Include the operation, all arguments, collection identity and revision.
  // Use a unique key for unproven identities and mutable queue snapshots.
  key: string;
  priority: Priority;
  generation: number;
  signal: AbortSignal;
  read: (signal: AbortSignal) => Promise<T>;
  optional?: boolean;
};

let sequence = 0;
export function nextGeneration() { return ++sequence; }

type Subscriber = {
  generation: number;
  priority: Priority;
  order: number;
  finish: (ok: boolean, value: unknown) => void;
};
type Entry = {
  key: string;
  read: ReadJob<unknown>['read'];
  subscribers: Set<Subscriber>;
  controller: AbortController;
  running?: Priority;
};
const rank = { study: 0, visible: 1, background: 2 };
const jobs = new Map<string, Entry>();
let background: Entry | undefined;
let scheduled = false;

function dispatch() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    // The oldest subscriber at the highest live priority owns the queue
    // position. A promotion disappears if that subscriber navigates away.
    let first: Subscriber | undefined;
    let next: Entry | undefined;
    for (const entry of jobs.values()) {
      if (entry.running) continue;
      for (const sub of entry.subscribers) {
        if (background && sub.priority === 'background') continue;
        if (!first || rank[sub.priority] < rank[first.priority] ||
            (sub.priority === first.priority && sub.order < first.order)) {
          first = sub;
          next = entry;
        }
      }
    }
    if (!next || !first) return;
    next.running = first.priority;
    if (first.priority === 'background') background = next;
    void run(next);
    // Independent visible reads must not block one another (e.g. selection
    // and tree). Recheck priorities between every pair of submissions.
    dispatch();
  });
}

async function run(entry: Entry) {
  try {
    const result = await entry.read(entry.controller.signal);
    for (const sub of entry.subscribers) sub.finish(true, result);
  } catch (error) {
    for (const sub of entry.subscribers) sub.finish(false, error);
  }
}

export function scheduleRead<T>(job: ReadJob<T>): Promise<T> {
  function subscribe(signal: AbortSignal) {
    return new Promise<T>((resolve, reject) => {
      signal.throwIfAborted();
      const entry: Entry = jobs.get(job.key) ?? {
        key: job.key, read: job.read, subscribers: new Set(), controller: new AbortController(),
      };
      const abort = () => sub.finish(false, signal.reason);
      const sub: Subscriber = {
        generation: job.generation, priority: job.priority, order: ++sequence,
        finish(ok, value) {
          signal.removeEventListener('abort', abort);
          entry.subscribers.delete(sub);
          if (!entry.subscribers.size) {
            jobs.delete(entry.key);
            if (background === entry) background = undefined;
            if (!ok) entry.controller.abort(value);
            dispatch();
          }
          if (ok) resolve(value as T);
          else reject(value);
        },
      };
      signal.addEventListener('abort', abort, { once: true });
      entry.subscribers.add(sub);
      jobs.set(entry.key, entry);
      dispatch();
    });
  }
  return (job.optional ?? job.priority === 'background')
    ? optionalDeadline(subscribe, job.signal) : subscribe(job.signal);
}

export function cancelGeneration(generation: number) {
  for (const entry of jobs.values()) {
    for (const sub of entry.subscribers) {
      if (sub.generation === generation) sub.finish(false, new DOMException('Cancelled', 'AbortError'));
    }
  }
}

// The owner of a shared read can change before the engine has started it.
export function promoteGeneration(generation: number) {
  for (const entry of jobs.values()) {
    if (entry.running) continue;
    for (const sub of entry.subscribers) {
      if (sub.generation === generation) sub.priority = 'study';
    }
  }
  dispatch();
}

export function pendingReads() { return jobs.size; }

// No collection proof yet, or a queue head that may change on every answer.
// Give each operation its own revision rather than sharing a mutable result.
export function singleRead<T>(method: string, priority: Priority, signal: AbortSignal | undefined,
  read: ReadJob<T>['read'], optional = priority === 'background') {
  const generation = nextGeneration();
  return scheduleRead({ key: method + '/' + generation, generation, priority, optional,
    signal: signal ?? new AbortController().signal, read });
}

export function studyRead<T>(method: string, read: ReadJob<T>['read']) {
  return singleRead(method, 'study', undefined, read);
}
