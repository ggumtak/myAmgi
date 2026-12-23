import { describe, expect, it } from 'vitest';
import { recordedAnswerMs } from '../../anki';
import { CardTimer, recallDisplay } from './cardTimer';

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
  it('freezes immediately on reveal, even between repaints and across hide/resume', () => {
    let now = 123;
    const t = new CardTimer(() => now);
    t.setRunning(true);
    now += 1500;
    t.setRunning(false);
    now += 5000;
    t.setRunning(true);
    now += 2499.9;
    t.freezeOnReveal();
    expect(t.frozen).toBe(true);
    now += 900; // Waiting for a typed answer to be compared.
    t.setRunning(false);
    now += 2000;
    t.setRunning(true);
    now += 4300; // Reading the answer before grading.
    t.freezeOnReveal();
    expect(recallDisplay(t.elapsed())).toEqual({ text: '3초', overThreshold: false });
    expect(recordedAnswerMs(t.elapsed(), 60)).toBe(3999);

    t.reset();
    expect(t.frozen).toBe(false);
    expect(t.elapsed()).toBe(0);
    t.setRunning(true);
    now += 4000;
    t.freezeOnReveal();
    expect(recordedAnswerMs(t.elapsed(), 60)).toBe(4000);
    expect(recallDisplay(t.elapsed())).toEqual({ text: '4초', overThreshold: true });
  });

  it('keeps showing time beyond the recording limit and logs only the configured maximum', () => {
    let now = 0;
    const t = new CardTimer(() => now);
    t.setRunning(true);
    now = 135_279.6;
    expect(recordedAnswerMs(t.elapsed(), 60)).toBe(60000);
    expect(recordedAnswerMs(t.elapsed(), 180)).toBe(135280);
    expect(t.elapsed()).toBe(now);
    t.freezeOnReveal();
    expect(recordedAnswerMs(t.elapsed(), 60)).toBe(60000);
    expect(recallDisplay(t.elapsed()).text).toBe('135초');
  });
});

describe('recall time display', () => {
  it.each([
    [0, '0초', false],
    [999.99, '0초', false],
    [1000, '1초', false],
    [3000, '3초', false],
    [3900, '3초', false],
    [3999.99, '3초', false],
    [4000, '4초', true],
    [4999.99, '4초', true],
    [5000, '5초', true],
  ])('shows completed seconds at %d ms', (ms, text, overThreshold) => {
    expect(recallDisplay(ms)).toEqual({ text, overThreshold });
  });
  it('keeps the recall time of an answer that is shown again', () => {
    let now = 0;
    const t = new CardTimer(() => now);
    t.setRunning(true);
    now += 700;
    t.restore(2345);
    now += 9000;
    t.setRunning(true);
    now += 9000;
    expect([t.frozen, t.elapsed()]).toEqual([true, 2345]);
    t.reset();
    expect([t.frozen, t.elapsed()]).toEqual([false, 0]);
  });
});
