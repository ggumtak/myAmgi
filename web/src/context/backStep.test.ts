import { afterEach, expect, it, vi } from 'vitest';
import { backStep, markTabEntry } from './backStep';

afterEach(() => vi.unstubAllGlobals());

it('goes from a tab to 학습, then out, and keeps the real way back from other pages', () => {
  const history = { state: { amgiSettingsFromList: true } as unknown, length: 5,
    replaceState(state: unknown) { this.state = state; } };
  vi.stubGlobal('window', { location: { hash: '#/stats' }, history });
  expect(backStep(false, history)).toBe('history');
  markTabEntry('#/settings'); // The address did not change, so this is another page's entry.
  expect(backStep(false, history)).toBe('history');
  markTabEntry('#/stats');
  expect(history.state).toMatchObject({ amgiSettingsFromList: true });
  expect(backStep(false, history)).toBe('home');
  expect(backStep(true, history)).toBe('exit');
  expect(backStep(false, { state: null, length: 1 })).toBe('fallback');
});
