import { AnimationMixer, LoopOnce, Mesh, SkinnedMesh, type AnimationAction, type Object3D,
  type Material, type Texture, type BufferGeometry, type Skeleton } from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import url from '../assets/a0.glb?url';
import type { Clip, Look } from '../state';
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
  const data = await response.arrayBuffer();
  signal.throwIfAborted();
  const model = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data, '');
  if (signal.aborted) {
    disposeTree(model.scene);
    signal.throwIfAborted();
  }
  return model;
}

export function figure({ scene, animations }: GLTF) {
  const mixer = new AnimationMixer(scene);
  const clips = new Map(animations.map(c => [c.name, mixer.clipAction(c)]));
  const base = scene.getObjectByName('base') as SkinnedMesh;
  const colors = base.geometry.getAttribute('color');
  const paint = finish((base.material as import('three').MeshStandardMaterial).map!);
  scene.traverse(node => {
    if (!(node instanceof Mesh)) return;
    node.material.dispose();
    node.material = paint;
    node.frustumCulled = false;
  });
  let action: AnimationAction | undefined;
  let look: Look | undefined;
  return {
    scene,
    pose(next: Look, yaw: number, clip: Clip | null, progress: number, weight = 1) {
      if (look !== next) {
        for (const name of ['top', 'pair', 'wrap']) scene.getObjectByName(name)!.visible = next === name;
        base.geometry.setAttribute('color', next === 'top' ? base.geometry.getAttribute('color_1') : colors);
        look = next;
      }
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
      mixer.stopAllAction();
      mixer.uncacheRoot(scene);
      disposeTree(scene);
    },
  };
}

export async function loadFigure(signal: AbortSignal) {
  const model = await loadModel(url, signal);
  try { return figure(model); }
  catch (error) { disposeTree(model.scene); throw error; }
}
