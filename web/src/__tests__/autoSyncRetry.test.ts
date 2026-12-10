import { describe, expect, it } from 'vitest';

import { autoSyncRetryDelayMs } from '../context/autoSyncRetry';

describe('auto-sync retry schedule', () => {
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
