import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';

// Observe browser APIs as a cross-check on the renderer's own counters. Keep
// no retaining references to canvases, bitmaps, or callback closures.
function observe({ noGL, software, plainImages, low }) {
  if (window.top !== window) return;
  if (low) {
    Object.defineProperty(navigator,'hardwareConcurrency',{get:()=>4});
    Object.defineProperty(navigator,'deviceMemory',{get:()=>4});
  }
  const stats=window.stats=[];
  let triangles=0, calls=0, bytes=0, decoded=0, maxMemory=0;
  const sizes=new WeakMap(), heaps=new WeakMap();
  const record = {
    frames:0, draws:0, pending:0, contexts:0, closed:0, bitmaps:0, urls:0, intervals:0,
    workers:0, wake:0, audio:0, sounding:0, cues:0, writes:0, activeRequests:0, submitted:0,
  };
  const active = new Set(), timers = new Set(), timeouts = new Map();
  const images = new WeakSet(), seen = new WeakSet();
  const original = window.requestAnimationFrame;
  // The first measurement waits for enabled controls, the inserted canvas
  // and another refresh opportunity. Keep this probe out of the app's rAFs.
  const measured = new WeakMap();
  const observer = new MutationObserver(()=>{
    const room = document.querySelector('.wr-scene');
    if (!room || document.querySelector('.wr-controls button:enabled,.mill-buy:enabled') === null) return;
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
    timeouts.set(id,/\/(View|Stage|sound)-[^/]+\.js:/.test(new Error().stack));
    return id;
  };
  for (const key of ['clearInterval','clearTimeout']) {
    wrap(window,key,id=>{ timers.delete(id); timeouts.delete(id); });
  }
  for (const key of ['clear','removeItem','setItem']) wrap(Storage.prototype,key,()=>record.writes++);
  wrap(navigator.wakeLock,'request',()=>record.wake++);
  for (const [name, key] of [['Worker','workers'],['AudioContext','audio']]) {
    if (window[name]) window[name] = new Proxy(window[name],{
      construct(target,args) {
        record[key]++;
        const object=Reflect.construct(target,args);
        if (key==='audio') {
          let running=false;
          const track=()=>{
            const now=object.state==='running';
            if (running!==now) record.sounding+=now?1:-1;
            running=now;
          };
          object.addEventListener('statechange',track);
          track();
        }
        return object;
      },
    });
  }
  wrap(window.AudioScheduledSourceNode?.prototype,'start',()=>record.cues++);
  wrap(window.AudioContext?.prototype,'close',()=>record.audio--);
  wrap(window.Worker?.prototype,'terminate',()=>record.workers--);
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
      decoded+=image.width*image.height*4;
      return image;
    };
    wrap(ImageBitmap.prototype,'close',function() {
      if (images.delete(this)) {record.bitmaps--;decoded-=this.width*this.height*4;}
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
      this.addEventListener('webglcontextlost',()=>{
        record.closed++;
        bytes-=heaps.get(result)||0;
        heaps.delete(result);
      },{once:true});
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
      wrap(WebGL2RenderingContext.prototype,name,function(...args) {
        record.draws++;
        calls++;
        if (args[0]===this.TRIANGLES)
          triangles+=args[name.includes('Arrays')?2:1]/3*(name.includes('Instanced')?args.at(-1):1);
      });
    }
  }
  const gl=window.WebGL2RenderingContext?.prototype;
  const bound=new WeakMap();
  wrap(gl,'bindTexture',function(target,texture) {
    if (target===this.TEXTURE_2D) bound.set(this,texture);
  });
  function update(context,texture,n) {
    if (!texture || context.isContextLost()) return;
    const delta=n-(sizes.get(texture)||0);
    sizes.set(texture,n);
    heaps.set(context,(heaps.get(context)||0)+delta);
    bytes+=delta;
    maxMemory=Math.max(bytes,maxMemory);
  }
  wrap(gl,'texStorage2D',function(target,levels,type,width,height) {
    if (target!==this.TEXTURE_2D) return;
    let n=0;
    for (let i=0;i<levels;i++) n+=Math.max(1,width>>i)*Math.max(1,height>>i);
    update(this,bound.get(this),n*(type===this.RGBA32F?16:4));
  });
  wrap(gl,'texImage2D',function(target,level,format,w,h,_,a,b,data) {
    if (target!==this.TEXTURE_2D || level!==0) return;
    const short=arguments.length===6;
    update(this,bound.get(this),(short?_.width*_.height:w*h)*(format===this.RGBA32F?16:4));
  });
  wrap(gl,'deleteTexture',function(t){ if (sizes.has(t)) update(this,t,0); });
  for (const name of ['clearRect','drawImage']) {
    wrap(CanvasRenderingContext2D.prototype,name,function() {
      if (this.canvas.isConnected && this.canvas.closest('.wr-screen')) {
        record.submitted++;
        if (name==='clearRect' && this.canvas===this.canvas.parentElement.lastElementChild) {
          stats.push({at:performance.now(),size:this.canvas.width,calls,triangles,bytes,decoded,acting:this.canvas.closest(".wr-scene").dataset.acting==="true"});
          triangles=calls=0;
        }
      }
    });
  }
  window.observed = () => ({
    ...record, urls:urls.size, pending:active.size, intervals:timers.size, timeouts:timeouts.size,
    roomTimers:[...timeouts.values()].filter(Boolean).length,
    canvases:document.querySelectorAll('.wr-scene canvas').length,
    paints:stats.length,bytes,decoded,maxMemory,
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
    noGL:options.noGL||options.flat&&!options.limited, software:options.software, plainImages:options.plainImages, low:options.low,
  });
  page.on('pageerror',err=>errors.push(err.message));
  page.on('request',request=>{
    const url = new URL(request.url());
    if (url.protocol==='blob:' || url.protocol==='data:') return;
    if (url.origin!==origin) errors.push('External request: '+url.origin);
    requests.push(url.pathname);
  });
  page.setDefaultTimeout(9500);
  const target=options.limited?'flat':options.flat||options.noGL||options.software?'fallback':'gl';
  if (!options.manual) {
    await page.goto(origin+'/ui/#/decks');
    await button(page,'동물키우기').first().waitFor();
    await page.evaluate(()=>document.fonts.ready);
    assert(!requests.some(isRoom),'방에 들어가기 전 요청');
  }
  async function enter() {
    await page.evaluate(()=>{
      window.opened=performance.now();
      window.startIndex=window.stats.length;
      document.querySelector('.amgi-bottomnav .amgi-nav-item:nth-child(4)')?.click();
    });
    await waitStatus(page,target);
    await page.waitForFunction(key=>!!window.presented?.[key],target,{polling:10,timeout:6000});
    return page.evaluate(()=>{
      const start=window.opened;
      const frames=window.stats.slice(window.startIndex);
      const gl=window.presented.gl;
      const first=window.presented.ready||window.presented.flat||window.presented.fallback||gl;
      return { first:first-start, submitted:frames[0].at-start, gl:gl?gl-start:null,
        initial:frames[0].calls?'gl':'flat', stats:frames.at(-1), decoded:frames.at(-1).decoded };
    });
  }
  async function leave() {
    await page.locator('.wr-view[aria-busy=false]').waitFor();
    await page.evaluate(()=>document.querySelector('.amgi-bottomnav .amgi-nav-item').click());
    await released(page);
    return page.evaluate(()=>window.observed());
  }
  async function close() {
    await context.close();
    assert.deepEqual(errors,[]);
  }
  return { page, cdp, context, requests, enter, leave, close };
}

export const isRoom=path=>/\/(?:View-|Stage-|sound-|a[12]-)|\.glb(?:\.pack)?$|\/proof[./]|\/assets\/.*\.webp$/i.test(path);
export const button=(page,name)=>page.getByRole('button',{name,exact:true});
export const ready=page=>page.waitForFunction(()=>{
  const stage=document.querySelector('.wr-scene');
  return stage?.dataset.acting==='false' && ['gl','fallback','flat'].includes(stage?.dataset.renderer);
},null,{polling:25,timeout:12000});

export async function waitStatus(page,status) {
  await page.waitForFunction(value=>[value,'fallback','error'].includes(
    document.querySelector('.wr-scene')?.dataset.renderer),status,{polling:10,timeout:12000});
  const actual=await page.locator('.wr-scene').getAttribute('data-renderer');
  assert.equal(actual,status);
}

export async function released(page) {
  await page.waitForFunction(()=>{
    const o=window.observed();
    return !o.canvases && !o.audio && !o.sounding && !o.bitmaps && !o.urls && !o.pending && !o.activeRequests && o.contexts===o.closed;
  },null,{polling:21,timeout:7000}).catch(async err=>{
    throw new Error(err.message+' '+JSON.stringify(await page.evaluate(()=>window.observed())));
  });
  const state=await page.evaluate(()=>window.observed());
  assert.equal(state.bytes,0);
  assert.equal(state.decoded,0);
  return state;
}

export async function quiet(page,ms=750,suspended=false) {
  await pause(185);
  const before=await page.evaluate(()=>window.observed());
  await pause(ms);
  const after=await page.evaluate(()=>window.observed());
  const keys=['frames','draws','submitted','paints'];
  const delta=Object.fromEntries(keys.map(key=>[key,after[key]-before[key]]));
  assert(keys.every(k=>delta[k]===0),JSON.stringify(delta));
  for (const k of ['pending','activeRequests','roomTimers','intervals','wake','workers',suspended?'sounding':'audio']) assert.equal(after[k],0,k);
  return {ms,...delta,roomTimers:after.roomTimers,shellTimeouts:after.timeouts};
}
