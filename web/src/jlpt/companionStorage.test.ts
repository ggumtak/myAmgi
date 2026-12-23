import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostPrefs } from '../host';
import { activeTimer, readRecords, records, repair, saveRecord, timerPatch } from './companionStorage';
import { setConfigJson } from '../anki/config';
import { eligible, removedBook, removedMock, removedSession, timerSession, type Book, type Mock, type Session } from './companion';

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
  const first = { session: { ...session, id: timerSession({ skill: 'reading', start: 1 }) } };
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

describe('corrections and deletions', () => {
  beforeEach(() => shared.clear());
  const session: Session = { id: 'a'.repeat(24), at: 1000, day: '2027-01-01', skill: 'reading', minutes: 90, reasons: [1], correct: 3, total: 10 };
  const book: Book = { id: 'b'.repeat(24), at: 1000, skill: 'reading', title: 'T', unit: 0, current: 23, total: 22, deadline: '2027-06-01', link: '' };
  const mock = (id: string, at: number, correct = 70): Mock => ({ id: id.repeat(24), at, day: '2027-01-01', level: 'N2',
    timed: true, retake: false, readingOnTime: true, sections: [70, 80, 90].map((_, i) => ({ correct: correct + i, total: 100 })) });
  const seen = async (domain: 'practice' | 'mock', d: ReturnType<typeof device>) => records(await readRecords(domain), await d.read());
  // The keys that JlptTransferPreferences.kt accepts. An extra key makes the phone refuse a transfer and its safety copy.
  const allowed = {
    books: ['id', 'at', 'skill', 'title', 'unit', 'current', 'total', 'deadline', 'link', 'archived'],
    sessions: ['id', 'at', 'day', 'skill', 'minutes', 'reasons', 'book', 'correct', 'total'],
    mocks: ['id', 'at', 'day', 'level', 'timed', 'retake', 'sections', 'readingOnTime'],
  };

  it('corrects and deletes a row another device wrote, and every device agrees after a sync', async () => {
    const [phone, tablet] = [device(), device()];
    await saveRecord(await readRecords('practice'), { session, book }, phone);
    // The tablet's clock is behind. The correction still wins over the original.
    await saveRecord(await readRecords('practice'), { session: { ...session, minutes: 9, correct: undefined, total: undefined } }, tablet);
    for (const d of [phone, tablet]) {
      const { sessions } = await seen('practice', d);
      expect(sessions).toHaveLength(1);
      expect(sessions[0]).toMatchObject({ minutes: 9, at: 1001 });
      expect(sessions[0].total).toBeUndefined();
    }
    const [row] = (await seen('practice', phone)).sessions;
    await saveRecord(await readRecords('practice'), { session: removedSession(row) }, phone);
    await saveRecord(await readRecords('practice'), { book: removedBook(book) }, tablet);
    for (const d of [phone, tablet]) {
      expect(await repair(await readRecords('practice'), d)).toBe('ready');
      expect(await seen('practice', d)).toMatchObject({ sessions: [], books: [] });
    }
  });

  it('brings a deletion back after a sync replaces the config with an older copy', async () => {
    const d = device();
    await saveRecord(await readRecords('practice'), { session }, d);
    const older = structuredClone([...shared]);
    await saveRecord(await readRecords('practice'), { session: removedSession(session) }, d);
    shared.clear();
    for (const [k, v] of older) shared.set(k, v);
    const store = await readRecords('practice');
    expect(records(store, await d.read()).sessions).toEqual([]);
    expect(await repair(store, d)).toBe('restored');
    expect((await seen('practice', device())).sessions).toEqual([]);
  });

  it('lets a deletion beat corrections the deleting device has not seen', async () => {
    const [phone, tablet] = [device(), device()];
    await saveRecord(await readRecords('practice'), { session }, phone);
    const stale = await readRecords('practice');
    for (const minutes of [5, 6]) await saveRecord(await readRecords('practice'), { session: { ...session, minutes } }, phone);
    await saveRecord(stale, { session: removedSession(session) }, tablet);
    for (const d of [phone, tablet]) expect((await seen('practice', d)).sessions).toEqual([]);
  });

  it('keeps the running timer when a session is corrected or added by hand and ends it only for its own', async () => {
    const d = device();
    await saveRecord(await readRecords('practice'), { session }, d);
    const timer = { skill: 'listening' as const, start: 5 };
    await d.write(timerPatch('test', timer));
    await saveRecord(await readRecords('practice'), { session: { ...session, minutes: 5 } }, d);
    await saveRecord(await readRecords('practice'), { session: removedSession(session) }, d);
    await saveRecord(await readRecords('practice'), { session: { ...session, id: 'c'.repeat(24) } }, d);
    expect(activeTimer('test', await d.read())).toBeDefined();
    await saveRecord(await readRecords('practice'), { session: { ...session, id: timerSession(timer) } }, d);
    expect(activeTimer('test', await d.read())).toBeUndefined();
  });

  it('keeps same-day mocks in the order they were taken after correcting the first', async () => {
    const d = device();
    for (const m of [mock('1', 1000), mock('2', 5000)]) await saveRecord(await readRecords('mock'), { mock: m }, d);
    await saveRecord(await readRecords('mock'), { mock: mock('1', 1000, 40) }, d);
    const { mocks } = await seen('mock', d);
    expect(eligible(mocks, 'N2').map(m => m.sections[0].correct)).toEqual([40, 70]);
    await saveRecord(await readRecords('mock'), { mock: removedMock(mocks[1]) }, d);
    expect((await seen('mock', d)).mocks.map(m => m.id)).toEqual(['1'.repeat(24)]);
  });

  it('stores deletions in the v1 shape that the transfer check and older screens already handle', async () => {
    const d = device();
    await saveRecord(await readRecords('practice'), { session, book }, d);
    await saveRecord(await readRecords('practice'), { session: removedSession(session), book: removedBook(book) }, d);
    await saveRecord(await readRecords('mock'), { mock: removedMock(mock('1', 1000)) }, d);
    const journals = JSON.parse(JSON.stringify(Object.fromEntries(shared))) as Record<string, Record<string, object[]>>;
    let rows = 0;
    for (const journal of Object.values(journals)) for (const [kind, list] of Object.entries(journal)) for (const row of list) {
      rows += 1;
      expect(allowed[kind as keyof typeof allowed]).toEqual(expect.arrayContaining(Object.keys(row)));
    }
    expect(rows).toBe(3);
    // A screen without the marker filter reads the raw union.
    expect(eligible([removedMock(mock('1', 1000))], 'N2')).toEqual([]);
    expect(removedSession(session).day < '2000').toBe(true);
  });

  it('leaves the record alone when the device cannot save the deletion', async () => {
    const d = device();
    await saveRecord(await readRecords('practice'), { session }, d);
    await expect(saveRecord(await readRecords('practice'), { session: removedSession(session) }, { ...d, write: async () => false })).rejects.toThrow();
    expect((await seen('practice', d)).sessions).toHaveLength(1);
  });
});
