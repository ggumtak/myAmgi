import { describe, expect, it } from 'vitest';
import { assignKey, removeKey, resetToDefaults } from '../../keybindings';
import { FONT_SCALE_MAX, FONT_SCALE_MIN, LINE_HEIGHT_PRESETS } from '../../studyPrefs';
import {
  QUICK_PRESETS,
  clampIntDraft,
  countSubdecks,
  formatIntervalDaysHint,
  formatStepsToText,
  getRetentionGuide,
  getReviewOrderOptions,
  hasInterdaySteps,
  matchingQuickPresetId,
  parseStepsText,
  stepMaxInterval,
} from '../options/deckOptionsLogic';
import {
  isActionDefault,
  matchesKeyBindingQuery,
  resetActionToDefault,
} from './keyBindingsHelpers';
import { isSettingsFromStudy, parseSettingsSubPath } from './settingsPages';
import {
  aboutSummary,
  buildBackupKeepChoices,
  buildLearnAheadChoices,
  formatAudioRateLabel,
  formatLearnAheadLabel,
  formatLineHeightLabel,
  formatSpeedFocusLabel,
  stepFontScale,
  studySummary,
  backupSummary,
  mediaTrashCount,
} from './settingsSummary';

describe('settingsPages: query parsing & ?from=study', () => {
  it('parses subpage cleanly even when query params are attached', () => {
    expect(parseSettingsSubPath('keys?from=study')).toEqual({
      page: 'keys',
      openUpdate: false,
      fromStudy: true,
    });
    expect(parseSettingsSubPath('/display/?foo=1')).toEqual({
      page: 'display',
      openUpdate: false,
      fromStudy: false,
    });
    expect(parseSettingsSubPath('update?from=toast')).toEqual({
      page: null,
      openUpdate: true,
      fromStudy: false,
    });
    expect(parseSettingsSubPath('')).toEqual({
      page: null,
      openUpdate: false,
      fromStudy: false,
    });
  });

  it('detects ?from=study from either subPath or window hash', () => {
    expect(isSettingsFromStudy('keys?from=study', '')).toBe(true);
    expect(isSettingsFromStudy('keys', '#/settings/keys?from=study')).toBe(true);
    expect(isSettingsFromStudy('keys', '#/settings/keys?from=list')).toBe(false);
    expect(isSettingsFromStudy('keys', '#/settings/keys')).toBe(false);
  });
});

describe('settingsSummary helpers', () => {
  it('formats study summary with swipe and Pomodoro cleanly', () => {
    expect(
      studySummary({
        twoButton: false,
        tapToFlip: true,
        swipeToGrade: true,
        pomodoroEnabled: true,
        pomodoroFocusMin: 25,
      })
    ).toEqual({ text: '4버튼 · 스와이프 · 뽀모도로 25분' });

    expect(
      studySummary({
        twoButton: true,
        tapToFlip: false,
        swipeToGrade: false,
        pomodoroEnabled: false,
        pomodoroFocusMin: 25,
      })
    ).toEqual({ text: '2버튼 · 탭 뒤집기 끔' });
  });

  it('shows the reminder first, on or off, and leaves it out when unknown', () => {
    const base = {
      twoButton: false,
      tapToFlip: true,
      swipeToGrade: false,
      pomodoroEnabled: false,
      pomodoroFocusMin: 25,
    };
    expect(studySummary({ ...base, reminder: { enabled: true, minuteOfDay: 21 * 60 + 5, allowed: true } }).text)
      .toMatch(/^알림 매일 21:05 · /);
    expect(studySummary({ ...base, reminder: { enabled: false, minuteOfDay: 0, allowed: false } }).text)
      .toMatch(/^알림 꺼짐 · /);
    expect(studySummary({ ...base, reminder: { enabled: true, minuteOfDay: 0, allowed: false } }).alert)
      .toBe(true);
    expect(studySummary({ ...base, reminder: null }).text).not.toContain('알림');
  });

  it('keeps a failed backup read apart from having no backups', () => {
    expect(backupSummary([])).toEqual({ text: '아직 백업 없음' });
    expect(backupSummary('failed').alert).toBe(true);
    expect(backupSummary('failed').text).not.toBe(backupSummary([]).text);
    expect(backupSummary(null).text).not.toBe(backupSummary([]).text);
  });

  it('reads the number of trashed files from the media report', () => {
    const report = '휴지통: 파일 \u20661,204\u2069개, \u20663\u2069MB\n사용되지 않은 파일: \u206650\u2069개\n';
    expect(mediaTrashCount(report)).toBe(1204);
    expect(mediaTrashCount('사용되지 않은 파일: 50개')).toBeNull();
    expect(mediaTrashCount(undefined)).toBeNull();
  });

  it('flags about summary with alert when an update is available', () => {
    expect(aboutSummary('2.0.10', false)).toEqual({ text: 'v2.0.10' });
    expect(aboutSummary('2.0.10', true, '2.1.0')).toEqual({
      text: 'v2.0.10 · 새 버전 2.1.0',
      alert: true,
    });
  });

  it('steps font scale cleanly without float drift and respects bounds', () => {
    expect(stepFontScale(1.0, 0.1, FONT_SCALE_MIN, FONT_SCALE_MAX)).toBe(1.1);
    expect(stepFontScale(1.1, 0.1, FONT_SCALE_MIN, FONT_SCALE_MAX)).toBe(1.2);
    expect(stepFontScale(0.8, -0.1, FONT_SCALE_MIN, FONT_SCALE_MAX)).toBe(0.75);
    expect(stepFontScale(1.7, 0.1, FONT_SCALE_MIN, FONT_SCALE_MAX)).toBe(1.75);
  });

  it('formats line height, audio rate, speed focus, and custom Anki pref choices', () => {
    expect(formatLineHeightLabel(1.6, LINE_HEIGHT_PRESETS)).toBe('보통 (1.6)');
    expect(formatLineHeightLabel(1.72, LINE_HEIGHT_PRESETS)).toBe('사용자 지정 (1.72)');

    expect(formatLearnAheadLabel(0)).toBe('안 함');
    expect(formatLearnAheadLabel(45)).toBe('45초');
    expect(formatLearnAheadLabel(1200)).toBe('20분');
    expect(formatLearnAheadLabel(90)).toBe('1분 30초');

    const customAhead = buildLearnAheadChoices(900); // 15m custom
    expect(customAhead.find((c) => c.selected)).toEqual({
      secs: 900,
      label: '15분 (현재 설정)',
      selected: true,
    });

    const customKeep = buildBackupKeepChoices(15);
    expect(customKeep.find((c) => c.selected)).toEqual({
      value: 15,
      label: '15개 (현재 설정)',
      selected: true,
    });

    expect(formatAudioRateLabel(1)).toBe('1.0x (보통)');
    expect(formatAudioRateLabel(1.25)).toBe('1.25x');
    expect(formatSpeedFocusLabel(0)).toBe('끔');
    expect(formatSpeedFocusLabel(15)).toBe('15초');
  });
});

describe('keyBindingsHelpers: per-action reset and search filter', () => {
  it('detects modified actions and resets a single action without mutating input', () => {
    const start = resetToDefaults();
    expect(isActionDefault(start, 'again')).toBe(true);

    // Move key '1' from 'again' to 'easy'
    const { bindings: moved } = assignKey(start, 'easy', '1');
    expect(isActionDefault(moved, 'again')).toBe(false);
    expect(isActionDefault(moved, 'easy')).toBe(false);

    // Resetting 'again' reclaims '1' from 'easy'
    const { bindings: restored, movedFrom } = resetActionToDefault(moved, 'again');
    expect(isActionDefault(restored, 'again')).toBe(true);
    expect(restored.again).toEqual(['1']);
    expect(restored.easy).toEqual(['4']);
    expect(movedFrom).toEqual(['easy']);
    // Original object untouched
    expect(moved.again).toEqual([]);

    const removed = removeKey(start, 'undo', 'u');
    expect(isActionDefault(removed, 'undo')).toBe(false);
    expect(resetActionToDefault(removed, 'undo').bindings.undo).toEqual(['u', 'Ctrl+z']);
  });

  it('matches action labels, group names, raw tokens, and Korean key names', () => {
    expect(matchesKeyBindingQuery('undo', '카드', ['u', 'Ctrl+z'], '되돌리기')).toBe(true);
    expect(matchesKeyBindingQuery('showOrGood', '채점', ['Space', 'VolumeDown'], '볼륨')).toBe(true);
    expect(matchesKeyBindingQuery('showOrGood', '채점', ['Space'], '스페이스')).toBe(true);
    expect(matchesKeyBindingQuery('whiteboard', '기타', ['b'], '채점')).toBe(false);
  });
});

describe('deckOptionsLogic helpers', () => {
  it('parses and formats learning steps and detects >= 1d steps', () => {
    expect(parseStepsText('')).toEqual({ valid: true, steps: [] });
    expect(parseStepsText('1m 10m')).toEqual({ valid: true, steps: [1, 10] });
    expect(parseStepsText('30s 1h 1d')).toEqual({ valid: true, steps: [0.5, 60, 1440] });
    expect(parseStepsText('bad')).toEqual({ valid: false, steps: [] });
    expect(formatStepsToText([0.5, 10, 60, 1440])).toBe('30s 10m 1h 1d');

    expect(hasInterdaySteps([1, 10])).toBe(false);
    expect(hasInterdaySteps([10, 1440])).toBe(true);
    expect(hasInterdaySteps([2880])).toBe(true);
  });

  it('clamps numeric drafts safely on blur/save', () => {
    expect(clampIntDraft('', 20, 0, 9999)).toBe(20);
    expect(clampIntDraft('0', 20, 0, 9999)).toBe(0);
    expect(clampIntDraft('99999', 20, 0, 9999)).toBe(9999);
    expect(clampIntDraft('1', 8, 2, 99)).toBe(2);
    expect(clampIntDraft('abc', 60, 10, 600)).toBe(60);
  });

  it('steps and formats max review interval cleanly', () => {
    expect(stepMaxInterval(36500, -1)).toBe(36135);
    expect(stepMaxInterval(365, 1)).toBe(395);
    expect(stepMaxInterval(1, -1)).toBe(1);
    expect(formatIntervalDaysHint(36500)).toContain('100년');
    expect(formatIntervalDaysHint(365)).toBe('365일 = 1년');
    expect(formatIntervalDaysHint(180)).toContain('6개월');
  });

  it('provides workload guide levels for target retention', () => {
    expect(getRetentionGuide(85).level).toBe('light');
    expect(getRetentionGuide(90).level).toBe('balanced');
    expect(getRetentionGuide(92).level).toBe('heavy');
    expect(getRetentionGuide(95).level).toBe('extreme');
  });

  it('matches quick presets with and without FSRS enabled', () => {
    const lang = QUICK_PRESETS[0];
    expect(
      matchingQuickPresetId({
        newPerDay: lang.newPerDay,
        reviewsPerDay: lang.reviewsPerDay,
        learnSteps: lang.learnSteps,
        relearnSteps: lang.relearnSteps,
        fsrsEnabled: false,
        desiredRetentionPct: 80, // ignored when FSRS is off
      })
    ).toBe('lang');

    expect(
      matchingQuickPresetId({
        newPerDay: lang.newPerDay,
        reviewsPerDay: lang.reviewsPerDay,
        learnSteps: lang.learnSteps,
        relearnSteps: lang.relearnSteps,
        fsrsEnabled: true,
        desiredRetentionPct: 80,
      })
    ).toBeNull();
  });

  it('preserves reviewOrder enum values including 5, 6, 9, 10 and unknown future values', () => {
    for (const v of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
      expect(getReviewOrderOptions(v).some((o) => o.value === v)).toBe(true);
    }
    const unknown = getReviewOrderOptions(99);
    expect(unknown.some((o) => o.value === 99)).toBe(true);
  });

  it('counts subdecks accurately without prefix collisions', () => {
    const decks = [
      { name: '영어' },
      { name: '영어::단어' },
      { name: '영어::단어::수능' },
      { name: '영어회화' }, // NOT a subdeck of 영어
    ];
    expect(countSubdecks('영어', decks)).toBe(2);
    expect(countSubdecks('영어::단어', decks)).toBe(1);
    expect(countSubdecks('영어회화', decks)).toBe(0);
  });
});
