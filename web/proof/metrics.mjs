import {fixture} from './fixture.mjs';
import {serve} from './server.mjs';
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
  desktop:{}, cpu4:{low:true,rate:4}, flat:{flat:true}, flat4:{flat:true,low:true,rate:4},
};

function limits({low,flat}) {
  const tier=flat?2:low?1:0;
  return {
    cold:[900,1500,900][tier], warm:[250,450,250][tier], gl:[1800,3000,0][tier],
    fps:[28,24,24][tier], gap:[40,50,50][tier], dpr:[1.5,1,1.5][tier],
    memory:[32,20,0][tier]*1024**2, calls:[45,26,0][tier], triangles:[80000,40000,0][tier],
  };
}

export async function opening(browser,origin,options,runs=12) {
  const cold=[],warm=[];
  for(let i=0;i<runs;i++){
    const run=await session(browser,origin,options);
    try {
      for(const data of [cold,warm]){
        const entry=await run.enter();
        assert.equal(entry.initial,'flat');
        data.push(entry);
        await run.leave();
      }
    } finally { await run.close(); }
  }
  const sample=values=>({first:distribution(values.map(v=>v.first)),
    gl:options.flat?null:distribution(values.map(v=>v.gl))});
  const first=sample(cold), again=sample(warm), b=limits(options);
  const ok=first.first.p95<=b.cold && again.first.p95<=b.warm && (!first.gl || first.gl.p95<=b.gl);
  return {ok,cold:first,warm:again};
}

export async function cycles(browser,origin,options={},n=30) {
  const run=await session(browser,origin,options);
  const {page,cdp}=run;
  const samples=[];
  try {
    await cdp.send('Performance.enable');
    for (let i=0;i<n;i++) {
      await run.enter();
      if (i%3===0) await page.locator('.mill-touch').click();
      if (i%3===1) await page.locator('.mill-more button').first().click();
      const o=await run.leave();
      if ((i+1)%5===0 || !i) {
        await cdp.send('HeapProfiler.collectGarbage');
        const info=await cdp.send('Performance.getMetrics');
        const values=Object.fromEntries(info.metrics.map(({name,value})=>[name,value]));
        samples.push({cycle:i+1,heap:values.JSHeapUsedSize,documents:values.Documents,nodes:values.Nodes,listeners:values.JSEventListeners,
          canvases:o.canvases,contexts:o.contexts-o.closed,bytes:o.bytes,bitmaps:o.bitmaps,workers:o.workers,audio:o.audio});
      }
    }
    const exit=await quiet(page);
    const live=samples.filter(o=>o.contexts+o.canvases+o.bytes+o.bitmaps+o.workers+o.audio);
    const first=samples[1]??samples[0],last=samples.at(-1);
    return {ok:!live.length && last.heap-first.heap<3*1024**2 && last.documents<=first.documents
      && last.nodes<=first.nodes+10 && last.listeners<=first.listeners+5,samples,exit};
  } finally {await run.close();}
}

export async function interactions(browser,origin,options) {
  const run=await session(browser,origin,options);
  const {page}=run;
  try {
    await run.enter();
    await ready(page);
    const idle=await quiet(page,1000);
    const segments=[];
    for (let j=0;j<3;j++) {
      await button(page,'책 보내기').click();
      await page.locator('.wr-board').waitFor();
      const start=await page.evaluate(()=>window.stats.length);
      await button(page,'함께 보내기').click();
      await page.locator('[data-mode="end"]').waitFor();
      await ready(page);
      const frames=await page.evaluate(start=>window.stats.slice(start),start);
      // Only the continuous playback, bounded by the first and last motion paint.
      // Capture UI transition latency independently of the animated intervals.
      const motion=frames.filter(f=>f.acting);
      if (motion.length<2) throw new Error('재생 프레임을 확인하지 못했어요.');
      const seconds=(motion.at(-1).at-motion[0].at)/1000;
      const gaps=motion.slice(1).map((f,i)=>f.at-motion[i].at);
      segments.push({fps:round((motion.length-1)/seconds),gaps:distribution(gaps)});
      await button(page,'책방으로').click();
      await ready(page);
    }
    const {frames,width,mode,peak}=await page.evaluate(()=>({
      frames:window.stats,width:document.querySelector('.wr-screen').clientWidth,
      mode:document.querySelector('.wr-scene').dataset.renderer,peak:window.observed().maxMemory,
    }));
    const max=key=>Math.max(...frames.map(f=>f[key]));
    const fps=Math.min(...segments.map(s=>s.fps)),gap=Math.max(...segments.map(s=>s.gaps.p95));
    const b=limits(options);
    const ok=mode===(options.limited?'flat':options.flat?'fallback':'gl') && fps>=b.fps && gap<=b.gap &&
      peak<=b.memory && max('calls')<=b.calls && max('triangles')<=b.triangles && max('size')<=Math.round(width*b.dpr);
    await run.leave();
    return {ok,mode,idle,fps,gap,segments,bytes:peak,calls:max('calls'),triangles:max('triangles'),size:max('size'),
      dpr:round(max('size')/width),decoded:max('decoded')};
  } finally {await run.close();}
}

export async function economy(browser,origin,options) {
  const page=await browser.newPage();
  const cdp=await page.context().newCDPSession(page);
  try {
    if(options.rate) await cdp.send('Emulation.setCPUThrottlingRate',{rate:options.rate});
    await page.goto(origin+'/proof.html');
    const raw=await page.evaluate(()=>window.__roomHarness.bench());
    const timing=Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,distribution(v)]));
    const initial=await page.evaluate(()=>window.__roomHarness.profiles().large);
    const host=fixture('pro',initial);
    host.days(366);
    const start=initial['room.wallet'].work;
    const server=await serve(host);
    try {
      await page.goto(server.origin+'/proof.html');
      const rows=[];
      for (let i=1;i<=42;i++) {
        host.reviews(start+i*300);
        rows.push(await page.evaluate(()=>window.__roomHarness.checkpoint()));
        assert.equal(Number(host.prefs['room.ledger'].work),start+i*300);
      }
      assert.deepEqual(host.errors,[]);
      // 실제 Pro 정산 코드를 합성 호스트에 연결한다. 기기 저장 장치의 지연은 별도 측정한다.
      timing.loopbackWrite=distribution(rows.slice(2).map(row=>row.commit));
      timing.loopbackCheckpoint=distribution(rows.slice(2).map(row=>row.total));
    } finally { await server.close(); }
    const low=options.low;
    const ok=timing.settle.p95<=(low?12:5) && timing.save.p95<=(low?6:3) && timing.rebuild.p95<=(low?350:150) &&
      timing.loopbackCheckpoint.p95<=(low?1000:500) && timing.loopbackWrite.p95<=(low?100:50);
    return {ok,timing};
  } finally { await page.close(); }
}
