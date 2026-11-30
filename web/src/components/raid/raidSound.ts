/**
 * Raid sounds, synthesised with Web Audio (no files, spec §5). Quiet on purpose: the card's
 * own audio matters more, so while it plays the raid is silent.
 */

export type RaidSound =
  | 'hit'
  | 'crit'
  | 'block'
  | 'kill'
  | 'boss'
  | 'forge'
  | 'slash'
  | 'thunder'
  | 'grit'
  | 'coins'
  | 'levelup'
  | 'reward'
  | 'raid'
  | 'chest'
  | 'pet'
  | 'hatch';

const MASTER_GAIN = 0.14;
/** C major from C6: the hit blip climbs one step per combo, up to 12 steps. */
const SCALE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21];
const C6 = 1046.5;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let ducked = false;

type AudioContextCtor = typeof AudioContext;

function create(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor: AudioContextCtor | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = ducked ? 0 : MASTER_GAIN;
    master.connect(ctx.destination);
  } catch {
    ctx = null;
  }
  return ctx;
}

/**
 * Browsers only start audio after a user gesture, so the context is made on the first tap or
 * key press after the sound was switched on. Returns the listener cleanup.
 */
export function primeRaidSound(): () => void {
  const onGesture = () => {
    const c = create();
    if (c && c.state === 'suspended') void c.resume().catch(() => undefined);
  };
  window.addEventListener('pointerdown', onGesture, { capture: true });
  window.addEventListener('keydown', onGesture, { capture: true });
  return () => {
    window.removeEventListener('pointerdown', onGesture, { capture: true });
    window.removeEventListener('keydown', onGesture, { capture: true });
  };
}

/** Silences the raid while the card's audio or TTS plays. */
export function setRaidSoundDucked(on: boolean): void {
  ducked = on;
  if (ctx && master) master.gain.setTargetAtTime(on ? 0 : MASTER_GAIN, ctx.currentTime, 0.02);
}

function tone(
  c: AudioContext,
  out: AudioNode,
  type: OscillatorType,
  freq: number,
  start: number,
  dur: number,
  peak: number,
  endFreq?: number
) {
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, start + dur);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(peak, start + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(g).connect(out);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

function noise(
  c: AudioContext,
  out: AudioNode,
  start: number,
  dur: number,
  peak: number,
  filter: BiquadFilterType,
  fromHz: number,
  toHz: number
) {
  const len = Math.ceil(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = filter;
  f.frequency.setValueAtTime(fromHz, start);
  f.frequency.exponentialRampToValueAtTime(toHz, start + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(peak, start);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  src.connect(f).connect(g).connect(out);
  src.start(start);
  src.stop(start + dur + 0.02);
}

const semis = (n: number) => C6 * 2 ** (n / 12);

/**
 * Plays one sound if a context exists (after the first gesture) and nothing is ducking it.
 * `level` is the combo for 'hit' and the rarity (0–4) for 'chest'.
 */
export function playRaidSound(kind: RaidSound, level = 0): void {
  const combo = level;
  const c = ctx;
  if (!c || !master || ducked) return;
  if (c.state === 'suspended') void c.resume().catch(() => undefined);
  const t = c.currentTime + 0.01;
  const out = master;
  switch (kind) {
    case 'hit': {
      tone(c, out, 'sine', 140, t, 0.09, 0.7, 60);
      const step = SCALE[Math.min(Math.max(combo, 0), SCALE.length - 1)];
      tone(c, out, 'triangle', semis(step), t + 0.01, 0.12, 0.35);
      break;
    }
    case 'crit':
      tone(c, out, 'sine', semis(16), t, 0.12, 0.4);
      tone(c, out, 'sine', semis(23), t + 0.07, 0.18, 0.35);
      break;
    case 'block':
      tone(c, out, 'sine', 95, t, 0.14, 0.8, 70);
      noise(c, out, t, 0.08, 0.25, 'lowpass', 600, 200);
      break;
    case 'kill':
      [0, 4, 7].forEach((n, i) => tone(c, out, 'triangle', semis(n - 12), t + i * 0.06, 0.1, 0.45));
      break;
    case 'boss':
      [0, 4, 7].forEach((n, i) => tone(c, out, 'square', semis(n - 12), t + i * 0.08, 0.09, 0.18));
      tone(c, out, 'square', semis(0), t + 0.24, 0.26, 0.2);
      tone(c, out, 'triangle', semis(-12), t + 0.24, 0.26, 0.4);
      break;
    case 'forge':
      tone(c, out, 'sine', 2350, t, 0.4, 0.4);
      tone(c, out, 'sine', 3720, t, 0.25, 0.18);
      noise(c, out, t, 0.04, 0.3, 'highpass', 3000, 2000);
      break;
    case 'slash':
      noise(c, out, t, 0.12, 0.35, 'bandpass', 1800, 5000);
      noise(c, out, t + 0.09, 0.12, 0.3, 'bandpass', 1800, 5000);
      break;
    case 'thunder':
      noise(c, out, t, 0.06, 0.9, 'highpass', 4000, 1500);
      noise(c, out, t + 0.03, 0.42, 0.8, 'lowpass', 1400, 120);
      tone(c, out, 'sawtooth', 70, t + 0.03, 0.35, 0.25, 40);
      break;
    case 'grit':
      tone(c, out, 'sine', 330, t, 0.16, 0.35, 440);
      break;
    case 'coins':
      [19, 24, 21].forEach((n, i) => tone(c, out, 'square', semis(n), t + i * 0.05, 0.06, 0.08));
      break;
    case 'levelup':
      [0, 4, 7, 12].forEach((n, i) => tone(c, out, 'triangle', semis(n - 12), t + i * 0.07, 0.14, 0.4));
      tone(c, out, 'sine', semis(12), t + 0.28, 0.2, 0.25);
      break;
    case 'reward':
      tone(c, out, 'sine', semis(7), t, 0.1, 0.3);
      tone(c, out, 'sine', semis(14), t + 0.06, 0.16, 0.25);
      break;
    case 'raid':
      // The biggest moment: a raid boss falls.
      [0, 4, 7].forEach((n, i) => tone(c, out, 'square', semis(n - 12), t + i * 0.07, 0.08, 0.18));
      [0, 4, 7, 12].forEach((n) => tone(c, out, 'triangle', semis(n - 12), t + 0.22, 0.28, 0.22));
      noise(c, out, t + 0.22, 0.25, 0.2, 'highpass', 6000, 3000);
      break;
    case 'pet':
      // The pet's own little hit: a quick upward chirp.
      tone(c, out, 'triangle', semis(12), t, 0.06, 0.25, semis(19));
      tone(c, out, 'sine', semis(19), t + 0.05, 0.07, 0.18);
      break;
    case 'hatch':
      noise(c, out, t, 0.05, 0.35, 'highpass', 2500, 1500);
      noise(c, out, t + 0.09, 0.05, 0.35, 'highpass', 2500, 1500);
      [7, 12, 16, 19].forEach((n, i) => tone(c, out, 'sine', semis(n), t + 0.18 + i * 0.07, 0.14, 0.3));
      break;
    case 'chest': {
      // The lid: a wooden knock and a latch click; then a run that climbs higher the rarer the
      // find, and from 영웅 up a shimmer on top.
      const rarity = Math.min(Math.max(level, 0), 4);
      tone(c, out, 'sine', 180, t, 0.1, 0.6, 90);
      noise(c, out, t + 0.12, 0.03, 0.3, 'highpass', 3500, 2500);
      const run = [0, 4, 7, 12, 16, 19].slice(0, 2 + rarity);
      run.forEach((n, i) => tone(c, out, 'triangle', semis(n - 12), t + 0.18 + i * 0.06, 0.12, 0.35));
      if (rarity >= 3) {
        const end = t + 0.18 + run.length * 0.06;
        tone(c, out, 'sine', semis(rarity === 4 ? 24 : 19), end, 0.3, 0.22);
        noise(c, out, end, 0.3, 0.12, 'highpass', 7000, 4000);
      }
      break;
    }
  }
}
