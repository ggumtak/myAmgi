import { createElement, type EffectCallback } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import * as api from '../host';
import { ToastProvider } from '../ui';
import { AppProvider, useApp, type AppContextValue } from './AppContext';
import { decideHidden, shouldFlush } from './studySync';

// Run the provider's actual effects on synthetic event targets after the server
// render. Like a visibility event before a repaint, callbacks share live refs.
const effects: EffectCallback[] = [];
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (effect: EffectCallback) => effects.push(effect),
}));

const key = 'sync.deferWhileStudying';
const start = 1_000_000;
const settle = () => vi.advanceTimersByTimeAsync(0);
let unmount = () => {};
afterEach(() => {
  unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function mount(pref?: unknown, failStartup = false) {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  const page = Object.assign(new EventTarget(), {
    hidden: false, visibilityState: 'visible',
    documentElement: { dataset: {}, classList: { toggle: vi.fn() } }, querySelector: () => null,
  });
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    location: { hash: '#/study/1' }, history: {}, setTimeout, clearTimeout,
  }));
  let app!: AppContextValue;
  function Capture() { app = useApp(); return null; }
  let events!: api.HostEventHandlers;
  const unsubscribe = vi.fn();
  vi.spyOn(api, 'subscribeHostEvents').mockImplementation(handlers => {
    events = handlers;
    return unsubscribe;
  });
  const prefs: api.HostPrefs = { 'sync.auto': true };
  if (pref !== undefined) prefs[key] = pref;
  vi.spyOn(api.host, 'info').mockResolvedValue({} as api.HostInfo);
  vi.spyOn(api.host, 'prefsGet').mockResolvedValue(prefs);
  const save = vi.spyOn(api.host, 'prefsSet').mockImplementation(async patch => Object.assign(prefs, patch));
  const status: api.SyncStatus = {
    loggedIn: true, user: 'a', endpoint: null, running: false, phase: 'idle',
    needsFullSync: false, lastSync: null, lastError: null,
  };
  const trace: string[] = [];
  const read = vi.spyOn(api.host, 'syncStatus').mockImplementation(async () => {
    trace.push((Date.now() - start) + ' status');
    if (failStartup && trace.length === 1) throw new TypeError('offline');
    return { ...status };
  });
  const run = vi.spyOn(api.host, 'syncRun').mockImplementation(async mode => {
    trace.push((Date.now() - start) + ' ' + mode);
    status.lastSync = Date.now();
    return { ok: true, needsFullSync: false, lastSync: status.lastSync };
  });
  renderToStaticMarkup(createElement(ToastProvider, { children:
    createElement(AppProvider, { children: createElement(Capture) }) }));
  const cleanup = effects.splice(0).map(effect => effect());
  unmount = () => { for (const stop of cleanup.splice(0)) stop?.(); };
  await settle();
  expect(trace).toEqual(['0 status']);
  function route(hash: string) {
    window.location.hash = hash;
    window.dispatchEvent(new Event('hashchange'));
  }
  function hide(hidden: boolean) {
    page.hidden = hidden;
    page.visibilityState = hidden ? 'hidden' : 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
  }
  function update(patch: Partial<api.SyncStatus>) {
    Object.assign(status, patch);
    events.syncState?.({ ...status });
  }
  return { app, events, update, hide, route, run, read, save, trace, unsubscribe };
}

it('releases the sync guard after a status timeout and retries only the read', async () => {
  const { app, read, run } = await mount();
  read.mockImplementationOnce(() => new Promise(() => {}));
  app.startBackgroundSync();
  await settle();
  await vi.advanceTimersByTimeAsync(30000);
  expect(read.mock.calls[1][0]?.aborted).toBe(true);
  expect((await app.refreshSyncStatus()).loggedIn).toBe(true);
  expect(run).toHaveBeenCalledOnce();
  app.startBackgroundSync();
  await settle();
  expect(run).toHaveBeenCalledTimes(2);
});

it('requires a successful startup retry even if a host event reports a login', async () => {
  const { read, run, route, hide, update } = await mount(undefined, true);
  update({ loggedIn: true });
  hide(true);
  expect(run).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(run).not.toHaveBeenCalled();
  route('#/decks');
  hide(false);
  await settle();
  expect(run).toHaveBeenCalledExactlyOnceWith('normal');
});

it('blocks due hides and failed returns after a media status timeout until a fresh read', async () => {
  const { events, read, run, route, hide, update } = await mount();
  route('#/decks');
  read.mockReturnValueOnce(new Promise(() => {}));
  events.progress?.({ op: 'media-sync', phase: 'done' });
  await vi.advanceTimersByTimeAsync(30_000);
  expect(read.mock.calls[1][0]?.aborted).toBe(true);
  hide(true);
  expect(run).not.toHaveBeenCalled();
  read.mockRejectedValueOnce(new TypeError('offline'));
  hide(false);
  await settle();
  update({ mediaRunning: false });
  await vi.advanceTimersByTimeAsync(600_000);
  hide(true);
  hide(false);
  expect(run).not.toHaveBeenCalled();
  await settle();
  expect(run).toHaveBeenCalledExactlyOnceWith('normal');
});

it('keeps a scheduled retry pending while status is unverified', async () => {
  const { app, read, run, route } = await mount();
  route('#/decks');
  run.mockRejectedValueOnce(new TypeError('offline'));
  window.dispatchEvent(new Event('focus'));
  await settle();
  expect(run).toHaveBeenCalledOnce();
  read.mockRejectedValueOnce(new TypeError('offline'));
  await expect(app.refreshSyncStatus()).rejects.toThrow('offline');
  await vi.advanceTimersByTimeAsync(3000);
  route('#/deck/1');
  expect(run).toHaveBeenCalledOnce();
  await app.refreshSyncStatus();
  expect(run).toHaveBeenCalledOnce();
  route('#/decks');
  expect(run).toHaveBeenCalledTimes(2);
});

it('cancels a superseded status refresh and a pending read on unmount', async () => {
  const { app, read, run } = await mount();
  read.mockImplementation(() => new Promise(() => {}));
  const sheet = new AbortController();
  const retry = app.refreshSyncStatus(sheet.signal);
  sheet.abort();
  await expect(retry).rejects.toMatchObject({ name: 'AbortError' });
  const first = app.refreshSyncStatus();
  const next = app.refreshSyncStatus();
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  unmount();
  await expect(next).rejects.toMatchObject({ name: 'AbortError' });
  expect(run).not.toHaveBeenCalled();
});

// Replayed against the 2.0.100 provider and host (8846e7107). Each row includes
// startup, a due hide, a same-minute return and a later hide/resume.
for (const pref of [undefined, false, 'true', 1, {}, null]) {
  it('off preserves current hide behavior', async () => {
    const { hide, route, trace, save, read, update } = await mount(pref);
    for (const hash of ['#/study/1?jlpt=review', '#/decks']) {
      route(hash);
      hide(true);
      expect(trace.at(-1)).toBe(hash === '#/decks' ? '60000 status' : '0 normal');
      await settle();
      vi.advanceTimersByTime(1000);
      hide(false);
      window.dispatchEvent(new Event('focus'));
      await settle();
      vi.advanceTimersByTime(59000);
      hide(true);
      await settle();
      hide(false);
      await settle();
    }
    vi.advanceTimersByTime(541000);
    hide(true);
    expect(trace.at(-1)).toBe('661000 normal');
    await settle();
    vi.advanceTimersByTime(1000);
    hide(false);
    await settle();
    expect(trace).toEqual(['0 status', '0 normal', '0 status', '1000 status', '60000 status',
      '61000 status', '61000 normal', '61000 status', '120000 status',
      '661000 normal', '661000 status', '662000 status']);
    // Resume is due. Neither a newer event nor a failed read
    // should turn the route change into a new sync trigger with deferral off.
    for (const outcome of ['event', 'failure']) {
      vi.advanceTimersByTime(60000);
      route('#/study/1/?jlpt=review');
      if (outcome === 'failure') read.mockRejectedValueOnce(new TypeError('offline'));
      window.dispatchEvent(new Event('focus'));
      route('#/decks');
      if (outcome === 'event') update({});
      await settle();
    }
    expect(trace.slice(12)).toEqual(['722000 status']);
    expect(read).toHaveBeenCalledTimes(11);
    expect(save).not.toHaveBeenCalled();
  });

  it('off preserves current hide behavior in one-button Today at the activity threshold', async () => {
    const { hide, route, trace, update, save } = await mount(pref);
    update({ lastSync: start });
    route('#/study/1?jlpt=1&today=1');
    vi.advanceTimersByTime(59999);
    hide(true);
    expect(trace).toEqual(['0 status']);
    hide(false);
    await settle();

    vi.advanceTimersByTime(1);
    hide(true);
    // The host must receive the run synchronously, even if the page never returns.
    expect(trace).toEqual(['0 status', '59999 status', '60000 normal']);
    await settle();
    vi.advanceTimersByTime(1000);
    hide(false);
    window.dispatchEvent(new Event('focus'));
    await settle();
    route('#/jlpt?start=1');
    hide(true);
    vi.advanceTimersByTime(59000);
    hide(false);
    await settle();
    expect(trace).toEqual(['0 status', '59999 status', '60000 normal', '60000 status',
      '61000 status', '120000 status', '120000 normal', '120000 status']);
    expect(save).not.toHaveBeenCalled();
  });

  it('off preserves current hide behavior during cancellation, debounce and retry', async () => {
    const { app, hide, route, trace, run, read, save } = await mount(pref);
    let finish!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
    const cancel = api.host.transferCancel('test');
    route('#study/1?jlpt=review');
    hide(true);
    await settle();
    hide(false);
    await settle();
    vi.advanceTimersByTime(300);
    hide(true);
    route('#/decks');
    vi.advanceTimersByTime(300);
    hide(false);
    finish(new Response('{}'));
    await cancel;
    await settle();
    expect(trace).toEqual(['0 status', '0 normal', '0 status', '0 status']);
    vi.advanceTimersByTime(600000);
    route('#note/42');
    run.mockRejectedValueOnce(new TypeError('offline'));
    hide(true);
    await settle();
    hide(false);
    await settle();
    vi.advanceTimersByTime(2999);
    expect(run).toHaveBeenCalledTimes(2);
    window.location.hash = '#/decks';
    read.mockReturnValueOnce(new Promise(() => {}));
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(1);
    expect(trace.slice(4)).toEqual(['600600 status', '600600 status', '603600 normal', '603600 status']);
    vi.advanceTimersByTime(600000);
    run.mockRejectedValueOnce(new TypeError('offline'));
    app.startBackgroundSync('normal', { silentStartToast: true });
    await settle();
    expect(run).toHaveBeenCalledTimes(4);
    expect(trace.slice(8)).toEqual(['1203600 status']);
    expect(save).not.toHaveBeenCalled();
  });
}

const study = ['#/study/1', '#/study/9007199254740993?jlpt=1&loop=1', '#/study/2?jlpt=review',
  '#/study/1/', '#/study/2/?jlpt=review', '#study/1?jlpt=review', '#jlpt/questions?set=daily',
  '#/jlpt/questions', '#/jlpt/questions?set=daily', '#/jlpt/questions?set=retry'];

it('coalesces and flushes once on a safe screen', async () => {
  const { app, hide, route, run, read, unsubscribe } = await mount(true);
  for (const hash of study) {
    route(hash);
    hide(true);
    route('#/decks'); // still hidden
    route(hash);
    hide(false);
    await settle();
    vi.advanceTimersByTime(1000);
  }
  app.bumpCollection(); // local edits are not collection replacements
  route('#/note/2');
  hide(true);
  hide(false);
  await settle();
  expect(run).not.toHaveBeenCalled();
  route('#/jlpt?tab=progress');
  route('#/decks');
  expect(run).toHaveBeenCalledExactlyOnceWith('normal');
  await settle();
  vi.advanceTimersByTime(60000);
  route('#/deck/8');
  expect(run).toHaveBeenCalledOnce();
  const reads = read.mock.calls.length;
  route('#/study/1');
  hide(true);
  hide(false);
  unmount();
  await settle();
  route('#/decks');
  window.dispatchEvent(new Event('focus'));
  hide(true);
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledTimes(reads + 1);
  expect(run).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('submits a due deck-list hide synchronously even during a focus status read', async () => {
  const { hide, route, run, trace } = await mount(true);
  route('#/decks');
  window.dispatchEvent(new Event('focus'));
  hide(true); // The status promise has not resumed yet. The app may never return.
  expect(trace).toEqual(['0 status', '0 status', '0 normal']);
  await settle();
  expect(run).toHaveBeenCalledExactlyOnceWith('normal');
});

it('shares the resume read with a route change and never starts a second in-flight run', async () => {
  const { hide, route, run } = await mount(true);
  hide(true);
  hide(false);
  route('#/deck/1');
  expect(run).not.toHaveBeenCalled();
  await settle();
  expect(run).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(60000);
  route('#/study/1');
  run.mockReturnValueOnce(new Promise(() => {}));
  hide(true);
  hide(false);
  await settle();
  route('#/decks');
  vi.advanceTimersByTime(600000);
  route('#/study/1');
  hide(true);
  hide(false);
  route('#/decks');
  await settle();
  expect(run).toHaveBeenCalledTimes(2);
});

it.each(['event', 'failure'])('requires verified status to flush after leaving study during a resume read (%s)', async outcome => {
  const { hide, route, run, read, update } = await mount(true);
  if (outcome === 'failure') read.mockRejectedValueOnce(new TypeError('offline'));
  hide(true);
  hide(false);
  route('#/decks');
  if (outcome === 'event') update({ mediaRunning: true });
  expect(run).not.toHaveBeenCalled();
  await settle();
  if (outcome === 'failure') {
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    window.dispatchEvent(new Event('focus'));
    await settle();
  }
  expect(run).toHaveBeenCalledExactlyOnceWith('normal');
  vi.advanceTimersByTime(60000);
  route('#/jlpt');
  expect(run).toHaveBeenCalledOnce();
});

it('does not use a cancelled read to flush after unmount on a safe screen', async () => {
  const { hide, route, run } = await mount(true);
  hide(true);
  hide(false);
  route('#/decks');
  unmount();
  await settle();
  expect(run).not.toHaveBeenCalled();
});

it('does not flush an old login while a late resume is being superseded', async () => {
  const { hide, route, run, read, update } = await mount(true);
  let finish!: () => void;
  read.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ loggedIn: true, user: 'a' } as api.SyncStatus);
  }));
  hide(true);
  hide(false);
  route('#/decks');
  update({ loggedIn: false });
  finish();
  await settle();
  update({ loggedIn: true, user: 'b' });
  route('#/deck/2');
  expect(run).not.toHaveBeenCalled();
});

it('checks suppression, login, auto, running, full sync and both intervals before deferring', async () => {
  const { app, hide, route, run, update } = await mount(true);
  app.suppressNextHiddenSync();
  hide(true);
  for (const patch of [{ loggedIn: false }, { running: true }, { needsFullSync: true }]) {
    update({ loggedIn: true, running: false, ...patch });
    hide(true);
  }
  update({ needsFullSync: false });
  await app.setPref('sync.auto', false);
  hide(true);
  await app.setPref('sync.auto', true);
  hide(false);
  await settle();
  route('#/decks');
  expect(run).not.toHaveBeenCalled();
  update({ lastSync: start });
  vi.advanceTimersByTime(599999);
  route('#/jlpt/questions?set=daily');
  hide(true);
  hide(false);
  await settle();
  route('#/decks');
  expect(run).not.toHaveBeenCalled();
  route('#/study/1');
  update({ lastSync: Date.now() - 59999 });
  app.markLocalActivity();
  hide(true);
  hide(false);
  await settle();
  vi.advanceTimersByTime(1);
  route('#/decks');
  expect(run).not.toHaveBeenCalled();
  route('#/study/1');
  hide(true);
  hide(false);
  await settle();
  route('#/decks');
  expect(run).toHaveBeenCalledOnce();
});

it.each(['logout', 'account', 'full', 'import', 'restore', 'success', 'manual', 'pref', 'auto'])(
  'discards stale pending work after %s', async reason => {
    const { app, events, hide, route, run, update } = await mount(true);
    hide(true);
    hide(false);
    await settle();
    expect(run).not.toHaveBeenCalled();
    switch (reason) {
      case 'logout': update({ loggedIn: false }); update({ loggedIn: true }); break;
      case 'account': update({ user: 'b' }); break;
      case 'full': update({ needsFullSync: true }); update({ needsFullSync: false }); break;
      case 'restore':
      case 'import': events.progress?.({ op: reason, phase: 'done' }); break;
      case 'success': update({ lastSync: start }); break;
      case 'manual':
        run.mockResolvedValueOnce({ ok: true, needsFullSync: false });
        app.startBackgroundSync('normal', { silentStartToast: true });
        await settle();
        expect(run).toHaveBeenCalledOnce();
        run.mockClear();
        break;
      default: {
        const pref = reason === 'pref' ? key : 'sync.auto';
        await app.setPref(pref, false);
        await app.setPref(pref, true);
      }
    }
    vi.advanceTimersByTime(600000);
    route('#/decks');
    expect(run).not.toHaveBeenCalled();
  }
);

it('observes transfer promises without a history guard and excludes ordinary sync and imports', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true}')));
  const observe = vi.fn();
  const stop = api.watchCollectionTransfer(observe);
  try {
    const { host } = api;
    const operations = [
      host.transferPreview({ path: 'test' }), host.transferExport(), host.transferCancel('test'),
      host.transferApply({ id: 'test', replace: true }), host.backupRestore('test'),
      host.importFile({ path: 'test', replace: true }), host.syncRun('download'),
    ];
    await Promise.all([...operations, host.syncRun('normal'), host.importFile({ path: 'test' })]);
    expect(observe).toHaveBeenCalledTimes(operations.length);
    operations.forEach((operation, i) => {
      expect(observe.mock.calls[i][0]).toBe(operation);
      expect(observe.mock.calls[i][1]).toBe(i >= 3);
    });
  } finally {
    stop();
  }
});

it.each([undefined, false, true])('preserves guarded promises and unguarded cancel with pref %j', async pref => {
  await mount(pref);
  let returned: Promise<unknown> | undefined;
  const stop = api.watchHistory((_kind, run) => returned = run());
  const error = new Error('synthetic failure');
  vi.stubGlobal('fetch', vi.fn(async () => { throw error; }));
  try {
    const { host } = api;
    await expect(host.transferCancel('test')).rejects.toBe(error);
    expect(returned).toBeUndefined();
    for (const make of [
      () => host.transferExport(), () => host.transferPreview({ path: 'test' }),
      () => host.transferApply({ id: 'test', replace: true }), () => host.backupRestore('test'),
      () => host.importFile({ path: 'test', replace: true }),
    ]) {
      const operation = make();
      expect(operation).toBe(returned);
      await expect(operation).rejects.toBe(error);
    }
  } finally {
    stop();
  }
});

it.each(['cancel', 'export', 'preview', 'rejected restore'])(
  'flushes on the safe screen only after transfer settlement (%s)', async kind => {
    const { hide, route, run } = await mount(true);
    hide(true);
    hide(false);
    await settle();
    route('#/settings/data');
    let finish!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
    const { host } = api;
    const transfer = kind === 'cancel' ? host.transferCancel('test')
      : kind === 'export' ? host.transferExport()
      : kind === 'preview' ? host.transferPreview({ path: 'test' }) : host.backupRestore('test');
    await settle();
    route('#/decks');
    expect(run).not.toHaveBeenCalled();
    finish(new Response('{}', { status: kind === 'rejected restore' ? 409 : 200 }));
    if (kind === 'rejected restore') await expect(transfer).rejects.toMatchObject({ status: 409 });
    else await transfer;
    await settle();
    expect(run).toHaveBeenCalledExactlyOnceWith('normal');
    await vi.advanceTimersByTimeAsync(600000);
    route('#/deck/2');
    expect(run).toHaveBeenCalledOnce();
  }
);

it.each(['read last', 'cancel last', 'unmount'])('waits for both cleanup and status (%s)', async order => {
  const { hide, route, run, read } = await mount(true);
  let finish!: (response: Response) => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
  let failRead!: () => void;
  read.mockImplementationOnce(() => new Promise((_, reject) => {
    failRead = () => reject(new TypeError('offline'));
  }));
  hide(true);
  hide(false);
  const cancel = api.host.transferCancel('test');
  route('#/decks');
  if (order !== 'read last') failRead();
  await settle();
  expect(run).not.toHaveBeenCalled();
  if (order === 'unmount') unmount();
  finish(new Response('{}'));
  await cancel;
  if (order === 'read last') {
    expect(run).not.toHaveBeenCalled();
    failRead();
  }
  await settle();
  expect(run).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  window.dispatchEvent(new Event('focus'));
  await settle();
  expect(run).toHaveBeenCalledTimes(order === 'unmount' ? 0 : 1);
});

it.each(['#/study/1', '#/decks'])('keeps a hide during cleanup on %s until a visible safe return', async hash => {
  const { hide, route, run } = await mount(true);
  route(hash);
  let finish!: (response: Response) => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
  const cancel = api.host.transferCancel('test');
  hide(true);
  finish(new Response('{}'));
  await cancel;
  expect(run).not.toHaveBeenCalled();
  hide(false);
  await settle();
  route('#/decks');
  expect(run).toHaveBeenCalledExactlyOnceWith('normal');
});

it.each(['manual failure', 'host idle'])('rechecks the pending hide after %s without navigation', async kind => {
  const { app, hide, route, run, update } = await mount(true);
  hide(true);
  hide(false);
  await settle();
  if (kind === 'manual failure') {
    run.mockRejectedValueOnce(new TypeError('offline'));
    app.startBackgroundSync('normal', { silentStartToast: true });
    expect(run).toHaveBeenCalledOnce();
    run.mockClear();
  } else update({ running: true });
  route('#/decks');
  expect(run).not.toHaveBeenCalled();
  if (kind === 'host idle') update({ running: false });
  await settle();
  expect(run).toHaveBeenCalledExactlyOnceWith('normal');
  await vi.advanceTimersByTimeAsync(600000);
  route('#/deck/2');
  expect(run).toHaveBeenCalledOnce();
});

it.each(['logout', 'failure', 'event', 'success', 'debounce'])(
  'waits for the foreground read before retrying a deferred hide (%s)', async outcome => {
    const { hide, route, run, read, update } = await mount(true);
    run.mockRejectedValueOnce(new TypeError('offline'));
    hide(true);
    hide(false);
    await settle();
    route('#/decks');
    await settle();
    expect(run).toHaveBeenCalledOnce();
    route('#/study/1');
    if (outcome === 'logout') await vi.advanceTimersByTimeAsync(5000);
    else vi.advanceTimersByTime(outcome === 'debounce' ? 600 : 2000);
    hide(true);
    let finish!: () => void;
    read.mockImplementationOnce(() => new Promise((resolve, reject) => {
      finish = () => outcome === 'failure' ? reject(new TypeError('offline'))
        : resolve({ loggedIn: outcome !== 'logout', running: false, user: 'a', endpoint: null } as api.SyncStatus);
    }));
    if (outcome === 'debounce') route('#/decks');
    hide(false);
    route('#/decks');
    if (outcome === 'event') update({ mediaRunning: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledOnce();
    finish();
    await settle();
    if (outcome === 'failure') {
      expect(run).toHaveBeenCalledOnce();
      window.dispatchEvent(new Event('focus'));
      await settle();
    }
    expect(run).toHaveBeenCalledTimes(outcome === 'logout' ? 1 : 2);
  }
);

it('flushes on a debounced return after hidden navigation and shares the status read', async () => {
  const { hide, route, run, read } = await mount(true);
  hide(true);
  hide(false);
  await settle();
  vi.advanceTimersByTime(300);
  hide(true);
  route('#/decks');
  vi.advanceTimersByTime(300);
  hide(false);
  window.dispatchEvent(new Event('focus'));
  expect(run).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(3);
  await settle();
  expect(run).toHaveBeenCalledExactlyOnceWith('normal');
  await vi.advanceTimersByTimeAsync(600000);
  route('#/deck/2');
  expect(run).toHaveBeenCalledOnce();
});

it.each(['#study/1?jlpt=review', '#jlpt/questions?set=daily', '#note/42'])(
  'protects router hashes without a leading slash (%s)', async hash => {
    const { hide, route, run } = await mount(true);
    route(hash);
    hide(true);
    expect(run).not.toHaveBeenCalled();
    hide(false);
    await settle();
    route('#/decks');
    expect(run).toHaveBeenCalledTimes(hash === '#note/42' ? 0 : 1);
  }
);

it('blocks deferred work during an offline transfer and drops it on replacement', async () => {
  const { hide, route, run } = await mount(true);
  hide(true);
  hide(false);
  await settle();
  let finish!: (response: Response) => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
  const transfer = api.host.transferApply({ id: 'synthetic', replace: true });
  route('#/decks');
  await settle();
  expect(run).not.toHaveBeenCalled();
  finish(new Response('{"ok":true}'));
  await transfer;
  route('#/deck/1');
  expect(run).not.toHaveBeenCalled();
});

it.each(['expired on settings', 'expired during transfer', 'still scheduled', 'back in study', 'cancel failed'])(
  'rechecks a blocked retry only after the last transfer without changing backoff (%s)', async timing => {
    const { hide, route, run } = await mount(true);
    run.mockRejectedValueOnce(new TypeError('offline')).mockRejectedValueOnce(new TypeError('offline'));
    hide(true);
    hide(false);
    await settle();
    route('#/decks');
    await settle();
    route('#/settings/data');
    if (timing !== 'still scheduled' && timing !== 'expired during transfer') await vi.advanceTimersByTimeAsync(3000);

    const finish: ((response: Response) => void)[] = [];
    vi.stubGlobal('fetch', () => new Promise<Response>(resolve => finish.push(resolve)));
    const preview = timing === 'expired during transfer' ? api.host.transferPreview({ path: 'test' }) : null;
    await settle();
    const cancel = api.host.transferCancel('test');
    route('#/decks');
    if (preview) {
      await vi.advanceTimersByTimeAsync(3000);
      finish.shift()!(new Response('{}'));
      await preview;
    }
    expect(run).toHaveBeenCalledOnce();
    if (timing === 'back in study') route('#/study/1');
    const failed = timing === 'cancel failed';
    finish.shift()!(new Response('{}', { status: failed ? 409 : 200 }));
    if (failed) await expect(cancel).rejects.toMatchObject({ status: 409 });
    else await cancel;
    await settle();
    if (timing === 'back in study') {
      expect(run).toHaveBeenCalledOnce();
      route('#/decks');
    }
    if (timing === 'still scheduled') {
      await vi.advanceTimersByTimeAsync(2999);
      expect(run).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(7999);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(3);
  }
);

for (const [kind, status] of [
  ['import', 200], ['import', 409], ['restore', 200], ['restore', 409],
  ['preview', 200], ['export', 200], ['cancel', 200],
] as const) {
  it.each(['timer pending', 'timer expired', 'cancel last'])(
    `keeps retries only for the same collection after ${kind} HTTP ${status} (%s)`, async timing => {
      const { events, hide, route, run } = await mount(true);
      run.mockRestore(); // Exercise syncRun and postHost down to the HTTP boundary.
      const attempts: number[] = [];
      const finish: ((response: Response) => void)[] = [];
      vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
        if (url.endsWith('/sync.run')) {
          expect(init.body).toBe('{"mode":"normal"}');
          attempts.push(Date.now() - start);
          return Promise.resolve(new Response('{}', { status: 503 }));
        }
        return new Promise<Response>(resolve => finish.push(resolve));
      });
      hide(true);
      hide(false);
      await settle();
      route('#/decks');
      await vi.advanceTimersByTimeAsync(72000);
      const before = [0, 3000, 11000, 31000];
      expect(attempts).toEqual(before);

      const { host } = api;
      const operation = {
        import: () => host.importFile({ path: 'test.colpkg', replace: true }),
        restore: () => host.backupRestore('test.colpkg'),
        preview: () => host.transferPreview({ path: 'test' }),
        export: () => host.transferExport(),
        cancel: () => host.transferCancel('test'),
      }[kind]();
      await settle(); // Let the history guard submit the first request before cancel.
      const cancel = timing === 'cancel last' ? host.transferCancel('other') : null;
      // The fourth retry is due at 76 s. Settle at 74 s or 78 s without navigating.
      const pending = timing === 'timer pending';
      await vi.advanceTimersByTimeAsync(pending ? 2000 : 6000);
      expect(attempts).toEqual(before);
      const replaced = status === 200 && (kind === 'import' || kind === 'restore');
      if (replaced && !cancel) events.progress?.({ op: kind, phase: 'done' });
      const body = status === 409 ? '{}' : kind === 'import' ? '{"imported":true}' : '{"ok":true}';
      finish.shift()!(new Response(body, { status }));
      if (status === 409) await expect(operation).rejects.toMatchObject({ status });
      else await operation;
      if (cancel) {
        await vi.advanceTimersByTimeAsync(1000);
        expect(attempts).toEqual(before);
        finish.shift()!(new Response('{}'));
        await cancel;
      }
      if (replaced) expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(600000);
      const next = pending ? 76000 : cancel ? 79000 : 78000;
      expect(attempts).toEqual(replaced ? before : [...before, next, next + 90000]);
      expect(vi.getTimerCount()).toBe(0);
      if (replaced) {
        route('#/deck/1'); // A pending retry can survive without a timer.
        await settle();
        expect(attempts).toEqual(before);
      }
    }
  );
}

it('does not restart an exhausted retry schedule on an unrelated transfer', async () => {
  const { hide, route, run } = await mount(true);
  run.mockRejectedValue(new TypeError('offline'));
  hide(true);
  hide(false);
  await settle();
  route('#/decks');
  await vi.advanceTimersByTimeAsync(600000);
  expect(run).toHaveBeenCalledTimes(6);
  vi.stubGlobal('fetch', async () => new Response('{}'));
  await api.host.transferCancel('test');
  await settle();
  expect(run).toHaveBeenCalledTimes(6);
});

it('leaves network failures to the existing retry schedule', async () => {
  const { hide, route, run } = await mount(true);
  run.mockRejectedValueOnce(new TypeError('offline'));
  hide(true);
  hide(false);
  await settle();
  route('#/decks');
  await vi.advanceTimersByTimeAsync(2999);
  expect(run).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect(run).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(600000);
  route('#/deck/1');
  expect(run).toHaveBeenCalledTimes(2);
});

it('defers only eligible study and question routes with explicit opt-in', () => {
  for (const hash of study) {
    expect(decideHidden(false, hash, true)).toBe('ignore');
    expect(decideHidden(true, hash, true)).toBe('defer');
    expect(decideHidden(true, hash, false)).toBe('run');
  }
  for (const hash of ['', '#/decks', '#/jlpt', '#/study/', '#/study/1/edit', '#/jlpt/questions2']) {
    expect(decideHidden(true, hash, true)).toBe('run');
    expect(decideHidden(false, hash, false)).toBe('ignore');
  }
  for (const hash of ['#note/42', '#/note/42', '#deck-options/1', '#notetype/2', '#change-notetype', '#image-occlusion']) {
    expect(decideHidden(true, hash, true)).toBe('ignore');
    expect(decideHidden(true, hash, false)).toBe('run');
  }
});

it('requires pending work, visibility, a safe screen and eligibility together', () => {
  for (let mask = 0; mask < 16; mask++) {
    expect(shouldFlush(!!(mask & 1), !!(mask & 2), !!(mask & 4), !!(mask & 8))).toBe(mask === 15);
  }
});
