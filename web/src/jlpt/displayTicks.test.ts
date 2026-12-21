import { afterEach, expect, it, vi } from 'vitest';
import { displayTicks } from './displayTicks';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each([500, 1000, 60000])('suspends %i ms ticks and samples the original clock on return', ms => {
  vi.useFakeTimers();
  const page = Object.assign(new EventTarget(), { hidden: true });
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', globalThis);
  const show = (hidden: boolean) => {
    page.hidden = hidden;
    page.dispatchEvent(new Event('visibilitychange'));
  };
  for (let n = 0; n < 30; n++) {
    const sample = vi.fn(() => Date.now());
    const dispose = displayTicks(sample, ms);
    expect(vi.getTimerCount()).toBe(0);
    show(false);
    vi.advanceTimersByTime(ms);
    show(true);
    vi.advanceTimersByTime(ms * 3);
    expect(sample).toHaveBeenCalledTimes(2);
    show(false);
    expect(sample).toHaveLastReturnedWith(Date.now());
    expect(vi.getTimerCount()).toBe(1);
    dispose();
    show(true);
    show(false);
    expect(sample).toHaveBeenCalledTimes(3);
    show(true);
  }
});
