import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp, useAppSync } from './context/AppContext';
import { host, type UpdateStatusResponse } from './host';
import { hasOpenModal, useToast } from './ui';
import { copy } from './copy/edits';
import { isStoring, storingDone } from './pendingOperations';
import { consumeTransferPicker, transferReload } from './transferSession';
import { checkSucceeded, isCheckDue, noticeFromCheck, noticeKey, readUpdateStatus, uiApplyResult, type UpdateNotice } from './updateNotice';

/** Pref key holding the time (ms) of the last automatic update check. */
export const UPDATE_LAST_AUTO_CHECK_PREF = 'update.lastAutoCheck';
/** Pref key: the update (`kind:version`) whose banner the owner closed. */
export const UPDATE_DISMISSED_PREF = 'update.dismissed';
/** Hash that opens Settings with the update sheet. */
export const SETTINGS_UPDATE_HASH = '#/settings/update';

/** Survives the reload that applies a UI bundle (same origin), not an app restart. */
const SESSION_APPLIED_UI = 'amgi.update.appliedUi';

function sessionGet(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function sessionSet(key: string, value: string | null): void {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the "updated" toast is skipped, nothing else depends on it.
  }
}

export interface UpdateNoticeState {
  /** The update to offer in the banner, or null. */
  notice: UpdateNotice | null;
  /** Banner text while an update is being applied (download progress, installer hint). */
  status: string | null;
  busy: boolean;
  apply: () => void;
  dismiss: () => void;
}

/**
 * Finds updates on its own and offers them in a banner above the screen (Android only).
 *
 * - Checks at every launch and when the owner comes back to an app left running
 *   (at most every 30 minutes).
 * - Screens-only update found at launch on a root tab: applied at once, the page reloads and
 *   a toast names the new version. Anywhere else it waits in the banner, so a reload never
 *   interrupts studying or editing.
 * - App (APK) update: always the banner. "업데이트" starts the download; Android's
 *   installer opens when it is done.
 * - Closing the banner hides that version for good; Settings › 업데이트 확인 still offers it.
 */
export function useUpdateNotice(activeHash: string | null): UpdateNoticeState {
  const { info, prefs, setPref } = useApp();
  const { updateProgress } = useAppSync();
  const { showToast } = useToast();
  const [notice, setNotice] = useState<UpdateNotice | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const checkingRef = useRef(false);
  const launchedRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const route = useRef(activeHash);
  route.current = activeHash;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const android = info?.platform === 'android';

  // A search text or a focused box only holds back a reload that the owner did not ask for.
  const isPageFree = useCallback((asked = false) => {
    // The location changes before React receives hashchange. Check both the live and rendered route.
    if (!mounted.current || route.current !== (window.location.hash || '#/decks') || hasOpenModal()) return false;
    return !Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input:not([type]),input[type=text],input[type=search],input[type=email],input[type=password],textarea'
    )).some(field => asked ? field.type !== 'search' && field.value.length > 0
      : field === document.activeElement || field.value.length > 0);
  }, []);
  const canReload = useCallback((asked = false) => !isStoring() && isPageFree(asked), [isPageFree]);

  const reloadUi = useCallback((version: string, safe = canReload()) => {
    if (!mounted.current) return;
    if (!safe) {
      setNotice({ kind: 'ui', version, reloadReady: true });
      return;
    }
    sessionSet(SESSION_APPLIED_UI, version || '최신');
    window.location.reload();
  }, [canReload]);

  const applyUi = useCallback(
    async (version: string, silent: boolean) => {
      let applied: UpdateStatusResponse;
      try {
        applied = await host.updateApply();
      } catch (err) {
        if (mounted.current && !silent) {
          showToast(err instanceof Error ? err.message : '업데이트를 적용하지 못했습니다.', 'error');
        }
        return false;
      }
      if (applied?.applied && isStoring()) await storingDone();
      // A download can outlive the root tab. Never discard a newly opened editor or sheet.
      if (!mounted.current) return false;
      const result = uiApplyResult(applied, canReload(!silent));
      if (result === 'dismiss') {
        setNotice(null);
        return 'dismiss';
      }
      if (result === 'failed') {
        if (!silent) {
          showToast(applied?.error || applied?.message || '업데이트를 적용하지 못했습니다.', 'error');
        }
        return false;
      }
      reloadUi(applied.version || version, result === 'reload');
      return result === 'reload' ? true : result;
    },
    [canReload, reloadUi, showToast]
  );

  const check = useCallback(
    async (trigger: 'launch' | 'resume') => {
      if (checkingRef.current || busy) return;
      const now = Date.now();
      const due = isCheckDue(trigger, prefsRef.current[UPDATE_LAST_AUTO_CHECK_PREF], now);
      if (!due && trigger !== 'launch') return;
      checkingRef.current = true;
      try {
        let res: UpdateStatusResponse;
        try {
          res = due ? await host.updateCheck() : await host.updateStatus();
          if (!mounted.current) return;
          // Startup may have served built-in before a verified local bundle finished migrating.
          if (trigger === 'launch' && res?.inProgress && res.supported == null) {
            const status = await readUpdateStatus(host.updateStatus, () => !mounted.current);
            if (!status) return;
            res = status;
            // A status read is not a successful remote check.
            if (!res.reloadRequired) return;
          }
          if (!mounted.current) return;
          if (res?.reloadRequired && res.uiAvailable && !res.apkAvailable && !res.inProgress) {
            const version = res.remoteUiVersion || res.version || '';
            const ready: UpdateNotice = { kind: 'ui', version, reloadReady: true };
            if (trigger === 'resume' && checkSucceeded(res)) void setPref(UPDATE_LAST_AUTO_CHECK_PREF, now);
            if (prefsRef.current[UPDATE_DISMISSED_PREF] === noticeKey(ready)) return;
            if (trigger === 'launch') await storingDone();
            reloadUi(version, trigger === 'launch' && canReload());
            return;
          }
          if (!due) return;
        } catch {
          return; // offline / unsupported: the next launch or return tries again
        }
        if (res?.inProgress) setNotice(null);
        if (!checkSucceeded(res)) return;
        void setPref(UPDATE_LAST_AUTO_CHECK_PREF, now);
        const found = noticeFromCheck(res);
        if (!found) {
          setNotice(null);
          return;
        }
        // A bundle that was just applied but is still offered would reload forever.
        const justApplied = sessionGet(SESSION_APPLIED_UI) === (found.version || '최신');
        if (
          found.kind === 'ui' &&
          trigger === 'launch' &&
          !justApplied &&
          isPageFree()
        ) {
          if (await applyUi(found.version, true) || !mounted.current) return;
        }
        if (prefsRef.current[UPDATE_DISMISSED_PREF] === noticeKey(found)) return;
        setNotice(found);
      } finally {
        checkingRef.current = false;
      }
    },
    [applyUi, busy, canReload, isPageFree, reloadUi, setPref]
  );

  // Launch: `info` and `prefs` arrive together from the initial load.
  useEffect(() => {
    if (!info || launchedRef.current) return;
    launchedRef.current = true;
    const appliedUi = sessionGet(SESSION_APPLIED_UI);
    if (appliedUi && info.uiVersion && String(info.uiVersion) === appliedUi) {
      sessionSet(SESSION_APPLIED_UI, null);
      showToast(`화면을 ${appliedUi} 버전으로 업데이트했습니다.`, 'success');
    }
    // Desktop has no updater (`update.check` is unsupported there).
    if (info.platform !== 'android' || transferReload) return;
    void check('launch');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info]);

  // Return to an app that was left running.
  useEffect(() => {
    if (!android) return;
    let returningFromPicker = false;
    const onVisible = () => {
      if (document.visibilityState === 'hidden') {
        returningFromPicker = consumeTransferPicker();
      } else if (!returningFromPicker) {
        void check('resume');
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [android, check]);

  // APK download progress arrives as host `progress` events with op "update".
  useEffect(() => {
    if (!busy || !updateProgress) return;
    if (updateProgress.phase === 'error') {
      setBusy(false);
      setStatus(null);
      showToast(updateProgress.error || '업데이트를 내려받지 못했습니다.', 'error');
    } else if (updateProgress.kind === 'apk' && updateProgress.phase === 'running') {
      const total = updateProgress.total ?? 100;
      const current = updateProgress.current ?? 0;
      if (total > 0 && current >= total) {
        setBusy(false);
        setStatus('다운로드 완료. 설치 화면에서 설치를 눌러 주세요.');
      } else {
        const pct = total > 0 ? Math.round((current / total) * 100) : 0;
        setStatus(`새 앱을 내려받는 중… ${pct}%`);
      }
    } else if (updateProgress.phase === 'done') {
      setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [updateProgress]);

  const apply = useCallback(() => {
    if (!notice || busy) return;
    if (notice.kind === 'ui' && !isPageFree(true)) {
      showToast(copy['update.blocked']);
      return;
    }
    if (notice.reloadReady && !isStoring()) {
      reloadUi(notice.version, true);
      return;
    }
    setBusy(true);
    if (notice.kind === 'ui') {
      setStatus('화면 업데이트를 적용하는 중…');
      if (notice.reloadReady) {
        void storingDone().then(() => {
          setBusy(false);
          setStatus(null);
          reloadUi(notice.version, canReload(true));
        });
        return;
      }
      void applyUi(notice.version, false).then((reloading) => {
        if (mounted.current && reloading !== true) {
          setBusy(false);
          setStatus(null);
        }
      });
      return;
    }
    setStatus('업데이트를 받는 중…');
    host
      .updateApply()
      .then((res) => {
        if (!mounted.current) return;
        if (res?.started && res.kind === 'apk') {
          setStatus(res.message || '새 앱을 내려받는 중… 끝나면 설치 화면이 열립니다.');
          return; // progress events take over
        }
        setBusy(false);
        setStatus(null);
        if (res?.inProgress || (res?.applied && res.reloadRequired)) {
          setNotice(null);
          if (!res.inProgress) reloadUi(res.version || '', canReload(true));
        } else if (res?.needsPermission) {
          showToast(
            res.message || "'출처를 알 수 없는 앱 설치' 권한을 허용한 뒤 다시 눌러 주세요.",
            'info'
          );
        } else if (res?.available === false) {
          setNotice(null);
          showToast('이미 최신 버전을 사용 중입니다.', 'success');
        } else {
          showToast(
            res?.error || res?.message || '업데이트를 시작하지 못했습니다. 잠시 후 다시 눌러 주세요.',
            'error'
          );
        }
      })
      .catch((err) => {
        if (!mounted.current) return;
        setBusy(false);
        setStatus(null);
        showToast(err instanceof Error ? err.message : '업데이트를 시작하지 못했습니다.', 'error');
      });
  }, [notice, busy, applyUi, canReload, isPageFree, reloadUi, showToast]);

  const dismiss = useCallback(() => {
    if (!notice || busy) return;
    void setPref(UPDATE_DISMISSED_PREF, noticeKey(notice));
    setNotice(null);
    setStatus(null);
  }, [notice, busy, setPref]);

  return { notice, status, busy, apply, dismiss };
}
