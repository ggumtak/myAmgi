import { OrthographicCamera, Scene, WebGLRenderer } from 'three';
import { studio } from '../src/game/world/visual/lighting';
import { loadFigure } from '../src/game/world/visual/models';
import type { Clip, Look } from '../src/game/world/state';
import { contactSweep } from './contact';
export { moments } from './moments';

export async function portrait(size: number) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  renderer.setSize(size, size);
  const scene = new Scene();
  const span = 3.321*1.055/2;
  const height = 3.321*.48;
  const camera = new OrthographicCamera(-span, span, span, -span, .1, 50);
  camera.position.set(0, height + 12*.155, 12);
  camera.lookAt(0, height, 0);
  studio(renderer, scene);
  const model = await loadFigure(new AbortController().signal);
  scene.add(model.scene);
  return {
    contact: () => contactSweep(model),
    draw(look: Look, yaw = 0, clip: Clip | null = null, position = 0) {
      model.pose(look, yaw, clip, position);
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL();
    },
    dispose() {
      model.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
