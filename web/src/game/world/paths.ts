import { bookAt, clamp, lampAt, nearest, seat, type Point } from './placement';
import type { Clip, World } from './state';

export const duration: Record<Clip, number> = { p0: 1333, p1: 833, p2: 3460, p3: 2220 };

export type Frame = {
  world: World;
  night: boolean;
  stand: Point;
  book: Point;
  actor: Point;
  yaw: number;
  clip: Clip | null;
  cycle: number;
  weight: number;
  hold: number;
  time: number;
};

const ease = (a: number, b: number, t: number) => {
  const x = clamp((t-a)/(b-a));
  return x*x*(3-2*x);
};
const mix = (a: number, b: number, t: number) => a + (b-a)*t;
const reach = (a: number, b: number, c: number, d: number, t: number) => ease(a,b,t)-ease(c,d,t);

export function sample(world: World, night: boolean, time: number, draft?: number): Frame {
  const t = clamp(time);
  const stand = lampAt(draft === undefined ? world.lamp : draft < 0 ? -1 : 1);
  if (draft !== undefined) stand.z += .13;
  const actor = { ...seat };
  const side = world.book;
  const book = bookAt(side);
  const frame: Frame = {
    world, night, actor, book, stand, yaw: world.yaw, time: t,
    clip: world.motion, weight: 1, cycle: t, hold: 0,
  };
  if (world.motion === 'p2') {
    const walk = reach(0,.065,.93,1,t);
    const route = ease(.257,.74,t);
    const across = 2*route-1;
    const lift = reach(.18,.288,.707,.812,t);
    const turn = reach(.023,.157,.825,.987,t);
    actor.x = side*across*1.13*turn;
    actor.y -= .17*turn + .09*Math.sin(Math.PI*route);
    frame.yaw = mix(world.yaw, .24 + side*(.55*across+.26*Math.sin(Math.PI*route)),walk);
    frame.weight = walk;
    frame.hold = lift;
    frame.cycle = (t*6) % 1;
    const step = Math.sin(2*Math.PI*frame.cycle);
    const grip = frame.yaw-.26;
    book.x = mix((route < .5 ? -1 : 1)*book.x, actor.x+.96*Math.sin(grip)+.045*step, lift);
    book.y = mix(book.y, actor.y-.96*Math.cos(grip), lift);
    book.z = mix(book.z, .916+.067*step*step, lift);
  }
  if (world.motion === 'p3') {
    const arrive = reach(0,.255,.758,1,t);
    actor.x = side*.94*arrive;
    actor.y -= .293*arrive;
    frame.yaw = mix(world.yaw, .215+side*.552, arrive);
    frame.cycle = clamp((t-.15)/.677);
    actor.z += .095*Math.sin(Math.PI*arrive);
  }
  return frame;
}

export function carrySide(yaw: number) {
  const angle = yaw-.26;
  return angle < -.28 ? -1 : angle > .28 ? 1 : 0;
}

export function poseIndex(frame: Frame) {
  const { clip, cycle, weight, yaw } = frame;
  if (clip === 'p2' && weight > .35) {
    const side = carrySide(yaw);
    const step = Math.sin(2*Math.PI*cycle) * (side === 1 ? -1 : 1);
    return (side ? 3 : 0) + (step > .409 ? 1 : step < -.409 ? 2 : 0);
  }
  if (cycle < .13 || cycle > .84) return null;
  if (clip === 'p0') return nearest(yaw) ? null : 0;
  if (clip === 'p1') {
    if (nearest(yaw)) return cycle < .26 || cycle > .68 ? null : 3;
    return cycle < .303 || cycle > .636 ? 1 : 2;
  }
  if (clip === 'p3') return cycle < .382 || cycle > .645 ? 4 : 5;
  return null;
}
