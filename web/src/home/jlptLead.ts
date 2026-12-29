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

/** Due cards today's portion leaves for another day, as the JLPT card stored them. Undefined when it has to be read first. */
export function restingToday(prefs: HostPrefs, day: string | undefined, due: number): number | undefined {
  const cap = prefs['jlpt.reviewCap'] ?? 100;
  if (!cap || (typeof cap === 'number' && due <= cap)) return 0;
  const stored = prefs[JLPT_SUMMARY];
  // Nobody studied JLPT here yet, so there is nothing to wait for.
  if (!stored) return 0;
  if (!day || !record(stored) || typeof stored.id !== 'string' || !record(stored.summary) || stored.id.split('/')[1] !== day) return;
  // Reviews were added, or taken back, since it was stored.
  const more = prefs['jlpt.reviewMore'];
  const [, on, cards] = /\/([\d-]{10})\/(\d+)$/.exec(stored.id) ?? [];
  if ((on === day ? cards : undefined) !== (record(more) && more.day === day ? String(more.cards) : undefined)) return;
  const { portion } = stored.summary;
  return typeof portion === 'number' ? portion : 0;
}

/** A JLPT session leaves its last deck selected. Choosing that deck directly makes it an ordinary one again. */
export function jlptDeckPatch(latest: HostPrefs, deckId: number, jlpt: boolean): HostPrefs {
  if (jlpt) return latest[JLPT_DECK] === deckId ? {} : { [JLPT_DECK]: deckId };
  return latest[JLPT_DECK] === deckId ? { [JLPT_DECK]: null } : {};
}
