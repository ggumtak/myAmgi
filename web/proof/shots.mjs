import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { out } from './build.mjs';
import { button, ready } from './observe.mjs';
import { scripted } from './behavior.mjs';

const images=process.env.UI_PROOF_IMAGES ? resolve(process.env.UI_PROOF_IMAGES) : out;

export async function validateLayout(page) {
  return page.evaluate(()=>{
    const box=document.querySelector('.wr-scene').getBoundingClientRect();
    const view=document.querySelector('.wr-view');
    const actions=Array.from(document.querySelectorAll('.wr button,.amgi-bottomnav button,.amgi-rail button'))
      .filter(el=>el.getClientRects().length && !el.disabled);
    const issues=[];
    if (document.body.innerText.includes('ResizeObserver')) issues.push('화면 크기 오류');
    for (const el of actions) {
      const b=el.getBoundingClientRect();
      if (Math.round(b.width)<48 || Math.round(b.height)<48 || el.scrollWidth>el.clientWidth+2 ||
          el.scrollHeight>el.clientHeight+2) issues.push([el.className,Math.round(b.width),Math.round(b.height)]);
    }
    const sockets=actions.filter(el=>el.classList.contains('wr-socket')).map(el=>el.getBoundingClientRect());
    if (sockets.some((b,i)=>sockets.slice(i+1).some(c=>c.left<b.right && b.left<c.right &&
      b.top<c.bottom && c.top<b.bottom))) issues.push('겹치는 자리');
    if (Math.max(document.documentElement.scrollWidth,view.scrollWidth)>innerWidth+1 ||
        view.scrollWidth>view.clientWidth+1 || box.x<0 || box.right>innerWidth+1) issues.push('가로 넘침');
    if (window.stats.some(f=>f.acting)) issues.push('동작 줄이기');
    return {size:[innerWidth,innerHeight],scene:Math.round(box.width),buttons:actions.length,issues};
  });
}

export async function snap(page,name,room=false) {
  const path=resolve(images,'rooms',name+'.png');
  await page.evaluate(()=>document.fonts.ready);
  // The reduced-motion fixture already stops the room. Do not fast-forward a live wallet.
  const options={scale:'css',path};
  if (room) return page.locator('.wr-scene').screenshot({...options,scale:'device'});
  return page.screenshot(options);
}

async function sheet(browser,shots) {
  const gallery=await browser.newPage({viewport:{width:1218,height:1724}});
  try {
    const html=shots.map(data=>'<img width="390" src="data:image/png;base64,'+data.toString('base64')+'">').join('');
    await gallery.setContent('<body style="background:#be9876;margin:12px;display:grid;gap:12px;grid-template-columns:repeat(3,390px)">'+html);
    await gallery.screenshot({path:resolve(images,'tab.png'),fullPage:true});
  } finally { await gallery.close(); }
}

export async function shots(browser,examples) {
  await mkdir(resolve(images,'rooms'),{recursive:true});
  const rooms=[],files=[];
  async function take(profile,options,name,action) {
    const prefs={...profile,'study.leftHanded':!!options.largeText,theme:options.dark?'dark':'light'};
    return scripted(browser,prefs,{...options,reduce:true},async run=>{
      const {page}=run;
      if (options.largeText) await page.addStyleTag({content:'html { font-size: '+options.largeText+'px !important }'});
      await run.enter();
      await ready(page);
      if (action) await action(page);
      await ready(page);
      const data=await snap(page,name);
      if (!options.width) files.push(data);
      if (options.width===1024) {
        if (!await page.locator('[role="dialog"]').count()) await snap(page,name+'-room',true);
        if (!options.flat && !options.dark) await writeFile(resolve(images,'wide.png'),data);
      }
      const result=await validateLayout(page);
      rooms.push({name,...result});
      if (await page.locator('[role="dialog"]').count()) {
        await page.keyboard.press('Escape');
        await page.locator('[role="dialog"]').waitFor({state:'hidden'});
      }
      await run.leave();
    });
  }
  const click=label=>p=>button(p,label).first().click();
  const decorate=async p=>{ await click('꾸미기')(p); await click('옮기기')(p); };
  const route=click('책 보내기');
  await take({}, {}, 'start');
  await take(examples.part,{},'visit');
  await take(examples.opened,{},'browse',click('가게'));
  await take(examples.large,{},'move',decorate);
  await take(examples.mid,{},'send',route);
  await take(examples.large,{dark:true},'night');
  assert.equal(files.length,6);
  await sheet(browser,files);
  for (const flat of [false,true]) {
    for (const [width,height] of [[320,640],[360,740],[390,844],[840,850],[1024,768]]) {
      for (const dark of [false,true]) {
        const name=[flat?'flat':'gl',width,dark?'dark':'light'].join('-');
        await take(examples.large,{flat,width,height,dark},name);
      }
    }
  }
  for (const [key,action] of Object.entries({decorate,route,shop:click('가게'),cast:click('친구들과 알 보기')}))
    await take(examples.large,{width:320,height:640},'compact-'+key,action);
  for (const [key,action] of Object.entries({visit:null,decorate,route,shop:click('가게'),cast:click('친구들과 알 보기')})) {
    for (const [tag,largeText] of [['large',24],['double',32]])
      await take(examples.large,{width:320,height:640,largeText},tag+'-'+key,action);
  }
  for (const [width,height] of [[320,640],[1024,768]]) {
    const settings={width,height,largeText:32,flat:true};
    await take(examples.large,settings,'receipt-'+width,p=>p.locator('.mill-wallet').click());
    await take(examples.large,settings,'clothes-'+width,async p=>{
      await click('친구들과 알 보기')(p);
      await p.locator('.wr-friends button').first().click();
      await click('옷 입히기')(p);
    });
    await take(examples.large,settings,'arrows-'+width,async p=>{
      await route(p);
      await p.locator('.wr-board button').first().click();
      await p.locator('.wr-arrows').scrollIntoViewIfNeeded();
    });
  }
  await take(examples.dense,{width:390,height:720},'busy');
  await take(examples.dense,{width:390,height:720,low:true,limited:true},'busy-low');
  return {ok:rooms.every(r=>!r.issues.length),rooms};
}
