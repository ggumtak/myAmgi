import type { HostPrefs } from '../host';
import { studyDayKey } from '../components/decks/deckListLogic';
import { HOME_PREF } from '../jlpt/constants';
import { HOME_CACHE } from './snapshot';

// Read by the initial shell, so nothing here may pull in the JLPT plan or its storage.
export const JLPT_SUMMARY = 'jlpt.home.summary.v1';
/** The deck a JLPT session selected last. Only the start button on Home reads it. */
export const JLPT_DECK = 'home.jlptDeck.v1';

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * What the JLPT card stored when it was last read. It decides the order of the two cards before
 * anything is read again. An unknown amount, or one from an earlier day, counts as work.
 */
export function jlptMemory(prefs: HostPrefs, now = new Date()): 'none' | 'work' | 'finished' {
  const stored = prefs[JLPT_SUMMARY];
  if (prefs[HOME_PREF] === false || !record(stored) || typeof stored.id !== 'string' || !record(stored.summary)) return 'none';
  const cache = prefs[HOME_CACHE];
  const hour = record(cache) && record(cache.data) ? Number(cache.data.rolloverHour) : NaN;
  const today = studyDayKey(now, Number.isInteger(hour) && hour >= 0 && hour < 24 ? hour : 4);
  return stored.id.split('/')[1] === today && typeof stored.summary.end === 'string' ? 'finished' : 'work';
}

/** A JLPT session leaves its last deck selected. Choosing that deck directly makes it an ordinary one again. */
export function jlptDeckPatch(latest: HostPrefs, deckId: number, jlpt: boolean): HostPrefs {
  if (jlpt) return latest[JLPT_DECK] === deckId ? {} : { [JLPT_DECK]: deckId };
  return latest[JLPT_DECK] === deckId ? { [JLPT_DECK]: null } : {};
}
