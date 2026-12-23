import { useEffect, useRef, type RefObject } from 'react';

/** People aim at what was on screen about this long ago. */
export const SETTLE_MS = 300;
const CONTROLS = 'button, a, summary, [role="button"], [role="listitem"]';

const control = (target: EventTarget | null) => target instanceof Element ? target.closest(CONTROLS) : null;

/** The top bar and open sheets stay put while the page behind them changes. */
const fixed = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest('[role="dialog"], .amgi-topbar');

/** Where the finger went down, and when that control last moved there. */
export type Press = { at: number; on: unknown; moved: number };

/** A tap counts when it ends on the control it began on, and that control had not just moved there. */
export function steadyTap(press: Press, on: unknown) {
  return !on || (on === press.on && press.at - press.moved >= SETTLE_MS);
}

/** Controls that are now somewhere else, or new. A pixel or two is not a move. */
export function shifted<T>(before: ReadonlyMap<T, number>, after: ReadonlyMap<T, number>) {
  return [...after].filter(([item, top]) => !(Math.abs(top - (before.get(item) ?? NaN)) <= 3)).map(([item]) => item);
}

/** A sticky row that keeps its place on screen while the page scrolls under it. */
const PINNED = '[data-pinned]';

/** Position within the page, or within its pinned row. Scrolling does not change it. */
function topIn(root: HTMLElement, item: HTMLElement) {
  let top = 0;
  for (let e: HTMLElement | null = item; e && e !== root && root.contains(e) && !e.matches(PINNED); e = e.offsetParent as HTMLElement | null) top += e.offsetTop;
  return top;
}

/**
 * Drops a tap that lands on something other than what the finger was aimed at because the screen
 * had just appeared or shifted. Only controls that moved are at risk, so the rest keep working.
 * An inert control is not on offer: once live again it counts as new, whatever it now stands for.
 * `wait`: the page is not shown yet. `track`: also follow later shifts, not just the first showing.
 * Keyboard and accessibility clicks have no press and always pass.
 */
export function useSteadyTaps(page: RefObject<HTMLElement | null>, state: 'wait' | 'on' | 'off', track = false) {
  // Kept across states: a finger can go down on the loading screen and come up on the page.
  const press = useRef<Press | undefined>(undefined);
  useEffect(() => {
    const root = page.current;
    if (!root || state === 'off') return;
    const opened = state === 'on' ? performance.now() : -Infinity;
    const main = root.closest<HTMLElement>('.amgi-main');
    const measure = () => {
      const base = main?.getBoundingClientRect().top ?? 0;
      return new Map([...root.querySelectorAll<HTMLElement>(CONTROLS)].filter(e => !e.closest('[inert]'))
        .map(e => [e as Element, base + topIn(root, e)]));
    };
    const following = track && state === 'on';
    const moves = new WeakMap<Element, number>();
    let last = following ? measure() : undefined;
    let height = main?.scrollHeight ?? 0;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      const next = measure();
      // A page that gets shorter while scrolled to its end slides down as a whole, even if it now fits.
      const slid = !!main && height > main.clientHeight && main.scrollHeight < height
        && main.scrollTop + main.clientHeight >= main.scrollHeight - 1;
      const now = performance.now();
      const moved = shifted(last!, next);
      for (const item of slid ? [...next.keys()].filter(e => !e.closest(PINNED)).concat(moved) : moved) moves.set(item, now);
      last = next;
      height = main?.scrollHeight ?? 0;
    };
    // Measured once per frame, never inside an observer callback.
    const later = () => { frame ||= requestAnimationFrame(update); };
    const sizes = following ? new ResizeObserver(later) : undefined;
    const nodes = following ? new MutationObserver(later) : undefined;
    sizes?.observe(root);
    if (main) sizes?.observe(main);
    nodes?.observe(root, { childList: true, subtree: true, characterData: true, attributeFilter: ['inert'] });

    const down = (e: PointerEvent) => {
      if (frame) update();
      const on = control(e.target);
      press.current = { at: performance.now(), on, moved: Math.max(opened, on && moves.get(on) || -Infinity) };
    };
    const click = (e: MouseEvent) => {
      const held = press.current;
      press.current = undefined;
      if (held && e.detail > 0 && !fixed(e.target) && !steadyTap(held, control(e.target))) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    root.addEventListener('pointerdown', down, { capture: true, passive: true });
    root.addEventListener('click', click, true);
    return () => {
      cancelAnimationFrame(frame);
      sizes?.disconnect();
      nodes?.disconnect();
      root.removeEventListener('pointerdown', down, true);
      root.removeEventListener('click', click, true);
    };
  }, [page, state, track]);
}
