import { CanvasTexture, Mesh, MeshBasicMaterial, MeshPhongMaterial, OrthographicCamera,
  PlaneGeometry, Raycaster, Scene, SRGBColorSpace, Texture, Vector2, WebGLRenderer,
  type Object3D, type WebGLRendererParameters } from 'three';
import { height, portraitSlope, rise, slope, width, type Hit, type Spot } from '../placement';
import { type Frame, type Placed, type Puppet } from '../paths';
import { plate, shadows, type Picture, type Pictures } from './FlatView';
import { asset, disposeTree, loadFigure, loadKit, loadModel, type Actor, type Kit } from './models';
import { measurements, portraitSize, type ModelId } from './portraits';
import { studio } from './lighting';

const altitude = width*.75;
const overhead = Math.atan(slope);
function position(node: Object3D, p: Spot, depth: number) {
  node.position.set((p.u-.5)*width,(.5-p.v)*altitude,depth*15);
}

function shared(image?: Picture | HTMLCanvasElement) {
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
    if (!texture?.image || seen.has(texture)) return;
    seen.add(texture);
    let { width: w, height: h } = texture.image as { width: number; height: number };
    while (true) {
      bytes += w*h*bpp;
      if (!texture.generateMipmaps || (w <= 1 && h <= 1)) break;
      w = Math.max(1, w>>1);
      h = Math.max(1, h>>1);
    }
  }
  if (scene.background instanceof Texture) count(scene.background, 4);
  scene.traverse(item => {
    if (!(item instanceof Mesh)) return;
    count(item.material.map, 4);
    if ('skeleton' in item) count((item as import('three').SkinnedMesh).skeleton.boneTexture, 16);
  });
  return bytes;
}

function cupboard(root: Object3D, objects: Map<string,Object3D>) {
  for (const child of root.children) {
    const name=child.name==='book'?'f10':child.name;
    if (!name.startsWith('f')) continue;
    objects.set(name,child);
    const material=new MeshPhongMaterial({vertexColors:true,map:shared(),shininess:23,specular:0x47372a});
    material.color.setScalar(.65);
    child.traverse(node=>{
      if (!(node instanceof Mesh)) return;
      node.material.dispose();
      node.material=material;
    });
    child.userData.surface=material;
    // 정면에서는 같은 렌즈로 찍은 세부 무늬를 쓰고 돌아가는 면에는 구운 색을 쓴다.
    const rest={value:0};
    child.userData.rest=rest;
    material.onBeforeCompile=shader=>{
      shader.uniforms.rest=rest;
      shader.fragmentShader='uniform float rest;\n'+shader.fragmentShader
        .replace('#include <map_fragment>','vec4 pigment = texture2D(map,vMapUv*.5);')
        .replace('#include <tonemapping_fragment>',`#include <tonemapping_fragment>
          gl_FragColor.rgb = mix(gl_FragColor.rgb,pigment.rgb,rest*pigment.a);`);
    };
  }
}

function setMap(map: Texture, image: Picture | HTMLCanvasElement) {
  if (map.image!==image) {
    map.image=image;
    map.needsUpdate=true;
  }
}

function piece(node: Object3D, p: Placed, frame: Frame, art: Pictures) {
  node.visible=true;
  position(node,p,p.depth);
  const scale=width*p.span/2.32;
  node.position.y+=width*p.span*p.lift;
  node.scale.setScalar(scale);
  const book=p.id==='m09';
  node.rotation.set(overhead+(book?p.tilt*.8:0),-.18+p.turn*Math.PI/2,book?0:p.tilt);
  const surface:MeshPhongMaterial=node.userData.surface;
  setMap(surface.map!,art.get(plate(p.key)));
  node.userData.rest.value=Math.max(0,1-Math.abs(p.turn)*7-Math.abs(p.tilt)*5)*(frame.night ? .59:.97);
}

function person(model: Actor, a: Puppet, clothing?: Kit) {
  model.dress(a.look,clothing);
  const scale=width*a.span/portraitSize(a.id,a.look);
  position(model.scene,a,a.depth);
  model.scene.position.y+=width*a.span*a.lift-scale*measurements[a.id].size[2]/Math.hypot(1,portraitSlope);
  model.scene.scale.setScalar(scale);
  model.scene.rotation.x=Math.atan(portraitSlope);
  model.pose(a.yaw,a.clip,a.cycle,a.weight);
}

export function createStage(options: WebGLRendererParameters, signal: AbortSignal,
  art: Pictures, shade: HTMLCanvasElement, low: boolean) {
  const scene=new Scene();
  const gl=new WebGLRenderer(options);
  const light=studio(gl,scene);
  const camera=new OrthographicCamera(-width/2,width/2,altitude/2,-altitude/2,.1,110);
  camera.position.set(0,0,64);
  const ray=new Raycaster();
  const pointer=new Vector2();
  let failed=false;
  gl.debug.onShaderError=()=>{ failed=true; };
  const figures=new Map<ModelId,Actor>();
  const objects=new Map<string,Object3D>();
  let fixed: Object3D | undefined;
  let kit: Kit | undefined;
  let closed=false;
  const map=shared();
  const background=new MeshBasicMaterial({map,toneMapped:false,depthWrite:false});
  const mask=new CanvasTexture(shade);
  mask.colorSpace=SRGBColorSpace;
  const plane=new PlaneGeometry();
  const decals=Array.from({length:17},()=>{
    const decal=new Mesh(plane,new MeshBasicMaterial({
      map:mask, transparent:true, toneMapped:false, depthWrite:false,
    }));
    scene.add(decal);
    return decal;
  });
  const hits=new Map<Object3D,Hit>();
  let memory:{ geometries:number; textures:number }|undefined;
  let bytes=0;
  let signature='';

  function ensure(frame: Frame) {
    const tasks: Promise<void>[]=[];
    const usingKit=frame.actors.some(a=>a.look!=='basic');
    for (const [id,m] of figures) {
      if (!frame.actors.some(a=>a.id===id)) {
        scene.remove(m.scene);
        m.dispose();
        figures.delete(id);
      }
    }
    for (const {id} of frame.actors) if (!figures.has(id)) tasks.push(
      loadFigure(signal,id).then(m=>{
        if (closed) { m.dispose(); return; }
        figures.set(id,m);
        scene.add(m.scene);
      }));
    if (usingKit && !kit) tasks.push(loadKit(signal).then(k=>{ if (closed) k.dispose(); else kit=k; }));
    if (!fixed && !frame.display.portrait) tasks.push(loadModel(asset('a1'),signal).then(({scene:room})=>{
      if (closed) { disposeTree(room); return; }
      scene.add(room);
      fixed=room.getObjectByName('set')!;
      fixed.position.y=-height*rise;
      fixed.rotation.x=overhead;
      fixed.traverse(node=>{
        if (!(node instanceof Mesh)) return;
        node.material.dispose();
        node.material=background;
        node.renderOrder=-1;
      });
      cupboard(room,objects);
    }));
    if (!objects.has('f0') && frame.objects.some(o=>o.key!=='f10')) tasks.push(
      loadModel(asset('a2'),signal).then(({scene:pieces})=>{
        if (closed) { disposeTree(pieces); return; }
        cupboard(pieces,objects);
        scene.add(pieces);
      }));
    if (tasks.length) return Promise.all(tasks);
  }

  return {
    ensure,
    draw(frame: Frame, size: number) {
      if (gl.domElement.width!==size) gl.setSize(size,Math.round(size*.75),false);
      const image=art.backdrop(frame);
      if (map.image!==image) bytes=0;
      setMap(map,image);
      light(frame.night);
      hits.clear();
      // 작은 기기에서는 고정 렌즈로 찍은 배경만 채우고 움직일 수 있는 물건에 예산을 쓴다.
      const screen=low || !!frame.display.portrait;
      if (fixed) fixed.visible=!screen;
      // A screen quad and the room model use opposite vertical UV origins. Share the decoded bitmap.
      map.offset.y=screen?1:0;
      map.repeat.y=screen?-1:1;
      scene.background=screen ? map : null;
      objects.forEach((node,id)=>{
        if (node.visible && !frame.objects.some(o=>o.key===id)) {
          const surface:MeshPhongMaterial=node.userData.surface;
          surface.map?.dispose();
          surface.map=shared();
        }
        node.visible=false;
      });
      for (const p of frame.objects) {
        const node=objects.get(p.key)!;
        piece(node,p,frame,art);
        hits.set(node,p.id);
      }
      for (const a of frame.actors) {
        const model=figures.get(a.id)!;
        person(model,a,kit);
        hits.set(model.scene,a.index);
      }
      if (kit && frame.actors.every(a=>a.look==='basic')) {
        kit.dispose();
        kit=undefined;
      }
      const stains=shadows(frame);
      decals.forEach((decal,i)=>{
        const shadow=stains[i];
        decal.visible=!!shadow;
        if (!shadow) return;
        position(decal,shadow,shadow.depth);
        decal.scale.set(width*shadow.width,width*shadow.width*.268,1);
        decal.material.opacity=shadow.opacity;
      });
      const next=frame.actors.map(a=>a.id+a.look).join()+frame.objects.map(o=>o.key).join();
      if (signature!==next) {
        signature=next;
        bytes=0;
        let triangles=0, calls=0;
        scene.traverseVisible(node=>{
          if (!(node instanceof Mesh)) return;
          calls++;
          triangles+=(node.geometry.index?.count??node.geometry.getAttribute('position').count)/3;
        });
        if (triangles>(low?40000:80000) || calls>(low?26:45)) return null;
      }
      gl.render(scene,camera);
      if (failed || !gl.info.render.calls || gl.getContext().isContextLost()) {
        throw new Error('입체 화면을 표시할 수 없어요.');
      }
      bytes ||= textureBytes(scene);
      return { ...gl.info.render,...gl.info.memory,bytes };
    },
    hit(point: Spot): Hit | null {
      ray.setFromCamera(pointer.set(2*point.u-1,1-2*point.v),camera);
      let closest=Infinity;
      let result:Hit|null=null;
      for (const [node,id] of hits) {
        const target=ray.intersectObject(node).find(x=>x.object.visible);
        if (target && target.distance<closest) {
          closest=target.distance;
          result=id;
        }
      }
      return result;
    },
    dispose() {
      if (memory) return memory;
      closed=true;
      for (const model of figures.values()) { scene.remove(model.scene); model.dispose(); }
      kit?.dispose();
      figures.clear();
      objects.clear();
      hits.clear();
      disposeTree(scene);
      if (!fixed) { map.dispose(); background.dispose(); }
      memory={...gl.info.memory};
      gl.dispose();
      return memory;
    },
  };
}
export type Stage = ReturnType<typeof createStage>;
