import { useEffect, type RefObject } from 'react';

/** People aim at what was on screen about this long ago. */
export const SETTLE_MS = 300;
/** A layout change this soon after an accepted tap is that tap's own result. */
const OWN_CHANGE_MS = 500;

const control = (target: EventTarget | null) =>
  target instanceof Element ? target.closest('button, a, summary, [role="button"], [role="listitem"]') : null;

export type Press = { at: number; on: unknown };

/** A tap counts unless its target had just moved under the finger, or did so during the press. */
export function steadyTap(press: Press, on: unknown, moved: number) {
  return moved >= press.at ? on === press.on : press.at - moved >= SETTLE_MS;
}

/** Whether a block on screen before and after is now somewhere else. One that comes or goes at the end moves nothing. */
export function shifted(before: ReadonlyMap<unknown, number>, after: ReadonlyMap<unknown, number>) {
  for (const [block, top] of after) if (before.has(block) && before.get(block) !== top) return true;
  return false;
}

/**
 * Drops a tap that lands on something other than what the finger was aimed at because the screen
 * had just appeared or shifted. `parts` lists the blocks whose positions matter. Without it only the
 * moment the screen appears counts. Keyboard and accessibility clicks have no press and always pass.
 */
export function useSteadyTaps(page: RefObject<HTMLElement | null>, ready: boolean, parts?: (page: HTMLElement) => Element[]) {
  useEffect(() => {
    const root = page.current;
    if (!root || !ready) return;
    let moved = performance.now();
    let accepted = -Infinity;
    let press: Press | undefined;
    const main = root.closest('.amgi-main');
    const layout = () => new Map<unknown, number>([['screen', main?.getBoundingClientRect().top ?? 0],
      ...(parts?.(root) as HTMLElement[] ?? []).filter(e => e.offsetHeight).map(e => [e, e.offsetTop] as const)]);
    let last = layout();
    const observer = parts && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      const next = layout();
      const jumped = shifted(last, next);
      last = next;
      if (!jumped) return;
      const now = performance.now();
      if (now - accepted >= OWN_CHANGE_MS) moved = now;
    }) : undefined;
    observer?.observe(root);
    if (main) observer?.observe(main);

    const down = (e: PointerEvent) => { press = { at: performance.now(), on: control(e.target) }; };
    const click = (e: MouseEvent) => {
      const held = press;
      press = undefined;
      if (held && e.detail > 0 && !steadyTap(held, control(e.target), moved)) {
        e.preventDefault();
        e.stopPropagation();
      } else accepted = performance.now();
    };
    root.addEventListener('pointerdown', down, { capture: true, passive: true });
    root.addEventListener('click', click, true);
    return () => {
      observer?.disconnect();
      root.removeEventListener('pointerdown', down, true);
      root.removeEventListener('click', click, true);
    };
  }, [page, ready]); // eslint-disable-line react-hooks/exhaustive-deps
}
