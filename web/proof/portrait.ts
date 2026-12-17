import { attachmentSweep, contactSweep } from './contact';
import { Float32BufferAttribute, Mesh, MeshBasicMaterial, OrthographicCamera, Scene, SkinnedMesh, WebGLRenderer } from 'three';
import { FRIENDS, FRIEND_DATA, OUTFITS, type Look } from '../src/components/study/friends';
import { studio } from '../src/game/world/visual/lighting';
import { loadFigure, loadKit } from '../src/game/world/visual/models';
import { layers, drawLayer, portraitSize, type ModelId } from '../src/game/world/visual/portraits';
import type { Clip } from '../src/game/world/state';

export const list = FRIENDS.map(friend => ({ friend, ...FRIEND_DATA[friend] }));
export const clothes: Look[] = ['basic', 'crown', ...OUTFITS.map(o => o.id)];
export const labels = ['기본', '왕관', ...OUTFITS.map(o => o.label)];

async function bitmap(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

// 화면에서 같은 색으로 맞닿은 발톱도 서로 다른 표면이다. 실제로 이어진 삼각형끼리
// 묶되 UV 때문에 나뉜 정점은 위치와 바탕색이 같을 때 이어 준다.
function pawMask(base: SkinnedMesh) {
  const geo = base.geometry;
  const position = geo.getAttribute('position'), color = geo.getAttribute('color');
  const joints = geo.getAttribute('skinIndex');
  const parent = Int32Array.from({ length: position.count }, (_, i) => i);
  function root(i: number) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  const corners = geo.getIndex()!;
  for (let i = 0; i < corners.count; i += 3) {
    const a = root(corners.getX(i));
    parent[root(corners.getX(i + 1))] = a;
    parent[root(corners.getX(i + 2))] = a;
  }
  const paws: number[] = [];
  const points = new Map<string, number>();
  for (let i = 0; i < position.count; i++) {
    const joint = joints.getX(i);
    if (!/^(Paw|Foot)[LR]$/.test(base.skeleton.bones[joint].name)) continue;
    paws.push(i);
    const key = [joint, position.getX(i), position.getY(i), position.getZ(i),
      color.getX(i), color.getY(i), color.getZ(i)].join('/');
    const other = points.get(key);
    if (other !== undefined) parent[root(i)] = root(other);
    points.set(key, i);
  }
  const regions = new Map<number, number>();
  const mask = new Float32BufferAttribute(new Float32Array(position.count * 3), 3);
  for (const i of paws) {
    const part = root(i);
    if (!regions.has(part)) regions.set(part, regions.size + 1);
    const n = regions.get(part)!;
    mask.setXYZ(i, (n & 7) / 7, ((n >> 3) & 7) / 7, ((n >> 6) & 7) / 7);
  }
  return mask;
}

export async function album(size: number, padding = 1) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(size, size);
  const scene = new Scene();
  const lighting = studio(renderer, scene);
  const unlit = new MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const cover = new MeshBasicMaterial({ color: 0 });
  const controller = new AbortController();
  const signal = controller.signal;
  const kit = await loadKit(signal);
  const page = document.createElement('canvas');
  page.width = page.height = size;
  const ctx = page.getContext('2d')!;
  return {
    async model(id: ModelId) {
      const model = await loadFigure(signal, id);
      scene.add(model.scene);
      const camera = new OrthographicCamera(-1, 1, 1, -1, .1, 50);
      return {
        soles:()=>contactSweep(model),
        fittings:()=>attachmentSweep(model,kit,clothes),
        draw(look: Look, yaw = 0, clip: Clip | null = null, position = 0, night = false) {
          const span = portraitSize(id, look)/2;
          const height = span*2*.48/1.055;
          const half = span*padding;
          camera.left = camera.bottom = -half;
          camera.top = camera.right = half;
          camera.updateProjectionMatrix();
          camera.position.set(0, height + 12*.155, 12);
          camera.lookAt(0, height, 0);
          model.dress(look, kit);
          model.pose(yaw, clip, position);
          lighting(night);
          renderer.render(scene, camera);
          return renderer.domElement;
        },
        // 직전 자세에서 양쪽 손발의 영역만 그린다. 다른 부위에 가려진 부분은 검은색으로 둔다.
        pawRegions() {
          const base = model.scene.getObjectByName('base') as SkinnedMesh;
          const geo = base.geometry;
          const colors = geo.getAttribute('color');
          if (!geo.hasAttribute('paws')) geo.setAttribute('paws', pawMask(base));
          const restore = new Map<Mesh, Mesh['material']>();
          try {
            geo.setAttribute('color', geo.getAttribute('paws'));
            model.scene.traverse(node => {
              if (!(node instanceof Mesh)) return;
              restore.set(node, node.material);
              node.material = node === base ? unlit : cover;
            });
            renderer.render(scene, camera);
            return renderer.domElement;
          } finally {
            geo.setAttribute('color', colors);
            restore.forEach((material, node) => { node.material = material; });
          }
        },
        async flat(look: Look, frame = -1) {
          const images = await Promise.all(layers(id, look, frame >= 0).map(bitmap));
          ctx.clearRect(0,0,size,size);
          for (const image of images) drawLayer(ctx, image, frame, size/2, size/2, size);
          return page;
        },
        reference(look: Look) { return bitmap('/reference/' + id + (look === 'crown' ? '-star' : '') + '.png'); },
        remove() { scene.remove(model.scene); model.dispose(); },
      };
    },
    dispose() {
      controller.abort();
      unlit.dispose();
      cover.dispose();
      kit.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
