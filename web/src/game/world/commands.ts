import type { Clip, Look, Side, World } from './state';
import { clamp, stops } from './placement';

export type Command =
  | { type: 'face'; angle: number }
  | { type: 'place'; side: Side }
  | { type: 'wear'; look: Look }
  | { type: 'perform'; clip: Clip }
  | { type: 'finish' };

export function occupied(world: World) {
  return world.motion === 'p2' || world.motion === 'p3';
}

// A performance only illustrates a command. Commit the destination once, so
// losing a frame, finishing early or changing renderers cannot replay it.
export function apply(world: World, cmd: Command): World {
  if (cmd.type === 'finish') return world.motion ? { ...world, motion: null } : world;
  if (cmd.type === 'place') return cmd.side === world.lamp ? world : { ...world, lamp: cmd.side };
  if (occupied(world)) return world;
  switch (cmd.type) {
    case 'face': {
      if (!Number.isFinite(cmd.angle)) return world;
      const yaw = clamp(cmd.angle, stops[0], stops[2]);
      return yaw === world.yaw && !world.motion ? world : { ...world, yaw, motion: null };
    }
    case 'wear':
      return { ...world, look: cmd.look, motion: 'p0' };
    case 'perform':
      if (world.motion === cmd.clip) return world;
      return {
        ...world, motion: cmd.clip,
        book: cmd.clip === 'p2' ? (world.book === 1 ? -1 : 1) : world.book,
      };
  }
}
