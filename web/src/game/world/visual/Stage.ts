import { CanvasTexture, Mesh, MeshBasicMaterial, MeshPhongMaterial, OrthographicCamera,
  PlaneGeometry, Raycaster, Scene, SRGBColorSpace, Texture, Vector2, WebGLRenderer,
  type Object3D, type WebGLRendererParameters } from 'three';
import roomUrl from '../assets/a1.glb?url';
import { height, portraitSlope, slope, width, type Hit, type Point, type Spot } from '../placement';
import type { Frame } from '../paths';
import { shadows, type Picture, type Pictures } from './FlatView';
import { disposeTree, loadFigure, loadModel } from './models';
import { studio } from './lighting';

function move(node: Object3D, point: Point) {
  node.position.set(point.x, point.z, -point.y);
}

function shared(image?: Picture) {
  const map = new Texture(image);
  map.colorSpace = SRGBColorSpace;
  map.flipY = false;
  map.userData.owned = false; // The illustrated renderer retains the decoded plates.
  if (image) map.needsUpdate = true;
  return map;
}

function textureBytes(scene: Scene) {
  const seen = new Set<Texture>();
  let bytes = 0;
  function count(texture: Texture | null, bpp: number) {
    if (!texture || seen.has(texture)) return;
    seen.add(texture);
    let { width: w, height: h } = texture.image as { width: number; height: number };
    while (true) {
      bytes += w*h*bpp;
      if (!texture.generateMipmaps || (w <= 1 && h <= 1)) break;
      w = Math.max(1, w>>1);
      h = Math.max(1, h>>1);
    }
  }
  scene.traverse(item => {
    if (!(item instanceof Mesh)) return;
    count(item.material.map, 4);
    if ('skeleton' in item) count((item as import('three').SkinnedMesh).skeleton.boneTexture, 16);
  });
  return bytes;
}

export async function createStage(options: WebGLRendererParameters, signal: AbortSignal,
  art: Pictures, shade: HTMLCanvasElement) {
  const [cast, room] = await Promise.allSettled([loadFigure(signal), loadModel(roomUrl,signal)]);
  if (signal.aborted || cast.status !== 'fulfilled' || room.status !== 'fulfilled') {
    if (cast.status === 'fulfilled') cast.value.dispose();
    if (room.status === 'fulfilled') disposeTree(room.value.scene);
    throw new Error('입체 화면을 준비하지 못했어요.');
  }
  const model = cast.value;
  const scene = new Scene();
  const scenery = room.value.scene;
  scene.add(scenery);
  let renderer: WebGLRenderer | undefined;
  try {
    const gl = renderer = new WebGLRenderer(options);
    let failed = false;
    gl.debug.onShaderError = () => { failed = true; };
    const light = studio(gl,scene);
    const camera = new OrthographicCamera(-width/2,width/2,width/2,-width/2,.1,40);
    camera.position.set(0,height+12*slope,12);
    camera.lookAt(0,height,0);
    const stand = scenery.getObjectByName('stand')!;
    const book = scenery.getObjectByName('book')!;
    const fixed = scenery.getObjectByName('set')!;
    const map = shared();
    const backdrop = new MeshBasicMaterial({ map, toneMapped: false });
    const silk = new MeshBasicMaterial({ map:shared(art.get('r0')), toneMapped:false, alphaTest:.26 });
    const paint = new MeshPhongMaterial({
      map:shared(art.get('r1')), vertexColors:true, shininess:27, specular:0x504839,
    });
    paint.color.setScalar(.65);
    // The fixed-lens bake resolves the fine gold tooling at rest. Blend into
    // the lit vertex bake as soon as the book tilts away from this view.
    const resting = { value: 0 };
    paint.onBeforeCompile = shader => {
      shader.uniforms.resting = resting;
      shader.fragmentShader = 'uniform float resting;\n'+shader.fragmentShader
        .replace('#include <map_fragment>', 'vec4 jacket = texture2D(map,vMapUv);')
        .replace('#include <tonemapping_fragment>', `#include <tonemapping_fragment>
          gl_FragColor.rgb = mix(gl_FragColor.rgb, jacket.rgb, resting*jacket.a);`);
    };
    for (const part of [fixed,stand,book]) {
      part.traverse(item => {
        if (!(item instanceof Mesh)) return;
        item.material.dispose();
        item.material = part === fixed ? backdrop : part === stand ? silk : paint;
      });
    }
    scene.add(model.scene);
    model.scene.rotation.x = Math.atan(portraitSlope)-Math.atan(slope);
    const mask = new CanvasTexture(shade);
    mask.colorSpace = SRGBColorSpace;
    const plane = new PlaneGeometry();
    const decals = Array.from({ length: 5 }, () => {
      const decal = new Mesh(plane,new MeshBasicMaterial({
        map: mask, transparent: true, toneMapped: false, depthWrite: false,
      }));
      decal.rotation.x = -Math.PI/2;
      scene.add(decal);
      return decal;
    });
    const ray = new Raycaster();
    const pointer = new Vector2();
    let bytes = 0;
    return {
      draw(frame: Frame, size: number) {
        if (gl.domElement.width !== size) gl.setSize(size,size,false);
        const background = art.backdrop(frame);
        if (background !== map.image) {
          map.image = background;
          map.needsUpdate = true;
          bytes = 0;
        }
        light(frame.night);
        move(stand, frame.stand);
        move(book, frame.book);
        resting.value = Math.max(0,1-5*frame.hold)*(frame.night ? .68 : .96);
        book.rotation.set(.8*frame.hold, -.223+frame.hold*(frame.yaw-.037), 0, 'YXZ');
        move(model.scene, frame.actor);
        model.pose(frame.world.look, frame.yaw, frame.clip, frame.cycle, frame.weight);
        shadows(frame).forEach((s,i) => {
          move(decals[i],s);
          decals[i].scale.set(s.w,s.d,1);
          decals[i].material.opacity = s.opacity;
        });
        gl.render(scene,camera);
        if (failed || !gl.info.render.calls || gl.getContext().isContextLost()) {
          throw new Error('입체 화면을 표시할 수 없어요.');
        }
        bytes ||= textureBytes(scene);
        return { ...gl.info.render, ...gl.info.memory, bytes };
      },
      hit(point: Spot): Hit | null {
        ray.setFromCamera(pointer.set(2*point.u-1,1-2*point.v), camera);
        for (const [item, name] of [[book,'book'],[stand,'stand'],[model.scene,'friend']] as const) {
          if (ray.intersectObject(item).some(hit => hit.object.visible)) return name;
        }
        return null;
      },
      dispose() {
        scene.remove(model.scene);
        model.dispose();
        disposeTree(scene);
        const memory = { ...gl.info.memory };
        gl.dispose();
        return memory;
      },
    };
  } catch (error) {
    scene.remove(model.scene);
    model.dispose();
    disposeTree(scene);
    renderer?.dispose();
    throw error;
  }
}

export type Stage = Awaited<ReturnType<typeof createStage>>;
