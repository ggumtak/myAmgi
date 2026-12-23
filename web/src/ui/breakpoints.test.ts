import { afterEach, expect, it, vi } from 'vitest';
import { keyHint } from './breakpoints';

afterEach(() => vi.unstubAllGlobals());

it('names keyboard shortcuts only where there may be a keyboard', () => {
  for (const [touch, shown] of [[true, ''], [false, ' (Ctrl+Z)']] as const) {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: touch }) });
    expect(keyHint(' (Ctrl+Z)')).toBe(shown);
  }
});
