import { expect, it } from 'vitest';
import { SettingsView } from '../components/settings/SettingsView';
import { useUpdateNotice } from '../useUpdateNotice';
import { deferred, failed, idle, screen, step, success } from './screenHost';

const saved = { method: 'updateDeckConfigs', close: true };

it('clears missed collection and media progress ends on an idle read', async () => {
  const p = screen();
  await p.render();
  const running = { ...idle, running: true, mediaRunning: true };
  await p.emit('sync-state', running);
  for (const op of ['sync', 'media-sync']) await p.emit('progress', { op, phase: 'running', current: 11 });
  expect(p.sync.syncProgress?.current).toBe(11);
  expect(p.sync.mediaSyncProgress?.current).toBe(11);
  await step(() => { void p.app.refreshSyncStatus(); });
  await p.emit('sync-state', running);
  expect([p.sync.syncProgress, p.sync.mediaSyncProgress]).toEqual([null, null]);
});

it('warns of a new automatic failure after a successful manual sync', async () => {
  const p = screen();
  await p.render();
  const reject = () => failed(401);
  p.replies['sync.run'] = reject;
  await p.emit('anki-page', saved);
  expect(p.body.textContent).toContain('자동 동기화를 하지 못했습니다');
  await step(undefined, 6000);
  p.replies['sync.run'] = () => success;
  p.replies['sync.status'] = () => ({ ...idle, lastSync: success.lastSync });
  await step(() => p.app.startBackgroundSync());
  expect(p.body.textContent).not.toContain('자동 동기화를 하지 못했습니다');
  p.replies['sync.run'] = reject;
  await p.emit('anki-page', saved);
  expect(p.body.textContent).toContain('자동 동기화를 하지 못했습니다');
});

const apk = { supported: true, available: true, kind: 'apk', apkAvailable: true, version: '100' };
const ui = { supported: true, available: true, kind: 'ui', uiAvailable: true, version: '2' };
const ready = { ...ui, applied: true, reloadRequired: true };

function Banner() {
  const { notice, apply, busy } = useUpdateNotice('#/decks');
  return notice && <button disabled={busy} onClick={apply}>{notice.kind}</button>;
}

it.each(['return', 'sync', 'opt out', 'unmount', 'stay'])('rechecks a delayed background download on %s', async change => {
  const p = screen('#/decks', { 'update.auto': false });
  const status = deferred<unknown>();
  p.replies['update.check'] = () => ui;
  p.replies['update.status'] = () => status.promise;
  p.replies['update.apply'] = () => ready;
  await p.render(<Banner />);
  await step(() => { void p.app.setPref('update.auto', true); });
  await p.visible(false);
  await step(undefined, 5000);
  expect(p.count('update.status')).toBe(1);
  if (change === 'return') await p.visible(true);
  if (change === 'sync') await p.emit('sync-state', { ...idle, running: true });
  if (change === 'opt out') await step(() => { void p.app.setPref('update.auto', false); });
  if (change === 'unmount') await p.render();
  await step(() => status.resolve(ui));
  expect(p.count('update.apply')).toBe(change === 'stay' ? 1 : 0);
});

it('an incomplete check leaves the next automatic check due', async () => {
  const p = screen('#/decks');
  p.replies['update.check'] = () => ({});
  await p.render(<Banner />);
  await p.visible(false);
  await p.visible(true);
  expect(p.count('update.check')).toBe(2);
  expect(p.prefs['update.lastAutoCheck']).toBeUndefined();
});

it('keeps the APK offer on a failed recheck', async () => {
  const p = screen('#/decks');
  p.replies['update.check'] = () => apk;
  p.replies['update.apply'] = () => ({ available: false, error: 'offline' });
  await p.render(<Banner />);
  await p.click('apk');
  expect(p.body.textContent).toContain('offline');
  expect(p.button('apk')).toBeDefined();
});

it.each(['check', 'apply'])('Settings reports a truncated update %s reply', async action => {
  const checking = action === 'check';
  const p = screen(checking ? '#/settings' : '#/settings/update');
  p.replies['update.status'] = () => ui;
  p.replies['update.' + action] = () => new Response('{"available":');
  await p.render(<SettingsView subPath={checking ? undefined : 'update'} />);
  await p.click(checking ? '업데이트 확인' : '지금 업데이트');
  expect(p.count('update.' + action)).toBe(1);
  expect(p.body.textContent).toContain(checking ? '업데이트를 확인하지 못했습니다' : '업데이트를 적용하지 못했습니다');
  expect(p.location.reload).not.toHaveBeenCalled();
});
