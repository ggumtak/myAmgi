import { describe, expect, it, vi } from 'vitest';
import { inTurn } from './collectionTurn';
import {
  checkSucceeded, CHECK_MIN_INTERVAL_MS, isCheckDue, noticeFromCheck, noticeKey, busyUpdateMessage,
  readUpdateStatus, resolveUpdateAction, scheduleSettingsReload, uiApplyResult,
  AWAY_LONG_MS, AWAY_SETTLE_MS, waitReason, type PageState,
} from './updateNotice';

describe('update notice', () => {
  it('cancels the delayed Settings reload after leaving for study', () => {
    vi.useFakeTimers();
    const location = { hash: '#/settings/update', reload: vi.fn() };
    vi.stubGlobal('window', { location, setTimeout });
    try {
      scheduleSettingsReload(() => false);
      location.hash = '#/study/1';
      vi.runAllTimers();
      expect(location.reload).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('reloads from Settings only once a waiting change is stored', async () => {
    vi.useFakeTimers();
    const location = { hash: '#/settings/update', reload: vi.fn() };
    vi.stubGlobal('window', { location, setTimeout });
    try {
      let finish!: () => void;
      void inTurn(() => new Promise<void>(resolve => { finish = resolve; }));
      scheduleSettingsReload(() => false);
      await vi.advanceTimersByTimeAsync(3000);
      expect(location.reload).not.toHaveBeenCalled();
      finish();
      await vi.advanceTimersByTimeAsync(200);
      expect(location.reload).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('drops a status result when the sheet closes during the read', async () => {
    let closed = false;
    expect(await readUpdateStatus(async () => {
      closed = true;
      return { supported: true, available: false };
    }, () => closed)).toBeNull();
  });

  it('resolves a refused Settings action by reading status only, including cancellation in flight', async () => {
    const idle = { supported: true, available: false };
    const busy = { inProgress: true };
    const replies = [busy, idle];
    expect(await resolveUpdateAction(busy, async () => replies.shift()!, () => false, 0)).toEqual(idle);
    let closed = false;
    expect(await resolveUpdateAction(busy, async () => { closed = true; return idle; }, () => closed)).toBeNull();
    const apk = { supported: true, inProgress: true, started: true, kind: 'apk' };
    expect(await resolveUpdateAction(apk, async () => idle, () => false)).toEqual(apk);
  });

  it('does not reload or re-offer a busy or withdrawn UI', () => {
    const busy = { inProgress: true, available: true, uiAvailable: true, applied: true, reloadRequired: true };
    expect(checkSucceeded(busy)).toBe(false);
    expect(noticeFromCheck(busy)).toBeNull();
    expect(uiApplyResult(busy)).toBe('dismiss');
    expect(uiApplyResult({ available: false, applied: false })).toBe('dismiss');
    expect(uiApplyResult({ available: false, applied: true, reloadRequired: true })).toBe('reload');
  });
  it('does not reload over edits opened during download', () => {
    const installed = { available: false, applied: true, reloadRequired: true };
    expect(uiApplyResult(installed, false)).toBe('defer');
    expect(uiApplyResult(installed, true)).toBe('reload');
    expect(uiApplyResult({ inProgress: true })).toBe('dismiss');
  });
  it('retries refused status reads, preserves APK progress and gives busy feedback', async () => {
    const ready = { supported: true, available: true, uiAvailable: true, reloadRequired: true };
    const replies = [{ inProgress: true }, ready];
    expect(await readUpdateStatus(async () => replies.shift()!, () => false, 0)).toEqual(ready);
    const apk = { supported: true, inProgress: true };
    expect(await readUpdateStatus(async () => apk, () => false, 0)).toEqual(apk);
    expect(await readUpdateStatus(async () => ready, () => true, 0)).toBeNull();
    expect(busyUpdateMessage({ inProgress: true })).toBeTruthy();
    expect(busyUpdateMessage({ message: 'busy' })).toBe('busy');
  });
  it('only advances the automatic check clock for a successful response', () => {
    expect(checkSucceeded(undefined)).toBe(false);
    expect(checkSucceeded({ error: 'offline' })).toBe(false);
    expect(checkSucceeded({ error: '' })).toBe(true);
  });
  it('offers nothing when there is no update or no updater', () => {
    expect(noticeFromCheck(null)).toBeNull();
    expect(noticeFromCheck({ available: false })).toBeNull();
    expect(noticeFromCheck({ supported: false, available: true, apkAvailable: true })).toBeNull();
    expect(noticeFromCheck({ available: true })).toBeNull();
  });

  it('offers the app first, then the screens', () => {
    expect(
      noticeFromCheck({ available: true, apkAvailable: true, uiAvailable: true, version: '0.1.27', remoteUiVersion: '2.0.30' })
    ).toEqual({ kind: 'apk', version: '0.1.27' });
    const ui = noticeFromCheck({ available: true, uiAvailable: true, version: '0.1.26', remoteUiVersion: '2.0.30' });
    expect(ui).toEqual({ kind: 'ui', version: '2.0.30' });
    expect(noticeKey(ui!)).toBe('ui:2.0.30');
  });

  it('checks at every launch and at most every 30 minutes on return', () => {
    const now = 1_800_000_000_000;
    expect(isCheckDue('launch', undefined, now)).toBe(true);
    expect(isCheckDue('launch', now - 5 * 60_000, now)).toBe(true);
    expect(isCheckDue('launch', now - 10_000, now)).toBe(false); // the reload after an update
    expect(isCheckDue('resume', now - 5 * 60_000, now)).toBe(false);
    expect(isCheckDue('resume', now - CHECK_MIN_INTERVAL_MS.resume, now)).toBe(true);
    expect(isCheckDue('resume', now + 60_000, now)).toBe(true); // clock moved back
  });
});

describe('waitReason', () => {
  const unused: PageState = {
    auto: true, tried: false, picker: false, away: AWAY_SETTLE_MS, back: false, quiet: true, sheet: false, typing: false,
    undo: false, timer: false, storing: false, unstored: false, syncing: false, studied: false,
  };
  it.each<[Partial<PageState>, string | null]>([
    [{}, null],
    [{ auto: false }, 'off'],
    [{ tried: true }, 'tried'],
    [{ picker: true, away: AWAY_LONG_MS }, 'picker'],
    [{ away: AWAY_SETTLE_MS - 1 }, 'away'],
    [{ back: true, away: AWAY_LONG_MS - 1 }, 'away'],
    [{ back: true, away: AWAY_LONG_MS }, null],
    [{ quiet: false }, 'screen'],
    [{ sheet: true }, 'sheet'],
    [{ typing: true }, 'typing'],
    [{ undo: true }, 'undo'],
    [{ timer: true }, 'timer'],
    [{ storing: true }, 'storing'],
    [{ unstored: true, away: AWAY_LONG_MS }, 'unstored'],
    [{ syncing: true }, 'syncing'],
    [{ studied: true }, 'studied'],
    [{ studied: true, away: AWAY_LONG_MS }, null],
    // What ends soon is looked at again before a long wait starts.
    [{ studied: true, storing: true }, 'storing'],
  ])('%j gives %s', (state, reason) => expect(waitReason({ ...unused, ...state })).toBe(reason));
});
