import { Matrix4, Vector3, type SkinnedMesh } from 'three';
import { turns, measurements, portraitSize } from '../src/game/world/visual/portraits';
import { portraitSlope } from '../src/game/world/placement';
import type { Actor, Kit } from '../src/game/world/visual/models';
import type { Look } from '../src/components/study/friends';

// 움직이는 관절을 기준으로 측정한다. 입고 벗는 도중의 자세도 다음 옷으로 넘어가면 안 된다.
export function attachmentSweep(model:Actor,kit:Kit,looks:Look[]) {
  const mounted = new Matrix4();
  let worst=0, count=0;
  for (const look of looks) {
    if (look==='basic') continue;
    model.dress(look,kit);
    const name=measurements[model.id].fits[look][0];
    const piece=model.scene.getObjectByName(name);
    const bone=model.scene.getObjectByName(['hat','crown','ribbon'].includes(look)?'Head':'Body');
    if (!piece || !bone || !bone.getObjectById(piece.id)) return {ok:false,look};
    function relative() {
      model.scene.updateMatrixWorld(true);
      return mounted.copy(bone!.matrixWorld).invert().multiply(piece!.matrixWorld);
    }
    const origin=relative().clone();
    for (const clip of ['p0','p1','p2','p3'] as const) {
      for (const [i,yaw] of turns.entries()) {
        model.pose(yaw,clip,[.18,.36,.51,.72,.83][i]);
        const delta=relative().elements.map((n,j)=>Math.abs(n-origin.elements[j]));
        worst=Math.max(worst,...delta);
        count++;
      }
    }
  }
  model.dress('basic',kit);
  model.pose(0,null,0);
  return {ok:worst<1e-5,count,drift:worst};
}

export function contactSweep(model:Actor) {
  const mesh=model.scene.getObjectByName('base') as SkinnedMesh;
  const skin=mesh.geometry.getAttribute('skinIndex');
  const legs=['FootL','FootR'].map(name=>{
    const index=mesh.skeleton.bones.findIndex(b=>b.name===name);
    return Array.from({length:skin.count},(_,i)=>i).filter(i=>skin.getX(i)===index);
  });
  const p=new Vector3();
  let gap=0, count=0;
  const side=256;
  const floor=measurements[model.id].size[2];
  for (const yaw of turns) {
    model.pose(yaw,null,0);
    model.scene.updateMatrixWorld(true);
    mesh.skeleton.update();
    for (const indices of legs) {
      if (!indices.length) continue;
      let low=Infinity;
      for (const i of indices) {
        mesh.getVertexPosition(i,p).applyMatrix4(mesh.matrixWorld);
        low=Math.min(low,p.y-p.z*portraitSlope);
      }
      count++;
      gap=Math.max(gap,(low-floor)*side/portraitSize(model.id,'basic')/Math.hypot(1,portraitSlope));
    }
  }
  return {ok:count===turns.length*2 && gap<=2,count,maxGap:+gap.toFixed(3)};
}
