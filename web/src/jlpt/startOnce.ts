import { useCallback, useEffect, useState } from 'react';

export const PLAN_HASH = '#/jlpt';
export const START_HASH = '#/jlpt?start=1';

/**
 * The start button on Home asks the JLPT page to begin on its own. The wish is taken out of the address
 * at once and used once, so a refresh or a return much later never starts a session by itself.
 */
export function useStartOnce(failed: boolean) {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.location.hash === START_HASH);
  const cancel = useCallback(() => setOn(false), []);
  useEffect(() => {
    if (window.location.hash === START_HASH) window.history.replaceState(window.history.state, '', PLAN_HASH);
  }, []);
  useEffect(() => { if (failed) setOn(false); }, [failed]);
  return { on, cancel };
}

/** Starts only from a page nobody has touched yet. Anything but a plan still being read ends the wish. */
export function startStep({ ready, failed, work, open, late }: {
  ready: boolean; failed: boolean; work: boolean; open: boolean; late: boolean;
}): 'start' | 'cancel' | 'wait' {
  if (failed || open || (ready && !work)) return 'cancel';
  // Past the day's end the plan is read again for the new day.
  return ready && !late ? 'start' : 'wait';
}

/*
 * A session started on the JLPT page keeps that page behind it, for the back key. The entry carries a
 * mark, so ending the session goes back to that page instead of putting a second copy on top of it.
 */
const FROM_PLAN = 'amgiFromPlan';
const marked = () => (window.history.state as Record<string, unknown> | null)?.[FROM_PLAN] === true;

export function markFromPlan() {
  window.history.replaceState({ ...window.history.state, [FROM_PLAN]: true }, '');
}

/** Replaces the entry's address and keeps what is known about the page behind it. */
export function replaceEntry(hash: string) {
  const kept = marked();
  window.location.replace(hash);
  if (kept) markFromPlan();
}

export function leaveToPlan() {
  if (marked()) window.history.back();
  else window.location.replace(PLAN_HASH);
}
