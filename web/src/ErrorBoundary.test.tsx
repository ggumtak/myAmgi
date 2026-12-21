import { afterEach, expect, it, vi } from 'vitest';
import { AppErrorBoundary, canReloadRoute, RouteLoadError } from './ErrorBoundary';
import { callRaw } from './anki/rpc';
import { host } from './host';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('./context/AppContext', () => ({ useAppSync: () => ({}) }));
afterEach(() => vi.unstubAllGlobals());

it('keeps normal retry for render errors and offers reload only for a route rejection', () => {
  const boundary = new AppErrorBoundary({ children: null, routeHash: '#/stats' });
  boundary.state.error = new Error('Failed to fetch dynamically imported module');
  expect(renderToStaticMarkup(boundary.render())).toContain('다시 시도');
  const protectedRoute = new AppErrorBoundary({ children: null, routeHash: '#/jlpt/questions' });
  protectedRoute.state.error = new RouteLoadError();
  expect(renderToStaticMarkup(protectedRoute.render())).not.toContain('다시 불러오기');
  boundary.state.error = new RouteLoadError();
  const routeFailure = renderToStaticMarkup(boundary.render());
  expect(routeFailure).toContain('문제가 생겼어요');
  expect(routeFailure).toContain('앱 화면을 불러오지 못했어요.');
  expect(routeFailure).toContain('다시 불러오기');
});

it('rechecks navigation and concurrent host and engine writes before reload', async () => {
  const location = { hash: '#/stats', reload: vi.fn() };
  vi.stubGlobal('window', { location });
  expect(canReloadRoute(location.hash)).toBe(true);
  const done: (() => void)[] = [];
  vi.stubGlobal('fetch', () => new Promise(resolve => done.push(() => resolve(new Response('{}')))));
  const first = host.prefsSet({});
  const second = callRaw('setActiveBrowserColumns', new Uint8Array());
  expect(canReloadRoute(location.hash)).toBe(false);
  done[0]();
  await first;
  expect(canReloadRoute(location.hash)).toBe(false);
  done[1]();
  await second;
  expect(canReloadRoute(location.hash)).toBe(true);
  for (const hash of ['#/study/1', '#/note/new', '#/notetype/1', '#/deck-options/1', '#/jlpt/questions']) {
    location.hash = hash;
    expect(canReloadRoute(hash)).toBe(false);
    expect(canReloadRoute('#/stats')).toBe(false);
  }
  expect(location.reload).not.toHaveBeenCalled();
});
