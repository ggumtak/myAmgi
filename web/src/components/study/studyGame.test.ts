import { afterEach, describe, expect, it, vi } from 'vitest';
import * as anki from '../../anki';
import proto from '../../anki/generated';
import { host, type HostPrefs } from '../../host';
import { eggProgress, friendsToday, metToday, readAlbum, readDraws } from './hatching';
import { createStudyGame, readGame, settleGame, type GameStatus } from './studyGame';

const day = '2026-12-16';
const now = new Date(2026, 11, 16, 12);
const first = { number: 1, all: false };
const all = { ...first, all: true };

function stats(actual: number, today = 0, past: Record<string, number> = {}): anki.GraphsResponse {
  const counts = Object.fromEntries(Object.entries(past).map(([key, young]) => [key, { young }]));
  const response = proto.stats.GraphsResponse;
  return response.decode(response.encode({
    buttons: { allTime: { learning: [actual, 0, 0, 0], young: [0, 0, 0, 0], mature: [0, 0, 0, 0] } },
    reviews: { count: { ...counts, 0: { learn: today } } }, today: { answerCount: today }, rolloverHour: 4,
  }).finish());
}

function saved(work = 0, at = 1000, hatched = 0) {
  return {
    'room.start': day, 'room.day': day, 'friends.hatched': hatched,
    'room.wallet': { coins: 0, earned: 0, work, at },
  };
}

function progress(work: number, at: number, hatched = 0) {
  return { 'friends.hatched': hatched, 'room.wallet': { work, at } };
}

function paid(work: number, at: number, value: number) {
  return { 'room.wallet': { work, at, earned: value, coins: value } };
}

function apply(prefs: HostPrefs, g: anki.GraphsResponse, time: Date, open?: typeof first) {
  const txn = settleGame(prefs, g, time, open);
  expect(txn).not.toBeNull();
  return JSON.parse(JSON.stringify({ ...prefs, ...txn!.patch })) as HostPrefs;
}

describe('first settlement', () => {
  it('anchors a new game at all-time ratings without counting old reviews', () => {
    const prefs = apply({}, stats(12345, 125), now);
    expect(prefs).toMatchObject(saved(0, 12345));
    expect(readGame(prefs)?.bookmark).toEqual({ fenced: false, origin: 0, shownEarned: 0, shownWork: 0 });
    expect(settleGame(prefs, stats(12345, 125), now)?.patch).toEqual({});
    expect(apply(prefs, stats(12355, 135), now)).toMatchObject(paid(10, 12355, 100));
    expect(apply({}, stats(0), now)).toMatchObject(saved(0, 0));
  });

  it.each([0, 1, 2, 3, 4, 5, 6])('recovers all six earned legacy friends with %i already opened', opened => {
    const legacy = { 'friends.day': day, 'friends.opened': opened };
    const prefs = apply(legacy, stats(1000, 25), now);
    expect(prefs).toMatchObject({ ...legacy, ...saved() });
    expect(metToday(day, prefs)).toEqual(friendsToday(day));
    expect(Object.values(readDraws(prefs))).toEqual([1, 1, 1, 1, 1, 1]);
    expect(Object.values(readAlbum(prefs))).toEqual(friendsToday(day).map(() => [day]));
    expect(apply(prefs, stats(1000, 25), now)).toEqual(prefs);
    expect(apply(prefs, stats(1010, 35), now, first)['friends.hatched']).toBe(1);
  });

  it('recovers only the old awards actually earned and never subtracts a past unlock', () => {
    for (const [reviews, count] of [[0, 0], [1, 1], [4, 1], [5, 2], [10, 3], [15, 4], [20, 5], [24, 5]]) {
      const prefs = apply({ 'friends.day': day, 'friends.opened': 0 }, stats(1000, reviews), now);
      expect(metToday(day, prefs)).toEqual(friendsToday(day).slice(0, count));
    }
    const crown = ['2026-11-01', '2026-11-02', '2026-11-03'];
    const home = { friend: '곰', crowned: true };
    const old = {
      'friends.day': day, 'friends.opened': 3, 'friends.home': home,
      'friends.album': { 곰: crown }, 'friends.draws': { 곰: 14 },
    };
    const after = apply(old, stats(1000, 1), now);
    expect(after).toMatchObject(old);
    expect(metToday(day, after)).toEqual(friendsToday(day).slice(0, 3));
    const yesterday = { 'friends.day': '2026-12-15', 'friends.opened': 1 };
    const kept = apply(yesterday, stats(1000, 80), now);
    expect(readAlbum(kept)).toEqual(readAlbum(yesterday));
    expect(metToday(day, kept)).toEqual([]);
  });

  it('uses the old home counter for migration only when the two today counts disagree', () => {
    const legacy = { 'friends.day': day, 'friends.opened': 1 };
    for (const [daily, today] of [[5, 20], [20, 5]]) {
      const g = stats(1000, daily);
      g.today!.answerCount = today;
      const prefs = apply(legacy, g, now);
      expect(metToday(day, prefs)).toEqual(friendsToday(day).slice(0, 5));
      expect(prefs).toMatchObject(saved());
      expect(apply(prefs, stats(1001, 25), now)).toMatchObject({ ...prefs, ...paid(1, 1001, 30) });
    }
  });
});

describe('settled work', () => {
  it('never pays twice when a large deletion is restored', () => {
    const paid = apply(saved(1000), stats(1000), now);
    const deleted = apply(paid, stats(799), now);
    const restored = apply(deleted, stats(1000, 201), now);
    expect(restored).toEqual(paid);
    expect(deleted).toEqual(paid);
  });

  it('pays the full increase when the study clock moves backwards', () => {
    const later = { ...saved(), 'room.day': '2026-12-17' };
    const paid = apply(later, stats(1020, 20), now);
    expect(paid['room.wallet']).toMatchObject({ work: 20, at: 1020 });
    expect(paid['room.day']).toEqual(later['room.day']);
    expect(apply(paid, stats(1020, 20), now)).toEqual(paid);
  });

  it('uses all four rating buttons per group independently of the five daily categories', () => {
    const response = proto.stats.GraphsResponse;
    const g = response.decode(response.encode({
      buttons: { allTime: { learning: [1, 2, 3, 4], young: [5, 6, 7, 8], mature: [9, 10, 11, 12] } },
      reviews: { count: { 0: { learn: 1, relearn: 2, young: 3, mature: 4, filtered: 5 } } },
      today: { answerCount: 3000 }, rolloverHour: 4,
    }).finish());
    expect(apply(saved(0, 0), g, now)).toMatchObject(progress(78, 78));
    expect(apply(saved(0, 75), g, now)).toMatchObject(paid(3, 78, 30));
  });

  it('does not count undo, re-rating or repeated refreshes and retains all opened and waiting eggs', () => {
    let prefs = apply(saved(), stats(1025, 25), now, first);
    const settled = structuredClone(prefs);
    for (const n of [1024, 1019, 1025, 1025, 1024, 1025]) {
      prefs = apply(prefs, stats(n, n - 1000), now);
      expect(prefs).toEqual(settled);
    }
    expect(eggProgress(readGame(prefs)?.wallet.work, prefs['friends.hatched']).ready).toBe(1);
    expect(apply(prefs, stats(1026, 26), now)).toMatchObject(progress(26, 1026, 1));
  });

  it('pays continuing growth once even when the new records belong to earlier days', () => {
    const next = new Date(2026, 11, 18, 6);
    const joined = stats(52000, 2, { '-3': 50000, '-2': 3, '-1': 5, 1: 999 });
    const prefs = apply(saved(), joined, next);
    expect(prefs).toMatchObject({ ...progress(51000, 52000), 'room.day': '2026-12-18' });
    expect(apply(prefs, joined, next)).toEqual(prefs);
    expect(apply(prefs, stats(52001, 3, { '-2': 200 }), next)).toMatchObject(progress(51001, 52001));
    expect(apply(saved(), stats(100000, 0, { '-1': 99000 }), now)).toMatchObject(progress(99000, 100000));
  });

  it('preserves paid work, currency and friends for drops on both sides of the old boundary', () => {
    const before = { ...saved(100, 1000, 3), 'friends.draws': { 곰: 3 } };
    before['room.wallet'].coins = 8;
    before['room.wallet'].earned = 30;
    const kept = apply(before, stats(1000), now);
    expect(kept).toMatchObject(before);
    for (const actual of [800, 799, 0, 1, 999, 1000]) expect(apply(kept, stats(actual), now)).toEqual(kept);
  });

  it('carries work and unhatched eggs indefinitely and never rolls the settled day back', () => {
    const old = saved(599, 2000);
    const later = new Date(2027, 0, 31, 3, 59);
    const moved = apply(old, stats(2000), later);
    expect(moved['room.day']).toBe('2027-01-30');
    expect(apply(moved, stats(2000, 500), now)).toEqual(moved);
    const back = apply(moved, stats(2001, 501), now);
    expect(back).toMatchObject({ ...moved, ...progress(600, 2001) });
    const end = apply(back, stats(2002, 1), new Date(2027, 0, 31, 4), all);
    expect(end).toMatchObject({ 'room.wallet': { work: 601 }, 'friends.hatched': 30, 'room.day': '2027-01-31' });
    expect(Object.values(readAlbum(end)).flat()).toEqual(Array(20).fill('2027-01-31'));
  });

  it('agrees for daily, intermittent and one-shot settlement and opening, including across New Year', () => {
    const counts: Record<string, number> = {};
    let daily: HostPrefs = saved();
    let split: HostPrefs = saved();
    let total = 1000;
    for (let i = 0; i < 45; i++) {
      const n = i % 7 * 4 + 3;
      total += n;
      counts[i - 44] = n;
      const date = new Date(2026, 11, 16 + i, 12);
      const g = stats(total, n);
      daily = apply(daily, g, date);
      if (i % 5 === 0 || i === 44) {
        const prior = Object.fromEntries(Array.from({ length: i }, (_, j) => [j - i, counts[j - 44]]));
        split = apply(split, stats(total, n, prior), date);
      }
    }
    const end = new Date(2026, 11, 16 + 44, 12);
    const g = stats(total, counts[0], counts);
    const batch = apply(saved(), g, end, all);
    expect(apply(daily, g, end, all)).toEqual(batch);
    for (let k = 1; k <= (batch['friends.hatched'] as number); k++) {
      split = apply(split, g, end, { number: k, all: false });
    }
    expect(split).toEqual(batch);
  });
});

describe('openings and saved progress', () => {
  it.each([[0, 0], [19, 80]])(
    'preserves coins %i and earned %i through upgrades, study and opening without replaying old draws', (coins, earned) => {
      const draws = { 개구리: 1, 곰: 2, 고양이: 1, 토끼: 1 };
      const old = {
        ...saved(100, 1000, 5), 'room.wallet': { coins, earned, work: 100, at: 1000 },
        'friends.draws': draws, 'friends.home': { friend: '곰', crowned: false },
        'friends.album': { 개구리: [day], 곰: [day], 고양이: [day], 토끼: [day] },
      };
      const grant = earned === 0 ? 1000 : 0;
      const promoted = apply(old, stats(1000, 100), now);
      expect(promoted).toMatchObject({ ...old, 'room.wallet': { ...old['room.wallet'],
        coins: coins + grant, earned: earned + grant } });
      expect(settleGame(promoted, stats(1000, 100), now)?.patch).toEqual({});
      const open = { number: 6, all: true };
      const g = stats(1010, 110);
      const waiting = apply(old, g, now);
      expect(waiting).toEqual({ ...promoted, 'room.wallet': {
        coins: coins + grant + 270, earned: earned + grant + 270, work: 110, at: 1010,
      } });
      expect(readGame(waiting)?.bookmark).toEqual({
        fenced: false, origin: 100, shownWork: 100, shownEarned: earned + grant,
      });
      const opened = apply(waiting, g, now, open);
      expect(opened).toMatchObject({ 'room.wallet': waiting['room.wallet'], 'friends.hatched': 6,
        'friends.home': old['friends.home'], 'friends.draws': { ...draws, 수달: 1 } });
      expect(settleGame(waiting, g, now, open)?.patch).not.toHaveProperty(['room.wallet']);
      expect(apply(old, g, now, open)).toEqual(opened);
      expect(apply(opened, g, now, open)).toEqual(opened);
    }
  );

  it('keeps the same friends and work across immediate, delayed, partial and batch openings over reloads', () => {
    const end = 1234;
    const final = stats(1000 + end, end);
    const whole = apply(saved(), final, now, all);
    const deferred = apply(saved(), final, now);
    expect(apply(deferred, final, now, all)).toEqual(whole);
    for (const mode of ['immediate', 'partial', 'late']) {
      let prefs: HostPrefs = saved();
      let w = 0;
      while (w < end) {
        w = Math.min(end, w + (mode === 'immediate' ? 1 : 1 + w % 53));
        const number = readGame(prefs)!.hatched + 1;
        const open = mode === 'late' || (mode === 'partial' && w % 3) ? undefined : { number, all: false };
        prefs = apply(prefs, stats(1000 + w, w), now, open);
      }
      expect(apply(prefs, final, now, { number: readGame(prefs)!.hatched + 1, all: true })).toEqual(whole);
    }
  });

  it('uses the last settled day for an opening during a clock rollback, without an extra crown day', () => {
    const next = '2026-12-17';
    const prefs = { ...saved(10, 1010), 'room.day': next,
      'friends.album': { 개구리: ['2026-12-01', next] }, 'friends.draws': { 개구리: 2 } };
    const opened = apply(prefs, stats(1010, 10), now, first);
    expect(opened).toEqual({ ...apply(prefs, stats(1010), now), 'friends.hatched': 1, 'friends.draws': { 개구리: 3 },
      'friends.today': { day: next, names: ['개구리'] } });
  });

  it('keeps older draws and respects the meeting count limit', () => {
    const prefs = { ...saved(10, 1000), 'friends.draws': { 개구리: 999_999 },
      'friends.album': { 개구리: [day] } };
    const one = stats(1001, 1);
    expect(settleGame(prefs, one, now, first)?.result?.meetings[0].previous).toBe(999_999);
    const opened = apply(prefs, one, now, first);
    expect(opened['friends.draws']).toEqual(prefs['friends.draws']);
    expect(apply(apply(prefs, stats(1000), now, first), one, now)).toEqual(opened);
  });

  it('ignores rating kind, response time, accuracy, home, clothes and crowns', () => {
    const g = stats(1200, 200);
    const expected = apply(saved(), g, now, all);
    expect(expected).toMatchObject(progress(200, 1200, 10));
    for (let i = 0; i < 4; i++) {
      g.buttons!.allTime!.learning = [0, 0, 0, 0];
      g.buttons!.allTime!.learning[i] = 1200;
      g.today!.answerMillis = i * 500_000;
      expect(apply(saved(), g, now, all)).toEqual(expected);
    }
    const plain = { ...saved(), 'friends.draws': { 토끼: 8 }, 'friends.album': { 토끼: [day] } };
    const dressed = { ...plain, 'friends.outfits': { 토끼: 'wings' }, 'friends.home': { friend: '토끼', crowned: false },
      'friends.album': { 토끼: ['2026-12-02', '2026-12-04', day] } };
    expect(apply(dressed, g, now)['room.wallet']).toEqual(apply(plain, g, now)['room.wallet']);
  });

  it('rejects patches outside the transfer limits', () => {
    const limit = 9_000_000_000_000_000;
    const full = { ...saved(), 'room.wallet': { coins: limit, earned: limit, work: 0, at: 1000 } };
    expect(apply(full, stats(1000), now)).toMatchObject(full);
    expect(settleGame(full, stats(1001), now)).toBeNull();
    expect(settleGame(saved(), stats(300_001_000, 300_000_000), now, all)).toBeNull();
    expect(readGame(saved(200_000_000, 1000, 10_000_000))).toBeNull();
    const tooMany = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [String.fromCharCode(0xac00 + i), 1]));
    expect(settleGame({ ...saved(), 'friends.draws': tooMany }, stats(1010, 10), now, first)).toBeNull();
  });

  it('handles a large batch in bounded time', () => {
    const large = stats(101000, 100000);
    const start = performance.now();
    const transaction = settleGame(saved(), large, now, all);
    expect(performance.now() - start).toBeLessThan(1500);
    expect(transaction?.result?.total).toBe(5000);
    expect(transaction?.result?.meetings).toHaveLength(30);
  });
});

describe('defensive reads and serialized writes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('defers incomplete, malformed or unsafe statistics instead of interpreting them as zero', () => {
    const g = stats(1010, 10);
    for (const bad of [
      null, {}, { ...g, buttons: {} }, { ...g, reviews: {} }, { ...g, reviews: { count: [] } },
      { ...g, rolloverHour: -1 }, { ...g, rolloverHour: 24 },
      ...[null, [], [1, 2], [1, 2, 3, 4, 5], [1, 0, '2', 0], [1, 0, -1, 0], [1, 0, 0.1, 0],
        [Infinity, 0, 0, 0], [NaN, 0, 0, 0], [0x100000000, 0, 0, 0], [Number.MAX_SAFE_INTEGER, 1, 0, 0]].map(young =>
        ({ ...g, buttons: { allTime: { ...g.buttons!.allTime, young } } })),
      ...[{ bad: {} }, { 0: { filtered: -1 } }, { 0: { young: '10' } }, { 0: null }].map(count =>
        ({ ...g, reviews: { count } })),
    ]) {
      expect(settleGame(saved(10), bad as anki.GraphsResponse, now, all)).toBeNull();
      expect(settleGame({}, bad as anki.GraphsResponse, now)).toBeNull();
    }
  });

  it('never reinitializes damaged progress or guesses at a missing high-water mark', () => {
    const start = saved(50);
    const wallet = start['room.wallet'];
    for (const extra of [
      { 'room.start': '2026-02-30' }, { 'room.day': '2026-12-05' }, { 'room.day': undefined },
      { 'room.wallet': null }, { 'room.wallet': { ...wallet, at: undefined } },
      { 'room.wallet': { ...wallet, at: '1000' } }, { 'room.wallet': { ...wallet, work: 1.5 } },
      { 'room.wallet': { ...wallet, coins: -1 } }, { 'room.wallet': { ...wallet, earned: 9_000_000_000_000_001 } },
      { 'room.wallet': { ...wallet, work: 9_000_000_000_000_001 } },
      { 'room.wallet': { ...wallet, token: 3 } }, { 'friends.hatched': '1' }, { 'friends.hatched': 4 },
      { 'friends.hatched': NaN }, { 'friends.hatched': -1 },
    ]) {
      const damaged = { ...start, ...extra };
      expect(readGame(damaged)).toBeNull();
      expect(settleGame(damaged, stats(2000, 100), now, all)).toBeNull();
    }
  });

  function fixture(initial: HostPrefs) {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    let prefs = structuredClone(initial);
    const read = vi.spyOn(anki, 'graphs');
    vi.spyOn(host, 'prefsGet').mockImplementation(async () => prefs);
    const save = vi.fn(async (patch: HostPrefs) => {
      prefs = { ...prefs, ...patch };
      return true;
    });
    let status: GameStatus = { pending: 0, unavailable: false };
    const game = createStudyGame(save, next => { status = next; });
    return { game, save, read, prefs: () => prefs, status: () => status };
  }

  it('keeps successful ratings optimistic without querying per card or counting twice after undo', async () => {
    const { game, read, prefs, status, save } = fixture(saved());
    for (let n = 0; n < 10; n++) game.answered();
    expect(status().pending).toBe(10);
    expect(read).not.toHaveBeenCalled();
    read.mockResolvedValueOnce(stats(1010, 10)).mockResolvedValueOnce(stats(1009, 9))
      .mockResolvedValueOnce(stats(1011, 11));
    await game.settle();
    expect(status().pending).toBe(0);
    expect(prefs()).toMatchObject(paid(10, 1010, 100));
    await game.settle();
    game.answered();
    expect(status().pending).toBe(0);
    game.answered();
    expect(status().pending).toBe(1);
    await game.settle();
    expect(status().pending).toBe(0);
    expect(prefs()).toMatchObject(paid(11, 1011, 114));
    expect(save).toHaveBeenCalledTimes(2);
    expect(read.mock.calls).toEqual([['', 0], ['', 0], ['', 0]]);
  });

  it('retains ratings arriving while the previous settlement is saving', async () => {
    const { game, read, status, save } = fixture(saved());
    read.mockResolvedValueOnce(stats(1001, 1));
    game.answered();
    save.mockImplementationOnce(async () => {
      game.answered();
      return true;
    });
    await game.settle();
    expect(status().pending).toBe(1);
  });

  it.each([9, 10])('settles a racing rating exactly once if the first snapshot already contains %i reviews', async n => {
    const { game, read, status, prefs, save } = fixture(saved());
    for (let i = 0; i < 9; i++) game.answered();
    read.mockImplementationOnce(async () => {
      game.answered();
      return stats(1000 + n, n);
    }).mockResolvedValueOnce(stats(1010, 10));
    await game.settle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledOnce();
    expect(prefs()).toMatchObject(paid(10, 1010, 100));
    expect(status().pending).toBe(0);
  });

  it('writes settlement plus all openings once and rejects a rapid stale repeat', async () => {
    const { game, read, prefs, save } = fixture(saved(9));
    read.mockResolvedValue(stats(1091, 91));
    const [batch, duplicate] = await Promise.all([game.settle(all), game.settle(all)]);
    expect(batch).toMatchObject({ total: 5, golden: 1 });
    expect(duplicate).toBeNull();
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0][0]).toMatchObject({
      'room.wallet': { work: 100, at: 1091 }, 'friends.hatched': 5,
      'friends.album': { 개구리: [day] }, 'friends.draws': { 개구리: 1, 사자: 1 },
      'friends.today': { day, names: ['개구리', '부엉이', '사슴', '사자', '고슴도치'] },
    });
    expect(prefs()).toMatchObject(progress(100, 1091, 5));
  });

  it('processes background settlement and an opening in order against the new wallet', async () => {
    const { game, read, prefs, save } = fixture(saved());
    read.mockResolvedValueOnce(stats(1009, 9)).mockResolvedValueOnce(stats(1010, 10));
    const [background, opened] = await Promise.all([game.settle(), game.settle(first)]);
    expect(background).toBeNull();
    expect(opened?.meetings[0].friend).toBe('개구리');
    expect(prefs()).toMatchObject(progress(10, 1010, 1));
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('leaves all records unchanged on failed reads or writes, then retries the same opening', async () => {
    const original = { ...saved(99, 1000, 4), 'friends.draws': { 개구리: 3 } };
    const { game, read, prefs, save, status } = fixture(original);
    const open = { number: 5, all: true };
    read.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(stats(1101, 101));
    expect(await game.settle(open)).toBeUndefined();
    expect(save).not.toHaveBeenCalled();
    vi.mocked(host.prefsGet).mockRejectedValueOnce(new Error('no settings'));
    expect(await game.settle(open)).toBeUndefined();
    expect(save).not.toHaveBeenCalled();
    save.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('storage'));
    expect(await game.settle(open)).toBeUndefined();
    expect(await game.settle(open)).toBeUndefined();
    expect(prefs()).toEqual(original);
    expect(status().unavailable).toBe(true);
    expect(await game.settle(open)).toMatchObject({ total: 6, golden: 2 });
    expect(save.mock.calls[0][0]).toEqual(save.mock.calls[2][0]);
    expect(prefs()).toMatchObject(progress(200, 1101, 10));
    expect(status().unavailable).toBe(false);
  });

  it('retries failed initialization without changing legacy keys or running migration twice', async () => {
    const old = { 'friends.day': day, 'friends.opened': 2 };
    const { game, read, prefs, save } = fixture(old);
    read.mockResolvedValue(stats(1000, 25));
    save.mockResolvedValueOnce(false);
    await game.settle();
    expect(prefs()).toEqual(old);
    await Promise.all([game.settle(), game.settle()]);
    expect(save).toHaveBeenCalledTimes(2);
    expect(prefs()).toMatchObject({ ...old, ...saved() });
    expect(Object.values(readDraws(prefs()))).toEqual([1, 1, 1, 1, 1, 1]);
  });
});
