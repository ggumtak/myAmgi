/**
 * Lightweight synthesized sound effects (Web Audio API) and haptic feedback for study
 * micro-interactions. Zero external audio assets; fails silently on unsupported devices
 * and never runs when disabled or in e-ink mode.
 */

export type SoundKind = 'good' | 'easy' | 'hard' | 'again' | 'milestone' | 'complete' | 'nudge';
export type HapticKind = 'flip' | 'good' | 'again' | 'milestone' | 'complete';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  gainPeak: number,
  type: OscillatorType = 'sine'
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainPeak), now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.onended = () => {
    try {
      osc.disconnect();
      gain.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  };
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

/**
 * Pitch multiplier for rising combo chime (pentatonic steps up to 8 consecutive passes),
 * inspired by Duolingo's crisp marimba feedback.
 */
const COMBO_SEMITONES = [0, 0, 2, 4, 5, 7, 9, 11, 12];

export function comboPitchRatio(combo: number): number {
  const idx = Math.min(COMBO_SEMITONES.length - 1, Math.max(0, Math.floor(combo)));
  return Math.pow(2, COMBO_SEMITONES[idx] / 12);
}

export function playStudySound(
  kind: SoundKind,
  options?: { enabled?: boolean; combo?: number }
): void {
  if (options?.enabled === false) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    switch (kind) {
      case 'good': {
        const ratio = comboPitchRatio(options?.combo ?? 1);
        scheduleTone(ctx, 523.25 * ratio, 0, 0.09, 0.08, 'triangle');
        scheduleTone(ctx, 659.25 * ratio, 0.055, 0.13, 0.09, 'sine');
        break;
      }
      case 'easy': {
        const ratio = comboPitchRatio((options?.combo ?? 1) + 1);
        scheduleTone(ctx, 587.33 * ratio, 0, 0.08, 0.075, 'triangle');
        scheduleTone(ctx, 783.99 * ratio, 0.05, 0.14, 0.09, 'sine');
        break;
      }
      case 'hard': {
        scheduleTone(ctx, 440, 0, 0.09, 0.06, 'sine');
        scheduleTone(ctx, 493.88, 0.06, 0.1, 0.055, 'sine');
        break;
      }
      case 'again': {
        // Gentle, non-punitive soft low tap
        scheduleTone(ctx, 311.13, 0, 0.08, 0.06, 'sine');
        scheduleTone(ctx, 261.63, 0.06, 0.11, 0.055, 'sine');
        break;
      }
      case 'milestone': {
        scheduleTone(ctx, 523.25, 0, 0.1, 0.08, 'triangle');
        scheduleTone(ctx, 659.25, 0.07, 0.1, 0.085, 'triangle');
        scheduleTone(ctx, 783.99, 0.14, 0.12, 0.09, 'sine');
        scheduleTone(ctx, 1046.5, 0.21, 0.22, 0.1, 'sine');
        break;
      }
      case 'complete': {
        scheduleTone(ctx, 523.25, 0, 0.11, 0.085, 'triangle');
        scheduleTone(ctx, 659.25, 0.08, 0.11, 0.09, 'triangle');
        scheduleTone(ctx, 783.99, 0.16, 0.12, 0.095, 'triangle');
        scheduleTone(ctx, 1046.5, 0.24, 0.3, 0.11, 'sine');
        break;
      }
      case 'nudge': {
        scheduleTone(ctx, 698.46, 0, 0.12, 0.05, 'sine');
        break;
      }
    }
  } catch {
    // Audio playback is best-effort
  }
}

export function triggerHaptic(kind: HapticKind | number, enabled = true): void {
  if (!enabled) return;
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    if (typeof kind === 'number') {
      navigator.vibrate(kind);
      return;
    }
    switch (kind) {
      case 'flip':
        navigator.vibrate(10);
        break;
      case 'good':
        navigator.vibrate(16);
        break;
      case 'again':
        navigator.vibrate([12, 32, 12]);
        break;
      case 'milestone':
        navigator.vibrate([18, 36, 28]);
        break;
      case 'complete':
        navigator.vibrate([22, 40, 22, 40, 42]);
        break;
    }
  } catch {
    // Ignore unsupported or blocked vibration
  }
}
