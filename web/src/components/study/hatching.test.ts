import { describe, expect, it, vi } from 'vitest';
import {
  APPEARANCES, FRIENDS, collected, earnedEggs, eggProgress, friendForEgg, friendsToday,
  companionFor, hatchEggs, homeCompanion, lookPatch, metToday, readAlbum, readDraws, untilGuaranteed, visit,
} from './hatching';
import { BY_GRADE, CHANCE, FRIEND_DATA, GRADES, OUTFITS, PAIRS } from './friends';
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

  it('keeps 30 unique profiles, the twelve directed pairs and the original six', () => {
    expect(FRIENDS).toHaveLength(30);
    expect(new Set(FRIENDS.map(f => FRIEND_DATA[f].file)).size).toBe(30);
    expect(GRADES.map(g => BY_GRADE[g].length)).toEqual([12, 10, 6, 2]);
    expect(FRIENDS.slice(0, 6).map(f => FRIEND_DATA[f].nickname)).toEqual(['모찌', '호두', '보리', '콩이', '단풍', '포포']);
    expect(PAIRS.map(([, b]) => b)).toEqual([
      '거북이', '판다', '생쥐', '수달', '너구리', '물범', '고양이', '다람쥐', '부엉이', '카피바라', '알파카', '고슴도치',
    ]);
    for (const f of FRIENDS) {
      expect(f).toMatch(/^[가-힣]{1,10}$/);
      const { file, nickname, hello, reply, ability } = FRIEND_DATA[f];
      expect(file).toMatch(/^[a-z]+$/);
      expect([nickname, hello, reply, ability].every(Boolean)).toBe(true);
    }
  });

  it('uses the start date, grade lane 0 and friend lane 1 in the specified order', () => {
    const draws: Record<string, number> = {};
    const sequence = [];
    for (let k = 1; k <= 30; k++) {
      const friend = friendForEgg(20261216, k, draws);
      expect(friendForEgg(20261216, k, { ...draws })).toBe(friend);
      expect(eggProgress(600, k - 1).next).toEqual({ number: k, golden: k % 5 === 0, taps: k % 5 ? 3 : 7 });
      const grade = FRIEND_DATA[friend].grade;
      if (k === 1) expect(grade).toBe('흔함');
      if (k % 30 === 0) expect(grade).toBe('전설');
      else if (k % 10 === 0) expect(grade).toBe('특별');
      else if (k % 5 === 0) expect(grade).not.toBe('전설');
      if (k === 2 || k === 3 || k % 5 === 0) {
        const candidates = k % 10 === 5 ? FRIENDS.slice(0, 28) : BY_GRADE[grade];
        expect(draws[friend] ?? 0).toBe(Math.min(...candidates.map(f => draws[f] ?? 0)));
      } else {
        expect(friendForEgg(20261216, k, { [friend]: 500 })).toBe(friend);
      }
      sequence.push(friend);
      draws[friend] = (draws[friend] ?? 0) + 1;
    }
    expect(sequence.slice(0, 10)).toEqual(['개구리', '부엉이', '사슴', '사자', '고슴도치', '수달', '돼지', '돼지', '여우', '카피바라']);
    expect(sequence[29]).toBe('유니콘');
  });

  it('uses 60/28/10/2 for ordinary eggs and picks uniformly within each grade', () => {
    const counts: Record<string, number> = {};
    const samples = 200_000;
    for (let k = 4; k < samples * 5 / 4 + 4; k++) {
      if (k % 5 === 0) continue;
      const f = friendForEgg(20261216, k, {});
      counts[f] = (counts[f] ?? 0) + 1;
    }
    expect(GRADES.map(g => CHANCE[g])).toEqual([60, 28, 10, 2]);
    for (const g of GRADES) {
      const rates = BY_GRADE[g].map(f => counts[f] * 100 / samples);
      expect(Math.abs(rates.reduce((a, b) => a + b, 0) - CHANCE[g])).toBeLessThan(0.35);
      for (const rate of rates) expect(Math.abs(rate - CHANCE[g] / rates.length)).toBeLessThan(0.2);
    }
  });

  it('applies every guarantee even if a legendary arrived early', () => {
    for (let seed = 20260101; seed <= 20260131; seed++) {
      const draws: Record<string, number> = {};
      for (let k = 1; k <= earnedEggs(1200); k++) {
        const f = friendForEgg(seed, k, draws);
        draws[f] = (draws[f] ?? 0) + 1;
        if (k === 3) expect(Object.keys(draws)).toHaveLength(3);
        if (k === earnedEggs(200)) expect(BY_GRADE.특별.some(f => draws[f])).toBe(true);
        if (k === earnedEggs(600)) expect(BY_GRADE.전설.some(f => draws[f])).toBe(true);
      }
      expect(BY_GRADE.전설.every(f => draws[f])).toBe(true);
      expect(friendForEgg(seed, 30, { 유니콘: 8 })).toBe('아기용');
      expect(friendForEgg(seed, 60, { 아기용: 2, 유니콘: 1 })).toBe('유니콘');
      const high = Object.fromEntries(FRIENDS.map(f => [f, 5]));
      expect(friendForEgg(seed, 15, { ...high, 유니콘: 0, 아기용: 0, 알파카: 4 })).toBe('알파카');
      expect(friendForEgg(seed, 40, { ...high, 호랑이: 4, 토끼: 0 })).toBe('호랑이');
      for (const k of [2, 3]) {
        const grade = FRIEND_DATA[friendForEgg(seed, k, {})].grade;
        const only = BY_GRADE[grade][0];
        expect(friendForEgg(seed, k, { ...high, [only]: 4 })).toBe(only);
      }
    }
    expect(untilGuaranteed(9)).toEqual({ special: 1, legendary: 21 });
    expect(untilGuaranteed(20)).toEqual({ special: 20, legendary: 10 });
    expect(untilGuaranteed(29)).toEqual({ special: 11, legendary: 1 });
    expect(untilGuaranteed(30)).toEqual({ special: 10, legendary: 30 });
  });

  it('batches the same sequence as opening one at a time, even across reloads', () => {
    const batch = hatchEggs({}, day, day, 1, 30);
    expect(batch.result).toMatchObject({ total: 30, golden: 6 });
    expect(batch.result.meetings).toHaveLength(20);
    expect(batch.result.meetings.reduce((n, m) => n + m.count, 0)).toBe(30);
    expect(batch.result.meetings.reduce((n, m) => n + m.golden, 0)).toBe(6);
    let saved: Record<string, unknown> = {};
    for (let k = 1; k <= 30; k++) {
      const single = hatchEggs(saved, day, day, k, k);
      expect(single.result.meetings[0].count).toBe(1);
      saved = JSON.parse(JSON.stringify(single.patch));
    }
    expect(saved).toEqual(batch.patch);
    expect(Object.values(readAlbum(saved)).flat()).toEqual(batch.result.meetings.map(() => day));
    expect(metToday(day, saved)).toEqual(batch.result.meetings.map(m => m.friend));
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
      'friends.album': { ...Object.fromEntries(FRIENDS.map(f => [f, crown])), 미래친구: [null, day, day], 'bad.1': [day] },
      'friends.draws': { ...Object.fromEntries(FRIENDS.map(f => [f, 4])), 여우: 'oops', 미래친구: 10, 'bad.1': 1 },
      'friends.today': { day, names: ['곰', '곰', null, 'bad'] },
    };
    const { patch, result } = hatchEggs(prefs, day, day, 5, 5);
    expect(result.meetings[0]).toMatchObject({ friend: '여우', first: false, unlocked: false });
    expect(patch['friends.album']).toMatchObject({ 곰: crown, 여우: crown, 미래친구: [day] });
    expect(readDraws(patch)).toMatchObject({ 곰: 4, 여우: 4, 미래친구: 10 });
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
  it('unlocks the five outfits on meetings, independently of the day counter', () => {
    expect(OUTFITS.map(o => [o.id, o.at])).toEqual([
      ['ribbon', 2], ['scarf', 3], ['hat', 4], ['cape', 6], ['wings', 8],
    ]);
    const home = { friend: '곰', crowned: false };
    const album = { 곰: [day] };
    for (const { id, at } of OUTFITS) {
      const locked = { 'friends.home': home, 'friends.album': album, 'friends.draws': { 곰: at - 1 },
        'friends.outfits': { 곰: id, 미래친구: 'hat-1' } };
      expect(lookPatch(locked, '곰', id)).toBeNull();
      expect(homeCompanion(locked)).toEqual(home);
      const unlocked = { ...locked, 'friends.draws': { 곰: at } };
      expect(lookPatch(unlocked, '곰', 'crown')).toBeNull();
      expect(lookPatch(unlocked, '곰', id)).toEqual({
        'friends.home': home, 'friends.outfits': { 곰: id, 미래친구: 'hat-1' },
      });
      expect(homeCompanion(unlocked)).toEqual({ ...home, outfit: id });
    }
  });

  it('remembers basic looks for individual friends and switches a pinned friend atomically', () => {
    const days = ['2026-12-01', '2026-12-03', day];
    const album = { 토끼: days, 아기용: days };
    const draws = { 토끼: 6, 아기용: 9 };
    const prefs = { 'friends.album': album, 'friends.draws': draws, 'friends.home': { friend: '토끼', crowned: true } };
    const basic = lookPatch(prefs, '아기용', 'basic');
    expect(basic).toEqual({ 'friends.outfits': { 아기용: 'basic' } });
    const dressed = { ...prefs, ...basic, ...lookPatch({ ...prefs, ...basic }, '토끼', 'cape') };
    expect(dressed['friends.home']).toEqual({ friend: '토끼', crowned: false });
    expect(homeCompanion(dressed)).toEqual({ friend: '토끼', crowned: false, outfit: 'cape' });
    const crowned: Record<string, unknown> = { ...dressed, ...lookPatch(dressed, '토끼', 'crown') };
    expect(crowned).toMatchObject({ ...prefs, 'friends.outfits': { 아기용: 'basic' } });
    expect(crowned['friends.outfits']).not.toHaveProperty('토끼');
    expect(homeCompanion(crowned)).toEqual(prefs['friends.home']);
    expect(companionFor(crowned, '아기용', album, draws)).toEqual({ friend: '아기용', crowned: false });
  });

  it('ignores unknown, unsafe or locked looks and non-portable draw counters', () => {
    const home = { friend: '고양이', crowned: false };
    expect(lookPatch({}, '토끼', 'basic')).toBeNull();
    for (const value of [0, -1, NaN, Infinity, 5.9, 1_000_000, '8', {}, null]) {
      const damaged = { 'friends.draws': { 고양이: value }, 'friends.home': home,
        'friends.album': { 고양이: [day] }, 'friends.outfits': { 고양이: 'wings', 'bad.1': 'hat', 토끼: '../hat' } };
      expect(readDraws(damaged)).toEqual({ 고양이: 1 });
      expect(homeCompanion(damaged)).toEqual(home);
      expect(lookPatch(damaged, '고양이', 'basic')).toEqual({ 'friends.home': home, 'friends.outfits': { 고양이: 'basic' } });
    }
    expect(homeCompanion({ 'friends.home': home, 'friends.draws': { 고양이: 8 },
      'friends.album': { 고양이: [day] }, 'friends.outfits': { 고양이: 'unknown' } })).toEqual(home);
  });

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
    expect(Object.values(album).flat()).toHaveLength(90);
  });
});
