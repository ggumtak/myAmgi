import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { session, button, ready, quiet, waitStatus } from './observe.mjs';
import { snap, validateLayout } from './shots.mjs';

const world=async page=>page.evaluate(()=>{
  const {look,book,lamp,angle}=document.querySelector('.amgi-world').dataset;
  return {look,book,lamp,angle};
});
const starts=async(page,clip)=>page.waitForFunction(p=>document.querySelector('.amgi-world').dataset.motion===p,
  clip,{polling:12,timeout:2500});
const retry='입체 화면 다시 시도';

async function touch(run,from,to,abort=false) {
  const {page,cdp}=run;
  const {x,y,width}=await page.locator('.aw-scene').boundingBox();
  const dispatch=(type,u,v)=>cdp.send('Input.dispatchTouchEvent',{
    type,touchPoints:u===undefined?[]:[{x:x+u*width,y:y+v*width}],
  });
  await dispatch('touchStart',...from);
  if (to) {
    for (let i=1;i<=9;i++) {
      await dispatch('touchMove',...from.map((f,k)=>f+(to[k]-f)*i/9));
    }
  }
  await dispatch(abort?'touchCancel':'touchEnd');
  await pause(65);
}

async function gestures(run) {
  const {page}=run;
  const plain=await world(page);
  await touch(run,[.5,.56]);
  await starts(page,'p1');
  await ready(page);
  assert.deepEqual(await world(page),plain);
  await touch(run,[.5,.56],[.79,.56]);
  assert.equal((await world(page)).angle,'0.88');
  await touch(run,[.5,.56],[.10,.56],true);
  assert.equal((await world(page)).angle,'0.88');
  await button(page,'왼쪽으로 돌리기').press('Enter');
  assert.equal((await world(page)).angle,'0');
  await button(page,'왼쪽으로 돌리기').press('Space');
  assert.equal((await world(page)).angle,'-0.5');
  assert(await button(page,'왼쪽으로 돌리기').evaluate(node=>node===document.activeElement));
  await page.keyboard.press('Enter');
  assert.equal((await world(page)).angle,'-0.5');
  assert.match(await page.locator('.aw-scene').getAttribute('aria-label'),/왼쪽을 보고/);
  await button(page,'오른쪽으로 돌리기').press('Enter');
  await touch(run,[.875,.53],[.127,.53],true);
  assert.equal((await world(page)).lamp,'1');
  await touch(run,[.875,.53],[.127,.53]);
  assert.equal((await world(page)).lamp,'-1');
  await button(page,'조명 옮기기 · 오른쪽에 놓기').press('Enter');
  assert.equal((await world(page)).lamp,'1');
  await touch(run,[.30,.838]);
  await starts(page,'p2');
  await ready(page);
  assert.equal((await world(page)).book,'1');
  await button(page,'책 보내기').press('Space');
  await starts(page,'p2');
  assert(await button(page,'책 보내기').evaluate(node=>node===document.activeElement));
  await page.keyboard.press('Enter');
  await ready(page);
  assert(await button(page,'책 보내기').evaluate(node=>node===document.activeElement));
  assert.deepEqual(await world(page),plain);
  return {touch:true,keyboard:true,cancel:true};
}

async function loss(run) {
  const {page}=run;
  await button(page,'목도리').click();
  await ready(page);
  await button(page,'조명 옮기기 · 왼쪽에 놓기').press('Enter');
  await button(page,'오른쪽으로 돌리기').click();
  await button(page,'책 보내기').press('Enter');
  await starts(page,'p2');
  await pause(975);
  const state=await world(page);
  assert.deepEqual(state,{angle:'0.88',look:'wrap',book:'1',lamp:'-1'});
  const lostAt=await page.evaluate(()=>{
    const gl=document.querySelector('.aw-scene canvas:not([hidden])').getContext('webgl2');
    const at=performance.now();
    gl.getExtension('WEBGL_lose_context').loseContext();
    return at;
  });
  await waitStatus(page,'fallback');
  assert.deepEqual(await world(page),state);
  const switched=await page.evaluate(at=>{
    const frames=window.roomProof.records;
    const event=frames.findIndex(r=>r.type==='fallback');
    const flat=frames.slice(event).find(r=>r.renderer==='flat');
    return {reason:frames[event]?.reason,latency:flat?.at-at,moving:flat?.moving};
  },lostAt);
  assert(switched.moving && switched.latency<250,JSON.stringify(switched));
  await snap(page,'fallback');
  await ready(page);
  await quiet(page);
  assert.deepEqual(await world(page),state);
  await button(page,'쓰다듬기').click();
  await starts(page,'p1');
  await ready(page);
  assert.equal(await page.evaluate(()=>window.observed().contexts),1);
  await button(page,retry).press('Enter');
  await waitStatus(page,'gl');
  assert.deepEqual(await world(page),state);
  await button(page,'그림 보기').click();
  await waitStatus(page,'flat');
  await button(page,'입체 보기').click();
  await waitStatus(page,'gl');
  assert.deepEqual(await world(page),state);
  return {state,switched,manual:true};
}

async function hide(run) {
  const {page}=run;
  await button(page,'책 보내기').click();
  await starts(page,'p2');
  const before=await world(page);
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await ready(page);
  const idle=await quiet(page,500);
  const hidden=await page.evaluate(()=>window.observed());
  assert.equal(hidden.contexts,hidden.closed);
  assert.equal(hidden.canvases+hidden.bitmaps+hidden.urls,0);
  await page.evaluate(()=>{
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(()=>document.querySelectorAll('.aw-scene canvas').length===3);
  await waitStatus(page,'gl');
  assert.deepEqual(await world(page),before);
  return {idle,hidden};
}

async function fallback(browser,origin,options,mode) {
  const run=await session(browser,origin,{...options,width:320,[mode]:true,plainImages:mode==='software'});
  const {page}=run;
  try {
    await run.enter();
    const layout=await validateLayout(page);
    assert(await button(page,retry).isEnabled());
    const blocked=run.requests.filter(path=>path.endsWith('.glb') || path.includes('/Stage-'));
    assert.deepEqual(blocked,[]);
    const reason=await page.evaluate(()=>window.roomProof.records.find(r=>r.type==='fallback')?.reason);
    assert.equal(reason,'unavailable');
    if (mode==='noGL') {
      await snap(page,'blocked');
      await gestures(run);
    }
    await run.leave();
    return {layout,blocked,reason};
  } finally { await run.close(); }
}

async function reduced(browser,origin,options,flat) {
  const run=await session(browser,origin,{...options,flat,reduce:true});
  const {page}=run;
  try {
    await run.enter();
    const steps=['왕관','쓰다듬기','재주 보기','책 보내기','오른쪽으로 돌리기','조명 옮기기 · 왼쪽에 놓기'];
    for (const label of steps) {
      const control=button(page,label);
      await control.focus();
      await page.keyboard.press('Enter');
      await ready(page);
    }
    const idle=await quiet(page);
    const data=await world(page);
    assert.deepEqual(data,{angle:'0.88',book:'1',lamp:'-1',look:'top'});
    assert(!await page.evaluate(()=>window.roomProof.records.some(f=>f.moving)));
    await run.leave();
    return {data,idle};
  } finally { await run.close(); }
}

async function interrupt(browser,origin,options) {
  const run=await session(browser,origin,options);
  const {page}=run;
  try {
    await page.route('**/a0-*.glb',route=>route.abort('failed'),{times:1});
    await page.evaluate(()=>window.roomProof.enter());
    await waitStatus(page,'fallback');
    const reason=await page.evaluate(()=>window.roomProof.records.find(f=>f.type==='fallback')?.reason);
    assert.equal(reason,'load');
    await run.leave();
    const request=page.waitForRequest(/\/a0-.*\.glb/);
    await page.route('**/a0-*.glb',async route=>{ await pause(400); await route.continue(); },{times:1});
    await page.evaluate(()=>window.roomProof.enter());
    await request;
    const released=await run.leave();
    await quiet(page,550);
    // The illustration requested after a command may still be in flight.
    await run.enter();
    const sheet=page.waitForRequest(/\/c0-.*\.webp/);
    await page.route('**/c0-*.webp',async route=>{ await pause(400); await route.continue(); },{times:1});
    await button(page,'책 보내기').click();
    await sheet;
    const imageExit=await run.leave();
    await quiet(page,550);
    return {reason,released,imageExit};
  } finally { await run.close(); }
}

async function slow(browser,origin,options) {
  const run=await session(browser,origin,options);
  const {page}=run;
  try {
    await run.enter();
    // Explicitly starve vsync for this case only. Its timings never enter
    // the frame pacing or throttled opening statistics.
    await page.evaluate(()=>{
      const request=window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame=callback=>{
        const earliest=performance.now()+65;
        const tick=time=>time<earliest?request(tick):callback(time);
        return request(tick);
      };
    });
    await button(page,'책 보내기').click();
    await starts(page,'p2');
    const target=await world(page);
    await waitStatus(page,'fallback');
    const reason=await page.evaluate(()=>window.roomProof.records.find(f=>f.type==='fallback')?.reason);
    assert.equal(reason,'slow');
    await ready(page);
    assert.deepEqual(await world(page),target);
    await quiet(page);
    await run.leave();
    return {reason,target};
  } finally { await run.close(); }
}

export async function behavior(browser,origin,options={}) {
  const run=await session(browser,origin,options);
  const results={};
  try {
    await run.enter();
    results.gestures=await gestures(run);
    results.loss=await loss(run);
    results.pause=await hide(run);
    await run.leave();
  } finally { await run.close(); }
  results.noGL=await fallback(browser,origin,options,'noGL');
  results.software=await fallback(browser,origin,options,'software');
  results.reduced=await reduced(browser,origin,options,false);
  results.reducedFlat=await reduced(browser,origin,options,true);
  results.interrupted=await interrupt(browser,origin,options);
  results.slow=await slow(browser,origin,options);
  return {ok:true,...results};
}
