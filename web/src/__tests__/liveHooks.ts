import type * as React from 'react';

// Runs one component as a plain function with state, refs and effects kept between renders,
// for refresh behavior that a server render cannot show. Child components are not rendered.
type Effect = { deps?: readonly unknown[]; stop?: void | (() => void) };
let slots: unknown[] = [];
let at = 0;
let dirty = false;
let queued: (() => void)[] = [];
const changed = (a?: readonly unknown[], b?: readonly unknown[]) =>
  !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));

function slot<T>(make: () => T) {
  const i = at++;
  if (!(i in slots)) slots[i] = make();
  return slots[i] as T;
}

export const liveHooks = {
  useState<T>(initial?: T | (() => T)) {
    const s = slot(() => ({ value: typeof initial === 'function' ? (initial as () => T)() : initial as T }));
    return [s.value, (next: T | ((old: T) => T)) => {
      const value = typeof next === 'function' ? (next as (old: T) => T)(s.value) : next;
      if (Object.is(value, s.value)) return;
      s.value = value;
      dirty = true;
    }] as const;
  },
  useRef: <T>(current: T) => slot(() => ({ current })),
  useMemo<T>(make: () => T, deps?: readonly unknown[]) {
    const s = slot(() => ({}) as { deps?: readonly unknown[]; value: T });
    if (changed(s.deps, deps)) Object.assign(s, { deps, value: make() });
    return s.value;
  },
  useCallback: <T>(callback: T, deps?: readonly unknown[]) => liveHooks.useMemo(() => callback, deps),
  useEffect(effect: React.EffectCallback, deps?: readonly unknown[]) {
    const s = slot<Effect>(() => ({}));
    if (!changed(s.deps, deps)) return;
    s.deps = deps;
    queued.push(() => { s.stop?.(); s.stop = effect(); });
  },
  useSyncExternalStore: <T>(_subscribe: unknown, get: () => T) => get(),
};

/** Renders until nothing changes and returns the last output. */
export function renderLive<T>(component: () => T): T {
  for (let i = 0; i < 20; i++) {
    at = 0;
    dirty = false;
    const output = component();
    for (const run of queued.splice(0)) run();
    if (!dirty) return output;
  }
  throw new Error('Did not settle');
}
export function resetLive() {
  for (const s of slots) (s as Effect | undefined)?.stop?.();
  slots = [];
  queued = [];
}

/** Every element in an output, depth first, without rendering child components. */
export function elements(node: unknown): React.ReactElement<Record<string, any>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as React.ReactElement<Record<string, any>>;
  return [element, ...elements(element.props.children)];
}
export const text = (node: unknown): string => Array.isArray(node) ? node.map(text).join('')
  : node && typeof node === 'object' && 'props' in node ? text((node as { props: { children?: unknown } }).props.children)
    : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
