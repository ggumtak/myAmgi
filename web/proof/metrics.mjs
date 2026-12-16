import assert from 'node:assert/strict';
import { session, button, quiet, ready } from './observe.mjs';

export const round = n=>Math.round(n*100)/100;
export function percentile(samples,p) {
  assert(samples.length>0);
  return [...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*p)-1];
}
export const distribution = samples => ({
  n:samples.length, median:round(percentile(samples,.5)), p95:round(percentile(samples,.95)),
  max:round(Math.max(...samples)),
});

export const profiles = {
  desktop:{},
  cpu4:{low:true,rate:4},
  flat:{flat:true},
  flat4:{flat:true,low:true,rate:4},
};

export async function opening(browser,origin,options,runs) {
  const cold=[],warm=[];
  let requests;
  for (let i=0;i<runs;i++) {
    const visit=await session(browser,origin,options);
    try {
      const initial=await visit.enter();
      assert.equal(initial.initial,'flat');
      assert.equal(initial.size,options.low?358:537);
      cold.push(initial);
      if (!i) requests=[...visit.requests];
      await visit.leave();
      warm.push(await visit.enter());
      await visit.leave();
    } finally { await visit.close(); }
  }
  const constrained=options.low && !options.flat;
  const first=distribution(cold.map(x=>x.first)), again=distribution(warm.map(x=>x.first));
  const gl=options.flat ? null : distribution(cold.map(x=>x.gl));
  const ok=first.p95<=(constrained?1500:900) && again.p95<=(constrained?450:250)
    && (!gl || gl.p95<=(constrained?3000:1800));
  return {ok,cold:first,warm:again,gl,requests,samples:{cold,warm}};
}

async function heap(cdp) {
  await cdp.send('HeapProfiler.collectGarbage');
  const {usedSize,backingStorageSize}=await cdp.send('Runtime.getHeapUsage');
  const {documents,nodes,jsEventListeners}=await cdp.send('Memory.getDOMCounters');
  return {usedSize,backingStorageSize,documents,nodes,jsEventListeners};
}

// Count surviving wrappers, including canvases detached from the DOM. Query
// one prototype at a time so the audit itself holds no objects across visits.
async function graphics(cdp) {
  await cdp.send('HeapProfiler.collectGarbage');
  const count={};
  const group={objectGroup:'graphics'};
  for (const name of ['HTMLCanvasElement','ImageBitmap','WebGL2RenderingContext','WebGLTexture',
    'WebGLBuffer','WebGLProgram','WebGLFramebuffer','WebGLVertexArrayObject']) {
    try {
      const {result}=await cdp.send('Runtime.evaluate',{expression:name+'.prototype',...group});
      const {objects}=await cdp.send('Runtime.queryObjects',{prototypeObjectId:result.objectId,...group});
      const length=await cdp.send('Runtime.callFunctionOn',{
        objectId:objects.objectId,functionDeclaration:'function(){return this.length}',returnByValue:true,
      });
      count[name]=length.result.value;
    } finally { await cdp.send('Runtime.releaseObjectGroup',group); }
  }
  const {result}=await cdp.send('Runtime.evaluate',{expression:'window.roomReferences()',returnByValue:true});
  return {...count,...result.value};
}

// Use the library's own observer hook only in this leak test. Weak references
// do not prolong the lifetime of a renderer, an animation or its character.
function watchThree() {
  const refs={Scene:[],WebGLRenderer:[],AnimationMixer:[],SkinnedMesh:[],Skeleton:[],BufferGeometry:[]};
  const seen=new WeakSet();
  function watch(key,target) {
    if (seen.has(target)) return;
    seen.add(target);
    refs[key].push(new WeakRef(target));
  }
  window.__THREE_DEVTOOLS__=new EventTarget();
  window.__THREE_DEVTOOLS__.addEventListener('observe',({detail:obj})=>{
    if (obj.isScene) watch('Scene',obj);
    if (obj.isWebGLRenderer) watch('WebGLRenderer',obj);
    if (typeof obj.clipAction==='function') {
      watch('AnimationMixer',obj);
      obj.getRoot().traverse(mesh=>{
        if (!mesh.isSkinnedMesh) return;
        watch('SkinnedMesh',mesh);
        watch('Skeleton',mesh.skeleton);
        watch('BufferGeometry',mesh.geometry);
      });
    }
  });
  window.roomReferences=()=>Object.fromEntries(Object.entries(refs).map(([key,values])=>{
    refs[key]=values.filter(ref=>ref.deref()!==undefined);
    return [key,refs[key].length];
  }));
}

export async function cycles(browser,origin,options,total=30) {
  const visit = await session(browser,origin,options);
  const {page,cdp}=visit;
  const archive=[], objects={};
  try {
    await page.evaluate(watchThree);
    // Load the clothing, both animation sheets and the alternate backdrop.
    // Exit with live skinning and a scheduled frame on every visit.
    for (let i=-2;i<total;i++) {
      await visit.enter();
      await button(page,'날개').click();
      await page.waitForFunction(()=>window.roomProof.records.at(-1)?.clip==='p0',
        null,{polling:15,timeout:3000});
      await button(page,'어두운 테마').click();
      await page.waitForFunction(()=>window.roomProof.records.at(-1)?.night,
        null,{polling:15,timeout:3000});
      await button(page,'책 보내기').click();
      await page.waitForFunction(()=>window.roomProof.records.at(-1)?.clip==='p2',
        null,{polling:15,timeout:3000});
      const last=await page.evaluate(()=>window.roomProof.records.at(-1));
      assert(last.moving && last.night);
      assert.equal(last.renderer,options.flat?'flat':'gl');
      if (i===-2) {
        // Pausing the main thread for a full heap walk during a clip can
        // itself trigger the slow-device fallback. Inspect the warmup at rest.
        await ready(page);
        await quiet(page,100);
        objects.live=await graphics(cdp);
        assert(objects.live.HTMLCanvasElement>=2 && objects.live.ImageBitmap>0);
        assert.equal(objects.live.WebGL2RenderingContext,options.flat ? 0 : 1);
        if (!options.flat) {
          for (const key of ['Scene','WebGLRenderer','AnimationMixer','SkinnedMesh','Skeleton','BufferGeometry']) {
            assert(objects.live[key]>0,'Missing live '+key);
          }
        }
      }
      if (i>=0) assert(await page.evaluate(()=>window.observed().pending>0));
      const disposed=await visit.leave();
      if (!options.flat) assert.equal(disposed.memory.length,1);
      const sample={cycle:i+1, last, disposed};
      if ((i+1)%5===0 || i===total-1) {
        // Chrome can keep the last detached control tree through a refresh.
        // Keep both readings and require a quiet window before checking growth.
        sample.immediate=await heap(cdp);
        sample.quiet=await quiet(page,100);
        sample.heap=await heap(cdp);
      }
      if (i===-1 || i===total-1) objects[i===-1?'before':'after']=await graphics(cdp);
      if (i>=-1) archive.push(sample);
    }
    const base=archive[0].heap, end=archive.at(-1).heap;
    const growth=Object.fromEntries(Object.keys(base).map(k=>[k,end[k]-base[k]]));
    // Per-disposal resource checks run in visit.leave(). Allow for V8's
    // code cache, but no extra DOM nodes or listeners at any checkpoint.
    const settled=archive.filter(item=>item.heap).every(({heap})=>
      heap.documents<=base.documents && heap.nodes<=base.nodes
        && heap.jsEventListeners<=base.jsEventListeners);
    const ok=Object.values(objects.after).every(n=>n===0)
      && settled
      && growth.usedSize<2*1024*1024 && growth.backingStorageSize<512*1024;
    return {ok,settled,growth,objects,archive,after:await quiet(page)};
  } finally { await visit.close(); }
}

async function drag(page) {
  // Pointer events keep their native delivery path, capture and React updates.
  const {x,y,width}=await page.locator('.aw-scene').boundingBox();
  const mouse=page.mouse;
  await mouse.move(x+width*.5,y+width*.574);
  await mouse.down();
  const start=performance.now();
  for (;;) {
    const t=(performance.now()-start)/2450;
    if(t>=1) break;
    // Stay between the stops throughout the measured sweep. Once clamped,
    // pointer movement is deliberately not a reason to submit more frames.
    const u=.5+.16*Math.sin(4*Math.PI*t)+.05*(1-Math.cos(4*Math.PI*t));
    await mouse.move(x+width*u,y+width*.574);
  }
  await mouse.move(x+width*.743,y+width*.574);
  await mouse.up();
  await page.waitForFunction(()=>Number(document.querySelector('.amgi-world').dataset.angle)>.85);
}

async function capture(page,action) {
  const before=await page.evaluate(()=>window.roomProof.records.length);
  await action();
  return page.evaluate(index=>window.roomProof.records.slice(index).filter(f=>f.type==='paint'),before);
}

function pace(frames) {
  const gaps=frames.slice(1).map((f,i)=>f.at-frames[i].at);
  const fps=1000*gaps.length/(frames.at(-1).at-frames[0].at);
  return {fps:round(fps),gap:distribution(gaps),gaps:gaps.map(round)};
}

export async function interactions(browser,origin,options) {
  const visit=await session(browser,origin,options);
  const {page}=visit;
  try {
    await visit.enter();
    const idle=await quiet(page);
    const turn=pace(await capture(page,()=>drag(page)));
    await button(page,'왼쪽으로 돌리기').click();
    const clips={};
    for (const [id,action] of [['p0','왕관'],['p1','쓰다듬기'],['p2','책 보내기'],['p3','재주 보기']]) {
      const frames=await capture(page,async()=>{
        await button(page,action).click();
        await ready(page);
      });
      clips[id]=pace(frames.filter(f=>f.moving));
    }
    for (const action of ['목도리','날개']) {
      await button(page,action).click();
      await ready(page);
    }
    await button(page,'어두운 테마').click();
    await page.waitForFunction(()=>window.roomProof.records.at(-1)?.night);
    const settled=await quiet(page);
    const metrics=await page.evaluate(()=>{
      const all=window.roomProof.records;
      const data=all.filter(r=>r.type==='paint');
      const maxFor=key=>Math.max(...data.map(x=>x.stats?.[key] || 0));
      return {
        events:data.length, triangles:maxFor('triangles'), calls:maxFor('calls'), textures:maxFor('bytes'),
        maxBitmap:Math.max(...data.map(x=>x.pictures)),
        fallback:all.filter(r=>r.type==='fallback'), observed:window.observed(),
      };
    });
    const after=await visit.leave();
    const end=await quiet(page);
    const constrained=options.low || options.flat;
    const animation=distribution(Object.values(clips).flatMap(c=>c.gaps));
    const minFps=Math.min(turn.fps,...Object.values(clips).map(c=>c.fps));
    const gates={
      fps:minFps>=(constrained?24:28), animation:animation.p95<=(constrained?50:40),
      drag:turn.gap.p95<=(constrained?50:40), fallback:!metrics.fallback.length,
      triangles:metrics.triangles<=(options.flat?0:options.low?40000:80000),
      calls:metrics.calls<=(options.flat?0:options.low?26:45),
      texture:metrics.textures<=(options.flat?0:options.low?20:32)*1024*1024,
    };
    return {ok:Object.values(gates).every(Boolean),gates,minFps,animation,turn,clips,
      metrics,idle,settled,after,end};
  } finally { await visit.close(); }
}
