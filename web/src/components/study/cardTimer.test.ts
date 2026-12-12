import { describe, expect, it } from 'vitest';
import { recordedAnswerMs } from '../../anki';
import { CardTimer } from './cardTimer';

describe('card stopwatch', () => {
  it('counts active intervals even if repaint callbacks were delayed', () => {
    let now = 340;
    const t = new CardTimer(() => now);
    now += 1000;
    expect(t.elapsed()).toBe(0);
    t.setRunning(true);
    now += 1250;
    t.setRunning(true);
    now += 7823;
    expect(t.elapsed()).toBe(9073);
    t.setRunning(false);
    now += 49_000;
    t.setRunning(false);
    expect(t.elapsed()).toBe(9073);
    t.setRunning(true);
    now += 927;
    expect(t.elapsed()).toBe(10000);
    t.reset();
    expect(t.elapsed()).toBe(0);
  });
  it('keeps showing time beyond the recording limit and logs only the configured maximum', () => {
    let now = 0;
    const t = new CardTimer(() => now);
    t.setRunning(true);
    now = 135_279.6;
    expect(recordedAnswerMs(t.elapsed(), 60)).toBe(60000);
    expect(recordedAnswerMs(t.elapsed(), 180)).toBe(135280);
    expect(t.elapsed()).toBe(now);
  });
});
