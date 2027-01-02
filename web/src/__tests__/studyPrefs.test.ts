import { describe, expect, it } from 'vitest';
import {
  FONT_SCALE_MAX,
  FONT_SCALE_MIN,
  LINE_HEIGHT_DEFAULT,
  resolveAudioRate,
  resolveDailyGoal,
  resolveFontScale,
  resolveInterruptAudio,
  resolveKeepScreenOn,
  resolveLineHeight,
  resolveSpeedFocusAutoReveal,
  resolveSpeedFocusSecs,
  resolveSwipeGrading,
  resolveTapToFlip,
  resolveTwoButtonMode,
} from '../studyPrefs';
import { resolveVolumeKeysEnabled } from '../keybindings';

describe('studyPrefs resolvers', () => {
  it('uses Pro defaults and respects saved choices', () => {
    expect(resolveTwoButtonMode({})).toBe(false);
    expect(resolveTwoButtonMode({ 'study.twoButton': true })).toBe(true);
    expect(resolveVolumeKeysEnabled({})).toBe(false);
    expect(resolveVolumeKeysEnabled({ 'study.volumeKeys': true })).toBe(true);
    expect(resolveSwipeGrading({})).toBe(true);
    expect(resolveSwipeGrading({ 'study.swipeToGrade': false })).toBe(false);
    expect(resolveKeepScreenOn({})).toBe(true);
    expect(resolveKeepScreenOn({ 'study.keepScreenOn': false })).toBe(false);
    expect(resolveTapToFlip({})).toBe(true);
    expect(resolveTapToFlip({ 'study.tapToFlip': false })).toBe(false);
  });

  it('clamps fontScale, lineHeight, audioRate, speedFocusSecs, and dailyGoal safely', () => {
    expect(resolveFontScale({ 'study.fontScale': 0.2 })).toBe(FONT_SCALE_MIN);
    expect(resolveFontScale({ 'study.fontScale': 4.5 })).toBe(FONT_SCALE_MAX);
    expect(resolveFontScale({})).toBe(1.0);

    expect(resolveLineHeight({})).toBe(LINE_HEIGHT_DEFAULT);
    expect(resolveLineHeight({ 'study.lineHeight': 0.5 })).toBe(1.3);
    expect(resolveLineHeight({ 'study.lineHeight': 5 })).toBe(2.0);

    expect(resolveAudioRate({})).toBe(1.0);
    expect(resolveAudioRate({ 'study.audioRate': 1.25 })).toBe(1.25);
    expect(resolveAudioRate({ 'study.audioRate': 9 })).toBe(2.0);

    expect(resolveSpeedFocusSecs({})).toBe(0);
    expect(resolveSpeedFocusSecs({ 'study.speedFocusSecs': 15 })).toBe(15);
    expect(resolveSpeedFocusSecs({ 'study.speedFocusSecs': 2 })).toBe(0);
    expect(resolveSpeedFocusAutoReveal({ 'study.speedFocusAutoReveal': true })).toBe(true);

    expect(resolveDailyGoal({})).toEqual({ mode: 'allDue', targetCards: 30 });
    expect(resolveDailyGoal({ 'goal.mode': 'cards', 'goal.targetCards': 50 })).toEqual({
      mode: 'cards',
      targetCards: 50,
    });
    expect(resolveDailyGoal({ 'goal.mode': 'cards', 'goal.targetCards': 1 })).toEqual({
      mode: 'cards',
      targetCards: 5,
    });
  });

  it('matches StudyView default for interruptAudioWhenAnswering', () => {
    expect(resolveInterruptAudio(undefined)).toBe(true);
    expect(resolveInterruptAudio({})).toBe(true);
    expect(resolveInterruptAudio({ interruptAudioWhenAnswering: false })).toBe(false);
    expect(resolveInterruptAudio({ interruptAudioWhenAnswering: true })).toBe(true);
  });
});
