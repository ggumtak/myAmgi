import { describe, expect, it, vi } from 'vitest';

import { autoSyncRetryDelayMs, deckOptionsSync } from '../context/autoSyncRetry';

describe('auto-sync retry schedule', () => {
  it('keeps one pending deck upload and rechecks busy, logout, full sync and teardown', () => {
    vi.useFakeTimers();
    try {
      const status = { loggedIn: true, running: true, needsFullSync: false };
      let busy = false;
      const sync = vi.fn();
      const pending = deckOptionsSync(() => status, () => busy, sync);
      for (let i = 0; i < 4; i++) pending.request();
      expect(vi.getTimerCount()).toBe(1);
      status.running = false;
      busy = true;
      vi.advanceTimersByTime(3000);
      expect(sync).not.toHaveBeenCalled();
      busy = false;
      vi.runAllTimers();
      expect(sync).toHaveBeenCalledOnce();
      for (const stop of ['logout', 'full', 'unmount', 'limit']) {
        Object.assign(status, { loggedIn: true, running: true, needsFullSync: false });
        pending.request();
        expect(vi.getTimerCount()).toBe(1);
        status.running = stop === 'limit';
        status.loggedIn = stop !== 'logout';
        status.needsFullSync = stop === 'full';
        if (stop === 'unmount') pending.cancel();
        vi.advanceTimersByTime(30_000);
        expect(vi.getTimerCount()).toBe(0);
        expect(sync).toHaveBeenCalledOnce();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('backs off and then gives up', () => {
    const delays: number[] = [];
    for (let attempt = 0; ; attempt++) {
      const d = autoSyncRetryDelayMs(attempt);
      if (d === null) break;
      delays.push(d);
    }
    expect(delays.length).toBeGreaterThanOrEqual(3);
    expect(delays[0]).toBeLessThanOrEqual(5_000);
    expect([...delays].sort((a, b) => a - b)).toEqual(delays);
    expect(autoSyncRetryDelayMs(delays.length + 3)).toBeNull();
  });
});
