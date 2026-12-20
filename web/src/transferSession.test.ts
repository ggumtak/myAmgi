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
