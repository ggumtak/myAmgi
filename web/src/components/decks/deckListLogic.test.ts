import { describe, expect, it } from 'vitest';
import type * as anki from '../../anki';
import type { FlatDeckRow } from './deckTree';
import {
  STREAK_FETCH_DAYS,
  STREAK_WINDOW_DAYS,
  computeAverageMsPerCard,
  computeDailyGoalProgress,
  computeHomeStreakMetrics,
  filterAndSortDeckGroups,
  findDeckParentId,
  formatEstimatedMinutesKo,
  pickHeroDeck,
  studyDayKey,
  type DeckGroup,
  type ReviewsEntry,
} from './deckListLogic';

function makeRow(
  deckId: number,
  fullName: string,
  counts: { n?: number; l?: number; r?: number } = {},
  depth = 0
): FlatDeckRow {
  const parts = fullName.split('::');
  const n = counts.n ?? 0;
  const l = counts.l ?? 0;
  const r = counts.r ?? 0;
  return {
    deckId,
    shortName: parts[parts.length - 1],
    fullName,
    depth,
    newCount: n,
    learnCount: l,
    reviewCount: r,
    totalInDeck: n + l + r,
    totalIncludingChildren: n + l + r,
    filtered: false,
    hasChildren: false,
    collapsed: false,
  };
}

function activeEntry(young = 5): ReviewsEntry {
  return { learn: 0, relearn: 0, young, mature: 0, filtered: 0 };
}

describe('computeHomeStreakMetrics', () => {
  const wednesdayNoon = new Date(2026, 3, 15, 12, 0, 0); // 2026-04-15 (수)

  it('fetches 61 days so an unstudied-today 59-day streak is NOT misreported as 59+', () => {
    expect(STREAK_WINDOW_DAYS).toBe(60);
    expect(STREAK_FETCH_DAYS).toBe(61);

    const map: Record<string, ReviewsEntry> = {};
    // Active on -1..-59, inactive on 0 and -60 -> exact 59 days, uncapped
    for (let off = -59; off <= -1; off += 1) {
      map[String(off)] = activeEntry(3);
    }
    const res = computeHomeStreakMetrics(map, 4, 0, wednesdayNoon);
    expect(res.days).toBe(59);
    expect(res.capped).toBe(false);
    expect(res.studiedToday).toBe(false);
    expect(res.bestDays).toBe(59);
    expect(res.todayCount).toBe(0);
  });

  it('caps at 60+ when today is 0 and offsets -1..-60 are all active', () => {
    const map: Record<string, ReviewsEntry> = {};
    for (let off = -60; off <= -1; off += 1) {
      map[String(off)] = activeEntry(2);
    }
    const res = computeHomeStreakMetrics(map, 4, 0, wednesdayNoon);
    expect(res.days).toBe(60);
    expect(res.capped).toBe(true);
    expect(res.studiedToday).toBe(false);
    expect(res.bestDays).toBe(60);
  });

  it('distinguishes exact 60 days vs 60+ when studied today', () => {
    const exact60: Record<string, ReviewsEntry> = {};
    for (let off = -59; off <= 0; off += 1) {
      exact60[String(off)] = activeEntry(4);
    }
    const resExact = computeHomeStreakMetrics(exact60, 4, 4, wednesdayNoon);
    expect(resExact.days).toBe(60);
    expect(resExact.capped).toBe(false);
    expect(resExact.studiedToday).toBe(true);

    const over60 = { ...exact60, '-60': activeEntry(1) };
    const resOver = computeHomeStreakMetrics(over60, 4, 4, wednesdayNoon);
    expect(resOver.days).toBe(60);
    expect(resOver.capped).toBe(true);
    expect(resOver.studiedToday).toBe(true);
  });

  it('builds a 7-day Korean weekday strip respecting rollover hour and todayAnswerCount', () => {
    // 2026-04-15 02:30 with rollover 4 => Anki study day is 2026-04-14 (화)
    const earlyMorning = new Date(2026, 3, 15, 2, 30, 0);
    const map: Record<string, ReviewsEntry> = {
      '-1': activeEntry(12),
      '-3': activeEntry(7),
    };
    const res = computeHomeStreakMetrics(map, 4, 9, earlyMorning);
    expect(res.days).toBe(2);
    expect(res.studiedToday).toBe(true);
    expect(res.todayCount).toBe(9);
    expect(res.weekDays).toHaveLength(7);
    expect(res.weekDays.map((d) => d.label)).toEqual(['수', '목', '금', '토', '일', '월', '화']);
    expect(res.weekDays[6]).toEqual({ label: '화', count: 9, isToday: true });
    expect(res.weekDays[5]).toEqual({ label: '월', count: 12, isToday: false });
    expect(res.weekDays[3]).toEqual({ label: '토', count: 7, isToday: false });
  });
});

describe('studyDayKey', () => {
  it('rolls back one calendar day before rollover hour', () => {
    expect(studyDayKey(new Date(2026, 3, 15, 3, 59, 0), 4)).toBe('2026-04-14');
    expect(studyDayKey(new Date(2026, 3, 15, 4, 0, 0), 4)).toBe('2026-04-15');
  });
});

describe('computeAverageMsPerCard and formatEstimatedMinutesKo', () => {
  it('prefers today pace when >= 5 reviews, otherwise uses 30-day review history (ms)', () => {
    const graphsWithToday = {
      today: { answerCount: 10, answerMillis: 90_000 },
      reviews: {
        count: { '-1': { young: 20 } },
        time: { '-1': { young: 400_000 } },
      },
    } as unknown as anki.GraphsResponse;
    expect(computeAverageMsPerCard(graphsWithToday)).toBe(9_000);
    expect(formatEstimatedMinutesKo(20, 9_000)).toBe('약 3분');

    const graphsRecent = {
      today: { answerCount: 2, answerMillis: 10_000 },
      reviews: {
        count: { '-1': { young: 20 }, '-2': { mature: 20 } },
        time: { '-1': { young: 240_000 }, '-2': { mature: 240_000 } },
      },
    } as unknown as anki.GraphsResponse;
    expect(computeAverageMsPerCard(graphsRecent)).toBe(12_000);
    expect(formatEstimatedMinutesKo(350, 12_000)).toBe('약 1시간 10분');
    expect(formatEstimatedMinutesKo(300, 12_000)).toBe('약 1시간');
    expect(formatEstimatedMinutesKo(0, 12_000)).toBeNull();
  });
});

describe('pickHeroDeck', () => {
  const eng = makeRow(1, '영어', { n: 5, r: 10 });
  const jpn = makeRow(2, '일본어', { n: 0, l: 0, r: 0 });
  const kor = makeRow(3, '한국사', { r: 8 });

  it('prefers currentDeckId when it still has due cards (isResume = true)', () => {
    const target = pickHeroDeck([eng, jpn, kor], [eng, kor], 3);
    expect(target).toEqual({ deck: kor, due: 8, isResume: true });
  });

  it('falls back to first visible due deck when currentDeckId has 0 due cards', () => {
    const target = pickHeroDeck([eng, jpn, kor], [eng, kor], 2);
    expect(target).toEqual({ deck: eng, due: 15, isResume: false });
  });

  it('returns null when no deck has due cards', () => {
    expect(pickHeroDeck([jpn], [jpn], 2)).toBeNull();
  });
});

describe('computeDailyGoalProgress', () => {
  it('computes progress in allDue mode', () => {
    expect(computeDailyGoalProgress(10, 10, { mode: 'allDue', targetCards: 30 })).toEqual({
      value: 0.5,
      done: false,
      restDay: false,
      remainingForGoal: 10,
      target: 20,
    });
    expect(computeDailyGoalProgress(15, 0, { mode: 'allDue', targetCards: 30 })).toEqual({
      value: 1,
      done: true,
      restDay: false,
      remainingForGoal: 0,
      target: 15,
    });
    expect(computeDailyGoalProgress(0, 0, { mode: 'allDue', targetCards: 30 }).restDay).toBe(true);
  });

  it('computes progress in custom cards mode', () => {
    expect(computeDailyGoalProgress(15, 40, { mode: 'cards', targetCards: 30 })).toEqual({
      value: 0.5,
      done: false,
      restDay: false,
      remainingForGoal: 15,
      target: 30,
    });
    expect(computeDailyGoalProgress(35, 10, { mode: 'cards', targetCards: 30 })).toEqual({
      value: 1,
      done: true,
      restDay: false,
      remainingForGoal: 0,
      target: 30,
    });
  });
});

describe('filterAndSortDeckGroups & findDeckParentId', () => {
  const gA: DeckGroup = {
    root: makeRow(1, '가나다', { r: 5 }),
    descendants: [makeRow(11, '가나다::하위1', { r: 0 }, 1), makeRow(12, '가나다::하위2', { r: 5 }, 1)],
  };
  const gB: DeckGroup = {
    root: makeRow(2, '다라마', { r: 0 }),
    descendants: [],
  };
  const gC: DeckGroup = {
    root: makeRow(3, '나다라', { n: 10, r: 10 }),
    descendants: [],
  };

  it('filters to due-only decks (including descendants) and sorts by due count or Korean name', () => {
    const dueSorted = filterAndSortDeckGroups([gA, gB, gC], true, 'due');
    expect(dueSorted.map((g) => g.root.deckId)).toEqual([3, 1]);
    expect(dueSorted[1].descendants.map((d) => d.deckId)).toEqual([12]);

    const nameSorted = filterAndSortDeckGroups([gB, gC, gA], false, 'name');
    expect(nameSorted.map((g) => g.root.deckId)).toEqual([1, 3, 2]);
  });

  it('resolves immediate parent deck id from fullName', () => {
    const rows = [
      makeRow(1, '언어'),
      makeRow(2, '언어::영어', {}, 1),
      makeRow(3, '언어::영어::단어', {}, 2),
    ];
    expect(findDeckParentId('언어', rows)).toBe(0);
    expect(findDeckParentId('언어::영어', rows)).toBe(1);
    expect(findDeckParentId('언어::영어::단어', rows)).toBe(2);
    expect(findDeckParentId('없는부모::자식', rows)).toBe(0);
  });
});
