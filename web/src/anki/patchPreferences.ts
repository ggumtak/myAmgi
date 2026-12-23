import { inTurn, turnPending } from '../collectionTurn';
import { getPreferences, setPreferences, type Preferences } from './tools';

type Group = 'scheduling' | 'reviewing' | 'editing';

export function withPatch<K extends Group>(prefs: Preferences, group: K, patch: Partial<NonNullable<Preferences[K]>>): Preferences {
  return { ...prefs, [group]: { ...(prefs[group] ?? {}), ...patch } };
}

interface Waiting { id: string; group: Group; patch: Record<string, unknown>; before: Record<string, unknown> }

const WAITING = 'amgi.waitingPreferences';

function waitingList(): Waiting[] {
  try {
    const list = JSON.parse(localStorage.getItem(WAITING) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function keepWaiting(list: Waiting[]) {
  try {
    if (list.length) localStorage.setItem(WAITING, JSON.stringify(list));
    else localStorage.removeItem(WAITING);
  } catch {
    // Without storage the change is only lost if the app is closed before its turn.
  }
}

/**
 * Stores changes that were still waiting, for example behind a sync, when the app was closed.
 * One whose setting is no longer as it was shown then is dropped. Returns whether any was stored.
 */
export async function storeLeftPreferences(): Promise<boolean> {
  const left = waitingList();
  if (!left.length) return false;
  let stored = false;
  await inTurn(async () => {
    for (const { group, patch, before } of left) {
      const prefs = await getPreferences();
      const now = (prefs[group] ?? {}) as Record<string, unknown>;
      const keys = Object.keys(patch).filter(key => (now[key] ?? null) === (before[key] ?? null));
      if (!keys.length) continue;
      await setPreferences(withPatch(prefs, group, Object.fromEntries(keys.map(key => [key, patch[key]]))));
      stored = true;
    }
  });
  const done = new Set(left.map(w => w.id));
  keepWaiting(waitingList().filter(w => !done.has(w.id)));
  return stored;
}

/**
 * Changes only the given preferences. The engine stores the whole set at once, and a restore,
 * a sync or another tab can have changed the rest since a screen read it, so every write starts
 * from what is stored now. Returns the stored result.
 * `shown` is the group as the screen shows it. With it, a change that has to wait survives
 * the app being closed.
 */
export function patchPreferences<K extends Group>(group: K, patch: Partial<NonNullable<Preferences[K]>>, shown?: Preferences[K]): Promise<Preferences> {
  const id = shown && turnPending() ? crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}` : '';
  if (id) {
    const old = shown as Record<string, unknown>;
    keepWaiting([...waitingList(), { id, group, patch, before: Object.fromEntries(Object.keys(patch).map(key => [key, old[key]])) }]);
  }
  return inTurn(async () => {
    try {
      const next = withPatch(await getPreferences(), group, patch);
      await setPreferences(next);
      return next;
    } finally {
      if (id) keepWaiting(waitingList().filter(w => w.id !== id));
    }
  });
}
