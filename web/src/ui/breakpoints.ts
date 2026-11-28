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
  return useMediaWidth() >= minWidth;
}
