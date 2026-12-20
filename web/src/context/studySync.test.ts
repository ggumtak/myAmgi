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

// Recorded against acac143 before changing AppProvider. Each row includes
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
}

const study = ['#/study/1', '#/study/9007199254740993?jlpt=1&loop=1', '#/study/2?jlpt=review',
  '#/study/1/', '#/study/2/?jlpt=review',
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

it('observes transfer promises without a history guard and excludes ordinary sync and imports', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true}')));
  const observe = vi.fn();
  const stop = api.watchCollectionTransfer(observe);
  try {
    const { host } = api;
    const operations = [
      host.transferPreview({ path: 'test' }), host.transferExport(),
      host.transferApply({ id: 'test', replace: true }), host.backupRestore('test'),
      host.importFile({ path: 'test', replace: true }), host.syncRun('download'),
    ];
    await Promise.all([...operations, host.syncRun('normal'), host.importFile({ path: 'test' })]);
    expect(observe).toHaveBeenCalledTimes(operations.length);
    operations.forEach((operation, i) => {
      expect(observe.mock.calls[i][0]).toBe(operation);
      expect(observe.mock.calls[i][1]).toBe(i >= 2);
    });
  } finally {
    stop();
  }
});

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
});

it('requires pending work, visibility, a safe screen and eligibility together', () => {
  for (let mask = 0; mask < 16; mask++) {
    expect(shouldFlush(!!(mask & 1), !!(mask & 2), !!(mask & 4), !!(mask & 8))).toBe(mask === 15);
  }
});
