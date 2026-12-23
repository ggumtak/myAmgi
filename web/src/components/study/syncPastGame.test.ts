import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import * as anki from '../../anki';
import * as cards from '../../anki/hasCards';
import { guardHistory, type StudyGame } from '../../gameGate';
import type { HostPrefs } from '../../host';
import { evidence, legacy, migrated, nonce, now, stats } from '../../game/testProfile';
import { createStudyGame, SYNC_CHECK_MS, type ProfileClient } from './studyGame';
import { merged, readGame } from './settlement';

const HOUR = 3_600_000;
let present: MockInstance<() => Promise<boolean>>;
beforeEach(() => {
  vi.useFakeTimers();
  present = vi.spyOn(cards, 'hasCards').mockResolvedValue(true);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

type Answer = 'ok' | 'error' | 'hang' | number;

/** A device with the native rules: ProfileStore.commit and ProfileLedger.advances. */
function device(start = 1000) {
  let prefs: HostPrefs = migrated(legacy(start, 0), start);
  const base = readGame(prefs)!.mill;
  const env = { count: start, rated: +now, next: [] as Answer[], late: [] as (() => void)[], commits: 0, epoch: nonce('a') };
  let observed = start;
  const clock = () => new Date(+now + Date.now() - began);
  const began = Date.now();
  async function answer<T>(value: () => T): Promise<T> {
    const how = env.next.shift() ?? 'ok';
    if (how === 'error') throw Error('synthetic');
    if (how === 'hang') await new Promise<void>(done => { env.late.push(done); });
    if (typeof how === 'number') await new Promise(done => { setTimeout(done, how); });
    return value(); // read when it is answered, as the engine does
  }
  const client: ProfileClient = {
    read: async activity => {
      if (activity) observed = env.count;
      const ev = evidence(clock(), env.count);
      return { epoch: env.epoch, generation: null, ...ev,
        activity: activity ? { ...ev.activity!, latest: env.rated } : null, prefs: structuredClone(prefs) };
    },
    commit: async req => {
      const before = readGame(prefs)!.mill, next = merged(prefs, req.patch), after = readGame(next)!.mill;
      if (req.rev !== String(before.rev) || req.epoch !== env.epoch) throw Error('stale');
      if (after.work - before.work !== after.at - before.at || after.at < before.at) throw Error('invalid');
      if (after.at > before.at && after.at > BigInt(observed)) throw Error('unseen');
      env.commits++;
      prefs = structuredClone(next);
      return structuredClone(prefs);
    },
  };
  vi.spyOn(anki, 'graphs').mockImplementation(() => answer(() => stats(env.count)));
  const notify = vi.fn(), reload = vi.fn();
  const open = () => createStudyGame(client, notify, undefined, reload);
  const rate = (n: number) => { env.count += n; env.rated = +clock(); };
  return { env, notify, reload, open, rate, game: open(), base, mill: () => readGame(prefs)!.mill };
}
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

describe('a normal sync does not wait for the game', () => {
  it('goes out after a failed check, and the next settlement pays both devices once', async () => {
    const { game, env, rate, mill, notify } = device();
    rate(4);
    env.next = ['error', 'error'];
    const run = vi.fn(async () => { rate(3); return 'synced'; });
    expect(await game.collection('sync', run)).toBe('synced');
    expect(run).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenLastCalledWith({ pending: 0, unavailable: true });
    expect(mill().work).toBe(1000n);
    await game.settle();
    await game.settle();
    expect([mill().work, mill().at]).toEqual([1007n, 1007n]);
  });

  it('goes out after three seconds, once, and ends although the check never answers', async () => {
    const { game, env, rate, mill, open } = device();
    rate(4);
    env.next = ['hang'];
    const run = vi.fn(async () => { await new Promise(done => { setTimeout(done, 5_000); }); rate(3); return 'synced'; });
    const done = vi.fn();
    void game.collection('sync', run).then(done);
    await wait(SYNC_CHECK_MS - 1);
    expect(run).not.toHaveBeenCalled();
    await wait(1);
    expect(run).toHaveBeenCalledOnce();
    await wait(5_000 + SYNC_CHECK_MS);
    expect(done).toHaveBeenCalledWith('synced');
    // The queue is still held by the first check. A later sync has the same three seconds.
    const again = vi.fn(async () => 'again');
    void game.collection('sync', again).then(done);
    await wait(2 * SYNC_CHECK_MS);
    expect(done).toHaveBeenLastCalledWith('again');
    // Restarted, or answered at last: the reward is there once.
    await open().settle();
    env.late.forEach(answer => answer());
    await wait(10_000);
    expect([run, again].map(f => f.mock.calls.length)).toEqual([1, 1]);
    expect([mill().work, mill().at]).toEqual([1007n, 1007n]);
  });

  it.each([1_000, 4_000, 8_000, 20_000])('a check that answers after %i ms is counted once', async ms => {
    const { game, env, rate, mill } = device();
    rate(4);
    env.next = [ms];
    const run = vi.fn(async () => { await new Promise(done => { setTimeout(done, 5_000); }); rate(3); });
    const sync = game.collection('sync', run);
    await wait(60_000);
    await sync;
    expect(run).toHaveBeenCalledOnce();
    expect([mill().work, mill().at]).toEqual([1007n, 1007n]);
  });

  it('reports the error of the sync itself', async () => {
    const { game, env } = device();
    env.next = ['error'];
    await expect(game.collection('sync', async () => { throw Error('offline'); })).rejects.toThrow('offline');
  });

  it('goes out when the game cannot be loaded', async () => {
    const load = async (): Promise<StudyGame | null> => { throw Error('chunk'); };
    const run = vi.fn(async () => 'synced');
    expect(await guardHistory('sync', run, load)).toBe('synced');
    await expect(guardHistory('replace', run, load)).rejects.toThrow('chunk');
    present.mockResolvedValue(false);
    await expect(guardHistory('sync', run, load)).rejects.toThrow('chunk');
    expect(run).toHaveBeenCalledOnce();
  });
});

describe('what the game check still holds back', () => {
  it.each(['error', 'hang'] as const)('a sync that would become a full download (%s)', async how => {
    const { game, env } = device();
    env.next = [how];
    present.mockResolvedValue(false);
    const run = vi.fn(async () => undefined), ended = vi.fn();
    void game.collection('sync', run).catch(ended);
    await wait(60_000);
    expect(run).not.toHaveBeenCalled();
    expect(ended).toHaveBeenCalledTimes(how === 'error' ? 1 : 0);
  });

  it.each(['replace', 'snapshot'] as const)('a full sync, restore or transfer (%s)', async kind => {
    const { game, env } = device();
    const run = vi.fn(async () => undefined);
    env.next = ['error'];
    await expect(game.collection(kind, run)).rejects.toThrow();
    env.next = ['hang'];
    void game.collection(kind, run);
    await wait(60_000);
    expect(run).not.toHaveBeenCalled();
  });

  it('a sync requested during a replacement', async () => {
    const { game } = device();
    const order: string[] = [];
    const restore = game.collection('replace', async () => {
      await new Promise(done => { setTimeout(done, 20_000); });
      order.push('restored');
    });
    await wait();
    const sync = game.collection('sync', async () => { order.push('synced'); });
    await wait(60_000);
    await Promise.all([restore, sync]);
    expect(order).toEqual(['restored', 'synced']);
  });

  it('a sync after another profile was installed', async () => {
    const { game, env, reload } = device();
    await game.settle();
    env.epoch = nonce('b');
    const run = vi.fn(async () => undefined);
    await expect(game.collection('sync', run)).rejects.toThrow();
    await expect(game.collection('sync', run)).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('rewards', () => {
  // Fixed seeds: every run replays the same histories.
  function random(seed: number) {
    let a = seed;
    return (n: number) => {
      a = a + 0x6d2b79f5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) % n;
    };
  }

  it('pay every review exactly once through any mix of failures, delays and restarts', async () => {
    let passed = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const pick = random(seed), d = device();
      let { game } = d, total = 1000;
      for (let step = 0; step < 12; step++) {
        const mine = pick(4);
        d.rate(mine);
        total += mine;
        d.env.next = Array.from({ length: pick(3) }, () => (['ok', 'error', 'hang', 500, 3_500, 9_000] as const)[pick(6)]);
        const failing = d.env.next.length > 0;
        const lasts = [0, 2_000, 6_000][pick(3)], other = pick(3);
        if (pick(4)) {
          let sent = 0;
          const run = async () => {
            sent++;
            await new Promise(done => { setTimeout(done, lasts); });
            d.rate(other);
          };
          void game.collection('sync', run).catch(() => undefined);
          await wait(lasts + 3 * SYNC_CHECK_MS);
          expect(sent, `seed ${seed} step ${step}`).toBe(1);
          total += other;
          if (failing) passed++;
        } else {
          void game.settle();
          await wait(pick(12_000));
        }
        if (!pick(4)) game = d.open();
        else if (!pick(3)) for (const answer of d.env.late.splice(0)) answer();
        expect(d.mill().work - d.base.work <= BigInt(total - 1000)).toBe(true);
      }
      d.env.next = [];
      for (const answer of d.env.late.splice(0)) answer();
      await wait(30_000);
      await d.open().settle();
      expect([d.mill().work, d.mill().at], `seed ${seed}`).toEqual([BigInt(total), BigInt(total)]);
    }
    expect(passed).toBeGreaterThan(500);
  }, 60_000);

  it.each(['error', 'hang', 4_000] as const)('add up to the same coins when the check is late (%s)', async how => {
    async function earn(next: Answer[]) {
      const stored = new Map([['myamgi.review.checkpoint', '']]);
      vi.stubGlobal('localStorage', { getItem: (k: string) => stored.get(k) ?? null,
        setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) });
      const d = device();
      await d.game.beginReview(); // closed in the middle of a review session
      d.rate(5);
      await wait(HOUR);
      const game = d.open();
      d.env.next = next;
      void game.collection('sync', async () => { d.rate(4); });
      await wait(20_000);
      for (const answer of d.env.late.splice(0)) answer();
      await wait(HOUR);
      await d.open().settle();
      await wait(30 * HOUR); // every review has finished working
      await d.open().settle();
      const { work, gross, weight } = d.mill();
      expect(weight).toBe(0n);
      return [work, gross];
    }
    const normal = await earn([]);
    expect(normal[0]).toBe(1009n);
    expect(normal[1]).toBeGreaterThan(0n);
    expect(await earn([how, how])).toEqual(normal);
  });
});
