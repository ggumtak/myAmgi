import { describe, expect, it } from 'vitest';
import * as anki from '../../anki';
import ankiProto from '../../anki/generated';
import {
  computeCongratsStreak,
  findDeckTotalCards,
  findNextDueDeck,
  formatAvgSecsKo,
  formatCountdownKo,
  formatEstimatedRemainingKo,
  isComboMilestone,
  isMatureGraduation,
  parseIntervalDays,
  stripSoundTags,
} from './studyHelpers';

describe('stripSoundTags (type-answer sound tag fix)', () => {
  it('strips [sound:...] and [anki:play:...] tags cleanly before answer comparison', () => {
    expect(stripSoundTags('apple [sound:apple.mp3]').trim()).toBe('apple');
    expect(stripSoundTags('[SOUND:foo_1.ogg]漢字[sound:bar.wav]').trim()).toBe('漢字');
    expect(stripSoundTags('hello [anki:play:q:0] world [anki:play:a:2]').trim()).toBe(
      'hello  world'
    );
    expect(stripSoundTags('plain answer')).toBe('plain answer');
    expect(stripSoundTags('')).toBe('');
  });
});

describe('combo milestones', () => {
  it('triggers on 5, 10, 20, 30, 50, 75, 100...', () => {
    expect(isComboMilestone(0)).toBe(false);
    expect(isComboMilestone(3)).toBe(false);
    expect(isComboMilestone(5)).toBe(true);
    expect(isComboMilestone(10)).toBe(true);
    expect(isComboMilestone(15)).toBe(false);
    expect(isComboMilestone(20)).toBe(true);
    expect(isComboMilestone(30)).toBe(true);
    expect(isComboMilestone(50)).toBe(true);
    expect(isComboMilestone(75)).toBe(true);
    expect(isComboMilestone(100)).toBe(true);
  });
});

describe('mature graduation', () => {
  const makeStates = (prevDays: number | null, goodDays: number, easyDays = 30) =>
    ankiProto.scheduler.SchedulingStates.create({
      current:
        prevDays !== null
          ? { normal: { review: { scheduledDays: prevDays } } }
          : { normal: { learning: { remainingSteps: 1 } } },
      good: { normal: { review: { scheduledDays: goodDays } } },
      easy: { normal: { review: { scheduledDays: easyDays } } },
    });

  it('detects cards crossing the 21-day threshold on GOOD or EASY', () => {
    expect(isMatureGraduation(makeStates(10, 21), anki.Rating.GOOD)).toBe(true);
    expect(isMatureGraduation(makeStates(null, 25), anki.Rating.EASY)).toBe(true);
    // Already mature cards do not re-trigger graduation
    expect(isMatureGraduation(makeStates(21, 45), anki.Rating.GOOD)).toBe(false);
    // Young next intervals do not trigger
    expect(isMatureGraduation(makeStates(5, 14), anki.Rating.GOOD)).toBe(false);
    // AGAIN and HARD never trigger graduation
    expect(isMatureGraduation(makeStates(10, 25), anki.Rating.AGAIN)).toBe(false);
    expect(isMatureGraduation(makeStates(10, 25), anki.Rating.HARD)).toBe(false);
  });

  it('falls back to interval labels when SchedulingState days are absent', () => {
    expect(parseIntervalDays('21일')).toBe(21);
    expect(parseIntervalDays('1.2개월')).toBeCloseTo(36);
    expect(parseIntervalDays('1년')).toBe(365);
    expect(parseIntervalDays('10분')).toBe(0);
    expect(parseIntervalDays('21d')).toBe(21);
    expect(parseIntervalDays('1mo')).toBe(30);
    expect(parseIntervalDays('10m')).toBe(0);
    expect(isMatureGraduation(null, anki.Rating.GOOD, '1개월')).toBe(true);
    expect(isMatureGraduation(null, anki.Rating.GOOD, '7일')).toBe(false);
  });
});

describe('deckTree helpers (empty deck & next due deck)', () => {
  const tree = {
    deckId: 0,
    name: '',
    level: 0,
    children: [
      {
        deckId: 1,
        name: '일본어',
        newCount: 5,
        learnCount: 0,
        reviewCount: 3,
        totalInDeck: 0,
        totalIncludingChildren: 100,
        children: [
          {
            deckId: 2,
            name: '일본어::N5',
            newCount: 0,
            learnCount: 0,
            reviewCount: 0,
            totalInDeck: 40,
            totalIncludingChildren: 40,
            children: [],
          },
          {
            deckId: 3,
            name: '일본어::N4',
            newCount: 5,
            learnCount: 0,
            reviewCount: 3,
            totalInDeck: 60,
            totalIncludingChildren: 60,
            children: [],
          },
        ],
      },
      {
        deckId: 4,
        name: '빈 덱',
        newCount: 0,
        learnCount: 0,
        reviewCount: 0,
        totalInDeck: 0,
        totalIncludingChildren: 0,
        children: [],
      },
    ],
  };

  it('finds total card count for empty vs non-empty decks', () => {
    expect(findDeckTotalCards(tree, 4)).toBe(0);
    expect(findDeckTotalCards(tree, 2)).toBe(40);
    expect(findDeckTotalCards(tree, 1)).toBe(100);
    expect(findDeckTotalCards(tree, 999)).toBeNull();
  });

  it('picks the next leaf deck with due cards and skips parent container of current deck', () => {
    // Finished 일본어::N5 (id=2): should recommend sibling 일본어::N4 (id=3), NOT parent 일본어 (id=1)
    expect(findNextDueDeck(tree, 2)).toEqual({
      deckId: 3,
      name: 'N4',
      fullName: '일본어::N4',
      dueCount: 8,
    });
    // Finished 일본어::N4 (id=3): no other deck has due cards (parent 일본어 is ancestor)
    expect(findNextDueDeck(tree, 3)).toBeNull();
  });
});

describe('Korean study time formatting', () => {
  it('formats estimated remaining time, average seconds, and live countdowns', () => {
    expect(formatEstimatedRemainingKo(5000, 10)).toBe('약 1분');
    expect(formatEstimatedRemainingKo(6000, 40)).toBe('약 4분');
    expect(formatEstimatedRemainingKo(10000, 400)).toBe('약 1시간 7분');
    expect(formatEstimatedRemainingKo(0, 10)).toBeNull();

    expect(formatAvgSecsKo(4250)).toBe('4.3초');
    expect(formatAvgSecsKo(14800)).toBe('15초');
    expect(formatAvgSecsKo(72000)).toBe('1분 12초');

    expect(formatCountdownKo(45)).toBe('45초');
    expect(formatCountdownKo(125)).toBe('2분 5초');
    expect(formatCountdownKo(900)).toBe('15분');
    expect(formatCountdownKo(3900)).toBe('1시간 5분');
  });
});

describe('computeCongratsStreak (congrats streak off-by-1 & 60+ cap)', () => {
  it('increments yesterday streak by 1 when studied today is not yet reflected in homeStreak', () => {
    expect(
      computeCongratsStreak({ days: 0, capped: false, studiedToday: false }, true)
    ).toEqual({ days: 1, capped: false });
    expect(
      computeCongratsStreak({ days: 5, capped: false, studiedToday: false }, true)
    ).toEqual({ days: 6, capped: false });
    expect(
      computeCongratsStreak({ days: 59, capped: false, studiedToday: false }, true)
    ).toEqual({ days: 60, capped: false });
  });

  it('clamps to 60 and preserves/sets + cap when crossing 60 days', () => {
    expect(
      computeCongratsStreak({ days: 60, capped: false, studiedToday: false }, true)
    ).toEqual({ days: 60, capped: true });
    expect(
      computeCongratsStreak({ days: 60, capped: true, studiedToday: false }, true)
    ).toEqual({ days: 60, capped: true });
  });

  it('does not double-count when homeStreak already includes today', () => {
    expect(
      computeCongratsStreak({ days: 5, capped: false, studiedToday: true }, true)
    ).toEqual({ days: 5, capped: false });
    expect(
      computeCongratsStreak({ days: 60, capped: true, studiedToday: true }, true)
    ).toEqual({ days: 60, capped: true });
    expect(
      computeCongratsStreak({ days: 0, capped: false, studiedToday: false }, false)
    ).toEqual({ days: 0, capped: false });
  });
});
