import { attachmentSweep, contactSweep } from './contact';
import { OrthographicCamera, Scene, WebGLRenderer } from 'three';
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

export async function album(size: number) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(size, size);
  const scene = new Scene();
  const lighting = studio(renderer, scene);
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
      return {
        soles:()=>contactSweep(model),
        fittings:()=>attachmentSweep(model,kit,clothes),
        draw(look: Look, yaw = 0, clip: Clip | null = null, position = 0, night = false) {
          const span = portraitSize(id, look)/2;
          const height = span*2*.48/1.055;
          const camera = new OrthographicCamera(-span, span, span, -span, .1, 50);
          camera.position.set(0, height + 12*.155, 12);
          camera.lookAt(0, height, 0);
          model.dress(look, kit);
          model.pose(yaw, clip, position);
          lighting(night);
          renderer.render(scene, camera);
          return renderer.domElement;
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
      kit.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
