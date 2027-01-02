import { afterEach, describe, expect, it, vi } from 'vitest';
import { consumeTransferPicker, markTransferPicker, restartAfterTransfer } from './transferSession';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('offline transfer', () => {
  it('consumes the native replacement marker without announcing success after a rollback', async () => {
    const history = { state: null, replaceState: vi.fn() };
    vi.stubGlobal('window', { history, location: { hash: '#/decks?myAmgiTransfer' } });
    vi.resetModules();
    expect((await import('./transferSession')).transferReload).toBe(true);
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '#/decks');
  });

  it('only skips the immediate system picker transition', () => {
    vi.useFakeTimers();
    expect(consumeTransferPicker()).toBe(false);
    markTransferPicker();
    expect(consumeTransferPicker()).toBe(true);
    expect(consumeTransferPicker()).toBe(false);

    // The chooser may never open, e.g. when no document provider is installed.
    markTransferPicker();
    vi.advanceTimersByTime(5001);
    expect(consumeTransferPicker()).toBe(false);
  });

  it('orders sync, transfer snapshots, restore and import even outside the settings screen', async () => {
    const { host } = await import('./host');
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const log: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const method = url.slice(url.lastIndexOf('/') + 1);
      log.push(method === 'sync.run' ? JSON.parse(String(init.body)).mode : method);
      if (method === 'backup.restore') await held;
      return Response.json({ ok: true });
    });
    const work = [
      host.backupRestore('a.colpkg'), host.syncRun(), host.transferPreview({ backup: 'a' }),
      host.syncRun('download'), host.importFile({ path: 'a.colpkg', replace: true }),
      host.syncRun('upload'), host.transferExport(),
    ];
    await Promise.resolve();
    expect(log).toEqual(['backup.restore']);
    release();
    await Promise.all(work);
    expect(log).toEqual(['backup.restore', 'normal', 'transfer.preview', 'download',
      'import.file', 'upload', 'transfer.export']);
  });

  it.each(['success', 'lost', 'invalid', 'refused'])('checks the transfer outcome before releasing pending work (%s)', async outcome => {
    const history = { state: null, replaceState: vi.fn() };
    const reload = vi.fn();
    vi.stubGlobal('window', { history, location: { hash: '#/settings', reload } });
    const { host } = await import('./host');
    const { callRaw } = await import('./anki/rpc');
    const send = vi.fn(async (url: string) => {
      if (!url.endsWith('/transfer.apply')) return Response.json({ ok: true });
      if (outcome === 'lost') throw new TypeError('connection closed');
      if (outcome === 'invalid') return new Response('');
      return Response.json({ ok: true }, { status: outcome === 'refused' ? 409 : 200 });
    });
    vi.stubGlobal('fetch', send);
    const operation = host.transferApply({ id: 'test', replace: true });
    const queued = host.syncRun();
    if (outcome === 'success') await expect(operation).resolves.toMatchObject({ ok: true });
    else await expect(operation).rejects.toThrow();
    if (outcome === 'refused') {
      await expect(queued).resolves.toMatchObject({ ok: true });
      expect(send).toHaveBeenCalledTimes(2);
    } else {
      await expect(queued).rejects.toThrow();
      for (const make of [
        () => host.backupRestore('a.colpkg'), () => host.importFile({ path: 'a.colpkg', replace: true }),
        () => host.syncRun('download'), () => host.syncRun('upload'), () => host.prefsSet({ theme: 'light' }),
        () => host.transferApply({ id: 'test', replace: true }), () => callRaw('setPreferences', new Uint8Array()),
      ]) await expect(make()).rejects.toThrow();
      expect(send).toHaveBeenCalledOnce();
    }
    if (outcome === 'lost' || outcome === 'invalid') {
      expect(history.replaceState).toHaveBeenCalledWith(null, '', '#/decks?myAmgiTransfer');
      expect(reload).toHaveBeenCalledOnce();
    } else {
      // On success the screen suppresses hide sync and restarts with the success marker.
      expect(reload).not.toHaveBeenCalled();
    }
  });

  it('opens the deck list on an offline reload without persisting any account or file data', async () => {
    const reload = vi.fn();
    const replaceState = vi.fn();
    const history = { state: null, replaceState };
    vi.stubGlobal('window', { history, location: { reload } });
    restartAfterTransfer();
    expect(replaceState).toHaveBeenCalledWith({ myAmgiTransfer: true }, '', '#/decks');
    expect(reload).toHaveBeenCalledOnce();

    history.state = replaceState.mock.calls[0][0];
    vi.resetModules();
    expect((await import('./transferSession')).transferReload).toBe(true);

    // AppProvider clears the marker when the restored app mounts.
    history.state = null;
    vi.resetModules();
    expect((await import('./transferSession')).transferReload).toBe(false);
  });
});
