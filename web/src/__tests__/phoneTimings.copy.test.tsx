import { expect, it, vi } from 'vitest';
import { callRaw } from '../anki/rpc';
import { SettingsView } from '../components/settings/SettingsView';
import { host } from '../host';
import { timings } from '../phoneTimings';
import { idle, screen } from './screenHost';

it('copies numeric timing data through About, without a log, a write or private fields', async () => {
  const p = screen('#/settings/about', { 'study.private': 'TypedSecret' });
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('navigator', { userAgent: 'DeviceSecret Version/4.0 Chrome/142.0 Mobile' });
  vi.stubGlobal('devicePixelRatio', 2.75);
  p.replies.info = () => ({
    platform: 'android', flavor: 'pro', device: 'DeviceSecret', uiVersion: '2.0.161', build: 100,
    appVersion: 'AppSecret', backendVersion: 'Anki 26.09.4 (BackendSecret)', engineSource: 'https://private.test/',
  });
  p.replies['sync.status'] = () => ({
    ...idle, user: 'secret@private.test', endpoint: 'https://private.test', lastSync: 1780661000000, lastError: 'ErrorSecret',
  });
  p.replies['collection.status'] = () => ({ size: 1048576, path: 'PathSecret', mediaDir: 'AudioSecret.mp3' });
  p.replies['update.status'] = () => ({ supported: false });
  let copied = '';
  p.replies['platform.clipboardWrite'] = ({ text }) => { copied = String(text); return { ok: true }; };
  p.rpc.runDbCommand = () => new Response('DeckSecret 9876543210 <div>CardSecret</div>', {
    headers: { 'Server-Timing': 'wait;dur=0, exec;dur=7', 'X-Private': 'TokenSecret' },
  });
  await p.render(<SettingsView subPath="about" />);
  const writes = p.count('prefs.set');
  timings.first('deck');
  await callRaw('runDbCommand', new TextEncoder().encode('SELECT SqlSecret 2027-01-01 09:30'));
  await host.collectionStatus();
  timings.rpc('PrivateMethodSecret')?.(() => 'PrivateHeaderSecret', true);
  timings.card('data');
  timings.sent('question')?.();
  for (let i = 0; i < 2; i++) frames.splice(0).forEach(f => f(0));
  await p.click('진단 정보 복사');
  expect(p.count('platform.clipboardWrite')).toBe(1);
  expect(p.count('prefs.set')).toBe(writes);
  expect(p.count('log.get')).toBe(0);
  expect(copied).toContain('UI2.0.161 APK100 WV142 DPR2.75');
  expect(copied).toContain('r1/3 0/7/0');
  expect(copied).toContain('runDbCommand=');
  expect(copied).toContain('collection.status=');
  expect(copied).not.toMatch(/secret|private|https?:|@private|9876543210|\.mp3|SELECT|202[67]|\d\d:\d\d|마지막 동기화|Chrome\//i);
  expect(copied.length).toBeLessThan(1800);
});
