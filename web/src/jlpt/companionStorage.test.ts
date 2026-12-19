import { expect, it, vi } from 'vitest';
import type { HostPrefs } from '../host';
import { activeTimer, readRecords, records, repair, saveRecord, timerPatch } from './companionStorage';
import { setConfigJson } from '../anki/config';

const shared = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../anki/noteFields', () => ({ collectionStamp: async () => 'test' }));
vi.mock('../anki/config', () => ({
  configByPrefix: async () => Object.fromEntries(shared),
  setConfigJson: vi.fn(async (k: string, v: unknown) => { shared.set(k, v); }),
}));

function device() {
  const prefs: HostPrefs = timerPatch('test', { skill: 'reading', start: 1 });
  return {
    read: async () => prefs, dirty: vi.fn(),
    write: async (patch: HostPrefs) => { Object.assign(prefs, patch); return true; },
  };
}

it('commits locally with timer removal, restores only this writer and unions simultaneous sessions', async () => {
  const a = device();
  const b = device();
  const session = { at: 1000, day: '2027-01-01', skill: 'reading' as const, minutes: 10, reasons: [] };
  const store = await readRecords('practice');
  const first = { session: { ...session, id: 'a'.repeat(24) } };
  await expect(saveRecord(store, first, { ...a, write: async () => false })).rejects.toThrow();
  expect(activeTimer('test', await a.read())).toBeDefined();
  expect(shared.size).toBe(0);
  vi.mocked(setConfigJson).mockRejectedValueOnce(new Error('offline'));
  expect(await saveRecord(store, first, a)).toBe(false);
  expect(activeTimer('test', await a.read())).toBeUndefined();
  expect(records(store, await a.read()).sessions).toHaveLength(1);
  await saveRecord(store, { session: { ...session, id: 'b'.repeat(24) } }, b);
  const afterSync = await readRecords('practice');
  expect(await repair(afterSync, a)).toBe('restored');
  expect(shared.size).toBe(2);
  const restored = await readRecords('practice');
  expect(await repair(restored, a)).toBe('ready');
  expect(a.dirty).toHaveBeenCalledOnce();
  expect(records(restored, await b.read()).sessions).toHaveLength(2);
});
