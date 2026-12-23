import { rows } from './anki/noteFields';
import { host } from './host';

/** Longest a normal sync waits for the game's record check, before and after it. */
export const SYNC_CHECK_MS = 3_000;

/** Resolves when the work has ended, however it ended, or when the time is up. */
export function within(work: Promise<unknown>, ms = SYNC_CHECK_MS) {
  return new Promise<void>(done => {
    const timer = setTimeout(done, ms);
    const end = () => { clearTimeout(timer); done(); };
    work.then(end, end);
  });
}

/**
 * Whether a normal sync may leave without the check. Not on a device without cards, where Anki
 * turns it into a full download, and not before the first settlement, which takes the rating
 * total it finds as its start and would never pay for the reviews the sync brings.
 */
export async function canPass() {
  try {
    const [cards, prefs] = await Promise.all([
      rows<[number]>('select 1 from cards limit 1', []), host.prefsGet()]);
    return cards.length > 0 && 'room.ledger' in prefs;
  } catch { return false; }
}
