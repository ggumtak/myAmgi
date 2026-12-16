import { afterEach, describe, expect, it, vi } from 'vitest';
import * as anki from '../../anki';
import proto from '../../anki/generated';
import { host, type HostPrefs } from '../../host';
import { earnedEggs, eggProgress, friendForEgg, friendsToday, metToday, readAlbum, readDraws } from './hatching';
import { createStudyGame, MAX_WALLET, readGame, settleGame, workingDraws, type GameStatus } from './studyGame';
import { incomeForCards, twentyIncome } from './friendIncome';
import { SessionProgress } from './sessionProgress';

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

function saved(work = 0, at = 1000, hatched = 0, beans = 0) {
  return {
    'room.start': day, 'room.day': day, 'friends.hatched': hatched,
    'room.wallet': { coins: beans, earned: beans, work, at },
  };
}

function apply(prefs: HostPrefs, g: anki.GraphsResponse, time: Date, open?: typeof first) {
  const txn = settleGame(prefs, g, time, open);
  expect(txn).not.toBeNull();
  return JSON.parse(JSON.stringify({ ...prefs, ...txn!.patch })) as HostPrefs;
}

describe('first settlement', () => {
  it('anchors a new game at all-time ratings without paying old work or any coins', () => {
    const prefs = apply({}, stats(12345, 125), now);
    expect(prefs).toEqual(saved(0, 12345));
    expect(settleGame(prefs, stats(12345, 125), now)?.patch).toEqual({});
    expect(apply(prefs, stats(12355, 135), now)).toEqual(saved(10, 12355, 0, 100));
    expect(apply({}, stats(0), now)).toEqual(saved(0, 0));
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
      expect(apply(prefs, stats(1001, 25), now)).toEqual({ ...prefs, ...saved(1, 1001, 0, 30) });
    }
  });
});

describe('settled work', () => {
  it('uses all four rating buttons per group and all five daily categories from the same protobuf', () => {
    const response = proto.stats.GraphsResponse;
    const g = response.decode(response.encode({
      buttons: { allTime: { learning: [1, 2, 3, 4], young: [5, 6, 7, 8], mature: [9, 10, 11, 12] } },
      reviews: { count: { 0: { learn: 1, relearn: 2, young: 3, mature: 4, filtered: 5 } } },
      today: { answerCount: 3000 }, rolloverHour: 4,
    }).finish());
    expect(apply(saved(0, 0), g, now)).toEqual(saved(15, 78, 0, 170));
    expect(apply(saved(0, 75), g, now)).toEqual(saved(3, 78, 0, 30));
  });

  it('does not pay for undo, re-rating or repeated refreshes and retains all opened and waiting eggs', () => {
    let prefs = apply(saved(), stats(1025, 25), now, first);
    const settled = structuredClone(prefs);
    for (const n of [1024, 1019, 1025, 1025, 1024, 1025]) {
      prefs = apply(prefs, stats(n, n - 1000), now);
      expect(prefs).toEqual(settled);
    }
    expect(eggProgress(readGame(prefs)?.wallet.work, prefs['friends.hatched']).ready).toBe(1);
    expect(apply(prefs, stats(1026, 26), now)).toMatchObject(saved(26, 1026, 1, 334));
  });

  it('caps imports at reviews since the last settled day, advances the watermark, then only pays new ratings', () => {
    const next = new Date(2026, 11, 18, 6);
    const imported = stats(52000, 2, { '-3': 50000, '-2': 3, '-1': 5, 1: 999 });
    const prefs = apply(saved(), imported, next);
    expect(prefs).toEqual({ ...saved(10, 52000, 0, 100), 'room.day': '2026-12-18' });
    expect(apply(prefs, imported, next)).toEqual(prefs);
    expect(apply(prefs, stats(52001, 3, { '-2': 200 }), next)['room.wallet']).toEqual(saved(11, 52001, 0, 114)['room.wallet']);
    expect(apply(saved(), stats(100000, 0, { '-1': 99000 }), now)).toEqual(saved(0, 100000));
  });

  it('rebases only on a drop greater than 200 and keeps work, currency and friends', () => {
    const before = { ...saved(100, 1000, 3), 'friends.draws': { 곰: 3 } };
    before['room.wallet'].coins = 8;
    before['room.wallet'].earned = 30;
    expect(apply(before, stats(800), now)).toEqual(before);
    const swapped = apply(before, stats(799), now);
    expect(swapped).toEqual({ ...before, 'room.wallet': { ...before['room.wallet'], at: 799 } });
    expect(apply(swapped, stats(800, 1), now)['room.wallet']).toEqual({ coins: 64, earned: 86, work: 101, at: 800 });
  });

  it('carries work and unhatched eggs indefinitely and never rolls the settled day back', () => {
    const old = saved(599, 2000, 0);
    const later = new Date(2027, 0, 31, 3, 59);
    const moved = apply(old, stats(2000), later);
    expect(moved['room.day']).toBe('2027-01-30');
    expect(apply(moved, stats(2000, 500), now)).toEqual(moved);
    const back = apply(moved, stats(2001, 501), now);
    expect(back).toEqual({ ...moved, 'room.wallet': { ...saved(599, 2001, 0, 5990)['room.wallet'] } });
    const end = apply(back, stats(2002, 1), new Date(2027, 0, 31, 4), all);
    expect(end).toMatchObject({ 'room.wallet': { work: 600 }, 'friends.hatched': 30, 'room.day': '2027-01-31' });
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

describe('bean settlement', () => {
  it('starts an unopened friend on the next card, without putting it in the album or paying again on reveal', () => {
    const waiting = apply(saved(), stats(1010, 10), now);
    expect(waiting).toEqual(saved(10, 1010, 0, 100));
    expect(twentyIncome(workingDraws(waiting, readGame(waiting)!))).toBe(280);
    const later = apply(waiting, stats(1026, 26), now);
    expect(later).toEqual(saved(26, 1026, 0, 334));
    const opened = settleGame(later, stats(1026, 26), now, first)!;
    expect(opened.patch).not.toHaveProperty(['room.wallet']);
    expect(opened.result).toMatchObject({ before: 200, after: 280, meetings: [{ friend: '개구리' }] });
    const next = apply(later, stats(1026, 26), now, first);
    const second = settleGame(next, stats(1026, 26), now, { number: 2, all: true })!;
    expect(second.result).toMatchObject({ before: 280, after: 540, meetings: [{ friend: '부엉이' }] });
    expect(second.incomeThrough(26)).toBe(0);
    expect(workingDraws(later, readGame(later)!)).toEqual(readDraws(second.patch));
  });

  it('pays phase 1 once even at zero change, never replays opened eggs, and includes the original six in production', () => {
    const draws = { 개구리: 1, 곰: 2, 고양이: 1, 토끼: 1 };
    const old = {
      ...saved(100, 1000, 5), 'friends.draws': draws, 'friends.home': { friend: '곰', crowned: false },
      'friends.album': { 개구리: [day], 곰: [day], 고양이: [day], 토끼: [day] },
    };
    const paid = apply(old, stats(1000, 100), now);
    expect(paid).toEqual({ ...old, ...saved(100, 1000, 5, 1000) });
    expect(apply(paid, stats(1000, 100), now)).toEqual(paid);
    expect(workingDraws(paid, readGame(paid)!)).toEqual(draws);
    const open = { number: 6, all: true };
    const fresh = apply(paid, stats(1010, 110), now, open);
    expect(fresh).toMatchObject({ ...saved(110, 1010, 6, 1270), 'friends.draws': { ...draws, 수달: 1 } });
    expect(apply(old, stats(1010, 110), now, open)).toEqual(fresh);
    const waiting = { ...old, ...saved(110, 1000, 5) };
    expect(apply(waiting, stats(1001, 111), now)).toMatchObject(saved(111, 1001, 5, 1138));
  });

  it('settles the same amount across immediate, delayed, partial and batch openings over reloads', () => {
    const end = 1234;
    const final = stats(1000 + end, end);
    const whole = apply(saved(), final, now, all);
    const deferred = apply(saved(), final, now);
    expect(workingDraws(deferred, readGame(deferred)!)).toEqual(readDraws(whole));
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
    const prefs = { ...saved(10, 1010, 0, 100), 'room.day': next,
      'friends.album': { 개구리: ['2026-12-01', next] }, 'friends.draws': { 개구리: 2 } };
    const opened = apply(prefs, stats(1010, 10), now, first);
    expect(opened).toEqual({ ...prefs, 'friends.hatched': 1, 'friends.draws': { 개구리: 3 },
      'friends.today': { day: next, names: ['개구리'] } });
  });

  it('keeps older draws and caps repeated meetings identically in virtual and actual openings', () => {
    const prefs = { ...saved(10, 1000, 0, 100), 'friends.draws': { 개구리: 999_999 },
      'friends.album': { 개구리: [day] } };
    const one = stats(1001, 1);
    expect(settleGame(prefs, one, now, first)?.result?.meetings[0].previous).toBe(999_999);
    const opened = apply(prefs, one, now, first);
    expect(opened['friends.draws']).toEqual(prefs['friends.draws']);
    expect(workingDraws(prefs, readGame(prefs)!)).toEqual(readDraws(opened));
    expect(apply(apply(prefs, stats(1000), now, first), one, now)).toEqual(opened);
  });

  it('ignores rating kind, response time, accuracy, home, clothes and crowns', () => {
    const g = stats(1200, 200);
    const expected = apply(saved(), g, now, all);
    expect(expected).toMatchObject(saved(200, 1200, 10, 13117));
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

  it('saturates both transfers equally at the wallet limit without losing progress or repaying later', () => {
    const near = saved(0, 1000, 0, MAX_WALLET - 17);
    near['room.wallet'].coins -= 9;
    const whole = apply(near, stats(1010, 10), now, first);
    expect(whole['room.wallet']).toEqual({ work: 10, at: 1010, coins: MAX_WALLET - 9, earned: MAX_WALLET });
    expect(apply(apply(near, stats(1001, 1), now), stats(1010, 10), now, first)).toEqual(whole);
    expect(apply(whole, stats(1011, 11), now)['room.wallet']).toMatchObject({ earned: MAX_WALLET, coins: MAX_WALLET - 9 });
    expect(settleGame(saved(), stats(300_001_000, 300_000_000), now, all)).toBeNull();
    expect(readGame(saved(200_000_000, 1000, 10_000_000))).toBeNull();
    const tooMany = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [String.fromCharCode(0xac00 + i), 1]));
    expect(settleGame({ ...saved(), 'friends.draws': tooMany }, stats(1010, 10), now, first)).toBeNull();
  });

  it('agrees with a card-by-card run and handles a large settlement in bounded time', () => {
    const draws: Record<string, number> = {};
    let sum = 0n;
    const n = 12345;
    for (let i = 1; i <= n; i++) {
      sum += incomeForCards(draws, i, i);
      const k = earnedEggs(i);
      if (k > earnedEggs(i - 1)) {
        const friend = friendForEgg(20261216, k, draws);
        draws[friend] = (draws[friend] ?? 0) + 1;
      }
    }
    const batch = apply(saved(), stats(1000 + n, n), now, all);
    expect(readDraws(batch)).toEqual(draws);
    expect(sum).toBe(603049449n);
    expect(readGame(batch)?.wallet.earned).toBe(Number(sum));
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
      { 'room.wallet': { ...wallet, coins: -1 } }, { 'room.wallet': { ...wallet, work: 9_000_000_000_000_001 } },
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

  it('credits a session only after successful writes and excludes back pay and sync-only changes', async () => {
    const { game, read, save } = fixture(saved(9));
    const session = { beans: 0 };
    game.answered(session);
    read.mockResolvedValue(stats(1001, 1));
    save.mockResolvedValueOnce(false);
    await game.settle(first);
    expect(session.beans).toBe(0);
    await game.settle(first);
    expect(session.beans).toBe(10);
    game.answered(session);
    read.mockResolvedValue(stats(1002, 2));
    await game.settle();
    await game.settle();
    expect(session.beans).toBe(24);
    read.mockResolvedValue(stats(1030, 30));
    await game.settle();
    expect(session.beans).toBe(24);
  });

  it('limits the completion summary to local ratings when synced ratings arrive at the same checkpoint', async () => {
    const { game, read, prefs } = fixture(saved(9));
    const session = { beans: 0 };
    game.answered(session);
    game.answered(session);
    read.mockResolvedValue(stats(1091, 91));
    await game.settle(all);
    expect(session.beans).toBe(24);
    expect(prefs()).toMatchObject(saved(100, 1091, 5, 3653));
  });

  it('keeps a failed save in its original session when the next session crosses an egg boundary', async () => {
    const { game, read, save, prefs } = fixture(saved(9));
    const deck = new SessionProgress();
    const previous = deck.earnings;
    game.answered(previous);
    read.mockResolvedValueOnce(stats(1001, 1)).mockResolvedValueOnce(stats(1003, 3));
    save.mockResolvedValueOnce(false);
    await game.settle();
    expect(previous.beans).toBe(0);
    deck.reset();
    game.answered(deck.earnings);
    game.answered(deck.earnings);
    await game.settle(first);
    expect(previous.beans).toBe(10);
    expect(deck.earnings.beans).toBe(28);
    expect(prefs()).toMatchObject(saved(12, 1003, 1, 128));
  });

  it('credits only new work after a paid answer is undone and redone across sessions', async () => {
    const { game, read } = fixture(saved(10, 1010, 0, 100));
    read.mockResolvedValueOnce(stats(1009, 9)).mockResolvedValueOnce(stats(1011, 11));
    await game.settle();
    const redo = { beans: 0 }, fresh = { beans: 0 };
    game.answered(redo);
    game.answered(fresh);
    await game.settle();
    expect(redo.beans).toBe(0);
    expect(fresh.beans).toBe(14);
  });

  it('keeps successful ratings optimistic without querying per card or paying twice after undo', async () => {
    const { game, read, prefs, status, save } = fixture(saved());
    for (let n = 0; n < 10; n++) game.answered();
    expect(status().pending).toBe(10);
    expect(read).not.toHaveBeenCalled();
    read.mockResolvedValueOnce(stats(1010, 10)).mockResolvedValueOnce(stats(1009, 9))
      .mockResolvedValueOnce(stats(1011, 11));
    await game.settle();
    expect(status().pending).toBe(0);
    expect(prefs()).toEqual(saved(10, 1010, 0, 100));
    await game.settle();
    game.answered();
    expect(status().pending).toBe(0);
    game.answered();
    expect(status().pending).toBe(1);
    await game.settle();
    expect(status().pending).toBe(0);
    expect(prefs()).toEqual(saved(11, 1011, 0, 114));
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
    expect(prefs()).toEqual(saved(10, 1010, 0, 100));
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
    expect(prefs()).toMatchObject(saved(100, 1091, 5, 3653));
  });

  it('processes background settlement and an opening in order against the new wallet', async () => {
    const { game, read, prefs, save } = fixture(saved());
    read.mockResolvedValueOnce(stats(1009, 9)).mockResolvedValueOnce(stats(1010, 10));
    const [background, opened] = await Promise.all([game.settle(), game.settle(first)]);
    expect(background).toBeNull();
    expect(opened?.meetings[0].friend).toBe('개구리');
    expect(prefs()).toMatchObject(saved(10, 1010, 1, 100));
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
    expect(prefs()).toMatchObject(saved(200, 1101, 10, 8769));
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
