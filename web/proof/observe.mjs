import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';

// Observe browser APIs as a cross-check on the renderer's own counters. Keep
// no retaining references to canvases, bitmaps, or callback closures.
function observe({ noGL, software, plainImages }) {
  if (window.top !== window) return;
  const record = {
    frames:0, draws:0, pending:0, contexts:0, closed:0, bitmaps:0, urls:0, intervals:0,
    workers:0, wake:0, audio:0, writes:0, activeRequests:0, submitted:0,
  };
  const active = new Set(), timers = new Set(), timeouts = new Set();
  const images = new WeakSet(), seen = new WeakSet();
  const original = window.requestAnimationFrame;
  // The first measurement waits for enabled controls, the inserted canvas
  // and another refresh opportunity. Keep this probe out of the app's rAFs.
  const measured = new WeakMap();
  const observer = new MutationObserver(()=>{
    const room = document.querySelector('.amgi-world');
    if (!room || room.querySelector('.aw-touch button:enabled') === null) return;
    const key=room.dataset.renderer;
    if (!['ready','flat','gl','fallback'].includes(key)) return;
    let marks = measured.get(room);
    if (!marks) {
      marks=window.presented={};
      measured.set(room,marks);
    }
    if (key in marks) return;
    marks[key]=null;
    original.call(window,()=>{ marks[key]=performance.now(); });
  });
  observer.observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['data-renderer']});
  window.requestAnimationFrame = callback => {
    const id = original.call(window, time => {
      active.delete(id);
      record.frames++;
      callback(time);
    });
    active.add(id);
    return id;
  };
  const cancel = window.cancelAnimationFrame;
  window.cancelAnimationFrame = id => {
    active.delete(id);
    return cancel.call(window,id);
  };
  const wrap = (object, key, before) => {
    const method = object?.[key];
    if (method) object[key] = function(...args) {
      before.apply(this,args);
      return method.apply(this,args);
    };
  };
  const set = window.setInterval;
  window.setInterval = (...args) => {
    const id=set.apply(window,args);
    timers.add(id);
    return id;
  };
  const later = window.setTimeout;
  window.setTimeout = (callback,ms,...args) => {
    if (typeof callback!=='function') return later.call(window,callback,ms,...args);
    const id=later.call(window,function(...values) {
      timeouts.delete(id);
      return callback.apply(this,values);
    },ms,...args);
    timeouts.add(id);
    return id;
  };
  for (const key of ['clearInterval','clearTimeout']) {
    wrap(window,key,id=>{ timers.delete(id); timeouts.delete(id); });
  }
  for (const key of ['clear','removeItem','setItem']) wrap(Storage.prototype,key,()=>record.writes++);
  wrap(navigator.wakeLock,'request',()=>record.wake++);
  for (const [name, key] of [['Worker','workers'],['AudioContext','audio']]) {
    if (window[name]) window[name] = new Proxy(window[name],{
      construct(target,args) { record[key]++; return Reflect.construct(target,args); },
    });
  }
  const fetch = window.fetch;
  window.fetch = (...args) => {
    record.activeRequests++;
    return fetch.apply(window,args).finally(()=>record.activeRequests--);
  };
  if (plainImages) window.createImageBitmap = undefined;
  const decode = window.createImageBitmap;
  if (decode) {
    window.createImageBitmap = async (...args) => {
      const image = await decode.apply(window,args);
      images.add(image);
      record.bitmaps++;
      return image;
    };
    wrap(ImageBitmap.prototype,'close',function() {
      if (images.delete(this)) record.bitmaps--;
    });
  }
  const urls = new Set();
  const blob = URL.createObjectURL;
  URL.createObjectURL = (...args) => {
    const url=blob.apply(URL,args);
    urls.add(url);
    return url;
  };
  wrap(URL,'revokeObjectURL',url=>urls.delete(url));
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(kind,...args) {
    if (noGL && kind.includes('webgl')) return null;
    const result = get.call(this,kind,...args);
    if (result && kind.includes('webgl') && !seen.has(result)) {
      seen.add(result);
      record.contexts++;
      this.addEventListener('webglcontextlost',()=>{ record.closed++; },{once:true});
      const debug=result.getExtension('WEBGL_debug_renderer_info');
      if (debug) {
        const renderer = result.getParameter(debug.UNMASKED_RENDERER_WEBGL);
        record.gpu = renderer;
        if (software) {
          const read = result.getParameter.bind(result);
          result.getParameter = key => key===debug.UNMASKED_RENDERER_WEBGL ? 'SwiftShader' : read(key);
        }
      }
    }
    return result;
  };
  if (window.WebGL2RenderingContext) {
    for (const name of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']) {
      wrap(WebGL2RenderingContext.prototype,name,()=>record.draws++);
    }
  }
  for (const name of ['clearRect','drawImage']) {
    wrap(CanvasRenderingContext2D.prototype,name,function() {
      if (this.canvas.isConnected) record.submitted++;
    });
  }
  window.observed = () => ({
    ...record, urls:urls.size, pending:active.size, intervals:timers.size, timeouts:timeouts.size,
    canvases:document.querySelectorAll('.aw-scene canvas').length,
    paints:window.roomProof?.records.filter(x=>x.type==='paint').length || 0,
  });
}

export async function session(browser, origin, options={}) {
  const context = await browser.newContext({
    viewport: {width:options.width || 390,height:options.height || 844},
    deviceScaleFactor:options.dpr || 2, hasTouch:true, isMobile:true, locale:'ko-KR',
    colorScheme:options.dark ? 'dark' : 'light',
    reducedMotion:options.reduce ? 'reduce' : 'no-preference',
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const errors=[], requests=[];
  const rate = options.rate || 1;
  if (rate!==1) await cdp.send('Emulation.setCPUThrottlingRate',{rate});
  await page.addInitScript(observe,{
    noGL:options.noGL, software:options.software, plainImages:options.plainImages,
  });
  page.on('pageerror',err=>errors.push(err.message));
  page.on('request',request=>{
    const url = new URL(request.url());
    if (url.protocol==='blob:' || url.protocol==='data:') return;
    if (url.origin!==origin) errors.push('External request: '+url.origin);
    requests.push(url.pathname);
  });
  const flags = ['manual',options.flat && 'flat',options.low && 'low'].filter(Boolean);
  await page.goto(origin+'/proof.html?'+flags.join('&'));
  await page.waitForFunction(()=>!!window.roomProof,null,{polling:10});
  assert(!requests.some(path=>isGame(path)), 'Early import in proof shell');
  const target = options.flat?'flat':options.noGL || options.software?'fallback':'gl';
  async function enter() {
    await page.evaluate(()=>window.roomProof.enter());
    await waitStatus(page,target);
    await page.waitForFunction(key=>!!window.presented?.[key],target,{polling:10,timeout:3000});
    return page.evaluate(() => {
      const { records,start }=window.roomProof;
      const frames = records.filter(x=>x.type==='paint');
      return {
        first:(window.presented.ready || window.presented.flat || window.presented.fallback)-start,
        initial:frames[0].renderer, submitted:frames[0].at-start,
        gl:window.presented.gl ? window.presented.gl-start : null,
        stats:frames.at(-1).stats, size:frames.at(-1).size, decoded:frames.at(-1).pictures,
      };
    });
  }
  async function leave() {
    await page.evaluate(()=>window.roomProof.leave());
    await page.waitForFunction(()=>{
      const o=window.observed();
      return !document.querySelector('.amgi-world') && !o.bitmaps && !o.urls && !o.pending
        && !o.activeRequests && o.contexts===o.closed;
    },null,{polling:15,timeout:5000}).catch(async err=>{
      throw new Error(err.message+' '+JSON.stringify(await page.evaluate(()=>window.observed())));
    });
    const data=await page.evaluate(()=>({
      memory:window.roomProof.records.filter(x=>x.type==='release' && x.memory).map(x=>x.memory),
      observed:window.observed(),
    }));
    for (const item of data.memory) assert.deepEqual(item,{geometries:0,textures:0});
    const o = data.observed;
    assert.equal(o.canvases+o.writes+o.intervals+o.timeouts+o.wake+o.audio+o.workers,0);
    return data;
  }
  async function close() {
    await context.close();
    assert.deepEqual(errors,[]);
  }
  return { page, cdp, context, requests, enter, leave, close };
}

export const isGame = path=>/\/(?:View-|Stage-|a[01]-)|\.glb$|\/friends\/|\.webp$|\/proof\./.test(path)
  && !path.endsWith('/proof.html');
export const button = (page,name)=>page.getByRole('button',{name,exact:true});
export const ready = page => page.waitForFunction(()=>document.querySelector('.amgi-world')?.dataset.motion==='none',
  null,{polling:20,timeout:8000});

export async function waitStatus(page,status) {
  await page.waitForFunction(value=>[value,'fallback','error'].includes(
    document.querySelector('.amgi-world')?.dataset.renderer),status,{polling:10,timeout:12000});
  const info=await page.evaluate(()=>({
    status:document.querySelector('.amgi-world')?.dataset.renderer,
    failures:window.roomProof.records.filter(r=>r.type==='fallback'),
  }));
  assert.equal(info.status,status,JSON.stringify(info));
}

export async function quiet(page,ms=750) {
  await pause(190);
  const before=await page.evaluate(()=>window.observed());
  await pause(ms);
  const after=await page.evaluate(()=>window.observed());
  const keys=['frames','draws','submitted','paints'];
  const delta=Object.fromEntries(keys.map(key=>[key,after[key]-before[key]]));
  assert(keys.every(k=>delta[k]===0), JSON.stringify(delta));
  for (const k of ['pending','activeRequests','intervals','timeouts','wake','workers','audio','writes']) assert.equal(after[k],0,k);
  return {ms,...delta};
}
