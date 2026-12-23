import { useEffect, useState } from 'react';

/**
 * Layout breakpoints (UI_SPEC §2). The CSS uses the same numbers:
 *   phone  < 840px   → bottom tab bar   (`@media (max-width: 839.98px)`)
 *   rail  >= 840px   → navigation rail  (`@media (min-width: 840px)`)
 *   split >= 1024px  → two-pane lists   (`@media (min-width: 1024px)`)
 * No other breakpoints.
 */
export const BP_RAIL = 840;
export const BP_SPLIT = 1024;

function currentWidth(): number {
  return typeof window !== 'undefined' ? window.innerWidth : BP_SPLIT;
}

/** Viewport width in CSS px, updated on resize. */
export function useMediaWidth(): number {
  const [width, setWidth] = useState(currentWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return width;
}

/** True when the viewport is at least `minWidth` wide (e.g. `useMinWidth(BP_SPLIT)`). */
export function useMinWidth(minWidth: number): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === 'undefined') return BP_SPLIT >= minWidth;
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia(`(min-width: ${minWidth}px)`).matches;
    }
    return window.innerWidth >= minWidth;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (typeof window.matchMedia !== 'function') {
      const onResize = () => setMatches(window.innerWidth >= minWidth);
      onResize();
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }
    const mq = window.matchMedia(`(min-width: ${minWidth}px)`);
    setMatches(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, [minWidth]);

  return matches;
}

/** Key names only help where there are keys: a phone or tablet without a mouse gets none. */
export function keyHint(text: string): string {
  return typeof window !== 'undefined' && window.matchMedia?.('(hover: none) and (pointer: coarse)').matches ? '' : text;
}
