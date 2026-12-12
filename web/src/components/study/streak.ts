import { studyDayKey } from '../decks/deckListLogic';
import type { HomeStreak } from '../../ui';

export const STREAK_BADGES = [1, 3, 7, 14, 30, 100, 180, 365];

export function streakNudge(streak: HomeStreak, hasDue: boolean) {
  if (!streak.studiedToday) {
    if (!hasDue) return '최근 7일 학습 기록';
    if (!streak.days) return '한 장으로 연속 학습 시작';
    return streak.capped ? '한 장으로 기록 이어가기' : '오늘 한 장이면 ' + (streak.days + 1) + '일 연속!';
  }
  const next = STREAK_BADGES.find(day => day > streak.days);
  return next ? next + '일 연속까지 ' + (next - streak.days) + '일' : '365일 연속 달성!';
}

/** Called only after Anki has accepted a rating, including Again. */
export function firstReviewMessage(streak: HomeStreak | null, answered: number, now = new Date()) {
  if (!streak || answered > 0 || streak.studiedToday) return null;
  if (streak.dayKey !== studyDayKey(now, streak.rolloverHour)) return null;
  if (streak.capped) return '연속 기록을 이어갔어요!';
  const days = streak.days + 1;
  return STREAK_BADGES.includes(days) && days > streak.bestDays
    ? days + '일 연속 배지 획득!'
    : days + '일 연속 학습!';
}
