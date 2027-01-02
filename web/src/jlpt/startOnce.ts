import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { timings } from '../phoneTimings';
import type { Skill } from './companion';

export const PLAN_HASH = '#/jlpt';
export const START_HASH = '#/jlpt?start=1';

export const DRILL_HASH = '#/jlpt?practice=drill';

/** The skill a link such as `#/jlpt?practice=reading` asks to start. */
export function linkedSkill(hash: string): Skill | undefined {
  const skill = /^#\/jlpt\?practice=(\w+)$/.exec(hash)?.[1];
  return skill === 'reading' || skill === 'listening' ? skill : undefined;
}

/**
 * The start button on Home asks the JLPT page to begin on its own, and the end of a session asks it to start
 * reading or listening. The wish is taken out of the address at once and used once, so a refresh or a return
 * much later never starts anything by itself. Leaving the app drops it too.
 */
export function useStartOnce(failed: boolean) {
  const [wish, setWish] = useState<'cards' | 'drill' | Skill | undefined>(() => typeof window === 'undefined' ? undefined
    : window.location.hash === START_HASH ? 'cards' : window.location.hash === DRILL_HASH ? 'drill' : linkedSkill(window.location.hash));
  const on = wish === 'cards';
  // The session's address opens a moment later. Until then this page is still the one on screen.
  const [leaving, setLeaving] = useState(false);
  // `there`: standing on the JLPT page that was behind this entry, so a session goes on top of it.
  const [behind, setBehind] = useState<'no' | 'going' | 'there'>(() => on && marked() ? 'going' : 'no');
  const looked = useRef(false);
  const cancel = useCallback(() => setWish(undefined), []);
  // Before any effect of the page below: with a plan already read, that one opens the session at once,
  // and this address written after it would lead back here.
  useLayoutEffect(() => {
    if (wish) window.history.replaceState(window.history.state, '', PLAN_HASH);
  }, []);
  useEffect(() => {
    if (behind === 'going') return dropCopy(there => setBehind(there ? 'there' : 'no'));
  }, [behind]);
  useEffect(() => {
    if (failed) {
      timings.cancel('F', true);
      cancel();
    }
  }, [failed, cancel]);
  useEffect(() => {
    if (!wish) return;
    const hide = () => { if (document.hidden) cancel(); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [wish, cancel]);
  return {
    on, covered: on || leaving, skill: wish === 'cards' || wish === 'drill' ? undefined : wish, drill: wish === 'drill', cancel, settled: behind !== 'going',
    /** True the first time only. What had failed by then was read for an earlier visit. */
    firstLook: () => !looked.current && (looked.current = true),
    go(hash: string) {
      setLeaving(true);
      cancel();
      if (behind !== 'there') return replaceEntry(hash);
      window.location.hash = hash;
      markFromPlan();
    },
  };
}

/** Starts only from a page nobody has touched yet. Anything but a plan still being read ends the wish. */
export function startStep({ ready, failed, first, work, open, late }: {
  ready: boolean; failed: boolean; first: boolean; work: boolean; open: boolean; late: boolean;
}): 'start' | 'cancel' | 'wait' | 'retry' {
  if (open || (ready && !work)) return 'cancel';
  // A failed read stays with the plan. One found on arrival is read once more before giving up.
  if (failed) return first ? 'retry' : 'cancel';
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

/**
 * An interrupted session asks to start again on its own entry, a second copy of the page behind it.
 * Goes back to that page once: the mark is gone first, so neither a repeat nor another entry can follow.
 */
export function dropCopy(arrived: (there: boolean) => void) {
  const there = () => arrived(true);
  const missed = setTimeout(() => arrived(false), 1000);
  window.addEventListener('popstate', there);
  if (marked()) {
    window.history.replaceState({ ...window.history.state, [FROM_PLAN]: false }, '');
    window.history.back();
  }
  return () => {
    clearTimeout(missed);
    window.removeEventListener('popstate', there);
  };
}

/** Ends the session on the JLPT page behind it. `hash` can ask that page to start something. */
export function leaveToPlan(hash = PLAN_HASH) {
  if (!marked()) return window.location.replace(hash);
  // The page reads its address after this event, so the wish is there when it opens.
  if (hash !== PLAN_HASH) window.addEventListener('popstate', () => window.history.replaceState(window.history.state, '', hash), { once: true });
  window.history.back();
}

/** Ends the session on a page that has the JLPT page behind it, so the back key leads there first. */
export function leaveFromPlan(hash: string) {
  if (marked()) return window.location.replace(hash);
  window.location.replace(PLAN_HASH);
  window.location.hash = hash;
}
