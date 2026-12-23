import { inTurn } from '../collectionTurn';
import { getPreferences, setPreferences, type Preferences } from './tools';

type Group = 'scheduling' | 'reviewing' | 'editing';

// The decoder leaves values such as false and 0 on the prototype. A spread would lose them.
function merged<T extends object>(old: T, patch: Partial<T>): T {
  return Object.assign(Object.create(Object.getPrototypeOf(old)), old, patch);
}

export function withPatch<K extends Group>(prefs: Preferences, group: K, patch: Partial<NonNullable<Preferences[K]>>): Preferences {
  return merged(prefs, { [group]: merged<object>(prefs[group] ?? {}, patch) } as Partial<Preferences>);
}

/**
 * Changes only the given preferences. The engine stores the whole set at once, and a restore,
 * a sync or another tab can have changed the rest since a screen read it, so every write starts
 * from what is stored now. Returns the stored result.
 */
export function patchPreferences<K extends Group>(group: K, patch: Partial<NonNullable<Preferences[K]>>): Promise<Preferences> {
  return inTurn(async () => {
    const next = withPatch(await getPreferences(), group, patch);
    await setPreferences(next);
    return next;
  });
}
