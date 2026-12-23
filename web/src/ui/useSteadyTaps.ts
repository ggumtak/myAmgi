import { useEffect, type RefObject } from 'react';

/** People aim at what was on screen about this long ago. */
export const SETTLE_MS = 300;
/** A layout change this soon after an accepted tap is that tap's own result. */
const OWN_CHANGE_MS = 500;

const control = (target: EventTarget | null) =>
  target instanceof Element ? target.closest('button, a, summary, [role="button"], [role="listitem"]') : null;

/** The top bar and open sheets stay put while the page behind them changes. */
const fixed = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest('[role="dialog"], .amgi-topbar');

export type Press = { at: number; on: unknown };

/** A tap counts unless its target had just moved under the finger, or did so during the press. */
export function steadyTap(press: Press, on: unknown, moved: number) {
  return moved >= press.at ? on === press.on : press.at - moved >= SETTLE_MS;
}

/** Blocks that are now somewhere else, or new. One that only goes away moves nothing itself. */
export function shifted<T>(before: ReadonlyMap<T, number>, after: ReadonlyMap<T, number>) {
  return [...after].filter(([block, top]) => before.get(block) !== top).map(([block]) => block);
}

/**
 * Drops a tap that lands on something other than what the finger was aimed at because the screen
 * had just appeared or shifted. `parts` lists the blocks that can shift. Only taps in a block that did
 * are at risk, so the rest keep working. Without `parts` only the moment the screen appears counts.
 * Keyboard and accessibility clicks have no press and always pass.
 */
export function useSteadyTaps(page: RefObject<HTMLElement | null>, ready: boolean, parts?: (page: HTMLElement) => Element[]) {
  useEffect(() => {
    const root = page.current;
    if (!root || !ready) return;
    const opened = performance.now();
    const moves = new Map<unknown, number>();
    let accepted = -Infinity;
    let press: Press | undefined;
    const main = root.closest('.amgi-main');
    const blocks = () => (parts?.(root) as HTMLElement[] ?? []).filter(e => e.offsetHeight);
    const layout = () => new Map<unknown, number>([[root, main?.getBoundingClientRect().top ?? 0],
      ...blocks().map(e => [e, e.offsetTop] as const)]);
    const movedAt = (target: EventTarget | null) => Math.max(opened, moves.get(root) ?? 0,
      moves.get(blocks().find(e => e.contains(target as Node))) ?? 0);
    let last = layout();
    const watched = new WeakSet<Element>();
    // Blocks are watched too: on a wide screen the page keeps its height while they shift inside it.
    const watch = () => {
      for (const e of [root, main, ...parts!(root)]) if (e && !watched.has(e)) {
        watched.add(e);
        observer!.observe(e);
      }
    };
    const observer = parts && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      watch();
      const next = layout();
      const jumped = shifted(last, next);
      last = next;
      const now = performance.now();
      if (now - accepted >= OWN_CHANGE_MS) for (const block of jumped) moves.set(block, now);
    }) : undefined;
    if (observer) watch();

    const down = (e: PointerEvent) => { press = { at: performance.now(), on: control(e.target) }; };
    const click = (e: MouseEvent) => {
      const held = press;
      press = undefined;
      if (held && e.detail > 0 && !fixed(e.target) && !steadyTap(held, control(e.target), movedAt(e.target))) {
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
