import { describe, expect, it } from 'vitest';
import { eggProgress, friendsToday, FRIENDS, HATCH_AT, APPEARANCES, collected, homeCompanion, readAlbum, visit } from './hatching';
import { computeHomeStreakMetrics } from '../decks/deckListLogic';
import { addDailyReview } from './dailyReviews';
import { getHomeStreak, setHomeStreak } from '../../ui/homeStreak';

describe('daily friends', () => {
  it('gives a first egg for a single review and never requires a passing grade', () => {
    expect(eggProgress(0, 0)).toMatchObject({ ready: 0, remaining: 1 });
    expect(eggProgress(1, 0)).toMatchObject({ ready: 1, remaining: 4 });
    expect(eggProgress(4, 1)).toMatchObject({ ready: 0, remaining: 1, steps: 4, filled: 3 });
    expect(eggProgress(5, 1)).toMatchObject({ ready: 1, remaining: 5 });
    expect(eggProgress(500, 6)).toMatchObject({ ready: 0, remaining: 0, hatched: 6 });
  });

  it('withdraws unearned eggs on undo and protects against corrupted local progress', () => {
    expect(eggProgress(4, 2)).toMatchObject({ hatched: 1, ready: 0 });
    expect(eggProgress(0, 1)).toMatchObject({ hatched: 0, ready: 0 });
    expect(eggProgress(5, 'bad')).toMatchObject({ hatched: 0, ready: 2 });
  });

  it('keeps one predictable order per day without duplicates', () => {
    const order = friendsToday('2026-12-11');
    expect(order).toEqual(friendsToday('2026-12-11'));
    expect(order).not.toEqual(friendsToday('2026-12-12'));
    expect(new Set(order)).toEqual(new Set(FRIENDS));
    expect(order.length).toBe(HATCH_AT.length);
  });

  it('updates progress across reviews in one day and advances the streak once', () => {
    setHomeStreak(computeHomeStreakMetrics({ '-1': { learn: 1 } }, 4, 0));
    addDailyReview();
    addDailyReview();
    expect(getHomeStreak()).toMatchObject({ todayCount: 2, days: 2, bestDays: 2, studiedToday: true });
    expect(getHomeStreak()?.weekDays.at(-1)?.count).toBe(2);
    setHomeStreak(null);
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
    expect(eggProgress(0, 1).hatched).toBe(0);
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
