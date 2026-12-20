import { describe, expect, it } from 'vitest';
import { checkSucceeded, CHECK_MIN_INTERVAL_MS, isCheckDue, noticeFromCheck, noticeKey, busyUpdateMessage, readUpdateStatus, uiApplyResult } from './updateNotice';

describe('update notice', () => {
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
