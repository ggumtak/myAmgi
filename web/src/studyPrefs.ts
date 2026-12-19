/**
 * Shared study & display preference resolution so Settings, the reviewer,
 * CardFrame, and Home always agree on keys, ranges, and defaults.
 */

export type DailyGoalMode = 'allDue' | 'cards';

export interface DailyGoalPref {
  mode: DailyGoalMode;
  targetCards: number;
}

export const FONT_SCALE_MIN = 0.75;
export const FONT_SCALE_MAX = 1.75;
export const FONT_SCALE_STEP = 0.1;
export const FONT_SCALE_PRESETS = [0.85, 1.0, 1.15, 1.3, 1.5] as const;

export const LINE_HEIGHT_MIN = 1.3;
export const LINE_HEIGHT_MAX = 2.0;
export const LINE_HEIGHT_DEFAULT = 1.6;
export const LINE_HEIGHT_PRESETS = [
  { value: 1.4, label: '좁게' },
  { value: 1.6, label: '보통' },
  { value: 1.85, label: '넓게' },
] as const;

export const AUDIO_RATE_CHOICES = [0.75, 1.0, 1.25, 1.5] as const;
export const SPEED_FOCUS_CHOICES = [0, 10, 15, 20, 30] as const;
export const DAILY_GOAL_CARD_PRESETS = [20, 30, 50, 100, 150] as const;

/**
 * Whether the reviewer shows two answer buttons (Again / Good) instead of four.
 *
 * Read the current key first, then the legacy key. Four buttons by default.
 */
export function resolveTwoButtonMode(prefs: Record<string, unknown>): boolean {
  const current = prefs['study.twoButton'];
  if (typeof current === 'boolean') return current;
  const legacy = prefs['study.twoButtonMode'];
  return legacy === true;
}

/** Tap anywhere on the card front to reveal the answer (default ON for smooth mobile UX). */
export function resolveTapToFlip(prefs: Record<string, unknown>): boolean {
  const val = prefs['study.tapToFlip'];
  if (typeof val === 'boolean') return val;
  return true;
}

/** Horizontal swipe on the answer side (right = Good, left = Again). */
export function resolveSwipeGrading(prefs: Record<string, unknown>): boolean {
  return prefs['study.swipeToGrade'] !== false;
}

export function resolveSoundEffects(prefs: Record<string, unknown>): boolean {
  return prefs['study.soundEffects'] !== false;
}

export function resolveHaptics(prefs: Record<string, unknown>): boolean {
  return prefs['study.haptics'] !== false;
}

export function resolveKeepScreenOn(prefs: Record<string, unknown>): boolean {
  return prefs['study.keepScreenOn'] !== false;
}

/** Speed Focus reminder threshold in seconds (0 = disabled). */
export function resolveSpeedFocusSecs(prefs: Record<string, unknown>): number {
  const raw = prefs['study.speedFocusSecs'];
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 5) {
    return Math.min(120, Math.round(raw));
  }
  return 0;
}

/** Whether Speed Focus automatically reveals the answer after the reminder threshold. */
export function resolveSpeedFocusAutoReveal(prefs: Record<string, unknown>): boolean {
  return prefs['study.speedFocusAutoReveal'] === true;
}

/** Card audio & TTS playback speed multiplier (0.75..1.5, default 1.0). */
export function resolveAudioRate(prefs: Record<string, unknown>): number {
  const raw = prefs['study.audioRate'];
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(2.0, Math.max(0.5, Math.round(raw * 100) / 100));
  }
  return 1.0;
}

/** Card font scale (0.75..1.75, default 1.0). */
export function resolveFontScale(prefs: Record<string, unknown>): number {
  const raw = prefs['study.fontScale'];
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, Math.round(raw * 100) / 100));
  }
  return 1.0;
}

/** Card line height (1.3..2.0, default 1.6). */
export function resolveLineHeight(prefs: Record<string, unknown>): number {
  const raw = prefs['study.lineHeight'];
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(LINE_HEIGHT_MAX, Math.max(LINE_HEIGHT_MIN, Math.round(raw * 100) / 100));
  }
  return LINE_HEIGHT_DEFAULT;
}

/** Anki `interruptAudioWhenAnswering` defaults to true when unset (matches Anki & StudyView). */
export function resolveInterruptAudio(
  reviewing?: { interruptAudioWhenAnswering?: boolean | null } | null
): boolean {
  return reviewing?.interruptAudioWhenAnswering !== false;
}

/** Daily goal setting for the Home goal ring & celebration. */
export function resolveDailyGoal(prefs: Record<string, unknown>): DailyGoalPref {
  const mode = prefs['goal.mode'] === 'cards' ? 'cards' : 'allDue';
  const rawTarget = prefs['goal.targetCards'];
  const targetCards =
    typeof rawTarget === 'number' && Number.isFinite(rawTarget)
      ? Math.min(1000, Math.max(5, Math.round(rawTarget)))
      : 30;
  return { mode, targetCards };
}
