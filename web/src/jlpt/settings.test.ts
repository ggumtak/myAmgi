import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getConfigJson, setConfigJson } from '../anki/config';
import {
  goalClock, bookMinutes, bookPatch, dailyPatch, DEFAULT_DAILY, DEFAULT_GOAL, readDaily, readGoal, saveGoal, saveSettings,
} from './settings';

vi.mock('../anki/config', () => ({ getConfigJson: vi.fn(), setConfigJson: vi.fn() }));

beforeEach(() => vi.resetAllMocks());

describe('JLPT settings', () => {
  it('leaves local preferences untouched if the goal cannot be written', async () => {
    const write = vi.fn();
    vi.mocked(setConfigJson).mockRejectedValueOnce(new Error('offline'));
    await expect(saveSettings(DEFAULT_GOAL, { ...DEFAULT_GOAL, level: 'N2' },
      { 'jlpt.minutes': 210 }, vi.fn(), write)).rejects.toThrow('offline');
    expect(write).not.toHaveBeenCalled();
  });

  it('only writes goal fields and their timestamp on a real change and reads them back', async () => {
    vi.mocked(getConfigJson).mockResolvedValueOnce(null);
    expect(await readGoal()).toEqual({ level: 'N3', examDate: '2027-07-04' });
    expect(await saveGoal(DEFAULT_GOAL, { ...DEFAULT_GOAL })).toBe(false);
    expect(setConfigJson).not.toHaveBeenCalled();
    const goal = { level: 'N2', examDate: '2028-07-02' } as const;
    await saveGoal(DEFAULT_GOAL, { ...goal, ...DEFAULT_DAILY });
    expect(setConfigJson).toHaveBeenCalledExactlyOnceWith('myamgi.jlpt.v1', { ...goal, savedAt: expect.any(Number) });
    vi.mocked(getConfigJson).mockResolvedValue(vi.mocked(setConfigJson).mock.calls[0][1]);
    const { signal } = new AbortController();
    expect(await readGoal(signal)).toMatchObject({ ...goal, savedAt: expect.any(Number) });
    expect(goalClock('a', goal, 100)).toBe(100);
    expect(goalClock('a', goal, 200)).toBe(100);
    expect(goalClock('a', { ...goal, savedAt: 300 })).toBe(300);
    expect(readDaily({ 'jlpt.minutes': 120 }).minutes).toBe(120);
    expect(getConfigJson).toHaveBeenLastCalledWith('myamgi.jlpt.v1', signal);
  });

  it('rejects invalid dates and never repairs bad or unavailable configuration by writing it', async () => {
    vi.mocked(getConfigJson).mockResolvedValueOnce({ level: 'N6', examDate: '2027-02-29' })
      .mockRejectedValueOnce(new Error('offline'));
    expect(await readGoal()).toEqual(DEFAULT_GOAL);
    await expect(readGoal()).rejects.toThrow('offline');
    await expect(saveGoal(DEFAULT_GOAL, { ...DEFAULT_GOAL, examDate: '2027-02-29' })).rejects.toThrow();
    expect(setConfigJson).not.toHaveBeenCalled();
  });

  it('keeps all editable daily defaults local, including hiding and restoring home', () => {
    expect(readDaily({})).toEqual({ kanjiWeekly: 105, words: 16, grammar: 2, weeks: 4, minutes: 210, showHome: true });
    const next = { kanjiWeekly: 140, words: 0, grammar: 3, weeks: 0, minutes: 160, showHome: false };
    const patch = dailyPatch(DEFAULT_DAILY, next);
    expect(readDaily(patch)).toEqual(next);
    expect(patch['jlpt.kanjiWeekly']).toBe(140);
    expect(readDaily({ 'jlpt.kanjiWeekly': 0 }).kanjiWeekly).toBe(105);
    expect(readDaily({ ...patch, 'jlpt.showHome': true }).showHome).toBe(true);
    expect(readDaily({ 'jlpt.words': 1.5, 'jlpt.grammar': -1, 'jlpt.minutes': 0, 'jlpt.weeks': '3' }))
      .toEqual(DEFAULT_DAILY);
    expect(dailyPatch(next, next)).toEqual({});
    expect(setConfigJson).not.toHaveBeenCalled();
  });

  it('can check and undo one study day independently of earlier book checks', () => {
    const first = bookPatch({}, '2026-12-18', 35);
    const second = bookPatch(first, '2026-12-19', 60);
    expect(bookMinutes(first, '2026-12-19')).toBe(0);
    expect(bookMinutes(second, '2026-12-19')).toBe(60);
    expect(bookPatch(second, '2026-12-19', 0)).toEqual(first);
    expect(setConfigJson).not.toHaveBeenCalled();
  });
});
