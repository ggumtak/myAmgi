import { afterEach, describe, expect, it, vi } from 'vitest';
import * as anki from '../../anki';
import proto from '../../anki/generated';
import type { HostPrefs } from '../../host';
import { eggProgress, friendsToday, metToday, readAlbum, readDraws } from './hatching';
import { readGame, settleGame, merged } from './settlement';
import { UNIT, GRID, AREA, remaining } from '../../game/work';
import { date as day, now, evidence, stats, legacy } from '../../game/testProfile';

const first = { number: 1, all: false };
const all = { ...first, all: true };

function saved(work = 0, at = 1000, hatched = 0) {
  return {
    'room.start': day, 'room.day': day, 'friends.hatched': hatched,
    'room.wallet': { coins: 0, earned: 0, work, at },
  };
}

function progress(work: number, at: number, hatched = 0) {
  return { 'friends.hatched': hatched, 'room.ledger': { work:String(work), at:String(at) } };
}

function apply(prefs: HostPrefs, g: anki.GraphsResponse, time: Date, open?: typeof first) {
  const txn = settleGame(prefs, g, evidence(time), open);
  expect(txn).not.toBeNull();
  return structuredClone(merged(prefs,txn!.patch));
}

// Only identity fields change when settling the same instant.
function values(prefs: HostPrefs) {
  return {...prefs, 'room.ledger':{ ...prefs['room.ledger'] as HostPrefs, tx:null, rev:null }};
}
const mill=(prefs:HostPrefs)=>readGame(prefs)!.mill;

describe('first settlement', () => {
  it('anchors the all-time total and adds only new study to work and the album', () => {
    const prefs = apply({}, stats(12345, 125), now);
    expect(prefs).toMatchObject(progress(0,12345));
    expect(readGame(prefs)?.bookmark).toEqual({ fenced: false, origin: 0 });
    expect(values(apply(prefs, stats(12345,125), now))).toEqual(values(prefs));
    expect(apply(prefs, stats(12355,135), now)).toMatchObject(progress(10,12355));
    expect(apply({}, stats(0), now)).toMatchObject(progress(0,0));
  });

  it.each([[300,300,300],[100,300,200],[0,300,300],[300,0,0]])(
    'uses the precise window once, including overlap with %i outstanding ratings', (delta,recent,expected) => {
      const before=legacy(300,29047,300,33417);
      const tx=settleGame(before,stats(300+delta,recent),evidence(now,300+delta,recent))!;
      const prefs=merged(before,tx.patch);
      const s=mill(prefs);
      expect(s.welcome).toBe(BigInt(Math.max(0,recent-delta)));
      expect(s.weight).toBe(BigInt(Math.max(delta,recent))*BigInt(GRID));
      expect(s.work).toBe(BigInt(300+delta));
      expect(s.bal).toBe(29047n*UNIT);
      expect(s.prior).toBe(33417n*UNIT);
      expect(prefs['room.wallet']).toBeUndefined();
      const repeated=apply(prefs,stats(300+delta,expected),new Date(+now+1_000));
      expect(remaining(mill(repeated))+mill(repeated).used).toBe(remaining(s));
      expect(mill(repeated).bal).toBeGreaterThan(s.bal);
    });

  it('falls back to the last non-empty study day only when necessary',()=>{
    const before=legacy(100,50,100);
    const g=stats(100,0,{'-7':12,'-4':18,'-1':0,1:7});
    expect(mill(apply(before,g,now)).welcome).toBe(18n);
    const exact=settleGame(before,g,evidence(now,100,4))!;
    expect(mill(merged(before,exact.patch)).welcome).toBe(4n);
    expect(mill(apply(before,stats(100,0),now)).welcome).toBe(0n);
    expect(mill(apply({...before,'room.history':{base:'100',credit:'0'}},g,now)).welcome).toBe(0n);
  });

  it.each([0, 1, 2, 3, 4, 5, 6])('recovers all six earned legacy friends with %i already opened', opened => {
    const legacy = { 'friends.day': day, 'friends.opened': opened };
    const prefs = apply(legacy, stats(1000, 25), now);
    expect(prefs).toMatchObject({ ...legacy, ...progress(0,1000) });
    expect(metToday(day, prefs)).toEqual(friendsToday(day));
    expect(Object.values(readDraws(prefs))).toEqual([1, 1, 1, 1, 1, 1]);
    expect(Object.values(readAlbum(prefs))).toEqual(friendsToday(day).map(() => [day]));
    expect(values(apply(prefs, stats(1000, 25), now))).toEqual(values(prefs));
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
      expect(prefs).toMatchObject(progress(0,1000));
      expect(apply(prefs, stats(1001, 25), now)).toMatchObject(progress(1,1001));
    }
  });
});

describe('settled work', () => {
  it('never pays twice when a large deletion is restored', () => {
    const paid = apply(saved(1000), stats(1000), now);
    const deleted = apply(paid, stats(799), now);
    const restored = apply(deleted, stats(1000, 201), now);
    expect(values(restored)).toEqual(values(paid));
    expect(values(deleted)).toEqual(values(paid));
  });

  it('pays the full increase when the study clock moves backwards', () => {
    const later = { ...saved(), 'room.day': '2026-12-17' };
    const paid = apply(later, stats(1020, 20), now);
    expect(paid).toMatchObject(progress(20,1020));
    expect(paid['room.day']).toEqual(later['room.day']);
    expect(values(apply(paid, stats(1020, 20), now))).toEqual(values(paid));
  });

  it('uses all four rating buttons per group independently of the five daily categories', () => {
    const response = proto.stats.GraphsResponse;
    const g = response.decode(response.encode({
      buttons: { allTime: { learning: [1, 2, 3, 4], young: [5, 6, 7, 8], mature: [9, 10, 11, 12] } },
      reviews: { count: { 0: { learn: 1, relearn: 2, young: 3, mature: 4, filtered: 5 } } },
      today: { answerCount: 3000 }, rolloverHour: 4,
    }).finish());
    expect(apply(saved(0, 0), g, now)).toMatchObject(progress(78, 78));
    expect(apply(saved(0, 75), g, now)).toMatchObject(progress(3, 78));
  });

  it('does not count undo, re-rating or repeated refreshes and retains all opened and waiting eggs', () => {
    let prefs = apply(saved(), stats(1025, 25), now, first);
    const settled = structuredClone(prefs);
    for (const n of [1024, 1019, 1025, 1025, 1024, 1025]) {
      prefs = apply(prefs, stats(n, n - 1000), now);
      expect(values(prefs)).toEqual(values(settled));
    }
    expect(eggProgress(readGame(prefs)?.wallet.work, prefs['friends.hatched']).ready).toBe(1);
    expect(apply(prefs, stats(1026, 26), now)).toMatchObject(progress(26, 1026, 1));
  });

  it('pays continuing growth once even when the new records belong to earlier days', () => {
    const next = new Date(2026, 11, 18, 6);
    const joined = stats(52000, 2, { '-3': 50000, '-2': 3, '-1': 5, 1: 999 });
    const prefs = apply(saved(), joined, next);
    expect(prefs).toMatchObject({ ...progress(51000, 52000), 'room.day': '2026-12-18' });
    expect(values(apply(prefs, joined, next))).toEqual(values(prefs));
    expect(apply(prefs, stats(52001, 3, { '-2': 200 }), next)).toMatchObject(progress(51001, 52001));
    expect(apply(saved(), stats(100000, 0, { '-1': 99000 }), now)).toMatchObject(progress(99000, 100000));
  });

  it('preserves paid work, currency and friends for drops on both sides of the old boundary', () => {
    const before = { ...saved(100, 1000, 3), 'friends.draws': { 곰: 3 } };
    before['room.wallet'].coins = 8;
    before['room.wallet'].earned = 30;
    const kept = apply(before, stats(1000), now);
    expect(mill(kept).bal).toBe(8n*UNIT);
    expect(kept['friends.draws']).toEqual(before['friends.draws']);
    for (const actual of [800, 799, 0, 1, 999, 1000]) expect(values(apply(kept, stats(actual), now))).toEqual(values(kept));
  });

  it('carries work and unhatched eggs indefinitely and never rolls the settled day back', () => {
    const old = saved(599, 2000);
    const later = new Date(2027, 0, 31, 3, 59);
    const moved = apply(old, stats(2000), later);
    expect(moved['room.day']).toBe('2027-01-30');
    expect(mill(apply(moved, stats(2000, 500), now)).work).toBe(599n);
    const back = apply(moved, stats(2001, 501), now);
    expect(back).toMatchObject(progress(600, 2001));
    const end = apply(back, stats(2002, 1), new Date(2027, 0, 31, 4), all);
    expect(end).toMatchObject({ ...progress(601,2002,30), 'room.day': '2027-01-31' });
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
    function awards(p:HostPrefs) {
      const s=mill(p);
      return [p['friends.draws'],p['friends.album'],s.order,s.work,s.power,s.used+remaining(s)];
    }
    expect(awards(apply(daily, g, end, all))).toEqual(awards(batch));
    for (let k = 1; k <= (batch['friends.hatched'] as number); k++) {
      split = apply(split, g, end, { number: k, all: false });
    }
    expect(awards(split)).toEqual(awards(batch));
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
      expect(mill(promoted).bal).toBe(BigInt(coins+grant)*UNIT);
      expect(mill(promoted).prior).toBe(BigInt(earned+grant)*UNIT);
      const open = { number: 6, all: true };
      const g = stats(1010,110);
      const waiting=apply(old,g,now);
      expect(mill(waiting).bal).toBe(mill(promoted).bal);
      expect(readGame(waiting)?.bookmark).toEqual({fenced:false,origin:100});
      const opened=apply(waiting,g,now,open);
      expect(opened).toMatchObject({ 'friends.hatched':6,
        'friends.home':old['friends.home'],'friends.draws':{ ...draws, 수달:1 } });
      expect(values(apply(old,g,now,open))).toEqual(values(opened));
      expect(values(apply(opened,g,now,open))).toEqual(values(opened));
    }
  );

  it('keeps the same friends and work across immediate, delayed, partial and batch openings over reloads', () => {
    const end = 1234;
    const final = stats(1000 + end, end);
    const whole = apply(saved(), final, now, all);
    const deferred = apply(saved(), final, now);
    expect(values(apply(deferred, final, now, all))).toEqual(values(whole));
    for (const mode of ['immediate', 'partial', 'late']) {
      let prefs: HostPrefs = saved();
      let w = 0;
      while (w < end) {
        w = Math.min(end, w + (mode === 'immediate' ? 1 : 1 + w % 53));
        const number = readGame(prefs)!.hatched + 1;
        const open = mode === 'late' || (mode === 'partial' && w % 3) ? undefined : { number, all: false };
        prefs = apply(prefs, stats(1000 + w, w), now, open);
      }
      expect(values(apply(prefs, final, now, { number: readGame(prefs)!.hatched + 1, all: true }))).toEqual(values(whole));
    }
  });

  it('uses the last settled day for an opening during a clock rollback, without an extra crown day', () => {
    const next = '2026-12-17';
    const prefs = { ...saved(10, 1010), 'room.day': next,
      'friends.album': { 개구리: ['2026-12-01', next] }, 'friends.draws': { 개구리: 2 } };
    const opened = apply(prefs, stats(1010, 10), now, first);
    expect(opened).toMatchObject({ 'friends.hatched': 1, 'friends.draws': { 개구리: 3 },
      'friends.today': { day: next, names: ['개구리'] } });
  });

  it('keeps older draws and respects the meeting count limit', () => {
    const prefs = { ...saved(10, 1000), 'friends.draws': { 개구리: 999_999 },
      'friends.album': { 개구리: [day] } };
    const one = stats(1001, 1);
    expect(settleGame(prefs, one, evidence(now), first)?.result?.meetings[0].previous).toBe(999_999);
    const opened = apply(prefs, one, now, first);
    expect(opened['friends.draws']).toEqual(prefs['friends.draws']);
    expect(mill(opened).over[0][1]).toBe(1_000_000n);
    expect(mill(apply(apply(prefs,stats(1000),now,first),one,now)).all).toEqual(mill(opened).all);
  });

  it('ignores rating kind, response time, accuracy, home, clothes and crowns', () => {
    const g = stats(1200, 200);
    const expected = apply(saved(), g, now, all);
    expect(expected).toMatchObject(progress(200, 1200, 10));
    for (let i = 0; i < 4; i++) {
      g.buttons!.allTime!.learning = [0, 0, 0, 0];
      g.buttons!.allTime!.learning[i] = 1200;
      g.today!.answerMillis = i * 500_000;
      expect(values(apply(saved(), g, now, all))).toEqual(values(expected));
    }
    const plain = { ...saved(), 'friends.draws': { 토끼: 8 }, 'friends.album': { 토끼: [day] } };
    const dressed = { ...plain, 'friends.outfits': { 토끼: 'wings' }, 'friends.home': { friend: '토끼', crowned: false },
      'friends.album': { 토끼: ['2026-12-02', '2026-12-04', day] } };
    expect(mill(apply(dressed,g,now)).power).toBe(mill(apply(plain,g,now)).power);
  });

  it('rejects patches outside the transfer limits', () => {
    const limit = 9_000_000_000_000_000;
    const full = { ...saved(), 'room.wallet': { coins: limit, earned: limit, work: 0, at: 1000 } };
    expect(mill(apply(full, stats(1000), now)).bal).toBe(BigInt(limit)*UNIT);
    expect(mill(apply(full, stats(1001), now)).weight).toBe(BigInt(GRID));
    expect(readGame(saved(200_000_000, 1000, 10_000_000))).toBeNull();
    const tooMany = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [String.fromCharCode(0xac00 + i), 1]));
    expect(settleGame({ ...saved(), 'friends.draws': tooMany }, stats(1010, 10), evidence(now), first)).toBeNull();
  });

  it('handles a large batch in bounded time', () => {
    const large = stats(101000, 100000);
    const start = performance.now();
    const transaction = settleGame(saved(), large, evidence(now), all);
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
      expect(settleGame(saved(10), bad as anki.GraphsResponse, evidence(now), all)).toBeNull();
      expect(settleGame({}, bad as anki.GraphsResponse, evidence(now))).toBeNull();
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
      expect(settleGame(damaged, stats(2000, 100), evidence(now), all)).toBeNull();
    }
  });

  it('rejects an unbalanced ledger even when the JSON is valid', ()=>{
    const p=apply(saved(),stats(1020,20),now);
    for(const extra of [{bal:'1000'},{at:-1},{all:[]},{grade:'20000'},{power:1},{used:String(AREA)},
      {rev:'02'},{stamp:['a','b',0,'0']},{exp:[]},{ink:'1'.repeat(8193)}]){
      expect(readGame({...p,'room.ledger':{...p['room.ledger'] as HostPrefs,...extra}})).toBeNull();
    }
  });
});
