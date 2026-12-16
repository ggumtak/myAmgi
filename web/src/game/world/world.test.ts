import { describe, expect, it } from 'vitest';
import { apply, occupied } from './commands';
import { bookAt, lampAt, nearest, screen, selectAt, stops } from './placement';
import { carrySide, duration, poseIndex, sample } from './paths';
import { initialWorld, type Clip, type Look } from './state';
import { backing } from './visual/lifecycle';
import { shadows } from './visual/FlatView';

describe('world commands', () => {
  it('has no timed or interactive reward channel', () => {
    const w = Object.freeze(initialWorld());
    for (const clip of ['p0','p1','p3'] as Clip[]) {
      const next = apply(w,{type:'perform',clip});
      expect(apply(next,{type:'finish'})).toEqual(w);
    }
    expect(Object.keys(w).sort()).toEqual(['book','lamp','look','motion','yaw']);
    expect(apply(w,{type:'finish'})).toBe(w);
    expect(duration.p1).toBeLessThan(1000);
    expect(duration.p2).toBeGreaterThanOrEqual(2000);
    expect(duration.p2).toBeLessThanOrEqual(5000);
  });

  it('preserves the destination across cancellation, placement and repeated commands', () => {
    for (const side of [-1,1] as const) {
      const start = {...initialWorld(),book:side};
      const delivery = apply(start,{type:'perform',clip:'p2'});
      expect(occupied(delivery)).toBe(true);
      expect(delivery.book).toBe(-side);
      expect(apply(delivery,{type:'perform',clip:'p2'})).toBe(delivery);
      expect(apply(delivery,{type:'wear',look:'pair'})).toBe(delivery);
      expect(apply(delivery,{type:'face',angle:1})).toBe(delivery);
      const moved = apply(delivery,{type:'place',side:-1});
      const done = apply(moved,{type:'finish'});
      expect(done).toEqual({...start,lamp:-1,book:-side});
      expect(apply(done,{type:'finish'})).toBe(done);
      expect(apply(done,{type:'perform',clip:'p2'}).book).toBe(side);
      expect(sample(moved,true,0).book).toEqual(bookAt(side));
      expect(sample(moved,false,1).book).toEqual(bookAt(delivery.book));
    }
  });

  it('keeps one look and clamps continuous rotation before choosing a stop', () => {
    let w = initialWorld();
    for (const look of ['wrap','top','pair','base'] as Look[]) {
      w = apply(w,{type:'wear',look});
      expect(w.look).toBe(look);
    }
    expect(apply(w,{type:'face',angle:NaN})).toBe(w);
    expect(apply(w,{type:'face',angle:-99}).yaw).toBe(stops[0]);
    expect(apply(w,{type:'face',angle:99}).yaw).toBe(stops[2]);
    expect(nearest(-.1)).toBe(0);
    expect(nearest(.67)).toBe(stops[2]);
  });
});

describe('projection and motion', () => {
  it('selects the same stage pieces on either side', () => {
    for (const s of [-1,1] as const) {
      expect(selectAt(screen({...lampAt(s),z:1.5}),s,s)).toBe('stand');
      expect(selectAt(screen(bookAt(s)),s,s)).toBe('book');
      expect(selectAt({u:.5,v:.55},s,s)).toBe('friend');
      expect(selectAt({u:.5,v:.1},s,s)).toBeNull();
      const preview=sample(initialWorld(),false,1,s*.1);
      expect(preview.stand.x).toEqual(lampAt(s).x);
      expect(preview.world.lamp).toBe(1);
    }
  });

  it('keeps the book, actor and contact masks on the board through each path', () => {
    const rest = sample(initialWorld(),false,1);
    for (const book of [-1,1] as const) {
      for (const clip of ['p0','p1','p2','p3'] as Clip[]) {
        const w={...initialWorld(),book,motion:clip};
        const poses=new Set<number>();
        for (let i=0;i<=100;i++) {
          const frame=sample(w,false,i/100);
          const pose=poseIndex(frame);
          if (pose!==null) poses.add(pose);
          for (const point of [frame.actor,frame.book,frame.stand,...shadows(frame)]) {
            const {u,v}=screen(point);
            if (!(u>0 && u<1 && v>0 && v<1)) throw new Error('Invalid projection');
          }
        }
        expect(Math.max(...poses)).toBeLessThan(6);
        expect(Math.min(...poses)).toBeGreaterThanOrEqual(0);
        expect(poses.size).toBeGreaterThan(0);
        for (const t of [0,1]) {
          const { x,y,z } = sample(w,true,t).actor;
          expect(Math.hypot(x-rest.actor.x, y-rest.actor.y, z-rest.actor.z)).toBeLessThan(1e-6);
        }
      }
    }
  });

  it('pairs the walk direction with the book and opposite leading foot', () => {
    const frame = sample({...initialWorld(),motion:'p2'},false,.5);
    for (const yaw of [-.31,.26,.79]) {
      const side = carrySide(yaw);
      expect(side).toBe(Math.sign(yaw-.26));
      expect(poseIndex({...frame,yaw,cycle:.25})).toBe(side === 1 ? 5 : side === -1 ? 4 : 1);
      expect(poseIndex({...frame,yaw,cycle:.75})).toBe(side === 1 ? 4 : side === -1 ? 5 : 2);
    }
  });

  it('limits both raster scale and backing dimensions', () => {
    expect(backing(320,4,false)).toBe(480);
    expect(backing(360,3,true)).toBe(360);
    expect(backing(1440,3,false)).toBe(960);
    expect(backing(1440,3,true)).toBe(576);
  });
});
