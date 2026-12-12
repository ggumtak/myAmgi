import { describe, expect, it } from 'vitest';
import { computeHomeStreakMetrics } from '../decks/deckListLogic';
import { firstReviewMessage, streakNudge } from './streak';

const today = new Date(2026, 3, 12, 12);
const fresh = computeHomeStreakMetrics({}, 4, 0, today);
const twoDays = computeHomeStreakMetrics({ '-1': { learn: 4 }, '-2': { mature: 1 } }, 4, 0, today);

describe('streak encouragement', () => {
  it('only suggests starting or continuing when there are cards available', () => {
    expect(streakNudge(fresh, false)).toBe('최근 7일 학습 기록');
    expect(streakNudge(fresh, true)).toContain('시작');
    expect(streakNudge(twoDays, true)).toContain('3일 연속');
  });

  it('awards new milestones on the first answer and avoids awarding an old badge twice', () => {
    expect(firstReviewMessage(fresh, 0, today)).toBe('1일 연속 배지 획득!');
    expect(firstReviewMessage(twoDays, 0, today)).toBe('3일 연속 배지 획득!');
    expect(firstReviewMessage({ ...twoDays, bestDays: 7 }, 0, today)).toBe('3일 연속 학습!');
    expect(firstReviewMessage(twoDays, 1, today)).toBeNull();
    expect(firstReviewMessage({ ...twoDays, studiedToday: true }, 0, today)).toBeNull();
  });

  it('does not use stale or missing data after rollover', () => {
    expect(firstReviewMessage(null, 0, today)).toBeNull();
    expect(firstReviewMessage(twoDays, 0, new Date(2026, 3, 13, 3, 59))).toContain('3일');
    expect(firstReviewMessage(twoDays, 0, new Date(2026, 3, 13, 4))).toBeNull();
  });

  it('shows the next milestone after studying and stops counting at the year boundary', () => {
    const three = computeHomeStreakMetrics({ '-1': { filtered: 1 }, '-2': { relearn: 3 } }, 4, 2, today);
    expect(streakNudge(three, true)).toBe('7일 연속까지 4일');
    expect(streakNudge({ ...three, days: 365 }, true)).toBe('365일 연속 달성!');
  });
});
