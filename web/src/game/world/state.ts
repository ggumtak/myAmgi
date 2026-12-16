export type Look = 'base' | 'top' | 'wrap' | 'pair';
export type Side = -1 | 1;
export type Clip = 'p0' | 'p1' | 'p2' | 'p3';

export type World = Readonly<{
  look: Look;
  yaw: number;
  lamp: Side;
  book: Side;
  motion: Clip | null;
}>;

export function initialWorld(): World {
  return { look: 'base', yaw: 0, lamp: 1, book: -1, motion: null };
}
