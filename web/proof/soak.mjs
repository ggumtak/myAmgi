import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { session,button,ready,quiet } from './observe.mjs';
import { round } from './metrics.mjs';

// Chrome process CPU seconds on this computer. This cannot measure device
// power, thermal throttling, Android PSS, or the system compositor's cost.
export async function soak(browser,origin,options={}) {
  const run=await session(browser,origin,options);
  const {page}=run;
  const cdp=await browser.newBrowserCDPSession();
  async function checkpoint() {
    const {processInfo}=await cdp.send('SystemInfo.getProcessInfo');
    const at=performance.now();
    const cpu={};
    for (const {id,type,cpuTime} of processInfo) {
      if (/renderer|gpu/i.test(type)) cpu[type+id]=cpuTime;
    }
    return {at,cpu,observed:await page.evaluate(()=>window.observed())};
  }
  async function measure(seconds,play) {
    const begin=await checkpoint();
    const deadline=begin.at+seconds*1000;
    if (play) await play(begin.at);
    await pause(Math.max(0,deadline-performance.now()));
    const end=await checkpoint();
    const elapsed=(end.at-begin.at)/1000;
    const cpu=Object.keys(begin.cpu).reduce((a,k)=>a+end.cpu[k]-begin.cpu[k],0);
    assert(Number.isFinite(cpu) && Object.keys(begin.cpu).length>0);
    const data={seconds:round(elapsed),cpuPercentOfOneCore:round(100*cpu/elapsed)};
    for (const key of ['draws','paints','frames','submitted']) {
      data[key]=end.observed[key]-begin.observed[key];
      if (!play) assert.equal(data[key],0,key);
    }
    return data;
  }
  try {
    await run.enter();
    await ready(page);
    await quiet(page);
    const snapshot=await page.screenshot({scale:'css'});
    await run.leave();
    await page.evaluate(async src=>{
      const image=document.createElement('img');
      image.id='control';
      image.style='position:fixed;inset:0;width:100%;z-index:10000';
      image.src=src;
      await image.decode();
      document.body.append(image);
      for (const animation of document.getAnimations()) animation.pause();
    },'data:image/png;base64,'+snapshot.toString('base64'));
    await quiet(page);
    const baseline=await measure(600);
    await page.evaluate(()=>document.querySelector('#control').remove());
    await run.enter();
    await ready(page);
    await quiet(page);
    const active=await measure(600,async start=>{
      for (let i=0;i<60;i++) {
        await pause(Math.max(0,start+10000*i-performance.now()));
        await page.locator('.mill-touch').click();
        await ready(page);
        await button(page,'책 보내기').click();
        await button(page,'함께 보내기').click();
        await page.locator('[data-mode="end"]').waitFor();
        await ready(page);
        await button(page,'책방으로').click();
        await ready(page);
      }
    });
    const mode=await page.locator('.wr-scene').getAttribute('data-renderer');
    assert.equal(mode,options.flat?'fallback':'gl');
    await quiet(page);
    await pause(5700);
    const idle=await measure(600);
    const delta=round(idle.cpuPercentOfOneCore-baseline.cpuPercentOfOneCore);
    await run.leave();
    const exit=await quiet(page);
    return {ok:delta<.5,platform:'Chrome desktop CPU approximation',baseline,active,idle,delta,exit};
  } finally {
    await cdp.detach();
    await run.close();
  }
}
