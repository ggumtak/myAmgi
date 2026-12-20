import { deckTree, getCurrentDeck } from '../../anki/decks';
import { toNumber } from '../../anki/rpc';
import { graphs } from '../../anki/stats';
import { optionalDeadline } from '../../jlpt/optionalRead';
import { getHomeStreak, type HomeStreak } from '../../ui/homeStreak';
import { STREAK_FETCH_DAYS } from '../stats/statsLogic';
import { computeAverageMsPerCard, computeHomeStreakMetrics, studyDayKey } from './deckListLogic';

// The selection is a hint for Resume. Neither the list nor its stats need
// to wait for it. The same signal owns both reads across reloads and unmounts.
export async function readHomeTree(signal: AbortSignal, select: (id: number | null) => void,
  previous: number | null = null) {
  const tree = deckTree(undefined, signal);
  const current = optionalDeadline(getCurrentDeck, signal).then(deck => {
    const id = toNumber(deck.id);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }).catch(() => previous);
  // Apply a fast hint alongside its own tree, never to a failed refresh.
  const result = await tree;
  void current.then(id => {
    if (!signal.aborted) select(id);
  });
  return result;
}

export function todayStreak(value: HomeStreak | null) {
  return value && value.dayKey === studyDayKey(new Date(), value.rolloverHour) ? value : null;
}

export type HomeLoad = { started: number; finished?: number };

// Focus, visibility and Anki rollover can all fire on wake. Keep an in-flight
// read unless it started on the wrong study day. Explicit reloads bypass this.
export function shouldRefreshHome(last: HomeLoad | undefined, hour?: number, now = Date.now()) {
  if (!last) return true;
  if (hour !== undefined && studyDayKey(new Date(last.started), hour) !== studyDayKey(new Date(now), hour)) return true;
  return last.finished !== undefined && (now < last.finished || now - last.finished >= 1000);
}

// Give the tree a chance to paint first. On remount the reviewer's snapshot
// may already include answers that this instance of the list has never seen.
export async function readHomeStats(signal: AbortSignal, previousAverage: number | null) {
  if (signal.aborted) return;
  await new Promise<void>(resolve => {
    const timer = setTimeout(done, 0);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
  if (signal.aborted) return;
  const g = await optionalDeadline(s => graphs('', STREAK_FETCH_DAYS, s), signal).catch(() => null);
  if (signal.aborted) return;
  if (!g) {
    const streak = todayStreak(getHomeStreak());
    return { failed: true, streak, average: streak ? previousAverage : null };
  }
  const streak = computeHomeStreakMetrics(g.reviews?.count, g.rolloverHour ?? 0, g.today?.answerCount ?? 0);
  return { failed: false, streak, average: computeAverageMsPerCard(g) };
}
