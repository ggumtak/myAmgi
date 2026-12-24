import { beforeEach, expect, it, vi } from 'vitest';
import type { HostPrefs } from '../../host';

const store = { config: {} as Record<string, unknown>, stamp: '100', fail: false, writes: 0, busy: undefined as Promise<void> | undefined };
vi.mock('../../anki/config', () => ({
  configByPrefix: async (prefix: string) => Object.fromEntries(Object.entries(structuredClone(store.config)).filter(([k]) => k.startsWith(prefix))),
  setConfigJson: async (key: string, value: unknown) => { store.writes++; await store.busy; if (store.fail) throw Error('offline'); store.config[key] = structuredClone(value); },
}));
vi.mock('../../anki/noteFields', () => ({ collectionStamp: async () => store.stamp }));
const { drillRows, drillStored, readDrillLog, repairDrill, saveDrill: hand } = await import('./drillLog');
const saveDrill = async (...args: Parameters<typeof hand>) => { await hand(...args); await drillStored(); };

function phone() {
  let prefs: HostPrefs = {};
  const device = { broken: false, read: async () => prefs, dirty: vi.fn(),
    write: async (patch: HostPrefs) => { if (device.broken) return false; prefs = { ...prefs, ...structuredClone(patch) }; return true; } };
  return { device, prefs: () => prefs };
}
const row = (at: number, correct = true) => ({ at, day: '2026-12-24', form: 3, id: '1700000000000000001', correct });
const ats = async (p: ReturnType<typeof phone>) => drillRows(await readDrillLog(), p.prefs()).map(r => r.at);

beforeEach(() => { store.config = {}; store.fail = false; store.writes = 0; store.busy = undefined; store.stamp = '100' + Math.random(); });

it('keeps answers of two devices apart and shows both', async () => {
  const a = phone(), b = phone();
  await saveDrill(await readDrillLog(), row(1), a.device);
  await saveDrill(await readDrillLog(), row(2, false), b.device);
  expect(Object.keys(store.config)).toHaveLength(2);
  expect(drillRows(await readDrillLog(), a.prefs())).toEqual([row(1), row(2, false)]);
});

it('puts back what a sync replaced with the other device\'s copy', async () => {
  const a = phone();
  await saveDrill(await readDrillLog(), row(1), a.device);
  store.config = {};
  expect(await ats(a)).toEqual([1]);
  await repairDrill(await readDrillLog(), a.device);
  expect(Object.values(store.config)).toHaveLength(1);
});

it('takes a failed answer along with the next one', async () => {
  const a = phone();
  const log = await readDrillLog();
  a.device.broken = true;
  await expect(saveDrill(log, row(1), a.device)).rejects.toThrow();
  expect(drillRows(log, a.prefs()).map(r => r.at)).toEqual([1]);
  a.device.broken = false;
  store.fail = true;
  await saveDrill(log, row(2), a.device);
  store.fail = false;
  expect(await ats(a)).toEqual([1, 2]);
  await repairDrill(await readDrillLog(), a.device);
  expect(Object.values(store.config)).toEqual([[[1, 20261224, 3, '1700000000000000001', 1], [2, 20261224, 3, '1700000000000000001', 1]]]);
});

it('keeps every answer on the device while a sync holds the collection', async () => {
  const a = phone();
  const log = await readDrillLog();
  let free = () => {};
  store.busy = new Promise(done => { free = done; });
  for (let i = 1; i <= 10; i++) await hand(log, row(i), a.device);
  expect((a.prefs()['jlpt.drill.v1'] as { rows: unknown[] }).rows).toHaveLength(10);
  expect(store.config).toEqual({});
  free();
  await drillStored();
  expect(Object.values(store.config)[0]).toHaveLength(10);
  // The first and the newest. Those between went out with the newest.
  expect(store.writes).toBe(2);
});

it('stores the last answer of the day on the next visit when the device refused it', async () => {
  const a = phone();
  const log = await readDrillLog();
  a.device.broken = true;
  await expect(hand(log, row(1), a.device)).rejects.toThrow();
  a.device.broken = false;
  await repairDrill(await readDrillLog(), a.device);
  expect(Object.values(store.config)).toHaveLength(1);
  expect((a.prefs()['jlpt.drill.v1'] as { rows: unknown[] }).rows).toHaveLength(1);
});

it('never writes into a collection that took the place of the first', async () => {
  const a = phone();
  const log = await readDrillLog();
  store.stamp = '200' + Math.random();
  await saveDrill(log, row(1), a.device);
  expect(store.config).toEqual({});
  expect(await ats(a)).toEqual([]);
});

it('ignores rows it cannot read', async () => {
  store.config['myamgi.jlpt.drill1.' + 'a'.repeat(24)] = [[1, 20261224, 3, '5', 1], [2, 20261399, 3, '5', 1], ['x'], null, [3, 20261224, -1, '5', 1]];
  store.config['myamgi.jlpt.drill1.someone'] = [[4, 20261224, 3, '5', 1]];
  expect(await ats(phone())).toEqual([1]);
});
