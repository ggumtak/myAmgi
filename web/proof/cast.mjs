import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import { web, out } from './build.mjs';
import { serve } from './server.mjs';

import { prepareComparison } from './compare.mjs';

const {values} = parseArgs({options:{
  quick:{type:'boolean'}, plates:{type:'boolean'}, inspect:{type:'boolean'}, models:{type:'string'},
}});
const output=values.models?resolve(out,'control'):out;
const marks = await prepareComparison();
await mkdir(output,{recursive:true});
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
  if (values.models) {
    const folder=resolve(values.models);
    if(!folder.startsWith(out+sep)) throw new Error('비교용 모형은 .proof 안에 두세요.');
    await page.route('**/*.glb',route=>{
      const file=new URL(route.request().url()).pathname.match(/\/([a-z0-9]+)-[^/]+\.glb$/)?.[1];
      if (!file) return route.abort();
      return route.fulfill({path:resolve(folder,file+'.glb'),contentType:'model/gltf-binary'});
    });
  }
  if (values.inspect) {
    await mkdir(resolve(output,'angles'),{recursive:true});
    await page.exposeFunction('savePlate',async (name,png)=>{
      if (!/^(angles\/[a-z]+-(views|actions)|faces(-\d+)?)$/.test(name)) throw new Error('그림 파일 이름을 확인하세요.');
      await writeFile(resolve(output,name+'.png'),Buffer.from(png.split(',')[1],'base64'));
    });
  }
  page.on('pageerror',error=>console.error(error.message));
  page.on('console',msg=>{ if (msg.type()==='error') console.error(msg.text().slice(0,160)); });
  await page.route(server.origin+'/cast.html', route=>route.fulfill({
    contentType:'text/html',body:'<!doctype html><html lang="ko"><link rel="icon" href="data:,"></html>',
  }));
  await page.goto(server.origin+'/cast.html');
  const {results,names}=await page.evaluate(async ({marks,quick,plates,inspect})=>{
    const {capture,inspectCast}=await import('/portraits/cast.js');
    const details=inspect ? await inspectCast(marks) : {};
    const album=await capture(marks,quick,plates);
    for (const [key,stats] of Object.entries(details))
      Object.assign(album.results[key],stats);
    return album;
  },{marks,...values});
  await writeFile(resolve(output,'colors.json'),JSON.stringify(results,null,2));
  for(const name of names) {
    const png=await page.evaluate(key=>window.getSheet(key),name);
    await writeFile(resolve(output,name+'.png'),Buffer.from(png.split(',')[1],'base64'));
  }
  const contacts=Object.values(results).flatMap(row=>row.contact?[row.contact]:[]);
  if (!contacts.length || contacts.some(c=>!c.ok)) process.exitCode=1;
  console.log('접지',contacts.filter(c=>c.ok).length,'/',contacts.length,Math.max(...contacts.map(c=>c.maxGap)));
  const fits=Object.values(results).flatMap(row=>row.fit?[row.fit]:[]);
  if (!fits.length || fits.some(f=>!f.ok)) process.exitCode=1;
  console.log('옷 부착',fits.filter(f=>f.ok).length,'/',fits.length, fits.reduce((n,f)=>n+(f.count??0),0));
  const edges=Object.values(results).map(row=>row.edges);
  if (!edges.length || edges.some(e=>!e.ok)) process.exitCode=1;
  console.log('얼굴 경계',edges.filter(e=>e.ok).length,'/',edges.length,
    '가장 큰 연결 영역',Math.max(...edges.map(e=>e.largest)),'픽셀, 한 얼굴 합계 최대',Math.max(...edges.map(e=>e.count)));
  if (values.inspect) {
    const areas=Object.values(results).flatMap(row=>row.detached);
    if (areas.some(n=>!(n<16))) process.exitCode=1;
    console.log('동작과 각도',areas.filter(n=>n<16).length,'/',areas.length,
      '따로 떨어진 영역 최대',Math.max(...areas),'픽셀');
    const paws=Object.values(results).flatMap(row=>row.paws);
    const passed=paws.filter(p=>p.samples>0 && p.count===0);
    if (!paws.length || passed.length!==paws.length) process.exitCode=1;
    console.log('손발 음영',passed.length,'/',paws.length,
      '얼룩',paws.reduce((sum,p)=>sum+p.count,0),'픽셀, 최대 밝기 차이',Math.max(...paws.map(p=>p.peak)));
  }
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
