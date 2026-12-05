import { describe, expect, it } from 'vitest';
import {
  FONT_SCALE_MAX,
  FONT_SCALE_MIN,
  LINE_HEIGHT_DEFAULT,
  resolveAudioRate,
  resolveDailyGoal,
  resolveFontScale,
  resolveHaptics,
  resolveInterruptAudio,
  resolveKeepScreenOn,
  resolveLineHeight,
  resolveSoundEffects,
  resolveSpeedFocusAutoReveal,
  resolveSpeedFocusSecs,
  resolveSwipeGrading,
  resolveTapToFlip,
  resolveTwoButtonMode,
} from '../studyPrefs';
import { comboPitchRatio } from '../ui/soundEffects';

describe('studyPrefs resolvers', () => {
  it('resolves device-aware defaults cleanly for normal vs e-ink devices', () => {
    expect(resolveTwoButtonMode({}, { eink: false })).toBe(false);
    expect(resolveTwoButtonMode({}, { eink: true })).toBe(true);
    expect(resolveSwipeGrading({}, { eink: false })).toBe(true);
    expect(resolveSwipeGrading({}, { eink: true })).toBe(false);
    expect(resolveSoundEffects({}, { eink: false })).toBe(true);
    expect(resolveSoundEffects({}, { eink: true })).toBe(false);
    expect(resolveHaptics({}, { eink: false })).toBe(true);
    expect(resolveHaptics({}, { eink: true })).toBe(false);
    expect(resolveKeepScreenOn({}, { eink: false })).toBe(true);
    expect(resolveKeepScreenOn({}, { eink: true })).toBe(false);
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

  it('computes monotonically rising combo pitch ratios capped at one octave', () => {
    expect(comboPitchRatio(0)).toBe(1);
    expect(comboPitchRatio(2)).toBeGreaterThan(comboPitchRatio(1));
    expect(comboPitchRatio(5)).toBeGreaterThan(comboPitchRatio(2));
    expect(comboPitchRatio(10)).toBe(2);
    expect(comboPitchRatio(50)).toBe(2);
  });
});
