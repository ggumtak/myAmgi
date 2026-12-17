import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { web, out, buildProof } from './build.mjs';
import { serve } from './server.mjs';
import { sizes } from './sizes.mjs';
import { opening, cycles, interactions, profiles, economy } from './metrics.mjs';
import { behavior, journey, marathon, returning, delayed, decorate, purchase, library, suspend, gesture, ledger, renderers, contrast } from './behavior.mjs';
import { fixture } from './fixture.mjs';
import { shots } from './shots.mjs';
import { review } from './review.mjs';
import { soak } from './soak.mjs';

const flags=new Set(process.argv.slice(2));
const energy=flags.has('--soak');
const pictures=flags.has('--pictures');
if (flags.size>1 || [...flags].some(f=>!['--soak','--pictures'].includes(f))) {
  throw new Error('node web/proof/measure.mjs [--pictures | --soak]');
}
const file=energy?'energy':pictures?'pictures':'metrics';
const results={};
const report={
  at:new Date().toISOString(),
  environment:'데스크톱 Chrome. CPU 4배 감속은 근사치이며 휴대폰 성능, PSS, 소비 전력을 측정하지 않는다.',
  profiles,results,
};

async function check(key,task) {
  try {
    results[key]=await task();
    if (!results[key].ok) process.exitCode=1;
    console.log(key,results[key].ok?'통과':'미달');
  } catch(error) {
    process.exitCode=1;
    results[key]={ok:false,error:error.message.slice(0,512),at:error.stack?.split('\n').find(s=>s.includes('/proof/'))?.trim()};
    console.error(key,results[key].error);
  }
  await writeFile(resolve(out,file+'.json'),JSON.stringify(report,(k,v)=>k==='states'?undefined:v,2)+'\n');
}

async function examplesFrom(browser) {
  const server=await serve();
  try {
    const page=await browser.newPage();
    try {
      await page.goto(server.origin+'/proof.html');
      return await page.evaluate(()=>window.__roomHarness.profiles());
    } finally { await page.close(); }
  } finally { await server.close(); }
}

function collect(o) {
  if (o===null || typeof o!=='object') return [];
  if (o.states) return o.states;
  return Object.values(o).flatMap(collect);
}

await buildProof();
const hash=createHash('sha256');
const dir=resolve(web,'dist');
for (const name of (await readdir(dir,{recursive:true,withFileTypes:true})).filter(f=>f.isFile())
    .map(f=>resolve(f.parentPath,f.name)).sort()) {
  hash.update(name.slice(dir.length).replaceAll('\\','/')).update(await readFile(name));
}
report.build=hash.digest('hex');
const browser=await chromium.launch({channel:'chrome'});
let server;
try {
  report.browser=browser.version();
  const examples=await examplesFrom(browser);
  await writeFile(resolve(out,'examples.json'),JSON.stringify(examples));
  server=await serve(fixture('pro',examples.mid));
  const {origin}=server;
  if (energy) {
    await check('desktop',()=>soak(browser,origin));
  } else if (pictures) {
    await check('screens',()=>shots(browser,examples));
  } else {
    report.baseline=(await readFile(resolve(out,'main/commit.txt'),'utf8')).trim();
    for (const [id,options] of Object.entries(profiles)) {
      await check('opening_'+id,()=>opening(browser,origin,options,24));
      await check('interaction_'+id,()=>interactions(browser,origin,options));
      if (!options.flat) {
        await check('economy_'+id,()=>economy(browser,origin,options));
        await check('journey_'+id,()=>journey(browser,options));
        await check('review_'+id,()=>review(browser,origin,options));
      }
    }
    for (const [id,options] of Object.entries(profiles))
      await check('cycles_'+id,()=>cycles(browser,origin,options));
    await check('behavior',()=>behavior(browser,examples));
    await check('renderers',()=>renderers(browser,examples));
    await check('contrast',()=>contrast(browser,examples));
    await check('ledger',()=>ledger(browser,examples));
    await check('delayed',()=>delayed(browser,examples));
    await check('gesture',()=>gesture(browser,examples));
    await check('suspend',()=>suspend(browser,examples));
    await check('decoration',()=>decorate(browser,examples));
    await check('purchases',async()=>{
      const single=await purchase(browser,examples,false);
      const together=await purchase(browser,examples,true);
      assert.deepEqual(single.owned,together.owned);
      assert.equal(single.spent,together.spent);
      return {ok:true,single,together};
    });
    await check('marathon',()=>marathon(browser));
    await check('returning',()=>returning(browser));
    await check('library',()=>library(browser,examples));
    const busy=await serve(fixture('pro',examples.dense));
    try {
      await check('busy',()=>interactions(browser,busy.origin,{}));
      await check('limited',()=>interactions(browser,busy.origin,{low:true,rate:4,flat:true,limited:true}));
    } finally { await busy.close(); }
    const saves=[...Object.values(examples),...collect(results)];
    await writeFile(resolve(out,'profiles.json'),JSON.stringify(saves));
    await check('sizes',()=>sizes(saves));
    await check('screens',()=>shots(browser,examples));
  }
} finally {
  try { await browser.close(); } finally { await server?.close(); }
}
console.log('.proof/'+file+'.json');
