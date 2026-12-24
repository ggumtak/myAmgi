import { afterEach, describe, expect, it, vi } from 'vitest';
import { inTurn } from './collectionTurn';
import { onlyInMemory } from './pendingOperations';
import { markTransferPicker } from './transferSession';
import { AWAY_LONG_MS, AWAY_SETTLE_MS } from './updateNotice';
import { useUpdateNotice, UPDATE_AUTO_PREF, UPDATE_DISMISSED_PREF } from './useUpdateNotice';

// Run the real asynchronous continuations with a controllable component lifetime.
const mock = vi.hoisted(() => ({
  check: vi.fn(), apply: vi.fn(), status: vi.fn(), set: vi.fn(), prefs: {} as Record<string, unknown>,
  info: {} as Record<string, unknown>, sync: undefined as object | undefined, modal: false,
  cleanup: [] as Array<() => void>, visible: () => {}, initial: [] as unknown[], toast: vi.fn(),
}));
vi.mock('react', () => ({
  useCallback: (fn: unknown) => fn,
  useRef: (current: unknown) => ({ current }),
  useState: (value: unknown) => [mock.initial.shift() ?? value, mock.set],
  useEffect: (mount: () => (() => void) | undefined) => {
    const cleanup = mount();
    if (cleanup) mock.cleanup.push(cleanup);
  },
}));
vi.mock('./context/AppContext', () => ({
  useApp: () => ({ info: { platform: 'android', ...mock.info }, prefs: mock.prefs, setPref: vi.fn() }),
  useAppSync: () => ({ syncStatus: mock.sync }),
}));
vi.mock('./host', () => ({ host: { updateCheck: mock.check, updateApply: mock.apply, updateStatus: mock.status } }));
vi.mock('./ui', () => ({ hasOpenModal: () => mock.modal, useToast: () => ({ showToast: mock.toast }) }));

const pending = { available: true, uiAvailable: true, version: '96', reloadRequired: true };
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
function unmount() {
  mock.cleanup.splice(0).forEach(cleanup => cleanup());
}
afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetAllMocks();
  Object.assign(mock, { prefs: {}, info: {}, sync: undefined, modal: false });
});
function mount(fields: { value: string; type?: string }[] = []) {
  const location = { hash: '#/decks', reload: vi.fn() };
  vi.stubGlobal('window', { location });
  vi.stubGlobal('document', {
    addEventListener: (name: string, fn: () => void) => { if (name === 'visibilitychange') mock.visible = fn; },
    removeEventListener: vi.fn(), querySelectorAll: () => fields,
  });
  return { location, controller: useUpdateNotice('#/decks') };
}

it.each(['study', 'unmount'])('a late launch apply respects %s', async reason => {
  let finish!: () => void;
  mock.check.mockResolvedValueOnce({ ...pending, reloadRequired: false });
  mock.apply.mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ ...pending, applied: true });
  }));
  const { location } = mount();
  await flush();
  expect(mock.apply).toHaveBeenCalledOnce();
  if (reason === 'study') location.hash = '#/study/1';
  else unmount();
  finish();
  await flush();
  expect(location.reload).not.toHaveBeenCalled();
  if (reason === 'study') {
    location.hash = '#/decks';
    expect(mock.set).toHaveBeenCalledWith({ kind: 'ui', version: '96', reloadReady: true });
    mock.initial.push(mock.set.mock.calls.at(-1)![0]);
    useUpdateNotice('#/decks').apply();
    expect(location.reload).toHaveBeenCalledOnce();
    expect(mock.apply).toHaveBeenCalledOnce();
  } else expect(mock.set).not.toHaveBeenCalled();
});

it('keeps a delayed APK-to-UI fallback out of Study', async () => {
  mock.initial.push({ kind: 'apk', version: '96' });
  mock.check.mockResolvedValueOnce({ available: false });
  mock.apply.mockResolvedValueOnce({ ...pending, applied: true });
  const { location, controller } = mount();
  controller.apply();
  location.hash = '#/study/1';
  await flush();
  expect(location.reload).not.toHaveBeenCalled();
  expect(mock.set).toHaveBeenCalledWith({ kind: 'ui', version: '96', reloadReady: true });
});

it('preserves an inline draft even on a root tab', async () => {
  mock.check.mockResolvedValueOnce(pending);
  const { location } = mount([{ value: 'unsaved' }]);
  await flush();
  expect(location.reload).not.toHaveBeenCalled();
  expect(mock.set).toHaveBeenCalledWith({ kind: 'ui', version: '96', reloadReady: true });
});

it.each([true, false])('only offers pending UI on a quick return (dismissed %s)', async dismissed => {
  mock.check.mockResolvedValueOnce({ available: false }).mockResolvedValueOnce(pending);
  const { location } = mount();
  await flush();
  mock.set.mockClear();
  if (dismissed) mock.prefs[UPDATE_DISMISSED_PREF] = 'ui:96';
  mock.visible();
  await flush();
  expect(location.reload).not.toHaveBeenCalled();
  if (dismissed) expect(mock.set).not.toHaveBeenCalled();
  else expect(mock.set).toHaveBeenCalledWith({ kind: 'ui', version: '96', reloadReady: true });
});

it('uses a pending bundle at safe launch only', async () => {
  mock.check.mockResolvedValueOnce(pending);
  const { location } = mount();
  await flush();
  expect(location.reload).toHaveBeenCalledOnce();
  expect(mock.apply).not.toHaveBeenCalled();
});

it.each([
  { type: 'search', reloads: 1 },
  { type: 'text', reloads: 0 },
])('the update button reloads over a search and explains any other text (%j)', async ({ type, reloads }) => {
  for (const reloadReady of [true, false]) {
    mock.initial.push({ kind: 'ui', version: '96', reloadReady });
    mock.check.mockResolvedValueOnce({ available: false });
    mock.apply.mockResolvedValueOnce({ ...pending, applied: true });
    const { location, controller } = mount([{ type, value: 'x' }]);
    controller.apply();
    await flush();
    expect(location.reload).toHaveBeenCalledTimes(reloads);
    expect(mock.toast).toHaveBeenCalledTimes(1 - reloads);
    unmount();
    vi.clearAllMocks();
    mock.apply.mockReset();
  }
});

it.each(['ready at launch', 'found at launch', 'button', 'button after download'])('a reload waits for what is still being stored (%s)', async how => {
  let finish!: () => void;
  const sync = inTurn(() => new Promise<void>(resolve => { finish = resolve; }));
  const stored = vi.fn();
  const change = inTurn(async () => stored());
  mock.check.mockResolvedValueOnce(how === 'ready at launch' ? pending : { ...pending, reloadRequired: false, available: how === 'found at launch', uiAvailable: how === 'found at launch' });
  mock.apply.mockResolvedValue({ ...pending, applied: true });
  if (how.startsWith('button')) mock.initial.push({ kind: 'ui', version: '96', reloadReady: how === 'button' });
  const { location, controller } = mount();
  if (how.startsWith('button')) controller.apply();
  await flush();
  expect(location.reload).not.toHaveBeenCalled();
  location.reload.mockImplementation(() => expect(stored).toHaveBeenCalledOnce());
  finish();
  await Promise.all([sync, change]);
  await vi.waitFor(() => expect(location.reload).toHaveBeenCalledOnce());
  expect(mock.toast).not.toHaveBeenCalled();
});

describe('an update applies by itself while nobody uses the page', () => {
  const session = new Map<string, string>();
  const waiting = { ...pending, version: '97' };
  let page: { visibilityState: string; toast: boolean; top: number };
  let held = false;
  onlyInMemory(() => held);

  /** A page whose launch check found nothing, with an update downloaded on a later return. */
  async function open({ hash = '#/decks', studied = false, found = waiting as object, sync = { running: false } as object | null } = {}) {
    vi.useFakeTimers();
    mock.sync ??= sync ?? undefined;
    mock.check.mockResolvedValueOnce({ available: false }).mockResolvedValue(found);
    mock.apply.mockResolvedValue({ ...waiting, applied: true });
    mock.status.mockResolvedValue(waiting);
    const location = { hash, reload: vi.fn() };
    vi.stubGlobal('window', { location, sessionStorage: {
      getItem: (key: string) => session.get(key) ?? null, removeItem: (key: string) => session.delete(key),
      setItem: (key: string, value: string) => session.set(key, value),
    } });
    page = { visibilityState: 'visible', toast: false, top: 0 };
    vi.stubGlobal('document', Object.assign(page, {
      addEventListener: (name: string, fn: () => void) => { if (name === 'visibilitychange') mock.visible = fn; },
      removeEventListener: vi.fn(), querySelectorAll: () => [],
      querySelector: (what: string) => what === '.amgi-main' ? { scrollTop: page.top } : page.toast ? {} : null,
    }));
    useUpdateNotice(hash, studied);
    await vi.advanceTimersByTimeAsync(0);
    see('visible');
    await vi.advanceTimersByTimeAsync(0);
    return location;
  }
  function see(state: 'visible' | 'hidden') { page.visibilityState = state; mock.visible(); }
  const away = (ms = AWAY_SETTLE_MS) => { see('hidden'); return vi.advanceTimersByTimeAsync(ms); };
  afterEach(() => { session.clear(); held = false; });

  it('reloads once after the page was left', async () => {
    const location = await open();
    await away(AWAY_SETTLE_MS - 1);
    expect(location.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(location.reload).toHaveBeenCalledOnce();
    expect(mock.apply).not.toHaveBeenCalled();
    // The next document is offered the same version again.
    unmount();
    const again = await open();
    await away(AWAY_LONG_MS);
    see('visible');
    expect(again.reload).not.toHaveBeenCalled();
  });

  it.each([[UPDATE_DISMISSED_PREF, 'ui:97', 1], [UPDATE_AUTO_PREF, false, 0]])('%s decides (%s)', async (pref, value, reloads) => {
    mock.prefs[pref as string] = value;
    const location = await open();
    await away();
    expect(location.reload).toHaveBeenCalledTimes(reloads as number);
  });

  it.each(['sheet', 'undo', 'timer', 'held', 'scrolled', 'screen', 'picker', 'unknown sync'])('waits for the next time (%s)', async reason => {
    if (reason === 'timer') mock.prefs['jlpt.timer.v1'] = { stamp: 's', start: 1 };
    const location = await open({ hash: reason === 'screen' ? '#/stats' : reason === 'scrolled' ? '#/settings' : '#/decks',
      sync: reason === 'unknown sync' ? null : undefined });
    mock.modal = reason === 'sheet';
    held = reason === 'held';
    page.toast = reason === 'undo';
    page.top = reason === 'scrolled' ? 40 : 0;
    if (reason === 'picker') markTransferPicker();
    const checks = mock.check.mock.calls.length;
    await away(AWAY_SETTLE_MS + 1000);
    see('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(location.reload).not.toHaveBeenCalled();
    // Whoever comes back with a file is not asked about updates either.
    expect(mock.check.mock.calls.length - checks).toBe(reason === 'picker' ? 0 : 1);
  });

  it('waits for a save and a sync that go on after leaving', async () => {
    mock.sync = { running: true };
    const location = await open();
    let finish!: () => void;
    const save = inTurn(() => new Promise<void>(resolve => { finish = resolve; }));
    await away(20_000);
    (mock.sync as { running: boolean }).running = false;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(location.reload).not.toHaveBeenCalled();
    finish();
    await save;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it('keeps what a study session left behind until a long absence', async () => {
    const location = await open({ studied: true });
    await away(AWAY_LONG_MS - 1000);
    expect(location.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it('applies on return when the system had paused the page', async () => {
    const location = await open({ studied: true });
    see('hidden');
    vi.setSystemTime(Date.now() + AWAY_LONG_MS);
    see('visible');
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it('downloads ahead on return, never on top of an app update, and gives up', async () => {
    const location = await open({ found: { ...waiting, reloadRequired: false } });
    expect(mock.apply).toHaveBeenCalledOnce();
    expect(location.reload).not.toHaveBeenCalled();
    await away();
    expect(location.reload).toHaveBeenCalledOnce();
    unmount();
    session.clear();

    const app = await open({ found: { ...waiting, reloadRequired: false, apkAvailable: true } });
    await away(AWAY_LONG_MS);
    expect([mock.apply.mock.calls.length, app.reload.mock.calls.length]).toEqual([1, 0]);
    unmount();

    mock.apply.mockReset().mockRejectedValue(Error('offline'));
    mock.check.mockReset();
    await open({ found: { ...waiting, reloadRequired: false } });
    mock.apply.mockRejectedValue(Error('offline'));
    for (let i = 0; i < 6; i++) {
      await away();
      see('visible');
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(mock.apply.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it('tells about the new version when the page is seen, once', async () => {
    mock.info = { uiVersion: '97' };
    session.set('amgi.update.appliedUi', '97');
    await open();
    expect(mock.toast).toHaveBeenCalledOnce();
    unmount();
    await open();
    expect(mock.toast).toHaveBeenCalledOnce();
  });
});
