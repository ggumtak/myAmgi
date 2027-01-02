import { createElement, type EffectCallback } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as api from '../host';
import * as session from '../transferSession';
import * as ui from '../ui';
import { AppProvider, useApp, type AppContextValue } from './AppContext';
import { decideHidden, shouldFlush } from './studySync';
import { waitingSave } from './waitingSaves';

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

async function mount(pref?: unknown) {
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
    return { ...status };
  });
  const run = vi.spyOn(api.host, 'syncRun').mockImplementation(async mode => {
    trace.push((Date.now() - start) + ' ' + mode);
    status.lastSync = Date.now();
    return { ok: true, needsFullSync: false, lastSync: status.lastSync };
  });
  renderToStaticMarkup(createElement(ui.ToastProvider, { children:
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

it.each(['event', 'failure'])('flushes once after leaving study during a resume read overtaken by %s', async outcome => {
  const { hide, route, run, read, update } = await mount(true);
  if (outcome === 'failure') read.mockRejectedValueOnce(new TypeError('offline'));
  hide(true);
  hide(false);
  route('#/decks');
  if (outcome === 'event') update({ mediaRunning: true });
  expect(run).not.toHaveBeenCalled();
  await settle();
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

it('observes transfer promises and excludes ordinary sync and imports', async () => {
  // A new document would take over after apply. Test retirement separately.
  const retire = vi.spyOn(session, 'retireSession').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true}')));
  const observe = vi.fn();
  const stop = api.watchCollectionTransfer(observe);
  try {
    const { host } = api;
    const operations = [
      host.transferPreview({ path: 'test' }), host.transferExport(), host.transferCancel('test'),
      host.backupRestore('test'),
      host.importFile({ path: 'test', replace: true }), host.syncRun('download'),
      host.transferApply({ id: 'test', replace: true }),
    ];
    await Promise.all([...operations, host.syncRun('normal'), host.importFile({ path: 'test' })]);
    expect(retire).toHaveBeenCalledExactlyOnceWith(true);
    expect(observe).toHaveBeenCalledTimes(operations.length);
    operations.forEach((operation, i) => {
      expect(observe.mock.calls[i][0]).toBe(operation);
      expect(observe.mock.calls[i][1]).toBe(i >= 3);
    });
  } finally {
    stop();
  }
});

it.each([undefined, false, true])('observes the original failures with pref %j', async pref => {
  await mount(pref);
  const observer = vi.fn();
  const stop = api.watchCollectionTransfer(observer);
  const error = new TypeError('synthetic failure');
  vi.stubGlobal('fetch', vi.fn(async () => { throw error; }));
  try {
    const { host } = api;
    for (const make of [
      () => host.transferCancel('test'), () => host.transferExport(), () => host.transferPreview({ path: 'test' }),
      () => host.backupRestore('test'), () => host.importFile({ path: 'test', replace: true }),
    ]) {
      const operation = make();
      expect(observer.mock.lastCall?.[0]).toBe(operation);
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
  vi.spyOn(session, 'retireSession').mockImplementation(() => {});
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
      await settle(); // Let the collection queue submit the first request before cancel.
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

it('drops a status answer that is older than the final sync event', async () => {
  const { events, hide, route, run, read, update, app } = await mount();
  route('#/decks');
  update({ running: true });
  let answer!: (st: api.SyncStatus) => void;
  read.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  // Host order: progress "done" while the sync still counts as running, then the final state.
  events.progress?.({ op: 'sync', phase: 'done' });
  update({ running: false, lastSync: start });
  answer({ loggedIn: true, user: 'a', endpoint: null, running: true, phase: 'collection',
    needsFullSync: false, lastSync: null, lastError: null });
  await settle();
  // A page that believes a sync is running never starts one.
  vi.advanceTimersByTime(600_000);
  app.markLocalActivity();
  hide(true);
  expect(run).toHaveBeenCalledExactlyOnceWith('normal');
});

it.each(['in order', 'reversed'])('keeps the newest of two status reads (%s)', async order => {
  const { events, hide, route, run, read } = await mount();
  route('#/decks');
  const answers: ((running: boolean) => void)[] = [];
  const pending = () => new Promise<api.SyncStatus>(resolve => answers.push(running => resolve({
    loggedIn: true, user: 'a', endpoint: null, running, phase: 'idle',
    needsFullSync: false, lastSync: null, lastError: null })));
  read.mockImplementationOnce(pending).mockImplementationOnce(pending);
  events.progress?.({ op: 'sync', phase: 'done' });
  events.progress?.({ op: 'media-sync', phase: 'done' });
  if (order === 'reversed') { answers[1](false); await settle(); answers[0](true); }
  else { answers[0](true); await settle(); answers[1](false); }
  await settle();
  hide(true);
  expect(run).toHaveBeenCalledOnce();
});

describe('work the last sync did not carry', () => {
  const busy = () => new api.HostApiError('sync.run', 500, 'synthetic');
  const later = <T,>() => {
    let done!: (value: T) => void;
    return { promise: new Promise<T>(resolve => { done = resolve; }), done: (value: T) => done(value) };
  };
  const hours = 12 * 3_600_000;

  async function justSynced(hash: string) {
    const page = await mount();
    page.route(hash);
    page.update({ lastSync: start });
    vi.advanceTimersByTime(30_000);
    return page;
  }

  it('leaves the study screen: sent once, three seconds after the hide', async () => {
    const { app, hide, run } = await justSynced('#/study/1');
    app.markLocalActivity();
    hide(true);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledExactlyOnceWith('normal');
    await vi.advanceTimersByTimeAsync(hours);
    expect(run).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['#/decks', '#/jlpt'])('leaves %s: submitted before the page can be closed', async hash => {
    const { app, hide, run } = await justSynced(hash);
    app.markLocalActivity();
    hide(true);
    expect(run).toHaveBeenCalledOnce();
  });

  it('a glance at another app keeps the study session and its undo', async () => {
    const { app, hide, run } = await justSynced('#/study/1');
    app.markLocalActivity();
    hide(true);
    await vi.advanceTimersByTimeAsync(2_000);
    hide(false);
    await vi.advanceTimersByTimeAsync(hours);
    expect(run).not.toHaveBeenCalled();
  });

  it('nothing done since the sync: nothing is sent', async () => {
    const { app, hide, run, update } = await justSynced('#/study/1');
    hide(true);
    await vi.advanceTimersByTimeAsync(hours);
    hide(false);
    await settle();
    app.markLocalActivity();
    hide(true);
    await vi.advanceTimersByTimeAsync(hours);
    expect(run).toHaveBeenCalledOnce();
    update({ lastSync: Date.now() });
    hide(false);
    await settle();
    hide(true);
    await vi.advanceTimersByTimeAsync(hours);
    expect(run).toHaveBeenCalledOnce();
  });

  it('a file picker or lookup is not a hide', async () => {
    const { app, hide, run } = await justSynced('#/study/1');
    app.suppressNextHiddenSync();
    hide(true);
    app.markLocalActivity();
    await vi.advanceTimersByTimeAsync(hours);
    expect(run).not.toHaveBeenCalled();
  });

  it('a grade saved after the page was hidden is sent', async () => {
    const { app, hide, run } = await justSynced('#/study/1');
    hide(true);
    await vi.advanceTimersByTimeAsync(500);
    app.markLocalActivity();
    await vi.advanceTimersByTimeAsync(2_500);
    expect(run).toHaveBeenCalledOnce();
  });

  it.each(['this page', 'elsewhere'])('grades given during a sync started by %s follow it, once', async starter => {
    const { app, hide, run, update } = await justSynced('#/study/1');
    const first = later<api.SyncRunResult>();
    const own = starter === 'this page';
    if (own) {
      run.mockReturnValueOnce(first.promise);
      app.startBackgroundSync('normal', { silentStartToast: true });
    }
    update({ running: true });
    app.markLocalActivity();
    hide(true);
    await vi.advanceTimersByTimeAsync(10_000);
    // The final event precedes the response and must not count the grade as sent.
    update({ running: false, lastSync: Date.now() });
    if (own) first.done({ ok: true, needsFullSync: false, lastSync: Date.now() });
    await vi.advanceTimersByTimeAsync(hours);
    expect(run).toHaveBeenCalledTimes(own ? 2 : 1);
  });

  it.each([false, true])('a sync that carried everything is not repeated (media after it: %s)', async media => {
    const { app, hide, run, update } = await justSynced('#/decks');
    app.markLocalActivity();
    update({ running: true });
    hide(true);
    if (media) update({ lastSync: Date.now(), mediaRunning: true });
    update({ running: false, lastSync: Date.now() });
    await vi.advanceTimersByTimeAsync(5_000);
    hide(false);
    hide(true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run).not.toHaveBeenCalled();
  });

  it.each([['network', () => new TypeError('offline')], ['server', busy]] as const)(
    'a hide whose sync keeps failing (%s) tries twice, then waits for the return', async (_, failure) => {
    const { app, hide, route, run } = await mount();
    run.mockImplementation(async () => { throw failure(); });
    app.markLocalActivity();
    hide(true);
    expect(run).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(hours);
    expect(run).toHaveBeenCalledTimes(2);
    hide(false); // back in the reviewer: never while a session is open
    await vi.advanceTimersByTimeAsync(600_000);
    expect(run).toHaveBeenCalledTimes(2);
    route('#/decks');
    await vi.advanceTimersByTimeAsync(hours);
    expect(run.mock.calls.length).toBeLessThanOrEqual(8);
    const spent = run.mock.calls.length;
    await vi.advanceTimersByTimeAsync(hours);
    expect(run).toHaveBeenCalledTimes(spent);
  });

  it('a busy server does not count as a sync', async () => {
    const { hide, route, run } = await mount();
    route('#/decks');
    run.mockRejectedValueOnce(busy());
    hide(true);
    await settle();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(run).toHaveBeenCalledOnce(); // nothing unsent: no attempt while hidden
    hide(false);
    await settle();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it.each([[401, 'expired'], [409, 'busy'], [409, 'aborted']])('HTTP %i %s is not retried', async (status, detail) => {
    const { hide, route, run } = await mount();
    route('#/decks');
    run.mockRejectedValueOnce(new api.HostApiError('sync.run', status, 'synthetic', detail));
    hide(true);
    hide(false);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(run).toHaveBeenCalledOnce();
  });

  it('a server error is shown when a retry fails too, or at once when nothing will retry', async () => {
    const showToast = vi.fn();
    vi.spyOn(ui, 'useToast').mockReturnValue({ showToast } as unknown as ReturnType<typeof ui.useToast>);
    const { hide, route, run } = await mount();
    run.mockImplementation(async () => { throw busy(); });
    route('#/decks');
    hide(true);
    hide(false);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(run).toHaveBeenCalledOnce();
    expect(showToast).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(showToast).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(hours);
    expect(showToast).toHaveBeenCalledOnce();

    unmount();
    showToast.mockClear();
    const off = await mount();
    off.run.mockImplementation(async () => { throw busy(); });
    await off.app.setPref('sync.auto', false);
    off.events.ankiPage?.({ method: 'updateDeckConfigs', close: true } as never);
    await settle();
    expect(showToast).toHaveBeenCalledOnce();
  });

  it('auto sync off sends nothing', async () => {
    const { app, hide, run } = await justSynced('#/decks');
    await app.setPref('sync.auto', false);
    app.markLocalActivity();
    hide(true);
    await vi.advanceTimersByTimeAsync(hours);
    expect(run).not.toHaveBeenCalled();
  });

  it('the study deferral still holds unsent grades back', async () => {
    const { app, hide, route, run, update } = await mount(true);
    update({ lastSync: start });
    vi.advanceTimersByTime(30_000);
    app.markLocalActivity();
    hide(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(run).not.toHaveBeenCalled();
    hide(false);
    await settle();
    route('#/decks');
    app.markLocalActivity();
    hide(true);
    expect(run).toHaveBeenCalledOnce();
  });
});

it.each(['manual', 'auto'])('a status read that never answers does not block later syncs (%s)', async kind => {
  const { app, hide, route, run, read, update } = await mount();
  route('#/decks');
  read.mockRestore();
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  if (kind === 'manual') app.startBackgroundSync('normal', { silentStartToast: true });
  else hide(true);
  await settle();
  expect(run).toHaveBeenCalledOnce();
  update({ running: false, lastSync: Date.now() });
  await vi.advanceTimersByTimeAsync(29_999);
  app.startBackgroundSync('normal', { silentStartToast: true });
  expect(run).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  app.startBackgroundSync('normal', { silentStartToast: true });
  expect(run).toHaveBeenCalledTimes(2);
});

describe('an automatic sync that holds the cards when study opens', () => {
  const live = { running: true, phase: 'collection' as const };
  async function stalled(begin: 'auto' | 'manual' | 'upload' = 'auto') {
    const page = await mount();
    let fail!: (error: unknown) => void;
    page.route('#/decks');
    page.run.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const abort = vi.spyOn(api.host, 'syncAbort').mockImplementation(async () => {
      page.update({ running: false, phase: 'idle' });
      fail(new api.HostApiError('sync.run', 409, 'synthetic', 'aborted'));
      return {} as api.SyncStatus;
    });
    if (begin === 'auto') { page.hide(true); page.hide(false); }
    else page.app.startBackgroundSync(begin === 'manual' ? 'normal' : 'upload', { silentStartToast: true });
    page.update(live);
    await settle();
    expect(page.run).toHaveBeenCalledOnce();
    return { ...page, abort };
  }

  it('gives way after ten seconds and is made up for on the deck list', async () => {
    const { route, run, abort } = await stalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(abort).not.toHaveBeenCalled(); // the deck list does not need the cards
    route('#/study/1');
    route('#/study/1?jlpt=review');
    await vi.advanceTimersByTimeAsync(9_999);
    expect(abort).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(abort).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(run).toHaveBeenCalledOnce();
    route('#/decks');
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(run).toHaveBeenCalledTimes(2);
    expect(abort).toHaveBeenCalledOnce();
  });

  it('gives way to a question set and goes out again after it', async () => {
    const { route, run, abort } = await stalled();
    route('#/jlpt/questions?set=daily');
    await vi.advanceTimersByTimeAsync(9_999);
    expect(abort).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(abort).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(run).toHaveBeenCalledOnce();
    route('#/jlpt');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('gives way to a save on the JLPT page and retries later, not at once', async () => {
    const { route, run, abort } = await stalled();
    route('#/jlpt');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(abort).not.toHaveBeenCalled(); // looking at the page needs no lock
    let saved!: () => void;
    void waitingSave(new Promise<void>(done => { saved = done; }));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(abort).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(abort).toHaveBeenCalledOnce();
    saved();
    await vi.advanceTimersByTimeAsync(2_999);
    expect(run).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('lets a sync go on when the save finished in time', async () => {
    const { route, abort, run } = await stalled();
    route('#/jlpt');
    let saved!: () => void;
    void waitingSave(new Promise<void>(done => { saved = done; }));
    await vi.advanceTimersByTimeAsync(9_000);
    saved();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(abort).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledOnce();
  });

  it('gives a sync that starts during a save its own ten seconds', async () => {
    const page = await mount();
    page.route('#/jlpt');
    const abort = vi.spyOn(api.host, 'syncAbort').mockResolvedValue({} as api.SyncStatus);
    let saved!: () => void;
    void waitingSave(new Promise<void>(done => { saved = done; }));
    page.run.mockReturnValueOnce(new Promise(() => {}));
    vi.advanceTimersByTime(60_000);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(page.run).toHaveBeenCalledOnce();
    page.update(live);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(abort).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(abort).toHaveBeenCalledOnce();
    saved();
  });

  it.each(['manual', 'upload'] as const)('a waiting save or question never stops a sync the owner started (%s)', async begin => {
    const { route, abort } = await stalled(begin);
    route('#/jlpt');
    let saved!: () => void;
    void waitingSave(new Promise<void>(done => { saved = done; }));
    await vi.advanceTimersByTimeAsync(300_000);
    route('#/jlpt/questions?set=daily');
    await vi.advanceTimersByTimeAsync(300_000);
    expect(abort).not.toHaveBeenCalled();
    saved();
  });

  it.each([{ phase: 'download' }, { phase: 'backup' }, { phase: 'upload' }, { mediaRunning: true }] as const)(
    'a waiting save leaves a full or media sync alone (%j)', async patch => {
    const { route, update, abort } = await stalled();
    update(patch);
    route('#/jlpt');
    let saved!: () => void;
    void waitingSave(new Promise<void>(done => { saved = done; }));
    await vi.advanceTimersByTimeAsync(600_000);
    expect(abort).not.toHaveBeenCalled();
    saved();
  });

  it('sends grades given after it when the app is left', async () => {
    const { app, hide, route, run } = await stalled();
    route('#/study/1');
    await vi.advanceTimersByTimeAsync(10_000);
    app.markLocalActivity();
    hide(true);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('is made up for when the owner is back before it has stopped', async () => {
    const { route, run, update, abort } = await stalled();
    let stop!: () => void;
    const stopped = abort.getMockImplementation()!;
    abort.mockImplementation(async () => {
      await new Promise<void>(done => { stop = done; });
      return stopped();
    });
    route('#/study/1');
    await vi.advanceTimersByTimeAsync(10_000);
    update({ running: true });
    route('#/decks');
    expect(run).toHaveBeenCalledOnce();
    stop();
    await settle();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it.each(['manual', 'upload'] as const)('never stops a sync the owner started (%s)', async begin => {
    const { route, abort } = await stalled(begin);
    route('#/study/1');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(abort).not.toHaveBeenCalled();
  });

  it.each([{ phase: 'download' }, { phase: 'backup' }, { phase: 'upload' }, { mediaRunning: true }] as const)(
    'leaves a full or media sync alone (%j)', async patch => {
    const { route, update, abort } = await stalled();
    update(patch);
    route('#/study/1');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(abort).not.toHaveBeenCalled();
  });

  it.each(['left study', 'hidden', 'finished'])('does nothing once %s', async change => {
    const { hide, route, update, abort } = await stalled();
    route('#/study/1');
    await vi.advanceTimersByTimeAsync(9_000);
    if (change === 'left study') route('#/decks');
    else if (change === 'hidden') hide(true);
    else update({ running: false, phase: 'idle' });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(abort).not.toHaveBeenCalled();
  });
});
