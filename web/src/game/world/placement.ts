import type { Side } from './state';

export const width = 6.8;
export const height = 1.72;
export const slope = .42;
export const rise = 1 / Math.hypot(1, slope);
export const portraitSlope = .155;
export const portraitScale = 3.321 * 1.055;
export const portraitCenter = 3.321 * .48 / Math.hypot(1, portraitSlope);
export const stops = [-.5, 0, .88] as const;
export const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));

export type Point = { x: number; y: number; z: number };
export type Spot = { u: number; v: number };
export type Hit = 'friend' | 'stand' | 'book';

export const seat = { x: 0, y: -1.11, z: .097 };
export const lampAt = (side: Side) => ({ x: side*2.54, y: -.16, z: .012 });
export const bookAt = (side: Side) => ({ x: side*1.36, y: -2.176, z: .109 });

// Points use Blender axes. Both adapters project through the same orthographic lens.
export function screen({ x, y, z }: Point): Spot {
  return { u: .5+x/width, v: .5+rise*(height-z-y*slope)/width };
}

export function selectAt(p: Spot, lamp: Side, book: Side): Hit | null {
  const on = (center: Point, w: number, h: number) => {
    const { u,v } = screen(center);
    return Math.abs(p.u-u) <= w/width && Math.abs(p.v-v) <= h/width;
  };
  if (on({ ...bookAt(book), z: .24 }, .72, .59)) return 'book';
  if (on({ ...lampAt(lamp), z: 1.05 }, .71, 1.17)) return 'stand';
  if (on({ ...seat, z: 1.51 }, 1.59, 1.46)) return 'friend';
  return null;
}

export function nearest(yaw: number) {
  return stops.reduce((best, stop) => Math.abs(stop-yaw) < Math.abs(best-yaw) ? stop : best);
}
