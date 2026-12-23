import { useEffect } from 'react';

type Lock = { release: () => Promise<void> };
const shell = (on: boolean) => {
  try { window.AndroidShell?.setKeepScreenOn?.(on); } catch { /* The web lock below still works. */ }
};

/** Keeps the screen on while `on`, the same two ways as the reviewer. Lets go when the page is hidden or closed. */
export function useKeepAwake(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const { wakeLock } = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<Lock> } };
    let held: Lock | undefined;
    let ended = false;
    const release = () => {
      void held?.release().catch(() => undefined);
      held = undefined;
    };
    const update = () => {
      const visible = document.visibilityState !== 'hidden';
      shell(visible);
      if (!visible) release();
      else if (!held) void wakeLock?.request('screen').then(lock => {
        if (ended || held || document.visibilityState === 'hidden') void lock.release().catch(() => undefined);
        else held = lock;
      }).catch(() => undefined);
    };
    update();
    document.addEventListener('visibilitychange', update);
    return () => {
      ended = true;
      document.removeEventListener('visibilitychange', update);
      release();
      shell(false);
    };
  }, [on]);
}
