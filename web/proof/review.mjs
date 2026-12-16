import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { out, web } from './build.mjs';
import { serve } from './server.mjs';
import { fixture } from './fixture.mjs';
import { session, quiet } from './observe.mjs';
import { distribution, percentile, round } from './metrics.mjs';

const legacy = path=>/\/ProGame-|\/friends\//.test(path);
const forbidden = path=>/\.(?:glb|gltf)$|\/(?:View-|Stage-|three[.-]|meshopt|proof[.-]|(?:[acdmrv]\d+|icons)-[^/]+\.webp$)|\/game\/world\//i.test(path);

// Time a click on the production rating button through the next question in
// the production card frame. Never send these inputs to a real collection.
async function grade(n) {
  const frame=document.querySelector('iframe[src="/media/__amgi_frame.html"]');
  const qa=frame.contentDocument.getElementById('qa');
  const refresh=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  const transition=async (action,selector) => {
    const btn=document.querySelector(action);
    if (!btn || btn.disabled) throw new Error('Unavailable reviewer action '+action);
    return new Promise((resolve,reject)=>{
      const observer=new MutationObserver(()=>{
        if (!qa.querySelector(selector)) return;
        const elapsed=performance.now()-start;
        observer.disconnect();
        clearTimeout(timeout);
        resolve(elapsed);
      });
      observer.observe(qa,{childList:true,subtree:true});
      const timeout=setTimeout(()=>{
        observer.disconnect();
        reject(new Error('Reviewer did not show '+selector));
      },4000);
      const start=performance.now();
      btn.click();
    });
  };
  const results=[];
  for (let i=0;i<n;i++) {
    await refresh();
    const id=Number(qa.querySelector('[data-front]')?.dataset.front);
    if (!id) throw new Error('Missing production question');
    await transition('.amgi-show-answer-btn','[data-back="'+id+'"]');
    await refresh();
    results.push(await transition('.amgi-rate-good','[data-front="'+(id+1)+'"]'));
  }
  return results;
}

async function open(browser,options,flavor,visitRoom,useBaseline=!visitRoom) {
  const baseline=resolve(out,'baseline'+(flavor==='comet'?'-comet':''));
  const control=useBaseline && existsSync(baseline);
  const dir=control?baseline:resolve(web,flavor==='comet'?'dist-comet':'dist');
  const host=fixture(flavor);
  const server=await serve(host,dir);
  let app;
  async function close() {
    try { await app?.close(); } finally { await server.close(); }
  }
  try {
    app=await session(browser,server.origin,options);
    const {page,requests}=app;
    if (visitRoom) {
      await app.enter();
      await page.getByRole('button',{name:'책 보내기'}).click();
      await page.waitForFunction(()=>window.roomProof.records.some(f=>f.moving));
      await app.leave();
    }
    const before=await page.evaluate(()=>window.observed());
    const start=requests.length;
    // Leave the original document alive so stray game rAFs remain observable.
    await page.evaluate(()=>{
      const frame=document.createElement('iframe');
      frame.style.cssText='position:fixed;inset:0;border:0;width:100%;height:100%';
      frame.src='/ui/#/study/1';
      document.body.append(frame);
    });
    const element=await page.waitForSelector('iframe[src*="/ui/"]');
    const frame=await element.contentFrame();
    await frame.locator('iframe[src="/media/__amgi_frame.html"]').contentFrame()
      .locator('[data-front="1"]').waitFor({timeout:8000});
    await frame.evaluate(()=>document.fonts.ready);
    await quiet(page,250);
    const entry=requests.slice(start);
    const warm=12;
    await frame.evaluate(grade,warm);
    const times=[];
    async function block(n) {
      await page.bringToFront();
      const result=await frame.evaluate(grade,n);
      assert.equal(result.length,n);
      times.push(...result);
    }
    async function finish() {
      const idle=await quiet(page,350);
      const after=await page.evaluate(()=>window.observed());
      const all=requests.slice(start);
      const rating=all.slice(entry.length);
      const data={
        control,entryLegacy:entry.filter(legacy),proof:all.filter(forbidden),
        game:rating.filter(legacy),graphs:rating.filter(path=>path==='/_anki/graphs'),
        answers:host.answers(),idle,renderer:after.paints-before.paints,
        draws:after.draws-before.draws, raf:after.frames-before.frames,
        timing:distribution(times),samples:times.map(round),requests:counts(all),
      };
      assert.deepEqual(host.errors,[]);
      assert.equal(data.answers,times.length+warm);
      assert.equal(data.game.length+data.proof.length+data.graphs.length,0);
      assert.equal(data.renderer+data.draws+data.raf,0);
      if (flavor==='comet') assert.equal(data.entryLegacy.length,0);
      return data;
    }
    return {block,finish,close};
  } catch (error) {
    await close();
    throw error;
  }
}

function counts(all) {
  const result={};
  for (const path of all) result[path]=(result[path]||0)+1;
  return result;
}

// Resample paired blocks to avoid treating adjacent ratings as independent.
function estimate(a,b,size) {
  const delta=(x,y,p)=>percentile(y,p)-percentile(x,p);
  const median=[], tail=[];
  let seed=93;
  for (let k=0;k<2000;k++) {
    const x=[], y=[];
    for (let i=0;i<a.length;i+=size) {
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      const from=Math.floor(seed/2**32*a.length/size)*size;
      x.push(...a.slice(from,from+size));
      y.push(...b.slice(from,from+size));
    }
    median.push(delta(x,y,.5));
    tail.push(delta(x,y,.95));
  }
  const interval=values=>[round(percentile(values,.025)),round(percentile(values,.975))];
  const result={median:round(delta(a,b,.5)),p95:round(delta(a,b,.95)),ciMedian:interval(median),ci95:interval(tail)};
  return {...result,investigate:result.median>=1 || result.p95>=2,
    credible:result.ciMedian[0]>0 || result.ci95[0]>0};
}

const size=10;
async function pair(browser,options,reverse=false,visit=true) {
  const before=()=>open(browser,options,'pro',false);
  const test=()=>open(browser,options,'pro',visit,false);
  let control,candidate;
  try {
    if (reverse) { candidate=await test(); control=await before(); }
    else { control=await before(); candidate=await test(); }
    for (let i=0;i<40;i++) {
      const order=Boolean(i%2)!==reverse?[candidate,control]:[control,candidate];
      for (const run of order) await run.block(size);
    }
    const base=await control.finish();
    const after=await candidate.finish();
    assert.deepEqual(after.entryLegacy.slice().sort(),base.entryLegacy.slice().sort());
    return {reverse,visit,base,after,delta:estimate(base.samples,after.samples,size)};
  } finally {
    await Promise.all([control?.close(),candidate?.close()]);
  }
}

// A fixed investigation plan. Retain the original measurements, reverse
// setup order, and measure the same experiment without a room visit.
export async function investigate(first,options) {
  const extra=[];
  let noVisit;
  for (const [reverse,visit] of [[true,true],[false,false],[false,true],[true,true]]) {
    const browser=await chromium.launch({channel:'chrome'});
    try {
      const result=await pair(browser,options,reverse,visit);
      if (visit) extra.push(result);
      else noVisit=result;
      console.log(visit?'paired':'control',result.delta.median,result.delta.p95);
    } finally { await browser.close(); }
  }
  const all=[first,...extra];
  const a=all.flatMap(p=>p.base.samples), b=all.flatMap(p=>p.after.samples);
  const delta=estimate(a,b,size);
  return {
    ok:!first.delta.credible && !delta.credible && !delta.investigate,
    pairs:a.length, base:distribution(a), after:distribution(b), delta, extra, noVisit,
  };
}

export async function review(browser,_,options={}) {
  const primary=await pair(browser,options);
  const comet=await open(browser,options,'comet',false);
  let clean;
  try {
    await comet.block(size);
    clean=await comet.finish();
  } finally { await comet.close(); }
  const audit=primary.delta.investigate?await investigate(primary,options):undefined;
  return {ok:audit?.ok ?? !primary.delta.credible,...primary,comet:clean,audit};
}
