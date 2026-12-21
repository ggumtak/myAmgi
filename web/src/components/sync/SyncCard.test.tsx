import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ToastProvider } from '../../ui';
import { SyncCard } from './SyncCard';

const state = { syncStatus: null as null | { loggedIn: boolean }, statusFailed: false };
vi.mock('../../context/AppContext', () => ({
  useApp: () => ({ prefs: {} }), useAppSync: () => state,
}));

it('reserves login for a confirmed logged-out status and offers a local retry on failure', () => {
  const render = () => renderToStaticMarkup(<ToastProvider><SyncCard compact /></ToastProvider>);
  expect(render()).toContain('상태 확인 중');
  expect(render()).not.toContain('type="password"');
  state.statusFailed = true;
  expect(render()).toContain('동기화 상태를 확인하지 못했어요.');
  expect(render()).toContain('다시 시도');
  expect(render()).not.toContain('type="password"');
  state.statusFailed = false;
  state.syncStatus = { loggedIn: false };
  expect(render()).toContain('type="password"');
});
