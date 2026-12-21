import { afterEach, expect, it, vi } from 'vitest';
import { microphone } from './microphone';

afterEach(() => vi.unstubAllGlobals());

function setup(failure?: 'construct' | 'start' | 'stop') {
  const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
  const stream = { getTracks: () => tracks };
  let grant!: () => void;
  const getUserMedia = vi.fn(() => new Promise(resolve => { grant = () => resolve(stream); }));
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  const recorders: Recorder[] = [];
  class Recorder {
    stream = stream;
    state = 'inactive';
    mimeType = 'audio/ogg';
    ondataavailable?: (ev: { data: Blob }) => void;
    onstop?: () => void;
    onerror?: () => void;
    constructor() {
      if (failure === 'construct') throw Error();
      recorders.push(this);
    }
    start() {
      if (failure === 'start') throw Error();
      this.state = 'recording';
    }
    stop() {
      if (failure === 'stop') throw Error();
      this.state = 'inactive';
    }
  }
  vi.stubGlobal('MediaRecorder', Recorder);
  const mic = microphone();
  const save = vi.fn<(blob: Blob, current: () => boolean) => void>();
  const fallback = vi.fn();
  const toggle = () => mic.toggle(vi.fn(), fallback, () => save);
  const released = () => tracks.forEach(t => expect(t.stop).toHaveBeenCalledOnce());
  return { toggle, save, fallback, grant: () => grant(), getUserMedia, recorders, released, dispose: mic.dispose };
}

it('ignores double start and releases a late grant after leaving', async () => {
  const m = setup();
  const pending = m.toggle();
  await m.toggle();
  expect(m.getUserMedia).toHaveBeenCalledOnce();
  m.dispose();
  m.grant();
  await pending;
  m.released();
  expect(m.recorders).toHaveLength(0);
  expect(m.fallback).not.toHaveBeenCalled();
  expect(m.save).not.toHaveBeenCalled();
});

it.each(['construct', 'start', 'stop', 'error', 'unmount'] as const)('releases every track on %s', async failure => {
  const m = setup(failure === 'error' || failure === 'unmount' ? undefined : failure);
  const pending = m.toggle();
  m.grant();
  await pending;
  if (failure === 'stop') await m.toggle();
  if (failure === 'error') m.recorders[0].onerror?.();
  m.dispose();
  m.recorders[0]?.onstop?.();
  m.released();
  expect(m.save).not.toHaveBeenCalled();
  expect(m.fallback).toHaveBeenCalledTimes(['start', 'construct'].includes(failure) ? 1 : 0);
});

it('includes final chunks exactly once, isolated by recorder, and guards late insertion', async () => {
  const m = setup();
  for (const index of [0, 1]) {
    const pending = m.toggle();
    m.grant();
    await pending;
    const recorder = m.recorders[index];
    await m.toggle();
    recorder.ondataavailable?.({ data: new Blob([new Uint8Array(index + 1)]) });
    recorder.onstop?.();
    recorder.onstop?.();
    const [blob, current] = m.save.mock.calls[index];
    expect(blob.size).toBe(index + 1);
    expect(blob.type).toBe('audio/ogg');
    expect(current()).toBe(true);
  }
  m.dispose();
  expect(m.save).toHaveBeenCalledTimes(2);
  expect(m.save.mock.calls[1][1]()).toBe(false);
});
