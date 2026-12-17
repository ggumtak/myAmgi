import { afterEach, describe, expect, it, vi } from 'vitest';
import * as anki from '../../anki';
import proto from '../../anki/generated';
import { host, HostApiError, watchHistory, type HostPrefs } from '../../host';
import { eggProgress } from './hatching';
import { createStudyGame, readGame, settleGame } from './studyGame';

const day = '2026-12-16';
const now = new Date(2026, 11, 16, 12);

function stats(actual: number, empty = false) {
  return proto.stats.GraphsResponse.create({
    buttons: { allTime: { learning: [actual, 0, 0, 0], young: [0, 0, 0, 0], mature: [0, 0, 0, 0] } },
    reviews: { count: {} }, rolloverHour: 4,
    cardCounts: { includingInactive: { newCards: +!empty } },
  });
}

const saved = {
  'room.start': day, 'room.day': day, 'friends.hatched': 0,
  'room.wallet': { work: 0, coins: 0, earned: 0, at: 1000 },
};
const profile = {
  'room.start': '2026-11-23', 'room.day': day,
  'room.wallet': { coins: 0, earned: 0, work: 327, at: 1858 },
  'friends.hatched': 12,
  'friends.draws': { 곰: 4, 토끼: 2, 개구리: 1, 고양이: 3, 너구리: 1, 사자: 1 },
  'friends.album': { 곰: ['2026-11-23', '2026-11-25', day], 토끼: ['2026-11-23', day], 개구리: [day],
    고양이: ['2026-11-24', '2026-11-25', day], 너구리: [day], 사자: [day] },
  'friends.today': { day, names: ['곰', '토끼', '개구리', '고양이', '너구리', '사자'] },
  'friends.home': { friend: '곰', crowned: true },
  'friends.outfits': { 토끼: 'ribbon', 고양이: 'scarf', 사자: 'basic' },
};

function paid(work: number, at: number, value: number) {
  return { 'room.wallet': { work, at, earned: value, coins: value } };
}
function apply(prefs: HostPrefs, actual: number, number?: number): HostPrefs {
  const tx = settleGame(prefs, stats(actual), now, number ? { number, all: true } : undefined)!;
  return structuredClone({ ...prefs, ...tx.patch });
}

function fixture(initial: HostPrefs = saved) {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  let prefs = structuredClone(initial);
  const read = vi.spyOn(anki, 'graphs');
  vi.spyOn(host, 'prefsGet').mockImplementation(async () => structuredClone(prefs));
  const persist = (patch: HostPrefs) => {
    prefs = structuredClone({ ...prefs, ...patch });
    for (const k in patch) if (patch[k] === null) delete prefs[k];
  };
  const save = vi.fn(async (patch: HostPrefs): Promise<HostPrefs | boolean> => {
    persist(patch);
    return structuredClone(prefs);
  });
  const publish = vi.fn(), reload = vi.fn();
  const start = () => createStudyGame(save, vi.fn(), publish, reload);
  return { game: start(), start, save, read, persist, publish, reload, prefs: () => prefs };
}

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('profile transactions', () => {
  it('upgrades an untouched Stage 2 profile once and excludes the grant from the receipt', () => {
    const restored = apply(profile, 1858);
    expect(restored).toEqual({ ...profile, ...paid(327, 1858, 3270), 'room.goal': expect.stringMatching(/^[a-z0-9]{24}$/) });
    expect(apply(restored, 1858)).toEqual(restored);
    const next = apply(profile, 1861);
    expect(apply(restored, 1861)).toEqual(next);
    const { wallet, bookmark } = readGame(next)!;
    expect(bookmark).toEqual({ fenced: false, origin: 327, shownWork: 327, shownEarned: 3270 });
    expect(wallet.earned).toBeGreaterThan(bookmark.shownEarned);
    expect(wallet.work).toBe(330);
    expect(eggProgress(wallet.work, next['friends.hatched']).ready).toBe(5);
    expect(next['friends.album']).toEqual(profile['friends.album']);
    const opened = apply(next, 1861, 13);
    expect(opened['room.wallet']).toEqual(wallet);
    expect(opened['friends.outfits']).toEqual(profile['friends.outfits']);
    expect(opened['friends.home']).toEqual(profile['friends.home']);
  });

  it.each([
    { 'friends.album': { 곰: ['2026-02-30'] } }, { 'friends.draws': { 곰: '3' } },
    { 'friends.outfits': { 곰: 0 } }, { 'room.goal': 'a' }, { 'room.goal': 'a'.repeat(24) },
  ])('never rewrites malformed records', extra => {
    expect(settleGame({ ...profile, ...extra }, stats(1868), now)).toBeNull();
  });

  it('recovers an uncertain write from durable preferences and publishes a single opening', async () => {
    const { game, persist, read, save, prefs, publish } = fixture();
    read.mockResolvedValue(stats(1010));
    save.mockImplementationOnce(async patch => { persist(patch); throw new Error(); });
    const first = { number: 1, all: false };
    const [firstOpen, repeat] = await Promise.all([game.settle(first), game.settle(first)]);
    expect(firstOpen?.total).toBe(1);
    expect(repeat).toBeNull();
    expect(publish).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith(prefs());
    expect(await game.settle(first)).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledOnce();
  });

  it('rereads after losing the write and its first confirmation without repeating the mutation', async () => {
    const { game, read, save, prefs, persist } = fixture(apply(profile, 1858));
    read.mockResolvedValue(stats(1860));
    const before=prefs();
    vi.mocked(host.prefsGet).mockResolvedValueOnce(before).mockRejectedValueOnce(new Error());
    save.mockImplementationOnce(async patch => { persist(patch); throw new Error(); });
    await game.settle();
    expect(prefs()).toEqual(apply(before,1860));
    expect(host.prefsGet).toHaveBeenCalledTimes(3);
    expect(save).toHaveBeenCalledOnce();
    await game.settle();
    expect(save).toHaveBeenCalledOnce();
  });

  it.each(['sync','egg','pin','dress','receipt'])('retries an interrupted %s on the same writer', async name => {
    const initial=apply(profile,1858);
    const { game, start, read, save, prefs, persist }=fixture(initial);
    read.mockResolvedValue(stats(1860));
    const run=async (g:typeof game)=>{
      switch (name) {
        case 'sync':return g.settle();
        case 'egg':return g.settle({number:13,all:true});
        case 'pin':return g.pin('토끼','곰');
        case 'dress':return g.dress('토끼','basic');
        default:{
          const state=readGame(prefs())!;
          return g.acknowledge(state.wallet.work,state.wallet.earned);
        }
      }
    };
    if (name==='receipt') await game.settle();
    const before=prefs();
    save.mockClear();
    save.mockImplementationOnce(async () => false);
    expect(await run(game)).toBeUndefined();
    expect(prefs()).toEqual(before);
    save.mockImplementationOnce(async patch=>{ persist(patch); throw new Error(); });
    const [first,repeat]=await Promise.all([run(game),run(game)]);
    expect(first).not.toBeUndefined();
    expect(repeat).toBeNull();
    expect(prefs()).not.toEqual(before);
    const after=prefs();
    await run(start());
    expect(prefs()).toEqual(after);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('orders appearance, pin and receipt changes with study, including stale and lost responses', async () => {
    const { game, prefs, read, save, persist } = fixture(apply(profile, 1858));
    read.mockResolvedValue(stats(1860));
    save.mockImplementationOnce(async patch => { persist(patch); return profile; })
      .mockImplementationOnce(async patch => { persist(patch); throw new Error(); });
    expect(await Promise.all([
      game.dress('곰', 'hat'), game.dress('곰', 'hat'), game.pin('토끼', '곰'), game.settle(),
      game.dress('토끼', 'basic'), game.dress('고양이', 'crown'),
    ])).toEqual([true, null, true, null, true, true]);
    expect(prefs()['friends.home']).toEqual({ friend: '토끼', crowned: false });
    expect(prefs()['friends.outfits']).toEqual({ 토끼: 'basic', 곰: 'hat', 사자: 'basic' });
    expect(await game.pin('곰', '곰')).toBeNull();
    expect(await game.dress('곰', 'wings')).toBeNull();
    const { wallet } = readGame(prefs())!;
    expect(wallet.work).toBe(329);
    expect(await game.acknowledge(330, wallet.earned)).toBeNull();
    expect(await game.acknowledge(329, wallet.earned)).toBe(true);
    expect(await game.acknowledge(327, 3270)).toBeNull();
    expect(readGame(prefs())?.bookmark.shownWork).toBe(329);
    save.mockImplementationOnce(async patch => { persist(patch); return false; });
    expect(await game.pin('토끼', '토끼')).toBe(true);
    expect(prefs()['friends.home']).toBeUndefined();
    expect(readGame(prefs())?.wallet).toEqual(wallet);
  });

  it.each(['look', 'home', 'receipt'] as const)('retries %s after a refused write', async kind => {
    const before = apply(profile, 1859);
    const { game, save, prefs, publish } = fixture(before);
    const action = () => kind === 'look' ? game.dress('곰', 'hat')
      : kind === 'home' ? game.pin('곰', '곰') : game.acknowledge(328, readGame(before)!.wallet.earned);
    save.mockResolvedValueOnce(false);
    expect(await action()).toBeUndefined();
    expect(publish).not.toHaveBeenCalled();
    expect(prefs()).toEqual(before);
    expect(await action()).toBe(true);
    expect(save.mock.calls[0][0]).toEqual(save.mock.calls[1][0]);
  });

  it.each([0, 300, 80000])('settles before replacing a collection, baselines %i and resumes', async actual => {
    const { game, prefs, read } = fixture();
    read.mockResolvedValueOnce(stats(1020)).mockResolvedValueOnce(stats(actual))
      .mockResolvedValueOnce(stats(actual + 1));
    await game.collection('replace', async () => {
      expect(prefs()).toMatchObject(paid(20, 1020, 240));
      expect(readGame(prefs())?.bookmark.fenced).toBe(true);
      return { ok: true };
    });
    expect(prefs()).toMatchObject(paid(20, actual, 240));
    expect(readGame(prefs())?.bookmark.fenced).toBe(false);
    await game.settle();
    expect(prefs()).toMatchObject(paid(21, actual + 1, 254));
  });

  it('blocks replacement on failed preparation or failed fence and preserves the previous high on rejection', async () => {
    const before = apply(saved, 1000);
    const { game, read, save, prefs } = fixture(before);
    const action = vi.fn(async () => { throw new HostApiError('import.file', 400, '오류'); });
    read.mockRejectedValueOnce(new Error()).mockResolvedValue(stats(799));
    save.mockResolvedValueOnce(false);
    await expect(game.collection('replace', action)).rejects.toThrow();
    await expect(game.collection('replace', action)).rejects.toThrow();
    expect(action).not.toHaveBeenCalled();
    await expect(game.collection('replace', action)).rejects.toBeInstanceOf(HostApiError);
    expect(action).toHaveBeenCalledOnce();
    expect(prefs()).toEqual(before);
  });

  it.each(['lost', 'graph', 'write'] as const)('recovers after interruption at %s without replaying imported history', async step => {
    const { game, read, save, prefs, start } = fixture();
    read.mockResolvedValueOnce(stats(1001));
    const action = game.collection('replace', async () => {
      if (step === 'lost') throw new Error();
      if (step === 'graph') read.mockRejectedValueOnce(new Error());
      else save.mockResolvedValueOnce(false);
      return { ok: true };
    });
    read.mockResolvedValue(stats(70000));
    if (step === 'lost') await expect(action).rejects.toThrow();
    else await action;
    expect(readGame(prefs())?.bookmark.fenced).toBe(true);
    const restarted = start();
    vi.spyOn(host, 'syncStatus').mockResolvedValueOnce({ running: true } as Awaited<ReturnType<typeof host.syncStatus>>)
      .mockResolvedValue({ running: false } as Awaited<ReturnType<typeof host.syncStatus>>);
    expect(await restarted.settle()).toBeUndefined();
    expect(await restarted.pin('곰', undefined)).toBeUndefined();
    expect(readGame(prefs())?.bookmark.fenced).toBe(true);
    await restarted.settle();
    expect(readGame(prefs())?.bookmark.fenced).toBe(false);
    expect(prefs()).toMatchObject(paid(1, 70000, 10));
  });

  it('distinguishes continuing sync from an implicit download on an empty collection', async () => {
    const { game, prefs, read } = fixture();
    read.mockResolvedValueOnce(stats(1002)).mockResolvedValue(stats(1010));
    await game.collection('sync', async () => {
      expect(readGame(prefs())?.bookmark.fenced).toBe(false);
      return { ok: true };
    });
    expect(prefs()).toMatchObject(paid(10, 1010, 100));
    read.mockResolvedValueOnce(stats(0, true)).mockResolvedValue(stats(9200));
    await game.collection('sync', async () => {
      expect(readGame(prefs())?.bookmark.fenced).toBe(true);
      return { ok: true };
    });
    expect(prefs()).toMatchObject(paid(10, 9200, 100));
  });

  it.each([true, false])('retires the old queue on a portable transfer, including an ambiguous result (%s)', async lost => {
    const { game, read, prefs, persist, reload } = fixture();
    read.mockResolvedValue(stats(1003));
    const preview = await game.collection('snapshot', async () => structuredClone(prefs()));
    const action = game.collection('transfer', async () => {
      expect(prefs()).toEqual(preview);
      persist(apply(profile, 1858));
      if (lost) throw new Error();
      return { ok: true };
    });
    const stale = game.settle();
    if (lost) await expect(action).rejects.toThrow();
    else await action;
    expect(await stale).toBeUndefined();
    expect(prefs()).toMatchObject(paid(327, 1858, 3270));
    expect(reload).toHaveBeenCalledTimes(lost ? 1 : 0);
  });

  it('guards destructive routes even when invoked outside the settings screen', async () => {
    const actions: string[] = [];
    const stop = watchHistory(async <T>(kind: string) => { actions.push(kind); return {} as T; });
    try {
      await host.importFile({ path: 'test.colpkg', replace: true });
      await host.backupRestore('test.colpkg');
      await host.syncRun('normal');
      await host.syncRun('download');
      await host.transferExport();
      await host.transferPreview({ backup: 'test' });
      await host.transferApply({ id: 'test', replace: true });
      expect(actions).toEqual(['replace', 'replace', 'sync', 'replace', 'snapshot', 'snapshot', 'transfer']);
    } finally { stop(); }
  });
});
