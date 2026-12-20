import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { graphs } from '../anki/stats';
import { searchNoteIds } from '../anki/search';
import { historyRead, historyUpdate, MilestoneHistory, MilestoneSheet, otherLevels } from './Milestones';
import { OPTIONAL_DEADLINE_MS } from './optionalRead';
import { earnedMilestones, longestStudyStreak, milestoneUpdate } from './milestoneLogic';
import { bookPatch } from './settings';
import type { ProgressRow } from './plan';

vi.mock('../anki/stats', () => ({ graphs: vi.fn() }));
vi.mock('../anki/search', () => ({ searchNoteIds: vi.fn() }));

const row = (label: string, started: number, remaining: number, course: ProgressRow['course'] = 'words'): ProgressRow => ({
  label, course, started, remaining, introduced: 0,
  counts: { unseen: remaining, learning: 0, review: started, mature: 0, suspended: 0 },
});
const exam = (finished?: number) => ({ mode: 'exam' as const, finished, day: '2026-12-19' });
const sheet = (update: ReturnType<typeof milestoneUpdate>) =>
  renderToStaticMarkup(<MilestoneSheet update={update} close={() => {}} />);

describe('JLPT milestones', () => {
  it('combines N5 children, counts grammar separately and never rewards an empty level', () => {
    const rows = [row('N5 기본', 4, 0), row('N5 추가', 0, 2), row('N4', 0, 0), row('N5', 2, 0, 'grammar')];
    const ids = earnedMilestones(rows, 'N3', 0, []).map(m => m.id);
    expect(ids).toContain('grammarN5');
    expect(ids).not.toContain('wordsN5');
    expect(ids).not.toContain('wordsN4');
    rows[1] = row('N5 추가', 2, 0);
    const completed = earnedMilestones(rows, 'N3', 0, []);
    expect(completed.find(m => m.id === 'wordsN5')?.title).toBe('N5 단어 6개 완주');
    expect(completed.filter(m => m.id.startsWith('goal')).map(m => m.id))
      .toEqual(['goalN3.100', 'goalN3.75', 'goalN3.50', 'goalN3.25']);
  });

  it('uses exact started percentages for the current target, independent of retention', () => {
    expect(earnedMilestones([row('N4', 249, 751)], 'N4', 0, [])).toEqual([]);
    expect(earnedMilestones([row('N4', 250, 750)], 'N4', 0, []).map(m => m.id)).toEqual(['goalN4.25']);
    expect(earnedMilestones([row('N4', 250, 750)], 'N3', 0, []).map(m => m.id)).toEqual(['goalN3.25']);
    expect(earnedMilestones([], 'N5', 0, [])).toEqual([]);
    expect(earnedMilestones([row('N4', 1, 99)], 'N4', 0, [], [{ course: 'words', level: 'N2', count: 2000 }]))
      .toEqual([{ id: 'wordsN2', title: 'N2 단어 2,000개 완주' }]);
  });

  it('counts one study day across reviews, book checks and both runner modes across years', () => {
    const day = '2027-01-02';
    const reviews = { '-6': { young: 1 }, '-5': { mature: 2 }, '-2': { learn: 1 } };
    const attempts = [
      { day: '2026-12-29', mode: 'practice' as const },
      { day: '2026-12-30', mode: 'exam' as const },
      { day, mode: 'practice' as const },
    ];
    const prefs = bookPatch({}, '2027-01-01', 30);
    expect(longestStudyStreak(day, reviews, [...attempts, ...attempts], prefs)).toBe(7);
    expect(longestStudyStreak(day, reviews, attempts, bookPatch(prefs, '2027-01-01', 0))).toBe(5);
    const old = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [-510 + i, { learn: 1 }]));
    const longest = longestStudyStreak(day, old, [], {});
    expect(earnedMilestones([], 'N3', longest, []).map(m => m.id)).toEqual(['streak100', 'streak30', 'streak7']);
  });

  it('ignores future days, malformed dates and offsets without reviews', () => {
    const reviews = { '-1': { learn: 2 }, '0': { learn: 0 }, '1': { learn: 1 } };
    expect(longestStudyStreak('2027-01-02', reviews, [
      { day: '2027-01-03', mode: 'practice' }, { day: '', mode: 'exam' },
    ], {})).toBe(1);
  });

  it('requires a completed timed set even for a zero score, and includes both exact cutoffs', () => {
    const ids = (score?: number) => earnedMilestones([], 'N3', 0, [
      exam(score), { mode: 'practice', day: '2026-12-19', finished: 100 }, exam(),
    ]).map(m => m.id);
    expect(ids()).toEqual([]);
    expect(ids(0)).toEqual(['exam']);
    expect(ids(69)).toEqual(['exam']);
    expect(ids(70)).toEqual(['exam70', 'exam']);
    expect(ids(80)).toEqual(['exam80', 'exam70', 'exam']);
  });

  it('groups all retroactive awards once and retains them through a shorter streak or changed goal', () => {
    const earned = earnedMilestones([row('N5', 15, 5)], 'N3', 30, []);
    const intro = milestoneUpdate(undefined, earned);
    expect(intro.first).toBe(true);
    expect(intro.fresh).toHaveLength(5);
    const markup = sheet(intro);
    expect(markup.match(/role="dialog"/g)).toHaveLength(1);
    expect(markup).toContain('지금까지의 달성 기록');
    for (const item of earned) expect(markup).toContain(item.title);
    const repeat = milestoneUpdate(intro.history, earned);
    expect(repeat.first).toBe(false);
    expect(repeat.fresh).toEqual([]);
    expect(sheet(repeat)).toBe('');
    const after = milestoneUpdate(repeat.history, earnedMilestones([], 'N1', 0, [exam(70)]));
    expect(after.fresh.map(m => m.id)).toEqual(['exam70', 'exam']);
    expect(sheet(after)).toContain('새 기록을 세웠어요');
    expect(sheet(after)).not.toContain('30일 연속');
    expect(after.history).toHaveLength(7);
    expect(milestoneUpdate(after.history, earned).fresh).toEqual([]);
    expect(renderToStaticMarkup(<MilestoneHistory history={after.history} />)).toContain('달성 기록');
  });

  it('distinguishes an empty first visit from a newly earned achievement', () => {
    const intro = milestoneUpdate(undefined, []);
    expect(intro).toEqual({ first: true, fresh: [], history: [] });
    expect(sheet(intro)).toBe('');
    const newRecord = milestoneUpdate(intro.history, earnedMilestones([], 'N3', 7, []));
    expect(newRecord.first).toBe(false);
    expect(newRecord.fresh.map(m => m.id)).toEqual(['streak7']);
  });

  it('does not queue another level search after leaving progress', async () => {
    const controller = new AbortController();
    vi.mocked(searchNoteIds).mockReset().mockResolvedValue([]);
    const reading = otherLevels('N2', controller.signal);
    expect(searchNoteIds).toHaveBeenCalledTimes(2);
    controller.abort();
    await expect(reading).rejects.toBe(controller.signal.reason);
    expect(searchNoteIds).toHaveBeenCalledTimes(2);
  });

  it('keeps concurrent history screens and their cancellation independent', async () => {
    vi.mocked(graphs).mockReset().mockResolvedValue({ reviews: { count: {} } } as never);
    vi.mocked(searchNoteIds).mockReset().mockResolvedValue([]);
    const progress = { rows: [], days: 0 };
    const first = historyRead(progress, 'N2', 'A');
    const second = historyRead(progress, 'N1', 'B');
    const leave = first.subscribe(() => {});
    const both = Promise.all([first.load(), second.load()]);
    leave();
    await both;
    expect(first.get().value).toBeUndefined();
    expect(second.get().value).toEqual({ progress, counts: {}, other: [] });
    expect(graphs).toHaveBeenCalledTimes(2);
  });

  it('partial history cannot award or persist', async () => {
    const progress = { rows: [row('N5', 50, 0), row('N4', 300, 0)], days: 10 };
    const base = { progress, goal: 'N3' as const, day: '2026-12-19', attempts: [], prefs: {} };
    // Failed or mismatched history yields no update, so nothing is celebrated or written.
    expect(historyUpdate({ ...base, loaded: undefined })).toBeNull();
    expect(historyUpdate({ ...base, loaded: { progress: { ...progress }, counts: undefined, other: [] } })).toBeNull();
    const complete = historyUpdate({ ...base, loaded: { progress, counts: undefined, other: [] } });
    expect(complete?.fresh.map(m => m.id)).toContain('wordsN5');

    vi.useFakeTimers();
    try {
      // One slow level search fails the whole history at the deadline. No partial counts resolve.
      vi.mocked(graphs).mockResolvedValue({ reviews: { count: {} } } as never);
      vi.mocked(searchNoteIds).mockImplementation(query => String(query).includes('N1')
        ? new Promise(() => {}) : Promise.resolve([] as never));
      const source = historyRead(progress, 'N3');
      const slow = source.load();
      await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS);
      await slow;
      expect(source.get()).toEqual({ pending: false, failed: true, reason: 'timeout' });
      // Retry reads again instead of reusing the failed promise.
      vi.mocked(searchNoteIds).mockResolvedValue([] as never);
      await source.retry();
      expect(source.get().value).toEqual({ progress, counts: {}, other: [] });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
