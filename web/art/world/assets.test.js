import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { difference } from '../../proof/fidelity.mjs';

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
      const xs=face.map(([x])=>x>>5), ys=face.map(([,y])=>y>>5);
      for (let x=Math.min(...xs);x<=Math.max(...xs);x++) {
        for (let y=Math.min(...ys);y<=Math.max(...ys);y++) {
          const key=x+2048*y;
          const bin=cells.get(key) || [];
          for (const other of bin) {
            if (!separated(face,other) && !separated(other,face)) throw new Error('Overlapping UVs');
          }
          bin.push(face);
          cells.set(key,bin);
        }
      }
    }
  }
}

describe('world assets',()=>{
  it('decodes the packed skin, motion tracks and independent attachments',async()=>{
    expect(read('a0.glb').length).toBeLessThanOrEqual(150000);
    const packed=await model('a0.glb');
    checkCharts(packed);
    const {json,views,bytes}=packed;
    expect(json.images).toHaveLength(1);
    expect(dimensions(views[json.images[0].bufferView])).toEqual([512,512]);
    expect(json.animations.map(a=>a.name).sort()).toEqual(['p0','p1','p2','p3']);
    const joints=json.skins[0].joints;
    const names=joints.map(i=>json.nodes[i].name);
    expect(names).toEqual(expect.arrayContaining(['Body','Head','BackL','BackR','Collar','Tiara']));
    for (const clip of json.animations) {
      expect(clip.channels.some(c=>json.nodes[c.target.node].name==='Head')).toBe(true);
      expect(clip.channels.every(c=>joints.includes(c.target.node))).toBe(true);
      expect(clip.samplers.every(s=>json.accessors[s.input].min[0]===0)).toBe(true);
      if (clip.name==='p2') {
        for (const name of ['FootL','FootR','PawL','PawR']) {
          expect(clip.channels.some(c=>json.nodes[c.target.node].name===name && c.target.path==='translation')).toBe(true);
        }
      }
    }
    const skin=json.nodes.filter(n=>n.skin===0);
    expect(skin.map(n=>n.name).sort()).toEqual(['base','pair','top','wrap']);
    for (const node of skin) {
      const p=json.meshes[node.mesh].primitives[0];
      const a=p.attributes;
      expect(bytes(a.JOINTS_0).every(j=>j<joints.length)).toBe(true);
      expect(bytes(a.WEIGHTS_0).every((x,i)=>x===(i%4===0?255:0))).toBe(true);
      if (node.name==='base') {
        const front=bytes(a.COLOR_0),alternate=bytes(a.COLOR_1);
        expect(front.some((x,i)=>x!==alternate[i])).toBe(true);
      }
    }
  });

  it('keeps the movable pieces and their illustrated layers within the room allocation',async()=>{
    const {json}=await model('a1.glb');
    for (const key of ['set','stand','book']) expect(json.nodes.find(n=>n.name===key)).toBeDefined();
    let size=read('a1.glb').length;
    for (const id of ['d0','d1','d2','r0','r1','r2','r3','r4']) {
      const image=read(id+'.webp');
      const side=id[0]==='d'?1024:id==='r0'?384:224;
      expect(dimensions(image)).toEqual([side,side]);
      size+=image.length;
    }
    expect(size).toBeLessThanOrEqual(350000);
    expect(dimensions(read('icons.webp'))).toEqual([512,128]);
    for (let i=0;i<4;i++) {
      expect(dimensions(read('v'+i+'.webp'))).toEqual([832,416]);
      for (const key of ['m','c']) expect(dimensions(read(key+i+'.webp'))).toEqual([960,640]);
    }
    expect(readdirSync(source)).toHaveLength(23);
  });

  it('checks CIEDE2000 against known perceptual differences',()=>{
    expect(difference([50,2.6772,-79.7751],[50,0,-82.7485])).toBeCloseTo(2.0425,4);
    expect(difference([50,0,0],[50,-1,2])).toBeCloseTo(2.3669,4);
  });
});
