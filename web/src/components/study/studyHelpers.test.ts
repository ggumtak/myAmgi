import { describe, expect, it } from 'vitest';
import * as anki from '../../anki';
import ankiProto from '../../anki/generated';
import { reviewerMode, studyPath } from './studyPath';
import {
  answerPreload,
  completionTitle,
  findDeckTotalCards,
  findNextDueDeck,
  formatAvgSecsKo,
  formatCountdownKo,
  formatEstimatedRemainingKo,
  isComboMilestone,
  isMatureGraduation,
  parseIntervalDays,
  stripSoundTags,
  studyAudio,
} from './studyHelpers';

describe('answer preload for the bundled reviewer', () => {
  const info = {
    backendVersion: 'Anki 26.09.4 (anki-backend 0.1.77)',
    engineSource: 'https://github.com/ggumtak/myAmgi/releases/tag/engine-v1-428375b53e9f',
  };
  it('keeps every image candidate, including HTML aliases and malformed markup', () => {
    for (const s of ['<IMG src>', '<imG\nsrc>', '<ImAge src>', '<image/>', '<svg><image/></svg>',
      '<<img', '<img/src>', '<!--<IMG', '<script>"<image"</script>', '<picture><img src></picture>'])
      expect(answerPreload(s, info)).toBe(s);
  });
  it('keeps inline and multiline math, including uncertain and unmatched openers', () => {
    for (const s of ['\\(x\\)', '\\[x\ny\\]', '\\(🙂\n\\)', '\\[', '\\(', '\\\\[', '<i>\\[</i>'])
      expect(answerPreload(s, info)).toBe(s);
  });
  it('skips only the spare copy for a known engine without candidates', () => {
    for (const s of ['<style>i{color:red}</style><i>字🙂</i>', '[[type:1]]', '<script></script>',
      '<video></video><audio></audio>', '&lt;img&gt;', '<link rel="stylesheet">', 'x'.repeat(50000)])
      expect(answerPreload(s, info)).toBe('');
    for (const host of [null, undefined, { ...info, engineSource: null }, { ...info, backendVersion: '' },
      { ...info, engineSource: info.engineSource + '-other' }]) expect(answerPreload('<i/>', host)).toBe('<i/>');
  });
});

describe('JLPT recorded audio', () => {
  const speech = { tts: { fieldText: 'fixture', lang: 'ja_JP' } };

  it('keeps ordinary study unchanged and makes a speech-only question silent', () => {
    const side = { text: 'Q[anki:play:q:0]', avTags: [speech] };
    expect(studyAudio(side, true)).toEqual({ text: 'Q', avTags: [] });
    expect(studyAudio(side, false)).toEqual({ text: 'Q[anki:play:q:0]', avTags: [speech] });
  });

  it('shows escaped text when the speech marker was the entire question', () => {
    const side = { text: '[anki:play:q:0]', avTags: [{ tts: { fieldText: '<test> & 1' } }] };
    expect(studyAudio(side, true)).toEqual({ text: '&lt;test&gt; &amp; 1', avTags: [] });
    expect(studyAudio({ ...side, text: '<div>' + side.text + '</div>' }, true))
      .toEqual({ text: '<div>&lt;test&gt; &amp; 1</div>', avTags: [] });
  });

  it('maps answer buttons to recordings after removing speech from automatic and manual replay', () => {
    const first = { soundOrVideo: 'fixture-1.wav' };
    const second = { soundOrVideo: 'fixture-2.wav' };
    const side = {
      text: 'A[anki:play:a:0][anki:play:a:1][anki:play:a:2][anki:play:a:3]',
      avTags: [speech, first, speech, second],
    };
    expect(studyAudio(side, true)).toEqual({
      text: 'A[anki:play:a:0][anki:play:a:1]',
      avTags: [first, second],
    });
  });

  it('preserves the audio mode when continuing to another deck', () => {
    expect(studyPath(42, 'jlpt')).toBe('#/study/42?jlpt=1');
    expect(studyPath(42)).toBe('#/study/42');
    for (const mode of ['regular', 'jlpt', 'jlpt-review'] as const) {
      expect(reviewerMode(new URLSearchParams(studyPath(42, mode).split('?')[1]))).toBe(mode);
    }
  });
});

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

    expect(formatAvgSecsKo(3999.99)).toBe('3초');
    expect(formatAvgSecsKo(4000)).toBe('4초');
    expect(formatAvgSecsKo(4250)).toBe('4초');
    expect(formatAvgSecsKo(14800)).toBe('14초');
    expect(formatAvgSecsKo(59999)).toBe('59초');
    expect(formatAvgSecsKo(72000)).toBe('1분 12초');
    expect(formatAvgSecsKo(119999)).toBe('1분 59초');

    expect(formatCountdownKo(45)).toBe('45초');
    expect(formatCountdownKo(125)).toBe('2분 5초');
    expect(formatCountdownKo(900)).toBe('15분');
    expect(formatCountdownKo(3900)).toBe('1시간 5분');
  });
});

describe('completionTitle', () => {
  it('distinguishes a temporary wait or one finished deck from finishing the whole day', () => {
    expect(completionTitle(false, true, false, true)).toBe('이 덱 학습 완료!');
    expect(completionTitle(false, true, false, false)).toBe('오늘 학습 완료!');
    expect(completionTitle(false, true, true, true)).toBe('잠깐 쉬어 가요');
    expect(completionTitle(false, false, false, false)).toBe('지금 복습할 카드가 없어요');
    expect(completionTitle(true, false, false, false)).toBe('아직 카드가 없어요');
  });
});

describe('next learning step', () => {
  it('ignores Anki’s one-day placeholder and never waits with an empty learning queue', () => {
    expect(anki.nextLearnSeconds(null)).toBe(0);
    expect(anki.nextLearnSeconds({ learnRemaining: 0, secsUntilNextLearn: 86400 })).toBe(0);
    expect(anki.nextLearnSeconds({ learnRemaining: 0, secsUntilNextLearn: 50 })).toBe(0);
    expect(anki.nextLearnSeconds({ learnRemaining: 1, secsUntilNextLearn: 86400 })).toBe(0);
  });

  it('preserves the countdown for a pending learning card', () => {
    expect(anki.nextLearnSeconds({ learnRemaining: 1, secsUntilNextLearn: 570 })).toBe(570);
  });
});
