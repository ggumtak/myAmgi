import { graphs } from '../../anki';
import { getHomeStreak, setHomeStreak } from '../../ui/homeStreak';
import { studyDayKey, computeHomeStreakMetrics } from '../decks/deckListLogic';
import { STREAK_FETCH_DAYS, STREAK_WINDOW_DAYS } from '../stats/statsLogic';

let reading: Promise<unknown> | null = null;

/** Also handles a direct link to the reviewer and day changes during a session. */
export async function reloadDailyReviews() {
  const original = getHomeStreak();
  const request = graphs('', STREAK_FETCH_DAYS).catch(() => null);
  reading = request;
  const g = await request;
  if (reading !== request) return;
  reading = null;
  if (getHomeStreak() !== original) return;
  setHomeStreak(g ? computeHomeStreakMetrics(g.reviews?.count, g.rolloverHour, g.today?.answerCount ?? 0) : null);
}

/** One accepted rating adds one review. Sync, undo/redo and end-of-queue read Anki again. */
export function addDailyReview() {
  const s = getHomeStreak();
  // An undo may still be reading its new count. Never increment the pre-undo value.
  if (reading || !s || s.dayKey !== studyDayKey(new Date(), s.rolloverHour)) {
    void reloadDailyReviews();
    return;
  }
  const todayCount = s.todayCount + 1;
  const days = s.days + (s.studiedToday ? 0 : 1);
  setHomeStreak({
    ...s,
    todayCount, studiedToday: true,
    days: Math.min(STREAK_WINDOW_DAYS, days),
    capped: s.capped || days > STREAK_WINDOW_DAYS,
    bestDays: Math.min(STREAK_WINDOW_DAYS, Math.max(s.bestDays, days)),
    bestCapped: s.bestCapped || days > STREAK_WINDOW_DAYS,
    weekDays: s.weekDays.map(d => d.isToday ? { ...d, count: todayCount } : d),
  });
}
