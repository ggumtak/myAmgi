import { AnimationMixer, Group, LoopOnce, Mesh, SkinnedMesh, type AnimationAction, type Object3D,
  type Material, type Texture, type BufferGeometry, type Skeleton } from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { Look } from '../../../components/study/friends';
import type { Clip } from '../state';
import { measurements, type ModelId } from './portraits';

const urls = import.meta.glob<string>('../assets/*.glb', { eager: true, import: 'default', query: '?url&no-inline' });
export const asset = (name: string) => urls['../assets/' + name + '.glb'];
import { finish } from './lighting';

export function disposeTree(root: Object3D) {
  const textures = new Set<Texture>();
  const materials = new Set<Material & { map?: Texture | null }>();
  const geometry = new Set<BufferGeometry>();
  const skins = new Set<Skeleton>();
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    geometry.add(node.geometry);
    for (const mat of [node.material].flat()) materials.add(mat);
    if (node instanceof SkinnedMesh) skins.add(node.skeleton);
  });
  geometry.forEach(g => g.dispose());
  skins.forEach(s => s.dispose());
  materials.forEach(m => {
    if (m.map) textures.add(m.map);
    m.dispose();
  });
  textures.forEach(tex => {
    tex.dispose();
    if (tex.userData.owned !== false && typeof ImageBitmap !== 'undefined' && tex.image instanceof ImageBitmap) {
      tex.image.close();
    }
  });
  root.clear();
}

export async function loadModel(source: string, signal: AbortSignal) {
  const response = await fetch(source, { signal });
  if (!response.ok) throw new Error('모형을 불러올 수 없어요.');
  const data = source.endsWith('.glb.pack')
    ? await new Response(response.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    : await response.arrayBuffer();
  signal.throwIfAborted();
  const model = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data, '');
  if (signal.aborted) {
    disposeTree(model.scene);
    signal.throwIfAborted();
  }
  return model;
}

function surface(root: Object3D) {
  let paint: ReturnType<typeof finish> | undefined;
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    paint ??= finish(node.material.map);
    node.material.dispose();
    node.material = paint;
    node.frustumCulled = false;
  });
}

// 한 무대에서 같은 옷을 입어도 표면, 정점과 조명 지도는 한 번만 만든다.
export async function loadKit(signal: AbortSignal) {
  const { scene } = await loadModel(asset('kit'), signal);
  surface(scene);
  return {
    attach(id: ModelId, look: Look, actor: Object3D) {
      if (look === 'basic' || id === 'reader') return;
      const [name, ...matrix] = measurements[id].fits[look];
      const mount = new Group();
      mount.position.fromArray(matrix);
      mount.quaternion.fromArray(matrix, 3).normalize();
      mount.scale.fromArray(matrix, 7);
      mount.add(scene.getObjectByName(name)!.clone());
      const head = look === 'crown' || look === 'hat' || look === 'ribbon';
      actor.updateMatrixWorld(true);
      const bone = actor.getObjectByName(head ? 'Head' : 'Body')!;
      bone.attach(mount);
      return mount;
    },
    dispose() { disposeTree(scene); },
  };
}

export type Kit = Awaited<ReturnType<typeof loadKit>>;
export type Actor = ReturnType<typeof figure>;

function figure({ scene, animations }: GLTF, id: ModelId) {
  const mixer = new AnimationMixer(scene);
  const clips = new Map(animations.map(c => [c.name, mixer.clipAction(c)]));
  const base = scene.getObjectByName('base') as SkinnedMesh;
  const charm = scene.getObjectByName('charm');
  const colors = base.geometry.getAttribute('color');
  const normal = colors.clone();
  const royal = base.geometry.getAttribute('color_1');
  surface(scene);
  let action: AnimationAction | undefined;
  let look: Look | undefined;
  let mount: Object3D | undefined;
  return {
    id, scene,
    dress(next: Look, kit?: Kit) {
      if (look === next) return;
      if (next !== 'basic' && !kit) throw new Error('옷을 준비하고 있어요.');
      action?.stop();
      action = undefined;
      mixer.update(0);
      mount?.removeFromParent();
      const parent = scene.parent;
      scene.updateMatrix();
      const before = scene.matrix.clone();
      scene.removeFromParent();
      scene.position.setScalar(0);
      scene.quaternion.identity();
      scene.scale.setScalar(1);
      if (charm) charm.visible = next !== 'crown';
      if ((look==='crown') !== (next==='crown')) {
        const palette=next==='crown'?royal:normal;
        for (let i=0;i<colors.count;i++)
          colors.setXYZW(i,palette.getX(i),palette.getY(i),palette.getZ(i),palette.getW(i));
        colors.needsUpdate=true;
      }
      mount = kit?.attach(id, next, scene);
      before.decompose(scene.position, scene.quaternion, scene.scale);
      parent?.add(scene);
      look = next;
    },
    pose(yaw: number, clip: Clip | null, progress: number, weight = 1) {
      scene.rotation.y = yaw;
      const selected = clip ? clips.get(clip) : undefined;
      if (action !== selected) {
        action?.stop();
        action = selected;
        if (action) {
          action.reset().setLoop(LoopOnce, 1).play();
          action.paused = true;
          action.clampWhenFinished = true;
        }
      }
      if (action) {
        action.time = action.getClip().duration * progress;
        action.setEffectiveWeight(weight);
      }
      mixer.update(0);
    },
    dispose() {
      mount?.removeFromParent();
      mixer.stopAllAction();
      mixer.uncacheRoot(scene);
      disposeTree(scene);
    },
  };
}

export async function loadFigure(signal: AbortSignal, id: ModelId) {
  const model = await loadModel(asset(id), signal);
  try { return figure(model, id); }
  catch (error) { disposeTree(model.scene); throw error; }
}
