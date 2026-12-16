import { Vector3, type SkinnedMesh } from 'three';
import { initialWorld } from '../src/game/world/state';
import { sample } from '../src/game/world/paths';
import { portraitSlope, rise, slope, stops, width } from '../src/game/world/placement';
import { shadows } from '../src/game/world/visual/FlatView';
import type { loadFigure } from '../src/game/world/visual/models';

// Project the real skinned soles through the room lens. Compare against
// each foot's own shadow, excluding the deliberately lifted foot.
export function contactSweep(model: Awaited<ReturnType<typeof loadFigure>>) {
  const actor = model.scene;
  const mesh = actor.getObjectByName('base') as SkinnedMesh;
  const skin = mesh.geometry.getAttribute('skinIndex');
  const legs = ['FootL','FootR'].map(name => {
    const joint = mesh.skeleton.bones.findIndex(b => b.name === name);
    const indices = Array.from({ length: skin.count }, (_, i) => i).filter(i => skin.getX(i) === joint);
    if (!indices.length) throw new Error('Missing foot vertices');
    return indices;
  });
  const p = new Vector3();
  const side = 354;
  let gap = 0, offset = 0, count = 0;
  actor.rotation.x = Math.atan(portraitSlope) - Math.atan(slope);
  for (const yaw of stops) {
    for (const book of [-1,1] as const) {
      for (let i=0; i<=144; i++) {
        const f = sample({ ...initialWorld(), yaw, book, motion:'p2' }, false, i/144);
        const { x,y,z } = f.actor;
        model.pose('base',f.yaw,f.clip,f.cycle,f.weight);
        actor.position.set(x,z,-y);
        actor.updateMatrixWorld(true);
        mesh.skeleton.update();
        const masks = shadows(f);
        const step = Math.sin(2*Math.PI*f.cycle);
        for (const [j,indices] of legs.entries()) {
          if ((j === 0 ? -1 : 1)*step > .001) continue;
          const shadow = masks[j+1];
          let low = Infinity, dx = 0;
          for (const index of indices) {
            mesh.getVertexPosition(index,p);
            p.applyMatrix4(mesh.matrixWorld);
            const height = (p.y-shadow.z-slope*(p.z+shadow.y))*rise;
            if (height < low) { low = height; dx = p.x-shadow.x; }
          }
          gap = Math.max(gap,low*side/width);
          offset = Math.max(offset,2*Math.abs(dx)/shadow.w);
          count++;
        }
      }
    }
  }
  return { ok: gap <= 2 && offset <= 1, side, count, maxGap: +gap.toFixed(3), radiusFraction: +offset.toFixed(3) };
}
