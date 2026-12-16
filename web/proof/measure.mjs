import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { out, buildProof } from './build.mjs';
import { serve } from './server.mjs';
import { sizes } from './sizes.mjs';
import { prepareComparison, compare } from './compare.mjs';
import { opening, cycles, interactions, profiles } from './metrics.mjs';
import { behavior } from './behavior.mjs';
import { shots } from './shots.mjs';
import { review } from './review.mjs';
import { soak } from './soak.mjs';

const flags=new Set(process.argv.slice(2));
const energy=flags.has('--soak');
const pictures=flags.has('--pictures');
if (flags.size>1 || [...flags].some(f=>!['--soak','--pictures'].includes(f))) {
  throw new Error('Usage: node web/proof/measure.mjs [--pictures | --soak]');
}
const file=energy?'soak':pictures?'pictures':'metrics';
const results={};
const report={
  at:new Date().toISOString(),
  environment:'Chrome desktop. CPU 4x is a desktop approximation. No Android, PSS or power data.',
  profiles,results,
};

async function check(key,task) {
  try {
    results[key]=await task();
    if (!results[key].ok) process.exitCode=1;
    console.log(key,results[key].ok?'PASS':'FAIL');
  } catch(error) {
    process.exitCode=1;
    results[key]={ok:false,error:error.message};
    console.error(key,error.message);
  }
  await writeFile(resolve(out,file+'.json'),JSON.stringify(report,null,2)+'\n');
}

const graph=await buildProof();
const hash=createHash('sha256');
const dir=resolve(out,'web');
for (const entry of (await readdir(dir,{recursive:true,withFileTypes:true})).filter(f=>f.isFile())
    .sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
  hash.update(entry.name).update(await readFile(resolve(entry.parentPath,entry.name)));
}
report.build=hash.digest('hex');
if (!energy) {
  await check('sizes',()=>sizes(graph));
  await prepareComparison();
}
const server=await serve();
let browser;
try {
  browser=await chromium.launch({channel:'chrome'});
  report.browser=browser.version();
  const {origin}=server;
  if (energy) {
    await check('desktop',()=>soak(browser,origin));
  } else {
    if (!pictures) {
      for (const [id,options] of Object.entries(profiles)) {
        await check('opening_'+id,()=>opening(browser,origin,options,24));
        await check('interaction_'+id,()=>interactions(browser,origin,options));
        if (id!=='flat4') await check('cycles_'+id,()=>cycles(browser,origin,options));
        if (!options.flat) {
          await check('behavior_'+id,()=>behavior(browser,origin,options));
          await check('review_'+id,()=>review(browser,origin,options));
        }
      }
    }
    await check('fidelity',async()=>{
      const stats=await compare(browser,origin);
      return {...stats,ok:stats.contact.ok && [stats.base,stats.top].every(pair=>pair.gl.ok && pair.flat.ok)};
    });
    await check('screens',()=>shots(browser,origin));
  }
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
console.log('Report: .proof/'+file+'.json');
