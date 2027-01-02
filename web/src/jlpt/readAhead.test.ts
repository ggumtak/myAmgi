import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderLive, resetLive } from '../__tests__/liveHooks';
import { invalidatePlan } from './availability';
import { OPTIONAL_DEADLINE_MS } from './optionalRead';
import type { DeckTreeNode } from '../anki/decks';
import { aheadHour, prepareHomePlan, readAhead, usePlan } from './usePlan';

vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(), ...(await import('../__tests__/liveHooks')).liveHooks }));
const app = vi.hoisted(() => ({ collectionVersion: 1, prefs: {}, prefsHydrated: true, setPrefs: vi.fn(), markLocalActivity: vi.fn() }));
vi.mock('../context/AppContext', () => ({ useApp: () => app }));
vi.mock('./useOptional', () => ({ useOptional: () => undefined }));
vi.mock('./planJournals', () => ({ planJournals: () => ({}) }));
vi.mock('./plan', async importOriginal => ({ ...await importOriginal<typeof import('./plan')>(), checklist: () => ({}) }));
const clock = { today: 0, start: Date.parse('2026-12-24T04:00'), cutoff: 2e9 };
const engine = vi.hoisted(() => ({ tree: vi.fn(async () => ({ children: [] })), snapshot: vi.fn(),
  kanji: vi.fn<typeof import('./dailyExtras').dailyKanji>(async () => undefined), identity: vi.fn() }));
vi.mock('../anki/noteFields', () => ({ rows: engine.identity }));
vi.mock('../anki/decks', async importOriginal => ({ ...await importOriginal<typeof import('../anki/decks')>(), deckTree: engine.tree }));
vi.mock('./settings', async importOriginal => ({ ...await importOriginal<typeof import('./settings')>(),
  readGoal: async () => ({ level: 'N2', examDate: '2027-07-04', savedAt: 5 }) }));
vi.mock('./reviewQueue', async importOriginal => ({ ...await importOriginal<typeof import('./reviewQueue')>(), timing: async () => clock }));
vi.mock('./dailyExtras', async importOriginal => ({ ...await importOriginal<typeof import('./dailyExtras')>(), dailyKanji: engine.kanji }));
vi.mock('./data', () => ({ planQueries: vi.fn(), readReviews: vi.fn(), loadSnapshot: engine.snapshot }));

const snapshot = (stamp: string) => ({ root: {}, goal: { level: 'N2', examDate: '2027-07-04' }, clock,
  failed: new Set(), progress: { stamp }, today: {}, reviews: null });
const open = (day = '2026-12-24') => renderLive(() => usePlan(day));
const opened = async (stamp: string, day?: string) => {
  open(day);
  await vi.waitFor(() => expect(open(day).plan).toMatchObject({ progress: { stamp } }));
};
let version = 0;
beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
  app.collectionVersion = ++version;
  engine.identity.mockReset().mockResolvedValue([['100', '1/1']]);
  engine.tree.mockClear();
  engine.kanji.mockClear();
  engine.snapshot.mockReset().mockResolvedValue(snapshot('page'));
});
afterEach(() => { resetLive(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function onHome() {
  vi.useFakeTimers().setSystemTime(clock.start + 1);
  const prepared = await prepareHomePlan(new AbortController().signal, {});
  const tree = { children: [] } as unknown as DeckTreeNode;
  const show = () => renderLive(() => usePlan(prepared!.day, tree, '오늘', prepared!));
  show();
  await vi.advanceTimersByTimeAsync(0);
  return show();
}

it.each(['idle', 'running', 'done', 'failed'])('takes the %s Home quota at the tap, across the gap between subscribers', async stage => {
  const { home, homeKanji } = await onHome();
  const leave = homeKanji!.subscribe(() => {});
  if (stage === 'failed') {
    engine.kanji.mockRejectedValueOnce(Error());
    await homeKanji!.load();
  }
  let finish!: () => void;
  const result = new Promise<undefined>(resolve => { finish = () => resolve(undefined); });
  engine.kanji.mockImplementationOnce(() => result);
  if (stage === 'done') finish();
  if (stage === 'running' || stage === 'done') void homeKanji!.load();
  await vi.advanceTimersByTimeAsync(0);
  readAhead(version, {}, false, home);
  leave();
  resetLive();
  const count = stage === 'failed' ? 2 : 1;
  expect(engine.kanji).toHaveBeenCalledTimes(count);
  const signal = engine.kanji.mock.calls.at(-1)![4];
  expect(signal.aborted).toBe(false);
  expect(open().plan).toBeTruthy();
  const stop = homeKanji!.subscribe(() => {});
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(homeKanji!.get()).toEqual({ pending: false, failed: false, value: undefined });
  stop();
  expect(engine.snapshot).toHaveBeenCalledOnce();
  expect(engine.kanji).toHaveBeenCalledTimes(count);
});

it.each([false, true])('bounds a pending Home quota and restores last-reader cancellation, taken=%s', async taken => {
  const { home, homeKanji } = await onHome();
  engine.kanji.mockImplementationOnce(() => new Promise(() => {}));
  const leave = homeKanji!.subscribe(() => {});
  readAhead(version, {}, false, home);
  const signal = engine.kanji.mock.calls[0][4];
  leave();
  resetLive();
  await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS - 1);
  expect(signal.aborted).toBe(false);
  if (taken) {
    const stop = homeKanji!.subscribe(() => {});
    stop();
  } else {
    await vi.advanceTimersByTimeAsync(1);
    expect(homeKanji!.get().reason).toBe('timeout');
  }
  expect(signal.aborted).toBe(true);
  expect(engine.kanji).toHaveBeenCalledOnce();
});

it('does not let Home finish over the new reader between the tap and unmount', async () => {
  let finish!: () => void;
  engine.snapshot.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(snapshot('old')); }))
    .mockResolvedValueOnce(snapshot('destination'));
  const { home } = await onHome();
  readAhead(version, {}, false, home);
  finish();
  await vi.advanceTimersByTimeAsync(0);
  resetLive();
  open();
  await vi.advanceTimersByTimeAsync(0);
  expect(open().plan?.progress).toMatchObject({ stamp: 'destination' });
  expect(engine.snapshot).toHaveBeenCalledTimes(2);
  expect(engine.kanji).toHaveBeenCalledOnce();
});

it('uses the proven tree immediately and gives the next page its own deadline and cancellation', async () => {
  engine.snapshot.mockImplementation(() => new Promise(() => {}));
  const { home } = await onHome();
  await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS - 1);
  readAhead(version, {}, false, home);
  const [before, after] = engine.snapshot.mock.calls;
  expect(after[0] === before[0] && after[4] === before[4]).toBe(true);
  expect(after[7]).toBe('study');
  expect(engine.tree).not.toHaveBeenCalled();
  expect(engine.kanji).toHaveBeenCalledOnce();
  resetLive();
  open();
  await vi.advanceTimersByTimeAsync(1);
  expect([before[1].aborted, after[1].aborted]).toEqual([true, false]);
  resetLive();
  expect(after[1].aborted).toBe(true);
});

it.each(['revision', 'collection', 'cutoff'])('does not claim Home inputs after a change of %s', async change => {
  const { home } = await onHome();
  if (change === 'revision') invalidatePlan();
  if (change === 'collection') app.collectionVersion = ++version;
  if (change === 'cutoff') vi.setSystemTime(clock.cutoff * 1000);
  readAhead(version, {}, false, home);
  expect(engine.kanji).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(0);
  if (change !== 'cutoff') expect(engine.tree).toHaveBeenCalledOnce();
});

it('opens with the plan read since the start button, without reading again', async () => {
  engine.snapshot.mockResolvedValueOnce(snapshot('ahead'));
  readAhead(version, {}, false);
  expect(await aheadHour(version)).toBe(4);
  await opened('ahead');
  expect(engine.snapshot).toHaveBeenCalledOnce();
  expect(engine.identity).toHaveBeenCalledOnce();
  expect(engine.kanji).toHaveBeenCalledOnce();
  // The plan is there already on the way back.
  readAhead(version, {}, false);
  expect(await aheadHour(version)).toBeUndefined();
  expect(engine.identity).toHaveBeenCalledOnce();
});

it('reads by itself when the plan is for another day, collection or revision', async () => {
  readAhead(version, {}, false);
  await opened('page', '2026-12-25');
  // The other day's read is stopped, and the page has its own.
  const calls = engine.snapshot.mock.calls;
  expect(calls.at(-1)![4]).toContain('/2026-12-25/');
  expect(calls.slice(0, -1).every(call => (call[1] as AbortSignal).aborted)).toBe(true);
  engine.snapshot.mockClear();
  resetLive();
  app.collectionVersion = ++version;
  engine.snapshot.mockResolvedValueOnce(snapshot('ahead'));
  readAhead(version, {}, false);
  await vi.waitFor(() => expect(engine.snapshot).toHaveBeenCalledTimes(1));
  app.collectionVersion = ++version;
  expect(await aheadHour(version)).toBeUndefined();
  await opened('page');
  resetLive();
  app.collectionVersion = ++version;
  engine.snapshot.mockResolvedValueOnce(snapshot('ahead'));
  readAhead(version, {}, false);
  await vi.waitFor(() => expect(engine.snapshot).toHaveBeenCalledTimes(3));
  invalidatePlan();
  await opened('page');
});

it('reads by itself after a failure', async () => {
  engine.snapshot.mockRejectedValueOnce(new Error('busy'));
  readAhead(version, {}, false);
  await opened('page');
  expect(open().error).toBeUndefined();
  resetLive();
  app.collectionVersion = ++version;
  engine.identity.mockRejectedValueOnce(new Error('busy'));
  readAhead(version, {}, false);
  expect(await aheadHour(version)).toBeUndefined();
  await opened('page');
});

it('stops a read no page takes over', async () => {
  vi.useFakeTimers();
  engine.snapshot.mockImplementation(() => new Promise(() => {}));
  readAhead(version, {}, false);
  await vi.advanceTimersByTimeAsync(0);
  const signal = engine.snapshot.mock.calls[0][1] as AbortSignal;
  expect(signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(signal.aborted).toBe(true);
  expect(await aheadHour(version)).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

it('gives a slow plan its own time after slow first reads, then shows the retry instead of starting over', async () => {
  vi.useFakeTimers();
  let ready!: (value: unknown) => void;
  engine.identity.mockImplementationOnce(() => new Promise(resolve => { ready = resolve; }));
  engine.snapshot.mockImplementation(() => new Promise(() => {}));
  readAhead(version, {}, false);
  open();
  await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS - 1000);
  ready([['100', '1/1']]);
  await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS - 1);
  expect(open().error).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  expect(open().error).toBeTruthy();
  expect(engine.snapshot).toHaveBeenCalledOnce();
  expect(engine.identity).toHaveBeenCalledOnce();
});

it('waits for a slow tree within the time of the plan, and not at all without material', async () => {
  vi.useFakeTimers();
  let ready!: (value: unknown) => void;
  let tree!: (value: { children: never[] }) => void;
  engine.identity.mockImplementationOnce(() => new Promise(resolve => { ready = resolve; }));
  engine.tree.mockImplementationOnce(() => new Promise(resolve => { tree = resolve; }));
  engine.snapshot.mockResolvedValueOnce(snapshot('ahead'));
  readAhead(version, {}, false);
  open();
  await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS - 1000);
  ready([['100', '1/1']]);
  await vi.advanceTimersByTimeAsync(2000);
  tree({ children: [] });
  await vi.advanceTimersByTimeAsync(0);
  expect(open().plan).toMatchObject({ progress: { stamp: 'ahead' } });
  resetLive();
  app.collectionVersion = ++version;
  engine.identity.mockResolvedValueOnce([]);
  engine.tree.mockImplementationOnce(() => new Promise(() => {}));
  readAhead(version, {}, false);
  open();
  await vi.advanceTimersByTimeAsync(0);
  expect(open().plan).toBeNull();
});

it('stops the plan and its kanji when the page is left', async () => {
  engine.snapshot.mockImplementation(() => new Promise(() => {}));
  engine.kanji.mockImplementationOnce(() => new Promise<undefined>(() => {}));
  readAhead(version, {}, false);
  open();
  await vi.waitFor(() => expect(engine.kanji).toHaveBeenCalledOnce());
  const signals = [engine.snapshot.mock.calls[0][1], engine.kanji.mock.calls[0][4]] as AbortSignal[];
  expect(signals.map(s => s.aborted)).toEqual([false, false]);
  resetLive();
  await vi.waitFor(() => expect(signals.map(s => s.aborted)).toEqual([true, true]));
});

it('knows a day that starts at midnight', async () => {
  const start = clock.start;
  clock.start = Date.parse('2026-12-24T00:00');
  try {
    readAhead(version, {}, false);
    expect(await aheadHour(version)).toBe(0);
  } finally { clock.start = start; }
});
