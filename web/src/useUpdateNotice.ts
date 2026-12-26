import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp, useAppSync } from './context/AppContext';
import { host, type UpdateStatusResponse } from './host';
import { hasOpenModal, useToast } from './ui';
import { copy } from './copy/edits';
import { carryScroll } from './components/decks/useKeptScroll';
import { hasUnstored, isStoring, storingDone } from './pendingOperations';
import { consumeTransferPicker, markFileFields, transferReload } from './transferSession';
import { AWAY_LONG_MS, AWAY_SETTLE_MS, busyUpdateMessage, checkSucceeded, isCheckDue, noticeFromCheck, noticeKey, readUpdateStatus, uiApplyResult, waitReason, type UpdateNotice, type WaitReason } from './updateNotice';

/** Pref key holding the time (ms) of the last automatic update check. */
export const UPDATE_LAST_AUTO_CHECK_PREF = 'update.lastAutoCheck';
/** Pref key: the update (`kind:version`) whose banner the owner closed. */
export const UPDATE_DISMISSED_PREF = 'update.dismissed';
/** Pref key: updates apply by themselves unless this is false. This device only. */
export const UPDATE_AUTO_PREF = 'update.auto';
/** Hash that opens Settings with the update sheet. */
export const SETTINGS_UPDATE_HASH = '#/settings/update';

/** Survives the reload that applies a UI bundle (same origin), not an app restart. */
const SESSION_APPLIED_UI = 'amgi.update.appliedUi';
const SESSION_TOLD_UI = 'amgi.update.toldUi';
/** A timer this late means that the system had stopped the page. */
const LATE_MS = 3_000;
/** Automatic downloads that may fail before the banner is the only way left, until the next start. */
const DOWNLOAD_TRIES = 3;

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
 * - Screens-only update found at launch on a root tab before the first touch: applied at once,
 *   the page reloads and a toast names the new version. Otherwise it waits in the banner, so a
 *   reload never interrupts studying or editing.
 * - A waiting screens-only update is downloaded ahead and applies by itself while nobody uses the
 *   page (`waitReason`). Closing the banner does not stop that, `update.auto` does.
 * - App (APK) update: always the banner. "업데이트" starts the download; Android's
 *   installer opens when it is done.
 * - Closing the banner hides it for that version for good; Settings › 업데이트 확인 still offers it.
 */
export function useUpdateNotice(activeHash: string | null, studied = false): UpdateNoticeState {
  const { info, prefs, setPref } = useApp();
  const { updateProgress, syncStatus } = useAppSync();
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
  /** Somebody uses this document. The answer to the launch check can come much later. */
  const used = useRef(false);
  if (studied) used.current = true;
  useEffect(() => {
    const use = () => { used.current = true; };
    for (const name of ['pointerdown', 'keydown', 'click', 'wheel']) document.addEventListener(name, use, true);
    return () => { for (const name of ['pointerdown', 'keydown', 'click', 'wheel']) document.removeEventListener(name, use, true); };
  }, []);
  const route = useRef(activeHash);
  route.current = activeHash;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const android = info?.platform === 'android';
  const auto = () => prefsRef.current[UPDATE_AUTO_PREF] !== false;
  const tried = (version: string) => sessionGet(SESSION_APPLIED_UI) === (version || '최신');
  /** The screens update that applies by itself, also when its banner was closed. */
  const waiting = useRef<UpdateNotice | null>(null);
  const failed = useRef(0);
  const away = useRef<{ since: number; picker: boolean } | null>(null);
  const offer = useCallback((found: UpdateNotice) => {
    waiting.current = found.kind === 'ui' ? found : null;
    if (prefsRef.current[UPDATE_DISMISSED_PREF] !== noticeKey(found)) setNotice(found);
  }, []);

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
  // The message about a kept note comes without a touch, and only once.
  const canReloadAtLaunch = useCallback(() => !used.current && !hasUnstored()
    && !document.querySelector('.amgi-toast-action') && canReload(), [canReload]);

  const reloadUi = useCallback((version: string, safe = canReload()) => {
    if (!mounted.current) return;
    if (!safe) {
      offer({ kind: 'ui', version, reloadReady: true });
      return;
    }
    sessionSet(SESSION_APPLIED_UI, version || '최신');
    window.location.reload();
  }, [canReload, offer]);

  /** Downloads the screens ahead. The open page stays as it is until it reloads. */
  const fetchAhead = async (version: string) => {
    if (failed.current >= DOWNLOAD_TRIES) return false;
    try {
      const res = await host.updateApply();
      if (!mounted.current || res.inProgress) return false;
      if (uiApplyResult(res) === 'reload') {
        offer({ kind: 'ui', version: res.version || version, reloadReady: true });
        return true;
      }
    } catch { /* counted below */ }
    failed.current++;
    return false;
  };

  const waitsFor = (version: string | null, back: boolean) => {
    const hash = route.current?.split('?')[0].replace(/\/$/, '') ?? '';
    const timer = prefsRef.current['jlpt.timer.v1'] as { end?: number } | null | undefined;
    return waitReason({
      auto: auto(), tried: version !== null && tried(version), picker: !!away.current?.picker,
      away: away.current ? Date.now() - away.current.since : 0, back,
      // Only the deck list remembers its scroll position.
      quiet: hash === '#/decks'
        || (/^#\/(deck\/\d+|settings)$/.test(hash) && !document.querySelector('.amgi-main')?.scrollTop),
      sheet: hasOpenModal(), typing: !isPageFree(), undo: !!document.querySelector('.amgi-toast-action'),
      timer: !!timer && !timer.end, storing: isStoring(), unstored: hasUnstored(),
      syncing: !syncStatus || !!syncStatus.running || !!syncStatus.mediaRunning, studied,
    });
  };
  const applyNow = (version: string) => {
    carryScroll();
    reloadUi(version, true);
  };
  const applyAway = async (): Promise<WaitReason | null> => {
    const found = waiting.current;
    if (!found || document.visibilityState !== 'hidden') return null;
    const reason = waitsFor(found.version, false);
    if (reason) return reason;
    if (found.reloadReady) {
      applyNow(found.version);
      return null;
    }
    if (failed.current >= DOWNLOAD_TRIES) return null;
    // `update.apply` prefers a new app, and that opens Android's own screens.
    const now = await host.updateStatus().catch(() => null);
    if (!now?.uiAvailable || now.apkAvailable || now.inProgress) return null;
    if (!mounted.current || document.visibilityState !== 'hidden' || waiting.current !== found) return null;
    const blocked = latest.current.waitsFor(found.version, false);
    if (blocked) return blocked;
    return await fetchAhead(found.version) ? 'storing' : null;
  };

  const applyUi = useCallback(
    async (version: string, silent: boolean) => {
      let applied: UpdateStatusResponse;
      try {
        applied = await host.updateApply();
      } catch (err) {
        if (mounted.current && !silent) {
          showToast(err instanceof Error && err.message ? err.message : '업데이트를 적용하지 못했습니다.', 'error');
        }
        return false;
      }
      if (applied?.applied && isStoring()) await storingDone();
      // A download can outlive the root tab. Never discard a newly opened editor or sheet.
      if (!mounted.current) return false;
      const result = uiApplyResult(applied, silent ? canReloadAtLaunch() : canReload(true));
      if (result === 'dismiss') {
        if (applied.inProgress && !silent) showToast(busyUpdateMessage(applied));
        else setNotice(null);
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
    [canReload, canReloadAtLaunch, reloadUi, showToast]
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
            if (trigger === 'launch' && auto() && !tried(version)) {
              await storingDone();
              reloadUi(version, canReloadAtLaunch());
            } else offer(ready);
            return;
          }
          if (!due) return;
        } catch {
          return; // offline / unsupported: the next launch or return tries again
        }
        if (res?.inProgress) {
          waiting.current = null;
          setNotice(null);
        }
        if (!checkSucceeded(res)) return;
        void setPref(UPDATE_LAST_AUTO_CHECK_PREF, now);
        const found = noticeFromCheck(res);
        if (!found) {
          waiting.current = null;
          setNotice(null);
          return;
        }
        // A bundle that was just applied but is still offered would reload forever.
        if (found.kind === 'ui' && auto() && !tried(found.version)) {
          if (trigger === 'launch' && isPageFree()) {
            if (await applyUi(found.version, true) || !mounted.current) return;
          } else if (trigger === 'resume' && route.current !== null) {
            if (await fetchAhead(found.version) || !mounted.current) return;
          }
        }
        offer(found);
      } finally {
        checkingRef.current = false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applyUi, busy, canReloadAtLaunch, isPageFree, offer, reloadUi, setPref]
  );

  // Launch: `info` and `prefs` arrive together from the initial load.
  useEffect(() => {
    if (!info || launchedRef.current) return;
    launchedRef.current = true;
    const appliedUi = sessionGet(SESSION_APPLIED_UI);
    if (appliedUi && String(info.uiVersion) === appliedUi && sessionGet(SESSION_TOLD_UI) !== appliedUi) {
      const tell = () => {
        if (document.visibilityState === 'hidden') return;
        document.removeEventListener('visibilitychange', tell);
        sessionSet(SESSION_TOLD_UI, appliedUi);
        showToast(`화면을 ${appliedUi} 버전으로 업데이트했습니다.`, 'success');
      };
      document.addEventListener('visibilitychange', tell);
      tell();
    }
    // Desktop has no updater (`update.check` is unsupported there).
    if (info.platform !== 'android' || transferReload) return;
    void check('launch');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info]);

  const latest = useRef({ check, applyAway, waitsFor, applyNow });
  latest.current = { check, applyAway, waitsFor, applyNow };

  // Leaving an app that keeps running, and coming back to it.
  useEffect(() => {
    if (!android) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Saves and syncs end within a few tries. A long absence gets one more look.
    const plan = (delay: number, left = 30) => {
      clearTimeout(timer);
      const due = Date.now() + delay;
      timer = setTimeout(() => {
        const now = Date.now();
        // It can run just before a page that was stopped hears that it is seen again.
        if (away.current && now - due > LATE_MS && now - away.current.since < AWAY_LONG_MS) {
          plan(AWAY_SETTLE_MS, left);
          return;
        }
        void latest.current.applyAway().then(reason => {
          if (!away.current) return;
          if (left > 0 && (reason === 'storing' || reason === 'syncing')) plan(10_000, left - 1);
          else if (reason === 'studied') plan(away.current.since + AWAY_LONG_MS - Date.now());
        });
      }, delay);
    };
    const onVisible = () => {
      if (document.visibilityState === 'hidden') {
        if (away.current) return;
        away.current = { since: Date.now(), picker: consumeTransferPicker() };
        plan(AWAY_SETTLE_MS);
        return;
      }
      clearTimeout(timer);
      const ready = waiting.current?.reloadReady ? waiting.current.version : null;
      const picker = away.current?.picker;
      const apply = ready !== null && latest.current.waitsFor(ready, true) === null;
      away.current = null;
      if (apply) latest.current.applyNow(ready);
      else if (!picker) void latest.current.check('resume');
    };
    if (document.visibilityState === 'hidden') onVisible();
    document.addEventListener('visibilitychange', onVisible);
    const unmark = markFileFields();
    // The host asks before it installs a new app, which ends this page.
    (window as { amgiUnused?: () => boolean }).amgiUnused = () => latest.current.waitsFor(null, false) === null;
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      unmark();
    };
  }, [android]);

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
        if (res?.inProgress) showToast(busyUpdateMessage(res));
        else if (res?.applied && res.reloadRequired) {
          setNotice(null);
          reloadUi(res.version || '', canReload(true));
        } else if (res?.needsPermission) {
          showToast(
            res.message || "'출처를 알 수 없는 앱 설치' 권한을 허용한 뒤 다시 눌러 주세요.",
            'info'
          );
        } else if (res?.available === false && !res.error) {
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
        showToast(err instanceof Error && err.message ? err.message : '업데이트를 시작하지 못했습니다.', 'error');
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
