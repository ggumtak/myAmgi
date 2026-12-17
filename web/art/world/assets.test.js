import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { difference, faceEdges, detachedPixels, pawSpots } from '../../proof/fidelity.mjs';

const source=new URL('../../src/game/world/assets/',import.meta.url);
const read=name=>readFileSync(new URL(name,source));

function dimensions(b) {
  expect(b.toString('ascii',0,4)).toBe('RIFF');
  expect(b.readUInt32LE(4)+8).toBe(b.length);
  expect(b.toString('ascii',8,12)).toBe('WEBP');
  if (b.toString('ascii',12,16)==='VP8 ') {
    return [b.readUInt16LE(26)&16383,b.readUInt16LE(28)&16383];
  }
  expect(b.toString('ascii',12,16)).toBe('VP8X');
  expect(b[20]&2).toBe(0);
  return [b.readUIntLE(24,3)+1,b.readUIntLE(27,3)+1];
}

async function model(name) {
  const b=read(name);
  expect(b.toString('ascii',0,4)).toBe('glTF');
  expect(b.readUInt32LE(4)).toBe(2);
  expect(b.readUInt32LE(8)).toBe(b.length);
  const end=20+b.readUInt32LE(12);
  const json=JSON.parse(b.toString('utf8',20,end));
  const bin=b.subarray(end+8);
  expect(json.buffers.every(buffer=>!buffer.uri)).toBe(true);
  expect(json.extensionsRequired).toContain('EXT_meshopt_compression');
  await MeshoptDecoder.ready;
  const views=json.bufferViews.map(view=>{
    const packed=view.extensions?.EXT_meshopt_compression;
    if (!packed) return bin.subarray(view.byteOffset,view.byteOffset+view.byteLength);
    const {count,byteStride,byteOffset=0,byteLength,mode,filter}=packed;
    const data=new Uint8Array(count*byteStride);
    expect(data.byteLength).toBe(view.byteLength);
    MeshoptDecoder.decodeGltfBuffer(data,count,byteStride,bin.subarray(byteOffset,byteOffset+byteLength),mode,filter);
    return data;
  });
  const bytes=i=>{
    const a=json.accessors[i];
    const offset=a.byteOffset || 0;
    const stride=json.bufferViews[a.bufferView].byteStride || (a.componentType===5123?2:4);
    return views[a.bufferView].subarray(offset,offset+a.count*stride);
  };
  for (const m of json.meshes) {
    for (const p of m.primitives) {
      const index=bytes(p.indices);
      const count=json.accessors[p.attributes.POSITION].count;
      expect(json.accessors[p.indices].componentType).toBe(5123);
      expect(new Uint16Array(index.buffer,index.byteOffset,index.byteLength/2).every(x=>x<count)).toBe(true);
    }
  }
  return {json,views,bytes};
}

// Check the packed atlas, after UV quantization. Test positive-area
// intersections only. Adjacent triangles are expected to share edges.
function checkCharts({json,bytes}) {
  const cells=new Map();
  const words=i=>{
    const data=bytes(i);
    expect(json.accessors[i].componentType).toBe(5123);
    return new Uint16Array(data.buffer,data.byteOffset,data.byteLength/2);
  };
  function separated(a,b) {
    return a.some(([x,y],i)=>{
      const [u,v]=a[(i+1)%3];
      const cross=([j,k])=>(j-x)*(v-y)-(k-y)*(u-x);
      const sign=Math.sign(cross(a[(i+2)%3]));
      return !sign || b.every(p=>sign*cross(p)<=0);
    });
  }
  for (const mesh of json.meshes) {
    const p=mesh.primitives[0];
    const index=words(p.indices), uv=words(p.attributes.TEXCOORD_0);
    for (let i=0;i<index.length;i+=3) {
      const face=[...index.subarray(i,i+3)].map(j=>[uv[2*j],uv[2*j+1]]);
      const xs=face.map(([x])=>x>>8), ys=face.map(([,y])=>y>>8);
      for (let x=Math.min(...xs);x<=Math.max(...xs);x++) {
        for (let y=Math.min(...ys);y<=Math.max(...ys);y++) {
          const key=x+2048*y;
          const bin=cells.get(key) || [];
          for (const other of bin) {
            if (!separated(face,other) && !separated(other,face)) throw new Error(
              'Overlapping UVs '+JSON.stringify([json.meshes.indexOf(mesh), face, other]));
          }
          bin.push(face);
          cells.set(key,bin);
        }
      }
    }
  }
}

const fits=JSON.parse(read('fit.json'));
const centers=JSON.parse(read('centers.json'));
const ids=Object.keys(fits);
const names=['crown','ribbon','scarf','hat','cape','wings'];

describe('world assets',()=>{
  it.each(ids)('decodes the packed poses and fitted look for %s',async id=>{
    const packed=await model(id+'.glb');
    checkCharts(packed);
    const {json,views,bytes}=packed;
    expect(json.images).toHaveLength(1);
    const side=id==='reader'?256:384;
    expect(dimensions(views[json.images[0].bufferView])).toEqual([side,side]);
    expect(json.animations.map(a=>a.name).sort()).toEqual(['p0','p1','p2','p3']);
    const joints=json.skins[0].joints;
    const bones=joints.map(i=>json.nodes[i].name);
    expect(bones).toEqual(expect.arrayContaining(['Body','Head','PawL','PawR','FootL','FootR','EyeL','EyeR']));
    for (const clip of json.animations) {
      expect(clip.channels.some(c=>json.nodes[c.target.node].name==='Head')).toBe(true);
      expect(clip.channels.every(c=>joints.includes(c.target.node))).toBe(true);
      expect(clip.samplers.every(s=>json.accessors[s.input].min[0]===0)).toBe(true);
      if (clip.name==='p2') {
        for (const name of id==='reader'?['FootL','FootR']:['FootL','FootR','PawL','PawR']) {
          expect(clip.channels.some(c=>json.nodes[c.target.node].name===name && c.target.path==='translation')).toBe(true);
        }
      }
    }
    const skin=json.nodes.filter(n=>n.skin===0);
    expect(skin.map(n=>n.name)).toContain('base');
    for (const node of skin) {
      const p=json.meshes[node.mesh].primitives[0];
      const a=p.attributes;
      const indices=bytes(a.JOINTS_0);
      expect(indices.every(j=>j<joints.length)).toBe(true);
      // 조명을 보정한 밝은 털이 눈의 반짝임으로 바뀌면 작은 흰 얼룩이 생긴다.
      for (const layer of [a.COLOR_0,a.COLOR_1]) {
        if (layer==null) continue;
        const color=bytes(layer);
        expect(color.length).toBe(indices.length);
        const stray=color.findIndex((r,i)=>i%4===0 && Math.min(r,color[i+1],color[i+2])>255*.99
          && !/^Eye[LR]$/.test(bones[indices[i]]));
        expect(stray).toBe(-1);
      }
      expect(bytes(a.WEIGHTS_0).every((x,i)=>x===(i%4===0?255:0))).toBe(true);
      if (node.name==='base' && id!=='reader') {
        const front=bytes(a.COLOR_0),alternate=bytes(a.COLOR_1);
        expect(front.some((x,i)=>x!==alternate[i])).toBe(true);
      }
    }
  });

  it('keeps a single smooth shell across the two colours of the fox tail',async()=>{
    const {json,bytes}=await model('fox.glb');
    const base=json.nodes.find(node=>node.name==='base');
    const {attributes:a,indices}=json.meshes[base.mesh].primitives[0];
    const tail=json.skins[0].joints.findIndex(i=>json.nodes[i].name==='Tail');
    const joint=bytes(a.JOINTS_0), raw=bytes(indices);
    const corners=new Uint16Array(raw.buffer,raw.byteOffset,raw.byteLength/2);
    // UV와 색상 때문에 나눈 정점은 위치와 법선이 모두 같을 때만 다시 잇는다.
    function field(index) {
      const data=bytes(index), stride=data.length/json.accessors[index].count;
      return i=>data.subarray(i*stride,(i+1)*stride).join(',');
    }
    const position=field(a.POSITION), normal=field(a.NORMAL);
    const vertices=new Map(), edges=new Map();
    let faces=0;
    for(let i=0;i<corners.length;i+=3) {
      if(joint[4*corners[i]]!==tail) continue;
      const v=Array.from(corners.subarray(i,i+3),j=>{
        const key=position(j)+'/'+normal(j);
        if(!vertices.has(key)) vertices.set(key,vertices.size);
        return vertices.get(key);
      });
      for(let j=0;j<3;j++) {
        const x=v[j], y=v[(j+1)%3];
        const edge=Math.min(x,y)+','+Math.max(x,y);
        edges.set(edge,(edges.get(edge)??0)+1);
      }
      faces++;
    }
    // 구와 같은 닫힌 표면 하나의 오일러 지표는 2다. 겹쳐 놓은 두 조각이면 4가 된다.
    expect([...edges.values()].every(n=>n===2)).toBe(true);
    expect(vertices.size-edges.size+faces).toBe(2);
  });

  it('connects each costume to the matching kit mesh', async()=>{
    expect(ids.length).toBe(31);
    const kit=await model('kit.glb');
    checkCharts(kit);
    const available=kit.json.nodes.map(n=>n.name);
    for(const [id,{fits:kit,size}] of Object.entries(fits)){
      expect(size.every(Number.isFinite)).toBe(true);
      if(id==='reader') continue;
      for(const name of names){
        const [item,...transform]=kit[name];
        expect(available).toContain(item);
        expect(transform).toHaveLength(10);
        expect(transform.every(Number.isFinite)).toBe(true);
      }
    }
  });

  it.each(ids)('includes intermediate turns and matching performance layers for %s',id=>{
    const markers=centers[id];
    expect(markers).toHaveLength(40);
    for(let i=0;i<markers.length;i+=4) {
      const [l,r,y,foot]=markers.slice(i,i+4);
      expect(l>64 && r>l && r<960 && y>0 && foot>y+48 && foot<1024).toBe(true);
    }
    for(const style of id==='reader'?['basic']:['basic',...names]){
      const size=['basic','crown'].includes(style)?64:40;
      expect(dimensions(read(id+'-'+style+'.webp'))).toEqual([size*6,size*11]);
    }
  });

  it('checks CIEDE2000 against known perceptual differences',()=>{
    expect(difference([50,2.6772,-79.7751],[50,0,-82.7485])).toBeCloseTo(2.0425,4);
    expect(difference([50,0,0],[50,-1,2])).toBeCloseTo(2.3669,4);
  });

  it('rejects a thin crease in smooth fur and tolerates a shifted original marking',()=>{
    const marks={eyes:[[96,128],[160,128]],cheeks:[[90,154],[166,154]],head:[128,96]};
    function portrait(x) {
      const image=new Uint8Array(512*512*4).fill(255);
      for(let y=170;y<220;y++) image.fill(211,4*(512*y+x),4*(512*y+x)+3);
      return image;
    }
    const original=portrait(224);
    expect(faceEdges(original,portrait(226),marks).ok).toBe(true);
    const crack=faceEdges(original,portrait(256),marks);
    expect(crack.ok).toBe(false);
    expect(crack.largest).toBeGreaterThanOrEqual(50);
    const hole=original.slice();
    hole[(512*240+256)*4+3]=0;
    expect(faceEdges(original,hole,marks)).toMatchObject({ok:false,holes:1});
  });

  it('measures a separated limb even when its sole is on the ground',()=>{
    const side=16, image=new Uint8Array(side*side*4);
    for(let i=0;i<8*side;i++) image[i*4+3]=255;
    for(let i=12*side;i<side*side;i++) image[i*4+3]=255;
    expect(detachedPixels(image,side)).toBe(4*side);
    for(let y=8;y<12;y++) image[(y*side+y)*4+3]=255;
    expect(detachedPixels(image,side)).toBe(0);
  });

  it('distinguishes baked spots on a paw from markings in the paint',()=>{
    const side=24, image=new Uint8Array(side*side*4).fill(255);
    const paint=image.slice(), i=4*(side*12+12);
    image.fill(218,i,i+3);
    expect(pawSpots(image,paint,side)).toMatchObject({count:1,peak:37});
    paint.fill(218,i,i+3);
    expect(pawSpots(image,paint,side).count).toBe(0);
  });
});
