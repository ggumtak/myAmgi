import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getConfigJson, setConfigJson } from '../anki/config';
import {
  goalClock, bookMinutes, bookPatch, dailyPatch, morePatch, DEFAULT_DAILY, DEFAULT_GOAL, openGoalDraft, readDaily, readGoal, saveGoal,
  saveSettings, syncGoalDraft,
} from './settings';
import { clockPatch, CLOCK_PREF, readClock } from './homePrefs';

vi.mock('../anki/config', () => ({ getConfigJson: vi.fn(), setConfigJson: vi.fn() }));

beforeEach(() => vi.resetAllMocks());

describe('JLPT settings', () => {
  it('shares a failed home clock with Today until one explicit retry succeeds', async () => {
    const now = Date.now() - 1000;
    const home = goalClock('2001', DEFAULT_GOAL, {}, now).writer!;
    let finish!: (ok: boolean) => void;
    const patch = vi.fn().mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }))
      .mockResolvedValue(true);
    const first = home.save(patch);
    const today = goalClock('2001', DEFAULT_GOAL, {}, now + 100).writer!;
    const changed = vi.fn();
    const unsubscribe = today.subscribe(changed);
    const second = today.save(patch);
    finish(false);
    expect(await Promise.all([first, second])).toEqual([false, false]);
    expect(today.failed()).toBe(true);
    expect(await today.save(patch)).toBe(false);
    expect(patch).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenCalledOnce();
    unsubscribe();
    expect(await today.save(patch, true)).toBe(true);
    expect(home.failed()).toBe(false);
    expect(changed).toHaveBeenCalledOnce();
    expect(await today.save(patch, true)).toBe(true);
    expect(patch).toHaveBeenCalledTimes(2);
    expect(readClock(patch.mock.calls[1][0]({}), '2001', DEFAULT_GOAL, now)).toBe(now);
    expect(setConfigJson).not.toHaveBeenCalled();
  });

  it('bounds the memory fallback to 32 recent clocks and rejects time travel', () => {
    const now = Date.now() - 1000;
    const active = goalClock('3001', DEFAULT_GOAL, {}, now);
    goalClock('3002', DEFAULT_GOAL, {}, now);
    for (let i = 3; i < 33; i++) goalClock(String(3000 + i), DEFAULT_GOAL, {}, now);
    expect(goalClock('3001', DEFAULT_GOAL, {}, now + 10).at).toBe(active.at);
    goalClock('3033', DEFAULT_GOAL, {}, now);
    expect(goalClock('3002', DEFAULT_GOAL, {}, now + 20).at).toBe(now + 20);
    expect(goalClock('3001', DEFAULT_GOAL, {}, now - 50).at).toBe(now - 50);
    const future = { [CLOCK_PREF]: { entries: [{ ...DEFAULT_GOAL, stamp: '3001', at: Date.now() + 60000 }] } };
    expect(readClock(clockPatch(future, '3001', DEFAULT_GOAL, now), '3001', DEFAULT_GOAL, now)).toBe(now);
    expect(setConfigJson).not.toHaveBeenCalled();
  });

  it('leaves local preferences untouched if the goal cannot be written', async () => {
    const write = vi.fn();
    vi.mocked(setConfigJson).mockRejectedValueOnce(new Error('offline'));
    await expect(saveSettings(DEFAULT_GOAL, { ...DEFAULT_GOAL, level: 'N2' },
      { 'jlpt.minutes': 210 }, vi.fn(), write)).rejects.toThrow('offline');
    expect(write).not.toHaveBeenCalled();
  });

  it('never writes back the opened goal over one synced in while the sheet is open', async () => {
    const opened = { level: 'N2', examDate: '2027-07-04', savedAt: 1 } as const;
    const synced = { level: 'N1', examDate: '2027-12-05', savedAt: 2 } as const;
    const write = vi.fn().mockResolvedValue(true);
    const bump = vi.fn();
    // Only minutes were edited; the fields still hold the opened goal while the prop moved on.
    expect(await saveSettings(synced, opened, { 'jlpt.minutes': 90 }, bump, write, opened)).toBe(true);
    expect(setConfigJson).not.toHaveBeenCalled();
    expect(bump).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledExactlyOnceWith({ 'jlpt.minutes': 90 });
    // Untouched fields follow the synced goal, so a later save compares like with like.
    const draft = openGoalDraft(opened);
    expect(syncGoalDraft(draft, { ...opened, savedAt: 3 })).toBe(draft);
    const refreshed = syncGoalDraft(draft, synced);
    expect(refreshed).toEqual({ opened: synced, level: 'N1', examDate: '2027-12-05' });
    expect(await saveSettings(synced, refreshed, {}, bump, write, refreshed.opened)).toBe(true);
    expect(setConfigJson).not.toHaveBeenCalled();
    // Only the level was edited. The new exam date belongs to the synced goal.
    const edited = { ...draft, level: 'N3' } as const;
    expect(syncGoalDraft(edited, synced)).toEqual({ opened: synced, level: 'N3', examDate: synced.examDate });
    vi.mocked(getConfigJson).mockResolvedValueOnce(synced);
    await saveSettings(synced, edited, {}, bump, write, edited.opened);
    expect(setConfigJson).toHaveBeenCalledExactlyOnceWith('myamgi.jlpt.v1',
      { level: 'N3', examDate: synced.examDate, savedAt: expect.any(Number) });
    expect(bump).toHaveBeenCalledOnce();
  });

  it('preserves a synced level even if the prop is still refreshing when a date edit is saved', async () => {
    const opened = { level: 'N1', examDate: '2027-07-04' } as const;
    const latest = { ...opened, level: 'N2', savedAt: 123 } as const;
    const dateOnly = { ...openGoalDraft(opened), examDate: '2027-12-05' };
    const rebased = syncGoalDraft(dateOnly, latest);
    expect(rebased).toEqual({ ...dateOnly, opened: latest, level: 'N2' });
    expect(syncGoalDraft(rebased, latest)).toBe(rebased);
    const bump = vi.fn();
    vi.mocked(getConfigJson).mockResolvedValueOnce(latest);
    await saveSettings(opened, dateOnly, {}, bump, vi.fn());
    expect(setConfigJson).toHaveBeenCalledExactlyOnceWith('myamgi.jlpt.v1',
      { level: 'N2', examDate: dateOnly.examDate, savedAt: expect.any(Number) });
    expect(bump).toHaveBeenCalledOnce();
  });

  it('does not reset savedAt on a repeated save or read the goal for a daily-only edit', async () => {
    const opened = { level: 'N3', examDate: '2027-07-04' } as const;
    const selected = { ...opened, level: 'N2' } as const;
    const bump = vi.fn();
    const write = vi.fn().mockResolvedValue(true);
    await saveSettings(opened, opened, { 'jlpt.minutes': 90 }, bump, write);
    expect(getConfigJson).not.toHaveBeenCalled();
    // A sync (or the preceding save before a device prefs failure) already stored the edit.
    vi.mocked(getConfigJson).mockResolvedValueOnce({ ...selected, savedAt: 123 });
    await saveSettings(opened, selected, {}, bump, write);
    expect(setConfigJson).not.toHaveBeenCalled();
    expect(bump).not.toHaveBeenCalled();
    vi.mocked(getConfigJson).mockRejectedValueOnce(Error('read failed'));
    await expect(saveSettings(opened, selected, {}, bump, write)).rejects.toThrow('read failed');
    expect(setConfigJson).not.toHaveBeenCalled();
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
    expect(goalClock('1', goal, undefined, 100).at).toBe(100);
    expect(goalClock('1', goal, undefined, 200).at).toBe(100);
    expect(goalClock('1', { ...goal, savedAt: 300 }).at).toBe(300);
    expect(readDaily({ 'jlpt.minutes': 120 }).minutes).toBe(120);
    expect(getConfigJson).toHaveBeenLastCalledWith('myamgi.jlpt.v1', signal);
  });

  it('keeps first observation across ports without saving a goal', () => {
    const goal = { level: 'N2', examDate: '2027-07-04' } as const;
    const stamp = '1700000000';
    const now = Date.now() - 60_000;
    const legacyKey = ['jlpt.goalClock', stamp, goal.level, goal.examDate].join('/');
    const unrelated = { 'jlpt.minutes': 120, 'theme': 'dark' };
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      clear: () => store.clear(),
    });
    try {
      // Origin A: legacy local observation is imported once into host prefs.
      localStorage.setItem(legacyKey, String(now - 5000));
      const first = goalClock(stamp, goal, unrelated, now);
      expect(first).toMatchObject({ at: now - 5000, hosted: false });
      const patch = clockPatch(unrelated, stamp, goal, first.at);
      const prefs = { ...unrelated, ...patch };
      expect(readClock(prefs, stamp, goal, now)).toBe(now - 5000);
      expect(clockPatch(prefs, stamp, goal, now)).toEqual({});
      // Origin B: empty localStorage, fresh memory. The host copy wins over a new observation.
      localStorage.clear();
      const other = { ...goal, examDate: '2027-12-05' };
      expect(goalClock(stamp, goal, prefs, now + 1000)).toEqual({ at: now - 5000, hosted: true });
      expect(localStorage.getItem(legacyKey)).toBeNull();
      // A collection savedAt still takes precedence, and a new triple starts at its own first observation.
      expect(goalClock(stamp, { ...goal, savedAt: 42 }, prefs).at).toBe(42);
      expect(goalClock(stamp, other, prefs, now + 2000)).toMatchObject({ at: now + 2000, hosted: false });
      // A failed host write leaves the in-memory clock stable for the session.
      expect(goalClock(stamp, other, prefs, now + 9000).at).toBe(now + 2000);
      // Corrupt, future, duplicate and extra-field entries are ignored, never repaired by a reset.
      const corrupt = { [CLOCK_PREF]: { entries: [
        { stamp, level: 'N2', examDate: '2027-07-04', at: now + 1 },
        { stamp: '01', level: 'N2', examDate: '2027-07-04', at: 5 },
        { stamp, level: 'N6', examDate: '2027-07-04', at: 5 },
        { stamp, level: 'N2', examDate: '2027-02-30', at: 5 },
        { stamp, level: 'N2', examDate: '2027-07-04', at: 7, extra: 1 },
        { stamp, level: 'N2', examDate: '2027-07-04', at: 1.5 },
        { stamp, level: 'N2', examDate: '2027-07-04', at: 9 },
        { stamp, level: 'N2', examDate: '2027-07-04', at: 10 },
      ] } };
      expect(readClock(corrupt, stamp, goal, now)).toBe(9);
      expect(clockPatch(corrupt, stamp, goal, now)).toEqual({});
      expect(readClock({ [CLOCK_PREF]: 'bad' }, stamp, goal, now)).toBeUndefined();
      // Bounded to 32 triples: the newest observations stay and the active triple is never evicted.
      const many = { [CLOCK_PREF]: { entries: Array.from({ length: 40 }, (_, i) =>
        ({ stamp: String(i + 1), level: 'N3', examDate: '2027-07-04', at: 1000 + i })) } };
      const bounded = clockPatch(many, stamp, goal, 50) as { [CLOCK_PREF]: { entries: { stamp: string; at: number }[] } };
      expect(bounded[CLOCK_PREF].entries).toHaveLength(32);
      expect(bounded[CLOCK_PREF].entries.at(-1)).toMatchObject({ stamp, at: 50 });
      expect(Math.min(...bounded[CLOCK_PREF].entries.slice(0, -1).map(e => e.at))).toBe(1009);
      expect(Object.keys(patch)).toEqual([CLOCK_PREF]);
      expect(setConfigJson).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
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
    expect(readDaily({})).toEqual({ kanjiWeekly: 105, words: 16, grammar: 2, weeks: 4, minutes: 210, showHome: true, reviewCap: 100 });
    const next = { kanjiWeekly: 140, words: 0, grammar: 3, weeks: 0, minutes: 160, showHome: false, reviewCap: 0 };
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

  it('adds a portion for one day, once however often the same screen writes it', () => {
    const portion = { size: 100, goal: 100, done: 98, rest: 400, limited: 0, held: [1] };
    const patch = morePatch('2026-12-29', portion);
    expect(morePatch('2026-12-29', portion)).toEqual(patch);
    expect(readDaily(patch).more).toEqual({ day: '2026-12-29', cards: 100 });
    // Reviews answered elsewhere went past the portion, so 100 more start from there.
    expect(readDaily(morePatch('2026-12-29', { ...portion, done: 150 })).more?.cards).toBe(150);
    for (const more of [null, 3, { day: 'x', cards: 5 }, { day: '2026-12-29', cards: -1 }]) {
      expect(readDaily({ 'jlpt.reviewMore': more } as never).more).toBeUndefined();
    }
  });

  it('saves only edited device fields when a higher weekly pace arrives while the sheet is open', () => {
    const latest = { ...DEFAULT_DAILY, kanjiWeekly: 210, showHome: false };
    expect(dailyPatch(latest, {})).toStrictEqual({});
    expect(dailyPatch(latest, { minutes: 180, words: 0 })).toStrictEqual({
      'jlpt.minutes': 180, 'jlpt.words': 0,
    });
    expect(dailyPatch(latest, { showHome: true })).toStrictEqual({ 'jlpt.showHome': true });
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
