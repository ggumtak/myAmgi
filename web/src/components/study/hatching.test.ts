import { describe, expect, it, vi } from 'vitest';
import {
  APPEARANCES, FRIENDS, collected, earnedEggs, eggProgress, friendForEgg, friendsToday,
  hatchEggs, homeCompanion, metToday, readAlbum, readDraws, visit,
} from './hatching';
import { computeHomeStreakMetrics } from '../decks/deckListLogic';
import { addDailyReview, reloadDailyReviews } from './dailyReviews';
import { getHomeStreak, setHomeStreak } from '../../ui/homeStreak';
import * as anki from '../../anki';

const day = '2026-12-16';

describe('five eggs per book', () => {
  it.each([
    [0, 0, 10, 10], [9, 0, 1, 10], [10, 1, 15, 15],
    [24, 1, 1, 15], [25, 2, 20, 20], [44, 2, 1, 20], [45, 3, 25, 25],
    [69, 3, 1, 25], [70, 4, 30, 30], [99, 4, 1, 30], [100, 5, 10, 10],
    [109, 5, 1, 10], [110, 6, 15, 15], [599, 29, 1, 30], [600, 30, 10, 10],
    [1_000_000_000, 50_000_000, 10, 10], [Number.MAX_SAFE_INTEGER, 450_359_962_737_049, 9, 30],
  ])('counts %i settled ratings without a daily cap', (work, earned, remaining, steps) => {
    expect(earnedEggs(work)).toBe(earned);
    expect(eggProgress(work, 0)).toMatchObject({
      earned, ready: earned, remaining, steps, filled: steps - remaining, nextGolden: (earned + 1) % 5 === 0,
      page: work % 100, books: Math.floor(work / 100), slot: earned % 5,
    });
    expect(eggProgress(work, earned).next).toBeNull();
  });

  it('rejects malformed counts and never reduces the number opened', () => {
    for (const invalid of [NaN, Infinity, -1, 20.5, '200', null, undefined, {}, [200]]) {
      expect(eggProgress(invalid, invalid)).toEqual(eggProgress(0, 0));
      expect(eggProgress(25, invalid)).toMatchObject({ hatched: 0, ready: 2 });
    }
    expect(eggProgress(9, 1)).toMatchObject({ hatched: 1, ready: 0 });
  });

  it('changes growth at one and two thirds of each egg', () => {
    for (const [start, steps] of [[0, 10], [10, 15], [25, 20], [45, 25], [70, 30], [100, 10]]) {
      const first = start + Math.ceil(steps / 3);
      const second = start + Math.ceil(steps * 2 / 3);
      expect([first - 1, first, second - 1, second, start + steps].map(n =>
        eggProgress(n, 0).stage)).toEqual([0, 1, 1, 2, 0]);
    }
  });

  it('keeps the old six in their original order for migration only', () => {
    expect(friendsToday(day)).toEqual(['곰', '고양이', '펭귄', '토끼', '여우', '개구리']);
    expect(friendsToday(day)).toEqual(friendsToday(day));
    expect(friendsToday(day)).not.toEqual(friendsToday('2026-12-17'));
  });

  it('uses the start date and lane 1, favoring the least seen in the first three and every fifth', () => {
    const draws: Record<string, number> = {};
    const sequence = [];
    for (let k = 1; k <= 30; k++) {
      const friend = friendForEgg(20261216, k, draws);
      expect(friendForEgg(20261216, k, { ...draws })).toBe(friend);
      expect(eggProgress(600, k - 1).next).toEqual({ number: k, golden: k % 5 === 0, taps: k % 5 ? 3 : 7 });
      if (k <= 3 || k % 5 === 0) {
        expect(draws[friend] ?? 0).toBe(Math.min(...FRIENDS.map(f => draws[f] ?? 0)));
      } else {
        expect(friendForEgg(20261216, k, { [friend]: 500 })).toBe(friend);
      }
      sequence.push(friend);
      draws[friend] = (draws[friend] ?? 0) + 1;
    }
    expect(sequence.slice(0, 10)).toEqual(['개구리', '곰', '고양이', '곰', '토끼', '곰', '개구리', '개구리', '여우', '펭귄']);
    expect(draws).toEqual({ 개구리: 7, 곰: 5, 고양이: 4, 토끼: 5, 여우: 5, 펭귄: 4 });
  });

  it('batches the same sequence as opening one at a time, even across reloads', () => {
    const batch = hatchEggs({}, day, day, 1, 30);
    expect(batch.result).toMatchObject({ total: 30, golden: 6 });
    expect(batch.result.meetings).toHaveLength(6);
    expect(batch.result.meetings.reduce((n, m) => n + m.count, 0)).toBe(30);
    expect(batch.result.meetings.reduce((n, m) => n + m.golden, 0)).toBe(6);
    let saved: Record<string, unknown> = {};
    for (let k = 1; k <= 30; k++) {
      const single = hatchEggs(saved, day, day, k, k);
      expect(single.result.meetings[0].count).toBe(1);
      saved = JSON.parse(JSON.stringify(single.patch));
    }
    expect(saved).toEqual(batch.patch);
    expect(Object.values(readAlbum(saved)).flat()).toEqual(FRIENDS.map(() => day));
    expect(new Set(metToday(day, saved))).toEqual(new Set(FRIENDS));
  });

  it('summarizes a large backlog by friend and counts golden eggs across a split inside a book', () => {
    const whole = hatchEggs({}, day, day, 1, 10_000);
    const part = hatchEggs({}, day, day, 1, 4_999);
    const rest = hatchEggs(part.patch, day, day, 5_000, 10_000);
    expect(rest.patch).toEqual(whole.patch);
    expect(rest.result).toMatchObject({ total: 5_001, golden: 1_001 });
    expect(rest.result.meetings).toHaveLength(FRIENDS.length);
    expect(rest.result.meetings.reduce((n, m) => n + m.golden, 0)).toBe(1_001);
    expect(Object.values(readDraws(rest.patch)).reduce((a, b) => a + b, 0)).toBe(10_000);
  });

  it('keeps the same draw on another day but gives a star on the day of opening', () => {
    const later = '2027-04-30';
    const a = hatchEggs({}, day, day, 1, 8);
    const b = hatchEggs({}, day, later, 1, 8);
    expect(a.result).toEqual(b.result);
    expect(b.patch['friends.draws']).toEqual(a.patch['friends.draws']);
    expect(b.patch['friends.album']['개구리']).toEqual([later]);
    expect(metToday(day, b.patch)).toEqual([]);
    const second = hatchEggs(a.patch, day, later, 9, 50);
    const third = hatchEggs(second.patch, day, '2027-05-01', 51, 100);
    expect(third.result.meetings.find(m => m.friend === '개구리')?.unlocked).toBe(true);
    expect(third.patch['friends.album']['개구리']).toEqual([day, later, '2027-05-01']);
  });

  it('preserves valid crowns, home choices, future names and the actual golden winner on reload', () => {
    const crown = ['2026-10-01', '2026-11-01', '2026-12-01'];
    const home = { friend: '곰', crowned: true };
    const prefs = {
      'friends.home': home,
      'friends.album': { ...Object.fromEntries(FRIENDS.map(f => [f, crown])), 수달: [null, day, day], 'bad.1': [day] },
      'friends.draws': { ...Object.fromEntries(FRIENDS.map(f => [f, 4])), 여우: 'oops', 수달: 10, 'bad.1': 1 },
      'friends.today': { day, names: ['곰', '곰', null, 'bad'] },
    };
    const { patch, result } = hatchEggs(prefs, day, day, 5, 5);
    expect(result.meetings[0]).toMatchObject({ friend: '여우', first: false, unlocked: false });
    expect(patch['friends.album']).toMatchObject({ 곰: crown, 여우: crown, 수달: [day] });
    expect(readDraws(patch)).toMatchObject({ 곰: 4, 여우: 4, 수달: 10 });
    expect('friends.home' in patch).toBe(false);
    expect(homeCompanion({ ...prefs, ...patch })).toEqual(home);
    expect(metToday(day, JSON.parse(JSON.stringify(patch)))).toEqual(['곰', '여우']);
    expect(readDraws({ 'friends.draws': [1] })).toEqual({});
  });
});

describe('daily review counter', () => {
  it('updates progress across reviews in one day and advances the streak once', () => {
    setHomeStreak(computeHomeStreakMetrics({ '-1': { learn: 1 } }, 4, 0));
    addDailyReview();
    addDailyReview();
    expect(getHomeStreak()).toMatchObject({ todayCount: 2, days: 2, bestDays: 2, studiedToday: true });
    expect(getHomeStreak()?.weekDays.at(-1)?.count).toBe(2);
    setHomeStreak(null);
  });

  it('does not increment a stale count while Anki is reloading after undo', async () => {
    const snapshot = (answerCount: number) => ({ rolloverHour: 4, today: { answerCount } } as anki.GraphsResponse);
    let resolve!: (g: anki.GraphsResponse) => void;
    const graphs = vi.spyOn(anki, 'graphs')
      .mockReturnValueOnce(new Promise(done => { resolve = done; }))
      .mockResolvedValueOnce(snapshot(19));
    try {
      setHomeStreak(computeHomeStreakMetrics({}, 4, 19));
      const pending = reloadDailyReviews();
      addDailyReview();
      expect(getHomeStreak()?.todayCount).toBe(19);
      resolve(snapshot(18));
      await pending;
      expect(graphs).toHaveBeenCalledTimes(2);
      expect(getHomeStreak()?.todayCount).toBe(19);
    } finally {
      graphs.mockRestore();
      setHomeStreak(null);
    }
  });
});

describe('keepsakes', () => {
  it('keeps the last daily album from older versions without granting unopened friends', () => {
    const day = '2026-12-10';
    const first = friendsToday(day)[0];
    expect(readAlbum({ 'friends.day': day, 'friends.opened': 1 })).toEqual({ [first]: [day] });
    expect(readAlbum({ 'friends.day': day, 'friends.opened': 0 })).toEqual({});
  });

  it('collects the basic and crowned figures on one and three distinct days', () => {
    const day = '2026-12-11';
    const f = friendsToday(day)[0];
    const once = visit({}, f, day);
    const prefs = { 'friends.day': day, 'friends.opened': 1, 'friends.album': once };
    expect(readAlbum(prefs)).toEqual(once);
    expect(visit(once, f, day)).toBe(once);
    expect(collected(once)).toBe(1);
    const twice = visit(once, f, '2026-12-14');
    const thrice = visit(twice, f, '2026-12-18');
    expect(visit(thrice, f, '2027-01-15')).toBe(thrice);
    expect(collected(twice)).toBe(1);
    expect(collected(thrice)).toBe(2);
    const choice = { friend: f, crowned: true };
    expect(homeCompanion({ 'friends.home': choice }, twice)).toEqual({ ...choice, crowned: false });
    expect(homeCompanion({ 'friends.home': choice }, thrice)).toEqual(choice);
    expect(homeCompanion({ 'friends.home': choice }, {})).toBeNull();
  });

  it('does not lose an earlier day or reroll when today’s review is undone', () => {
    const today = '2026-12-11';
    const yesterday = '2026-12-10';
    const old = readAlbum({ 'friends.day': yesterday, 'friends.opened': 6 });
    const first = friendsToday(today)[0];
    const album = visit(old, first, today);
    expect(collected(album)).toBe(6);
    expect(eggProgress(0, 1).hatched).toBe(1);
    expect(readAlbum({ 'friends.album': album, 'friends.day': today, 'friends.opened': 1 })).toEqual(album);
    expect(visit(album, first, today)[first]).toEqual([yesterday,today]);
  });

  it('ignores invalid data and has a bounded collection', () => {
    expect(readAlbum({ 'friends.album': { 곰: true, 토끼: [null,'2026-02-30','x'] },
      'friends.day': 'broken', 'friends.opened': 4 })).toEqual({});
    expect(homeCompanion({ 'friends.home': { friend: 'foo' } })).toBeNull();
    let album = readAlbum({});
    for (const day of ['2026-12-01','2026-12-02','2026-12-03','2026-12-04']) {
      for (const f of FRIENDS) album = visit(album, f, day);
    }
    expect(collected(album)).toBe(APPEARANCES);
    expect(Object.values(album).flat()).toHaveLength(18);
  });
});
