import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'vite';
import { web, out } from './build.mjs';
import { serve } from './server.mjs';

import { prepareComparison } from './compare.mjs';

const marks = await prepareComparison();
await build({
  root: web, base: './', configFile: false, publicDir: false, logLevel: 'error',
  build: { outDir: resolve(out,'portraits'), emptyOutDir: true, assetsInlineLimit: 0,
    rollupOptions: {
      input: resolve(web,'proof/cast-browser.js'), preserveEntrySignatures: 'strict',
      output: {entryFileNames:'cast.js'},
    },
  },
});
const server = await serve();
let browser;
try {
  browser = await chromium.launch({channel:'chrome'});
  const page=await browser.newPage();
  page.on('pageerror',error=>console.error(error.message));
  page.on('console',msg=>{ if (msg.type()==='error') console.error(msg.text().slice(0,160)); });
  await page.route(server.origin+'/cast.html', route=>route.fulfill({
    contentType:'text/html',body:'<!doctype html><html lang="ko"><link rel="icon" href="data:,"></html>',
  }));
  await page.goto(server.origin+'/cast.html');
  const {results,names}=await page.evaluate(async ({marks,quick,plates})=>{
    const {capture}=await import('/portraits/cast.js');
    return capture(marks,quick,plates);
  },{marks,quick:process.argv.includes('--quick'),plates:process.argv.includes('--plates')});
  await writeFile(resolve(out,'colors.json'),JSON.stringify(results,null,2));
  for(const name of names) {
    const png=await page.evaluate(key=>window.getSheet(key),name);
    await writeFile(resolve(out,name+'.png'),Buffer.from(png.split(',')[1],'base64'));
  }
  const contacts=Object.values(results).flatMap(row=>row.contact?[row.contact]:[]);
  if (!contacts.length || contacts.some(c=>!c.ok)) process.exitCode=1;
  console.log('접지',contacts.filter(c=>c.ok).length,'/',contacts.length,Math.max(...contacts.map(c=>c.maxGap)));
  const fits=Object.values(results).flatMap(row=>row.fit?[row.fit]:[]);
  if (!fits.length || fits.some(f=>!f.ok)) process.exitCode=1;
  console.log('옷 부착',fits.filter(f=>f.ok).length,'/',fits.length, fits.reduce((n,f)=>n+(f.count??0),0));
  for(const mode of ['gl','flat']){
    const all=Object.values(results).map(row=>row[mode]);
    if (all.some(r=>!r.ok)) process.exitCode=1;
    console.log(mode,all.filter(r=>r.ok).length,'/',all.length,
      'overlap',Math.min(...all.map(r=>r.overlap)),
      'features',Math.max(...all.flatMap(r=>[...r.eyes,...r.nose,...r.mouth])),
      'head, body and cheek',Math.max(...all.flatMap(r=>[r.head,r.body,...r.cheeks])),
      'patch',Math.max(...all.map(r=>r.maxPatch)));
  }
} finally {
  await browser?.close();
  await server.close();
}
