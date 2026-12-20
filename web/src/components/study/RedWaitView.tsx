import { useEffect, useRef, useState } from 'react';
import { copy } from '../../copy/remaining';
import { EmptyState } from '../../ui';
import type { RedWait } from './reviewQueueState';
import { formatCountdownKo } from './studyHelpers';

export function watchRed(dueAt: number, cutoff: number, tick: (seconds: number) => void, reload: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  // A boundary read after the deadline is itself the attempt. No RPC retry loop.
  let attempted = Date.now() >= dueAt + 250;
  function wake() {
    clearTimeout(timer);
    if (document.hidden) return;
    const now = Date.now();
    if (now >= cutoff) {
      cancel();
      reload();
      return;
    }
    const left = dueAt - now;
    if (left <= -250 || attempted) {
      tick(0);
      timer = setTimeout(wake, cutoff - now);
      if (!attempted) {
        attempted = true;
        reload();
      }
      return;
    }
    tick(Math.max(1, Math.ceil(left / 1000)));
    const unit = left > 600000 ? 60000 : 1000;
    timer = setTimeout(wake, left <= 1000 ? left + 250 : left % unit || unit);
  }
  function cancel() {
    clearTimeout(timer);
    window.removeEventListener('focus', wake);
    document.removeEventListener('visibilitychange', wake);
  }
  window.addEventListener('focus', wake);
  document.addEventListener('visibilitychange', wake);
  wake();
  return cancel;
}

export function RedWaitView({ count, dueAt, cutoff, reload, leave }: RedWait & {
  reload: () => Promise<void>; leave: () => void;
}) {
  const latest = useRef(reload);
  latest.current = reload;
  const [checking, setChecking] = useState(false);
  async function check() {
    setChecking(true);
    try { await latest.current(); } finally { setChecking(false); }
  }
  const [seconds, setSeconds] = useState(() => Math.ceil((dueAt - Date.now()) / 1000));
  useEffect(() => watchRed(dueAt, cutoff, setSeconds, check), [dueAt, cutoff]);
  return <EmptyState fill className="amgi-review-end"
    title={seconds > 0 ? copy['loop.redWait'](count, formatCountdownKo(seconds)) : copy['loop.redWaitReady'](count)}
    actions={<>
      {seconds <= 0 && !checking && <button type="button" className="amgi-btn amgi-btn-primary" onClick={check}>{copy['loop.recheck']}</button>}
      <button type="button" className="amgi-btn amgi-btn-secondary" onClick={leave}>{copy['loop.leave']}</button>
    </>} />;
}
