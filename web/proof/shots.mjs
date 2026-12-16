import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { out } from './build.mjs';
import { session, button, ready } from './observe.mjs';

export async function validateLayout(page) {
  const geometry=await page.evaluate(()=>{
    const surface=document.querySelector('.aw-scene').getBoundingClientRect();
    const buttons=[...document.querySelectorAll('.amgi-world button')];
    const small=buttons.filter(el=>{
      const b=el.getBoundingClientRect();
      return Math.round(b.width)<44 || Math.round(b.height)<44 || b.left<0 || b.right>innerWidth+1
        || el.scrollWidth>el.clientWidth+1 || el.scrollHeight>el.clientHeight+1;
    });
    const canvas=[...document.querySelectorAll('.aw-scene canvas')].find(c=>!c.hidden);
    return {
      width:innerWidth,content:document.documentElement.scrollWidth,scene:surface.width,
      height:surface.height,px:canvas.width,buttons:buttons.length,small:small.map(el=>el.ariaLabel||el.textContent),
    };
  });
  assert.equal(geometry.content,geometry.width);
  assert.equal(geometry.scene,geometry.height);
  assert.equal(geometry.buttons,12);
  assert.deepEqual(geometry.small,[],JSON.stringify(geometry));
  return geometry;
}

export async function snap(page,name,room=false) {
  const path=resolve(out,'rooms',name+'.png');
  await mkdir(resolve(out,'rooms'),{recursive:true});
  await page.evaluate(()=>document.fonts.ready);
  const options={animations:'disabled',scale:'css',path};
  if (room) return page.locator('.aw-scene').screenshot({...options,scale:'device'});
  return page.screenshot({...options,fullPage:true});
}

export async function shots(browser,origin) {
  const rooms=[],files={};
  for (const flat of [false,true]) {
    for (const [width,height] of [[320,640],[360,740],[390,844],[840,850],[1024,768]]) {
      const run=await session(browser,origin,{flat,reduce:true,width,height});
      const {page}=run;
      try {
        await run.enter();
        for (const theme of ['light','dark']) {
          if (theme==='dark') {
            await button(page,'어두운 테마').click();
            await page.waitForFunction(()=>window.roomProof.records.at(-1)?.night);
            if (width===390 || width===840) await button(page,'왕관').click();
            if (width===360) await button(page,'목도리').click();
            if (width===320) await button(page,'날개').click();
            await ready(page);
          }
          const name=[flat?'flat':'gl',width,theme].join('-');
          const data=await snap(page,name);
          if (width===390) files[name]=data;
          if (width===1024) await snap(page,name+'-room',true);
          rooms.push({name, ...await validateLayout(page)});
          assert(!await page.evaluate(()=>window.roomProof.records.some(f=>f.moving)));
        }
        await run.leave();
      } finally { await run.close(); }
    }
  }
  const gallery=await browser.newPage({viewport:{width:780,height:1688}});
  try {
    const html=['gl-390-light','flat-390-light','gl-390-dark','flat-390-dark'].map(name=>
      '<img width="390" src="data:image/png;base64,'+files[name].toString('base64')+'">').join('');
    await gallery.setContent('<body style="margin:0;display:grid;grid-template-columns:390px 390px">'+html);
    await writeFile(resolve(out,'rooms.png'),await gallery.screenshot({fullPage:true}));
  } finally { await gallery.close(); }
  return {ok:true,rooms};
}
