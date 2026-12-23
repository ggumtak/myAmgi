import { afterEach, expect, it, vi } from 'vitest';
import { inTurn } from './collectionTurn';
import { useUpdateNotice, UPDATE_DISMISSED_PREF } from './useUpdateNotice';

// Run the real asynchronous continuations with a controllable component lifetime.
const mock = vi.hoisted(() => ({
  check: vi.fn(), apply: vi.fn(), set: vi.fn(), prefs: {} as Record<string, unknown>,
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
  useApp: () => ({ info: { platform: 'android' }, prefs: mock.prefs, setPref: vi.fn() }),
  useAppSync: () => ({}),
}));
vi.mock('./host', () => ({ host: { updateCheck: mock.check, updateApply: mock.apply } }));
vi.mock('./ui', () => ({ hasOpenModal: () => false, useToast: () => ({ showToast: mock.toast }) }));

const pending = { available: true, uiAvailable: true, version: '96', reloadRequired: true };
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
function unmount() {
  mock.cleanup.splice(0).forEach(cleanup => cleanup());
}
afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  mock.prefs = {};
});
function mount(fields: { value: string; type?: string }[] = []) {
  const location = { hash: '#/decks', reload: vi.fn() };
  vi.stubGlobal('window', { location });
  vi.stubGlobal('document', {
    addEventListener: (_: string, fn: () => void) => { mock.visible = fn; },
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

it.each([true, false])('never activates pending UI on resume (dismissed %s)', async dismissed => {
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
