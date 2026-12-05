import { describe, expect, it } from 'vitest';
import {
  buildFutureDueBuckets,
  buildReviewHistoryBuckets,
  calcTrueRetentionMetric,
  computeCardDistribution,
  computeWeeklyDelta,
  computeYearStreak,
  joinDeckSearchQuery,
  parseStatsDeckParam,
  pickBestFocusHour,
  type CardCounts,
  type ReviewsEntry,
} from './statsLogic';

describe('parseStatsDeckParam', () => {
  it('parses numeric deckId and deckName query parameters from #/stats hash', () => {
    expect(parseStatsDeckParam('#/stats?deck=42')).toEqual({ deckId: 42 });
    expect(parseStatsDeckParam('#/stats/?deck=%EC%98%81%EC%96%B4')).toEqual({ deckName: '영어' });
    expect(parseStatsDeckParam('#/stats')).toBeNull();
    expect(parseStatsDeckParam('#/stats?deck=')).toBeNull();
    expect(parseStatsDeckParam('#/browse?deck=42')).toBeNull();
  });
});

describe('computeCardDistribution', () => {
  const sampleCounts: CardCounts = {
    excludingInactive: {
      newCards: 10,
      learn: 2,
      relearn: 3,
      young: 20,
      mature: 45,
      suspended: 15,
      buried: 5,
    },
    includingInactive: {
      newCards: 15,
      learn: 2,
      relearn: 3,
      young: 25,
      mature: 55,
      suspended: 0,
      buried: 0,
    },
  };

  it('uses active totals when includeInactive is false and keeps suspended/buried separate', () => {
    const dist = computeCardDistribution(sampleCounts, false);
    expect(dist.newCards).toBe(10);
    expect(dist.learning).toBe(5);
    expect(dist.young).toBe(20);
    expect(dist.mature).toBe(45);
    expect(dist.suspended).toBe(15);
    expect(dist.buried).toBe(5);
    expect(dist.shownTotal).toBe(80);
    expect(dist.totalCards).toBe(80);
    expect(dist.grandTotal).toBe(100);
    expect(dist.pct(45)).toBe(56);
  });

  it('never double-counts suspended/buried when includeInactive is true', () => {
    const dist = computeCardDistribution(sampleCounts, true);
    expect(dist.newCards).toBe(15);
    expect(dist.learning).toBe(5);
    expect(dist.young).toBe(25);
    expect(dist.mature).toBe(55);
    // Suspended & buried counts are still reported accurately from excludingInactive
    expect(dist.suspended).toBe(15);
    expect(dist.buried).toBe(5);
    expect(dist.shownTotal).toBe(100);
    expect(dist.totalCards).toBe(100);
    expect(dist.grandTotal).toBe(100);
    expect(dist.pct(55)).toBe(55);
  });
});

describe('computeYearStreak', () => {
  it('distinguishes 364, exact 365, and 365+ without off-by-one when today === 0', () => {
    const map364 = new Map<number, number>();
    for (let off = -364; off <= -1; off += 1) map364.set(off, 5);
    const r364 = computeYearStreak(map364, 365, -365);
    expect(r364.currentStreak).toBe(364);
    expect(r364.currentCapped).toBe(false);

    const map365Capped = new Map(map364);
    map365Capped.set(-365, 5);
    const r365Cap = computeYearStreak(map365Capped, 365, -365);
    expect(r365Cap.currentStreak).toBe(365);
    expect(r365Cap.currentCapped).toBe(true);
    expect(r365Cap.longestStreak).toBe(365);
    expect(r365Cap.longestCapped).toBe(true);
  });

  it('distinguishes exact 365 vs 365+ when studied today', () => {
    const mapExact = new Map<number, number>();
    for (let off = -364; off <= 0; off += 1) mapExact.set(off, 3);
    const rExact = computeYearStreak(mapExact, 365, -365);
    expect(rExact.currentStreak).toBe(365);
    expect(rExact.currentCapped).toBe(false);

    const mapOver = new Map(mapExact);
    mapOver.set(-365, 3);
    const rOver = computeYearStreak(mapOver, 365, -365);
    expect(rOver.currentStreak).toBe(365);
    expect(rOver.currentCapped).toBe(true);
  });
});

describe('computeWeeklyDelta', () => {
  it('compares offsets -6..0 against -13..-7', () => {
    const map: Record<string, ReviewsEntry> = {
      '0': { young: 20 },
      '-2': { mature: 30 },
      '-7': { young: 25 },
      '-10': { mature: 15 },
    };
    expect(computeWeeklyDelta(map)).toEqual({
      thisWeek: 50,
      prevWeek: 40,
      diff: 10,
      pctDelta: 25,
    });
    expect(computeWeeklyDelta({ '0': { young: 10 } }).pctDelta).toBeNull();
  });
});

describe('buildFutureDueBuckets & buildReviewHistoryBuckets', () => {
  const today = new Date(2026, 3, 15);

  it('produces exact off-by-one-free axis ticks for 7d and 30d', () => {
    const due30 = buildFutureDueBuckets({ '0': 12, '29': 8 }, today, 30);
    expect(due30.buckets).toHaveLength(30);
    expect(due30.ticks[due30.ticks.length - 1]).toEqual({ idx: 29, label: '+29일' });
    expect(due30.totalCount).toBe(20);

    const due7 = buildFutureDueBuckets({ '0': 4, '6': 6 }, today, 7);
    expect(due7.buckets).toHaveLength(7);
    expect(due7.ticks[due7.ticks.length - 1]).toEqual({ idx: 6, label: '+6일' });

    const rev30 = buildReviewHistoryBuckets({ '-29': { young: 5 }, '0': { mature: 15 } }, today, 30);
    expect(rev30.buckets).toHaveLength(30);
    expect(rev30.ticks[0]).toEqual({ idx: 0, label: '29일 전' });
    expect(rev30.ticks[rev30.ticks.length - 1]).toEqual({ idx: 29, label: '오늘' });
    expect(rev30.totalReviews).toBe(20);
    expect(rev30.activeDays).toBe(2);

    const rev7 = buildReviewHistoryBuckets({ '-6': { learn: 3 }, '0': { mature: 7 } }, today, 7);
    expect(rev7.ticks[0]).toEqual({ idx: 0, label: '6일 전' });
    expect(rev7.ticks[rev7.ticks.length - 1]).toEqual({ idx: 6, label: '오늘' });
  });

  it('aggregates 90d and 365d into 30 readable buckets preserving total count', () => {
    const dueMap: Record<string, number> = { '0': 5, '45': 10, '89': 7, '364': 9 };
    const due90 = buildFutureDueBuckets(dueMap, today, 90);
    expect(due90.buckets).toHaveLength(30);
    expect(due90.buckets.reduce((s, b) => s + b.count, 0)).toBe(22);
    expect(due90.totalCount).toBe(22);

    const rev365 = buildReviewHistoryBuckets(
      { '-364': { mature: 4 }, '-180': { young: 6 }, '0': { learn: 2 } },
      today,
      365
    );
    expect(rev365.buckets).toHaveLength(30);
    expect(rev365.buckets.reduce((s, b) => s + b.total, 0)).toBe(12);
    expect(rev365.totalReviews).toBe(12);
  });
});

describe('pickBestFocusHour, calcTrueRetentionMetric, joinDeckSearchQuery', () => {
  it('enforces minimum sample size for focus hour insights', () => {
    const hours = [
      { hour: 2, total: 3, correct: 3, pct: 100 },
      { hour: 9, total: 22, correct: 20, pct: 91 },
      { hour: 21, total: 35, correct: 32, pct: 91 },
    ];
    expect(pickBestFocusHour(hours, 15)?.hour).toBe(21);
    expect(pickBestFocusHour([{ hour: 2, total: 10, correct: 10, pct: 100 }], 15)).toBeNull();
  });

  it('formats True Retention percentages and sample counts', () => {
    expect(
      calcTrueRetentionMetric({
        youngPassed: 18,
        youngFailed: 2,
        maturePassed: 72,
        matureFailed: 8,
      })
    ).toEqual({ pctText: '90%', pct: 90, passed: 90, total: 100 });
    expect(calcTrueRetentionMetric(null)).toEqual({
      pctText: '—',
      pct: null,
      passed: 0,
      total: 0,
    });
  });

  it('joins deck search term with extra browse filters cleanly', () => {
    expect(joinDeckSearchQuery('deck:"영어"', 'is:due')).toBe('deck:"영어" is:due');
    expect(joinDeckSearchQuery('', 'is:suspended')).toBe('is:suspended');
  });
});
