import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderLive, resetLive } from '../__tests__/liveHooks';
import { invalidatePlan } from './availability';
import { aheadHour, readAhead, usePlan } from './usePlan';

vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(), ...(await import('../__tests__/liveHooks')).liveHooks }));
const app = vi.hoisted(() => ({ collectionVersion: 1, prefs: {}, prefsHydrated: true, setPrefs: vi.fn(), markLocalActivity: vi.fn() }));
vi.mock('../context/AppContext', () => ({ useApp: () => app }));
vi.mock('./useOptional', () => ({ useOptional: () => undefined }));
vi.mock('./planJournals', () => ({ planJournals: () => ({}) }));
vi.mock('./plan', async importOriginal => ({ ...await importOriginal<typeof import('./plan')>(), checklist: () => ({}) }));
const clock = { today: 0, start: Date.parse('2026-12-24T04:00'), cutoff: 2e9 };
const engine = vi.hoisted(() => ({ snapshot: vi.fn(), kanji: vi.fn(async () => null), identity: vi.fn() }));
vi.mock('../anki/noteFields', () => ({ rows: engine.identity }));
vi.mock('../anki/decks', async importOriginal => ({ ...await importOriginal<typeof import('../anki/decks')>(), deckTree: async () => ({ children: [] }) }));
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
  engine.kanji.mockClear();
  engine.snapshot.mockReset().mockResolvedValue(snapshot('page'));
});
afterEach(() => { resetLive(); vi.unstubAllGlobals(); vi.useRealTimers(); });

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
  // Stopped as soon as the day was known.
  expect(engine.snapshot).toHaveBeenCalledOnce();
  expect(engine.snapshot.mock.calls[0][4]).toContain('/2026-12-25/');
  resetLive();
  app.collectionVersion = ++version;
  engine.snapshot.mockResolvedValueOnce(snapshot('ahead'));
  readAhead(version, {}, false);
  await vi.waitFor(() => expect(engine.snapshot).toHaveBeenCalledTimes(2));
  app.collectionVersion = ++version;
  expect(await aheadHour(version)).toBeUndefined();
  await opened('page');
  resetLive();
  app.collectionVersion = ++version;
  engine.snapshot.mockResolvedValueOnce(snapshot('ahead'));
  readAhead(version, {}, false);
  await vi.waitFor(() => expect(engine.snapshot).toHaveBeenCalledTimes(4));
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
