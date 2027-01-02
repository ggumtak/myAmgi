import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { host, type HostPrefs, type SyncStatus } from '../host';
import { ToastProvider } from '../ui';
import { AppProvider, resumeStatusReader, startupSync, useApp, type AppContextValue } from './AppContext';
import { createPrefsQueue } from './prefsQueue';

// Hold the callbacks from a single render. A promise in the preference queue
// may settle before React commits any of the state updates it schedules.
function callbacks() {
  let app!: AppContextValue;
  function Capture() {
    app = useApp();
    return null;
  }
  renderToStaticMarkup(<ToastProvider><AppProvider><Capture /></AppProvider></ToastProvider>);
  return app;
}

afterEach(() => vi.restoreAllMocks());

it('sends only edits and preserves opaque profile values through both settings paths', async () => {
  const legacy = {
    'room.ledger': { rev: '12' }, 'friends.album': { test: ['2026-01-01'] },
    'room.future': [1, 2], 'friends.future': true, 'study.soundEffects': false, 'study.haptics': true,
  };
  let stored: HostPrefs = { ...legacy, theme: 'light' };
  const reply = () => new Proxy(stored, {
    get(target, key) {
      if (Object.hasOwn(legacy, key)) throw Error('Unexpected profile read');
      return Reflect.get(target, key);
    },
  });
  const publish = vi.fn();
  const queue = createPrefsQueue(publish, vi.fn());
  queue.hydrate(reply());
  const set = vi.spyOn(host, 'prefsSet').mockImplementation(async patch => {
    stored = { ...stored, ...patch };
    return reply();
  });
  const user = queue.setPrefs({ theme: 'dark' });
  const derived = queue.patchPrefsFromLatest(latest => ({ 'goal.targetCards': latest.theme === 'dark' ? 25 : 10 }));
  expect(await Promise.all([user, derived])).toEqual([true, true]);
  for (const key of Object.keys(legacy)) {
    expect(await queue.setPrefs({ [key]: null })).toBe(false);
    expect(await queue.patchPrefsFromLatest(() => ({ [key]: null }))).toBe(false);
  }
  expect(set.mock.calls).toEqual([[{ theme: 'dark' }], [{ 'goal.targetCards': 25 }]]);
  expect(stored).toEqual({ ...legacy, theme: 'dark', 'goal.targetCards': 25 });
  expect(publish).toHaveBeenLastCalledWith({ theme: 'dark', 'goal.targetCards': 25 }, true);
});

it('shares a manual retry of failed prefs and prefers an edit that completed in the meantime', async () => {
  const publish = vi.fn();
  const queue = createPrefsQueue(publish, vi.fn());
  queue.hydrate(null);
  let finish!: (value: HostPrefs) => void;
  const get = vi.spyOn(host, 'prefsGet').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const set = vi.spyOn(host, 'prefsSet').mockResolvedValue({ 'jlpt.kanjiWeekly': 210 });
  const first = queue.retryPrefs(), second = queue.retryPrefs();
  expect(get).toHaveBeenCalledOnce();
  expect(set).not.toHaveBeenCalled();
  expect(await queue.setPrefs({ 'jlpt.kanjiWeekly': 210 })).toBe(true);
  finish({ 'jlpt.kanjiWeekly': 105 });
  await Promise.all([first, second, queue.retryPrefs()]);
  expect(publish).toHaveBeenLastCalledWith({ 'jlpt.kanjiWeekly': 210 }, true);
  expect(get).toHaveBeenCalledOnce();
});

it('keeps newer sync events when the startup status arrives late or fails', () => {
  const initial = { loggedIn: true, running: false, needsFullSync: false } as SyncStatus;
  const prefs = { 'sync.auto': true };
  for (const current of [{ ...initial, loggedIn: false }, { ...initial, running: true },
    { ...initial, needsFullSync: true }]) {
    expect(startupSync(current, initial, prefs, '#/decks')).toEqual({ status: current, start: false });
    expect(startupSync(current, null, prefs, '#/decks')).toEqual({ status: current, start: false });
  }
  expect(startupSync(null, null, prefs, '#/decks')).toBeNull();
});

it('ignores a late resume status after a logout, a second resume or unmount', async () => {
  const loggedIn = { loggedIn: true } as SyncStatus;
  const loggedOut = { loggedIn: false } as SyncStatus;
  let status = loggedIn;
  const apply = vi.fn((st: SyncStatus, _seq: number) => { status = st; });
  let reads = 0;
  const responses: ((st: SyncStatus) => void)[] = [];
  const read = vi.spyOn(host, 'syncStatus').mockImplementation(() =>
    new Promise(resolve => { responses.push(resolve); }));
  const observer = resumeStatusReader(() => status, apply, () => ++reads);
  const afterLogout = observer.refresh();
  status = loggedOut;
  responses[0](loggedIn);
  await afterLogout;
  expect(apply).not.toHaveBeenCalled();
  const old = observer.refresh();
  const next = observer.refresh();
  expect(read.mock.calls[1][0]?.aborted).toBe(true);
  responses[2](loggedOut);
  await next;
  responses[1](loggedIn);
  await old;
  const late = observer.refresh();
  observer.cancel();
  expect(read.mock.calls[3][0]?.aborted).toBe(true);
  responses[3](loggedIn);
  await late;
  expect(apply).toHaveBeenCalledExactlyOnceWith(loggedOut, 3); // numbered when sent
});

it('rechecks the active screen and current preferences before a late startup sync', () => {
  const st = { loggedIn: true, running: false, needsFullSync: false } as SyncStatus;
  const prefs = { 'sync.auto': true };
  for (const hash of ['#/note/new', '#/study/42', '#/jlpt/questions?practice=daily']) {
    expect(startupSync(null, st, prefs, hash)?.start).toBe(false);
  }
  expect(startupSync(null, st, {}, '#/decks')?.start).toBe(false);
  for (const hash of ['', '#/decks', '#/deck/42', '#/jlpt']) {
    expect(startupSync(null, st, prefs, hash)).toEqual({ status: st, start: true });
  }
});

it('derives a patch from the preceding host response before the next render, without an extra read', async () => {
  const get = vi.spyOn(host, 'prefsGet').mockRejectedValue(new Error('unexpected read'));
  let stored: HostPrefs = { count: 9, kept: true };
  const set = vi.spyOn(host, 'prefsSet').mockImplementation(async patch => stored = { ...stored, ...patch });
  const app = callbacks();
  expect(await app.patchPrefsFromLatest(() => ({ ignored: true }))).toBe(false);
  const first = app.setPrefs({ setting: 1 });
  const second = app.patchPrefsFromLatest(latest => ({ count: Number(latest.count) + 1 }));
  const third = app.patchPrefsFromLatest(latest => latest.count === 10 ? {} : { unexpected: true });
  expect(await Promise.all([first, second, third])).toEqual([true, true, true]);
  expect(set.mock.calls).toEqual([[{ setting: 1 }], [{ count: 10 }]]);
  expect(stored).toEqual({ count: 10, kept: true, setting: 1 });
  expect(get).not.toHaveBeenCalled();
});

it('hydrates during a pending edit, keeps optimistic removals and ignores an older startup response', async () => {
  const publish = vi.fn();
  const queue = createPrefsQueue(publish, vi.fn());
  const set = vi.spyOn(host, 'prefsSet').mockResolvedValue({ theme: 'dark', minutes: 90 });
  const edited = queue.setPrefs({ theme: 'dark', remove: null });
  queue.hydrate({ theme: 'auto', minutes: 90, remove: 1 });
  expect(publish).toHaveBeenLastCalledWith({ theme: 'dark', minutes: 90 }, true);
  expect(await edited).toBe(true);
  queue.hydrate({ theme: 'auto', remove: 1 });
  expect(publish).toHaveBeenLastCalledWith({ theme: 'dark', minutes: 90 }, true);
  expect(set).toHaveBeenCalledOnce();
});

it('keeps later edits visible during a cache write but computes patches only from committed settings', async () => {
  const publish = vi.fn();
  const queue = createPrefsQueue(publish, vi.fn());
  queue.hydrate({ amount: 3, old: 1 });
  const set = vi.spyOn(host, 'prefsSet')
    .mockResolvedValueOnce({ amount: 3, summary: 3 })
    .mockResolvedValueOnce({ amount: 4, summary: 3 });
  const summary = queue.patchPrefsFromLatest(prefs => ({ summary: prefs.amount, old: null }));
  const edit = queue.setPrefs({ amount: 4 });
  expect(await summary).toBe(true);
  expect(publish).toHaveBeenNthCalledWith(3, { amount: 4, summary: 3 }, true);
  expect(await edit).toBe(true);
  expect(set.mock.calls).toEqual([[{ summary: 3, old: null }], [{ amount: 4 }]]);
});

it('uses the full host response to a clock write for the next queued summary', async () => {
  const publish = vi.fn();
  const queue = createPrefsQueue(publish, vi.fn());
  queue.hydrate({ 'jlpt.kanjiWeekly': 105, deleted: true });
  const updated = { 'jlpt.kanjiWeekly': 210, clock: 1 };
  const set = vi.spyOn(host, 'prefsSet').mockResolvedValueOnce(updated);
  const get = vi.spyOn(host, 'prefsGet').mockRejectedValue(new Error('unexpected read'));
  const clock = queue.patchPrefsFromLatest(() => ({ clock: 1 }));
  const summary = queue.patchPrefsFromLatest(latest => latest['jlpt.kanjiWeekly'] === 210 ? {} : { stale: true });
  expect(await Promise.all([clock, summary])).toEqual([true, true]);
  expect(publish).toHaveBeenLastCalledWith(updated, true);
  expect(set).toHaveBeenCalledOnce();
  expect(get).not.toHaveBeenCalled();
});

it('discards a late recovery read after a successful patch without blocking the queue', async () => {
  const publish = vi.fn(), report = vi.fn();
  const queue = createPrefsQueue(publish, report);
  queue.hydrate({ kept: true });
  let finish!: (prefs: HostPrefs) => void;
  let ready!: () => void;
  const started = new Promise<void>(resolve => { ready = resolve; });
  vi.spyOn(host, 'prefsGet').mockImplementation(() => new Promise(resolve => {
    finish = resolve;
    ready();
  }));
  const set = vi.spyOn(host, 'prefsSet').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ kept: true, clock: 3 });
  const failed = queue.setPrefs({ rejected: 1 });
  await started;
  expect(await queue.patchPrefsFromLatest(() => ({ clock: 3 }))).toBe(true);
  finish({ kept: true });
  expect(await failed).toBe(false);
  expect(publish).toHaveBeenLastCalledWith({ kept: true, clock: 3 }, true);
  expect(report).toHaveBeenCalledOnce();
  expect(set).toHaveBeenCalledTimes(2);
});

it('settles failed hydration, never retries writes and keeps the queue usable after failure', async () => {
  const publish = vi.fn(), report = vi.fn();
  const queue = createPrefsQueue(publish, report);
  vi.spyOn(host, 'prefsGet').mockRejectedValueOnce(Error('unavailable'));
  const set = vi.spyOn(host, 'prefsSet').mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce({ restored: true }).mockRejectedValueOnce(Error('cache'));
  expect(await queue.setPrefs({ first: true })).toBe(false);
  expect(publish).toHaveBeenLastCalledWith({}, false);
  expect(await queue.patchPrefsFromLatest(() => ({ skip: true }))).toBe(false);
  expect(await queue.setPrefs({ restored: true })).toBe(true);
  expect(await queue.patchPrefsFromLatest(() => ({ failed: 1 }))).toBe(false);
  expect(await queue.patchPrefsFromLatest(() => { throw Error('invalid'); })).toBe(false);
  expect(await queue.patchPrefsFromLatest(() => ({}))).toBe(true);
  expect(publish).toHaveBeenLastCalledWith({ restored: true }, true);
  expect(report).toHaveBeenCalledOnce();
  expect(set).toHaveBeenCalledTimes(3);
});

it('does not accept a missing prefs response as proof of hydration or a successful cache write', async () => {
  const publish = vi.fn();
  const queue = createPrefsQueue(publish, vi.fn());
  vi.spyOn(host, 'prefsGet').mockResolvedValue(null as never);
  vi.spyOn(host, 'prefsSet').mockResolvedValue(null as never);
  expect(await queue.setPrefs({ theme: 'dark' })).toBe(false);
  expect(publish).toHaveBeenLastCalledWith({}, false);
  queue.hydrate({ kept: 1 });
  expect(await queue.patchPrefsFromLatest(() => ({ summary: 2 }))).toBe(false);
  expect(publish).toHaveBeenLastCalledWith({ kept: 1 }, true);
});
