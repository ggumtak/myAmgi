import assert from 'node:assert/strict';
import {setTimeout as pause} from 'node:timers/promises';
import {fixture} from './fixture.mjs';
import {serve} from './server.mjs';
import {session,button,quiet,ready,released,waitStatus,isRoom} from './observe.mjs';
import {grade,question} from './review.mjs';

// Production continues while inspecting and decorating. Compare permanent purchases
// separately and assert conservation on every observed balance.
const wallet=h=>{
  const s=h.prefs['room.ledger'];
  assert(s);
  const unit=64152000000000000000n;
  assert.equal(BigInt(s.bal)+BigInt(s.spent)*unit,BigInt(s.open)*unit+BigInt(s.gross)-BigInt(s.prior));
  return {work:Number(s.work),at:Number(s.at),open:Number(s.open),spent:Number(s.spent)};
};
const priceOf=async buy=>{
  const match=/([0-9,]+)만콩/.exec(await buy.innerText());
  assert(match);
  return Number(match[1].replaceAll(',',''));
};
const game=state=>Object.fromEntries(Object.entries(state).filter(([key])=>/^(friends|room)\./.test(key)));
const next=async(page,mode)=>{
  if (mode==='home') {
    await page.locator('.wr-view:is([data-mode=room],[data-mode=home])').waitFor();
    if (await page.locator('[data-mode=room]').count()) await button(page,'뒤로 가기').first().click();
  }
  await page.locator('.wr-view[data-mode="'+mode+'"]').waitFor();
};
async function click(p,label){
  if (['간직한 장면','장면 고르기','입체로 다시 보기'].includes(label)
      && await p.locator('[data-mode=home]').count() && !await p.locator('[role=dialog]').count())
    await button(p,'책방 설정').click();
  await button(p,label).first().click();
}
async function inspect(p) {
  await click(p,'책방 구경');
  await p.getByRole('button',{name:/가까이 보기/}).first().click();
}

export async function scripted(browser,profile,options,act) {
  const host=fixture('pro',profile);
  const server=await serve(host);
  let run;
  try {
    run=await session(browser,server.origin,options);
    await waitStore(host,p=>!!p['room.ledger']);
    const result=await act(run,host);
    assert.deepEqual(host.errors,[]);
    return {ok:true,...result,states:host.profiles.map(game).filter(s=>s['room.ledger'])};
  } finally {
    try { await run?.close(); } finally { await server.close(); }
  }
}

async function study(run,host,n) {
  const {page,requests}=run;
  await page.evaluate(()=>{location.hash='#/study/1';});
  await question(page,host.answers()+1);
  await released(page);
  await quiet(page,190);
  const state=await page.evaluate(()=>window.observed());
  const start=requests.length;
  const times=await page.evaluate(grade,n);
  assert.equal(times.length,n);
  const after=await page.evaluate(()=>window.observed());
  assert.equal(after.paints,state.paints);
  assert.equal(after.draws,state.draws);
  const game=requests.slice(start).filter(url=>isRoom(url)||/\/friends\/|\/(graphs|prefs\.set|prefs\.get|profile\.snapshot|profile\.commit)$/.test(url));
  assert.deepEqual(game,[]);
  await page.evaluate(()=>{location.hash='#/decks';});
  await button(page,'동물키우기').first().waitFor();
  return times;
}

async function waitStore(host,condition) {
  for (let i=0;i<400;i++) {
    if (condition(host.prefs)) return;
    await pause(12);
  }
  throw new Error('저장된 결과가 달라요.');
}

export async function journey(browser,options={}) {
  return scripted(browser,{},options,async(run,host)=>{
    const {page}=run;
    await waitStore(host,p=>!!p['room.goal']);
    const samples=await study(run,host,37);
    await waitStore(host,p=>Number(p['room.ledger'].work)===samples.length);
    assert.equal(host.prefs['room.ledger'].bal,'0');
    host.elapse(900000);
    await run.enter();
    await ready(page);
    await waitStore(host,p=>Number(p['room.ledger'].work)===samples.length);
    await page.locator('.mill-rate').waitFor();
    const paid=wallet(host);
    assert(BigInt(host.prefs['room.ledger'].bal)>0n);
    const rate=await page.locator('.mill-rate').innerText();
    await click(page,'동물');
    await page.locator('.mill-introduce').waitFor();
    assert.equal(await page.locator('.mill-row').count(),0);
    await page.locator('.mill-introduce').click();
    await page.locator('.wr-eggs button').last().click();
    await next(page,'cast');
    await page.locator('.wr-friends button').first().click();
    await next(page,'friend');
    await click(page,'자리 고르기');
    await page.locator('.wr-modal button').first().click();
    await next(page,'home');
    assert.equal(await page.locator('.mill-rate').innerText(),rate);
    await click(page,'동물');
    assert(await page.locator('.mill-row').count()>0);
    await click(page,'가게');
    const item=page.locator('.wr-stock button').filter({hasText:'잉크 도장'});
    await item.click();
    const buy=page.locator('.wr-product ~ button.wr-primary').first();
    const price=await priceOf(buy);
    assert(await buy.isEnabled());
    host.fail('after');
    await buy.evaluate(el=>{el.click();el.click();});
    await waitStore(host,p=>p['room.owned']?.m00===1);
    assert.equal(wallet(host).spent,price);
    await click(page,'책방에 놓기');
    await click(page,'돌리기');
    const before=host.log.length;
    await page.keyboard.press('Control+z');
    assert(!host.log.slice(before).includes('undo'));
    await click(page,'옮기기');
    await page.locator('.wr-socket[aria-pressed=false]').first().click();
    await click(page,'완료');
    await next(page,'home');
    await click(page,'책 보내기');
    await click(page,'힌트');
    await click(page,'함께 보내기');
    await next(page,'end');
    await click(page,'선물하기');
    await click(page,'이 장면 간직하기');
    await waitStore(host,p=>p['room.layout'].some(r=>r.item.startsWith('p')));
    await button(page,'간직한 장면').waitFor();
    assert(await button(page,'간직한 장면').isDisabled());
    await click(page,'책방으로');
    await click(page,'간직한 장면');
    await next(page,'saved');
    if (!options.reduce) {
      await click(page,'그때처럼 다시 보기');
      await ready(page);
    }
    assert.deepEqual(wallet(host),{...paid,spent:price});
    await run.leave();
    await study(run,host,6);
    await waitStore(host,p=>Number(p['room.ledger'].work)===host.answers());
    assert.equal(wallet(host).spent,price);
    assert.equal(wallet(host).work,samples.length+6);
    return {answers:host.answers(),intact:true};
  });
}

export async function returning(browser) {
  const day='2026-12-16';
  const profile={'room.start':day,'room.day':day,'friends.hatched':0,
    'room.wallet':{work:1300,at:1300,coins:0,earned:0}};
  return scripted(browser,profile,{reduce:true},async(run,host)=>{
    const {page}=run;
    await run.enter();
    await ready(page);
    const balance=wallet(host);
    assert.equal(balance.open,13000);
    assert.equal(await page.locator('.mill-return').count(),0);
    await button(page,'책 보내기').waitFor();
    await click(page,'가게');
    await page.locator('.wr-stock button').first().click();
    const buy=page.locator('.wr-product ~ button.wr-primary').first();
    const price=await priceOf(buy);
    assert(price>0);
    await buy.click();
    await click(page,'책방에 놓기');
    await click(page,'완료');
    await next(page,'home');
    await click(page,'책 보내기');
    await click(page,'함께 보내기');
    await next(page,'end');
    await click(page,'이 장면 간직하기');
    await button(page,'간직한 장면').waitFor();
    await run.leave();
    await page.reload();
    await button(page,'동물키우기').first().waitFor();
    await run.enter();
    await click(page,'간직한 장면');
    await next(page,'saved');
    assert.deepEqual(wallet(host),{...balance,spent:price});
    assert.equal(host.answers(),0);
    return {intact:true};
  });
}

export async function marathon(browser) {
  return scripted(browser,{},{reduce:true,flat:true},async(run,host)=>{
    const {page}=run;
    await waitStore(host,p=>!!p['room.goal']);
    assert.equal(host.prefs['room.ledger'].gross,'0');
    await run.enter();
    await ready(page);
    for(const label of ['가게','책 보내기']) assert.equal(await button(page,label).count(),0);
    await run.leave();
    host.reviews(110000);
    await run.enter();
    await waitStore(host,p=>Number(p['room.ledger'].work)===110000);
    const start=wallet(host);
    assert.equal(host.profiles.find(p=>p['room.ledger']?.work==='110000')['room.ledger'].bal,'0');
    await page.locator('.mill-rate').waitFor();
    await click(page,'책 보내기');
    await click(page,'함께 보내기');
    await next(page,'end');
    await click(page,'책방으로');
    await click(page,'친구들과 알 보기');
    await page.locator('.wr-eggs button').last().click();
    await next(page,'cast');
    await page.locator('.wr-egg').waitFor({state:'hidden'});
    assert.equal(await page.locator('.wr-egg').count(),0);
    await page.locator('.wr-friends button').first().click();
    await next(page,'friend');
    await click(page,'자리 고르기');
    await page.locator('.wr-modal button').first().click();
    await next(page,'home');
    await run.leave();
    assert.deepEqual(wallet(host),start);
    host.reviews(start.at+1);
    await run.enter();
    await waitStore(host,p=>Number(p['room.ledger'].work)===start.work+1);
    const now=wallet(host);
    assert.equal(now.work,start.work+1);
    assert.equal(now.spent,start.spent);
    await click(page,'가게');
    await page.locator('.wr-stock button').filter({hasText:'잉크 도장'}).click();
    await page.locator('.wr-product ~ button.wr-primary').first().click();
    await waitStore(host,p=>p['room.owned']?.m00===1);
    assert(wallet(host).spent>now.spent);
    await run.leave();
    return {credit:true};
  });
}

export async function delayed(browser,examples) {
  return scripted(browser,examples.opened,{reduce:true},async(run,host)=>{
    const {page}=run;
    const previous=wallet(host);
    await run.enter();
    await click(page,'꾸미기');
    await click(page,'돌리기');
    host.fail('offline');
    await click(page,'완료');
    const again=button(page,'다시 저장');
    await again.waitFor();
    await click(page,'돌리기');
    await again.waitFor({state:'hidden'});
    const gate=Promise.withResolvers();
    await page.route('**/api/host/profile.commit',async r=>{
      await gate.promise;
      await r.continue();
    },{times:1});
    try {
      const write=page.waitForRequest('**/api/host/profile.commit');
      await click(page,'완료');
      await write;
      await page.locator('.wr-view[aria-busy=true]').waitFor();
      await click(page,'보관');
      await click(page,'돌리기');
      await page.keyboard.press('Escape');
      assert(await button(page,'완료').isDisabled());
      assert(!await button(page,'꺼내기').count());
    } finally { gate.resolve(); }
    await next(page,'home');
    assert(host.prefs['room.layout'].some(row=>row.item==='m09-2'));
    assert.deepEqual(previous,wallet(host));
    await run.leave();
    return {committed:true};
  });
}

export async function interruptions(browser,example) {
  return scripted(browser,example,{reduce:true},async(run,host)=>{
    await run.enter();
    const {page}=run;
    const save=async(action,check,scope='.wr-view')=>{
      const previous=JSON.stringify(game(host.prefs));
      host.fail('offline');
      await action();
      const again=page.locator(scope).getByText('다시 저장',{exact:true});
      await again.waitFor();
      assert.equal(JSON.stringify(game(host.prefs)),previous);
      host.fail('both');
      await again.click();
      await waitStore(host,check);
      await again.waitFor({state:'hidden'});
    };
    const initial=wallet(host);
    await click(page,'가게');
    await page.locator('.wr-stock button').first().click();
    await save(()=>page.locator('.wr-primary').first().click(),p=>!!p['room.owned']);
    const charged=wallet(host);
    assert(charged.spent>initial.spent);
    await click(page,'책방에 놓기');
    await save(()=>click(page,'완료'),p=>!!p['room.layout']);
    await next(page,'home');
    await click(page,'책 보내기');
    await save(()=>click(page,'함께 보내기'),p=>p['room.layout'].some(r=>r.item.startsWith('d')));
    await next(page,'end');
    await save(()=>click(page,'이 장면 간직하기'),p=>p['room.layout'].some(r=>r.item.startsWith('p')));
    await click(page,'선물하기');
    await click(page,'이 장면 간직하기');
    const was=JSON.stringify(host.prefs['room.layout']);
    await save(()=>click(page,'이 장면으로 바꾸기'),p=>JSON.stringify(p['room.layout'])!==was,'.wr-modal');
    await next(page,'end');
    assert(await button(page,'간직한 장면').isDisabled());
    await click(page,'책방으로');
    await click(page,'친구들과 알 보기');
    await page.locator('.wr-friends button').first().click();
    await click(page,'옷 입히기');
    const change=page.locator('.wr-modal .wr-options button[aria-pressed=false]').first();
    await save(()=>change.click(),p=>!!p['friends.outfits'],'.wr-modal');
    await next(page,'friend');
    await click(page,'자리 고르기');
    const old=JSON.stringify(host.prefs['room.layout']);
    await save(()=>page.locator('.wr-modal button').nth(1).click(),p=>JSON.stringify(p['room.layout'])!==old,'.wr-modal');
    await next(page,'home');
    await run.leave();
    await page.locator('.amgi-topbar [aria-label^="오늘의 친구"]').click();
    await page.getByRole('button',{name:/내 도감/}).click();
    await page.getByRole('button',{name:/토끼 .*별/}).first().click();
    host.fail('offline');
    await click(page,'홈에 두기');
    await page.getByText(/모습을 저장할 수 없어요/).waitFor();
    assert(!host.prefs['friends.home']);
    host.fail('both');
    await click(page,'홈에 두기');
    await waitStore(host,p=>!!p['friends.home']);
    await click(page,'홈으로');
    assert.deepEqual(wallet(host),charged);
    await run.enter();
    await click(page,'간직한 장면');
    await next(page,'saved');
    await run.leave();
    return {restored:true};
  });
}

async function lose(page) {
  await page.evaluate(()=>{
    const canvas=document.querySelector('.wr-screen canvas[hidden]+canvas');
    canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();
  });
  await waitStatus(page,'fallback');
}

export async function behavior(browser,examples) {
  const losses=await scripted(browser,examples.mid,{},async(run,host)=>{
    const {page}=run;
    await run.enter();
    const start=wallet(host);
    await click(page,'꾸미기');
    await click(page,'돌리기');
    await click(page,'옮기기');
    const choices=await page.locator('.wr-socket').count();
    await lose(page);
    assert.equal(await page.locator('.wr-socket').count(),choices);
    await page.locator('.wr-socket[aria-pressed=false]').last().click();
    await click(page,'완료');
    await next(page,'home');
    await click(page,'입체로 다시 보기');
    await waitStatus(page,'gl');
    await click(page,'책 보내기');
    await click(page,'함께 보내기');
    await next(page,'play');
    await lose(page);
    await next(page,'end');
    await click(page,'책방으로');
    assert.deepEqual(start,wallet(host));
    await run.leave();
    return {restored:true};
  });
  const fallback=await scripted(browser,examples.mid,{noGL:true,reduce:true,plainImages:true},async(run,host)=>{
    const {page}=run;
    const start=wallet(host);
    await run.enter();
    await inspect(page);
    await click(page,'오른쪽으로 돌리기');
    await click(page,'쓰다듬기');
    await click(page,'책방으로');
    await click(page,'책 보내기');
    await click(page,'함께 보내기');
    await next(page,'end');
    await ready(page);
    const output=await page.evaluate(()=>window.observed());
    assert.equal(output.draws,0);
    assert.deepEqual(start,wallet(host));
    await run.leave();
    return {reduced:true};
  });
  const action=await scripted(browser,examples.unopened,{reduce:true},async(run,host)=>{
    const {page}=run;
    const start=wallet(host);
    await run.enter();
    await click(page,'친구들과 알 보기');
    const crack=page.locator('.wr-egg');
    for (let i=0;i<9 && !(await crack.innerText()).includes('1번 더');i++) await crack.click();
    host.fail('offline');
    await crack.click();
    await button(page,'다시 저장').waitFor();
    host.fail('after');
    await click(page,'다시 저장');
    await next(page,'friend');
    await waitStore(host,p=>p['friends.hatched']===1);
    assert.deepEqual(wallet(host),start);
    await run.leave();
    return {unsealed:true};
  });
  const storage=await interruptions(browser,examples.opened);
  return {ok:true,losses,fallback,action,storage};
}

export async function decorate(browser,examples) {
  return scripted(browser,{...examples.mid,'study.leftHanded':true},{width:320,height:640,reduce:true},async(run,host)=>{
    const {page}=run;
    const start=wallet(host);
    await run.enter();
    await button(page,'꾸미기').click();
    const initial=structuredClone(host.prefs['room.layout']);
    await click(page,'돌리기');
    const home=page.locator('.amgi-bottomnav .amgi-nav-item').first();
    await home.click();
    await click(page,'계속 꾸미기');
    await next(page,'edit');
    await home.click();
    await click(page,'저장하지 않고 나가기');
    await released(page);
    assert.deepEqual(host.prefs['room.layout'],initial);
    await run.enter();
    await click(page,'꾸미기');
    await page.locator('.wr-angles button').last().click();
    await click(page,'돌리기');
    await click(page,'보관');
    await click(page,'꺼내기');
    await page.locator('.wr-lights button').last().click();
    const finish=page.locator('.wr-detail');
    await finish.first().click();
    await finish.last().click();
    await home.click();
    host.fail('offline');
    await click(page,'저장하고 마치기');
    await click(page,'다시 저장');
    await released(page);
    assert.notDeepEqual(host.prefs['room.layout'],initial);
    await run.enter();
    await click(page,'꾸미기');
    assert.equal(await page.locator('.wr-lights button').last().getAttribute('aria-pressed'),'true');
    assert.equal(await finish.first().getAttribute('aria-pressed'),'false');
    assert.equal(await finish.last().getAttribute('aria-pressed'),'false');
    await click(page,'완료');
    await next(page,'home');
    await run.leave();
    assert.deepEqual(wallet(host),start);
    return {saved:true};
  });
}

export async function purchase(browser,examples,combined) {
  return scripted(browser,examples.opened,{reduce:true,flat:combined},async(run,host)=>{
    const {page}=run;
    await run.enter();
    const initial=wallet(host);
    let spent=0;
    await click(page,'가게');
    const shop=page.locator('.wr-stock');
    const option=shop.locator('button:has(.wr-price)').first();
    let changed=false;
    for (let count=0;count<50;count++) {
      await shop.waitFor();
      if (!await option.count()) break;
      await option.click();
      const bundle=button(page,'장식도 함께');
      if (combined && await bundle.count()) { await bundle.click(); changed=true; }
      const buy=page.locator('.wr-product ~ button.wr-primary').first();
      const price=await priceOf(buy);
      assert(price>0);
      const prev=host.profiles.length;
      host.fail(count%2?'after':'both');
      await buy.evaluate(node=>{node.click();node.click();});
      await page.locator('.wr-controls .wr-note[role=status]').waitFor();
      assert.equal(await page.getByRole('button',{name:/구매/}).count(),0);
      assert.equal(host.profiles.length,prev+1);
      spent+=price;
      assert.deepEqual(wallet(host),{...initial,spent});
      await click(page,'가게로');
    }
    assert(spent>0 && !await option.count());
    assert.equal(changed,combined);
    await click(page,'뒤로 가기');
    await next(page,'home');
    await run.leave();
    await run.enter();
    await click(page,'가게');
    await shop.waitFor();
    assert.equal(await option.count(),0);
    await shop.locator('button').first().click();
    await click(page,'책방에 놓기');
    await click(page,'완료');
    await next(page,'home');
    await run.leave();
    assert.deepEqual(wallet(host),{...initial,spent});
    return {owned:host.prefs['room.owned'],spent};
  });
}

export async function library(browser,examples) {
  return scripted(browser,examples.large,{reduce:true},async(run,host)=>{
    const {page}=run;
    const initial=wallet(host);
    await run.enter();
    const list=page.locator('.wr-scene-link');
    await click(page,'장면 고르기');
    await list.first().waitFor();
    const available=await list.count();
    for (let i=0;i<available;i++) {
      if (i) await click(page,'장면 고르기');
      await list.nth(i).click();
      await next(page,'route');
      const first=page.locator('.wr-board button').first();
      await first.focus();
      await page.keyboard.press('ArrowRight');
      assert(await page.locator('.wr-board button').nth(1).evaluate(el=>el===document.activeElement));
      for (let j=0;j<15;j++) {
        await click(page,'힌트');
        const step=page.locator('.wr-controls .wr-berry');
        if (!await step.count()) break;
        await step.click();
      }
      await click(page,'보내기');
      await next(page,'end');
      const endings=page.locator('.wr-controls button[aria-pressed]');
      for (let j=0;j<await endings.count();j++) {
        await endings.nth(j).click();
        await ready(page);
      }
      await click(page,'책방으로');
      await next(page,'home');
      assert.deepEqual(wallet(host),initial);
    }
    await run.leave();
    const layout=structuredClone(host.prefs['room.layout']);
    const owned=structuredClone(host.prefs['room.owned']);
    host.reviews(initial.at+35000);
    await run.enter();
    await waitStore(host,p=>Number(p['room.ledger'].work)===initial.work+35000);
    const credit=wallet(host);
    assert.equal(credit.spent,initial.spent);
    assert.equal(credit.work,initial.work+35000);
    const cash=page.locator('.mill-wallet');
    await cash.blur();
    const before=await cash.getAttribute('aria-label');
    await pause(120);
    await cash.focus();
    const spoken=await cash.getAttribute('aria-label');
    assert.match(spoken,/가진 새김콩 [0-9,]+콩 · 초당/);
    assert.notEqual(spoken,before);
    await cash.click();
    await page.locator('.wr-ledger').first().waitFor();
    const voice=page.locator('.wr-income [role=status]');
    assert.equal(await voice.innerText(),'');
    const refresh=button(page,'새로 보기 · 수입 듣기');
    await refresh.click();
    const current=await voice.textContent();
    assert.match(current,/가진 새김콩 [0-9,]+콩 · 초당/);
    await pause(1100);
    assert.equal(await voice.textContent(),current);
    await refresh.click();
    assert.notEqual(await voice.textContent(),current);
    await page.keyboard.press('Escape');
    await page.locator('.wr-modal').waitFor({state:'hidden'});
    await click(page,'책 보내기');
    await click(page,'함께 보내기');
    await next(page,'end');
    await click(page,'책방으로');
    await click(page,'간직한 장면');
    await next(page,'saved');
    assert.deepEqual(wallet(host),credit);
    // Sending a different route updates its draft, leaving the room and favorite intact.
    const permanent=rows=>rows.filter(r=>!r.item.startsWith('d'));
    assert.deepEqual(permanent(host.prefs['room.layout']),permanent(layout));
    assert(host.prefs['room.layout'].some(r=>r.item.startsWith('d') && r.x>=900));
    assert.deepEqual(host.prefs['room.owned'],owned);
    await run.leave();
    return {credit:true};
  });
}

export async function suspend(browser,examples) {
  const profile={...examples.mid,'study.soundEffects':true};
  return scripted(browser,profile,{},async(run,host)=>{
    const {page}=run;
    const start=wallet(host);
    await run.enter();
    await inspect(page);
    await click(page,'쓰다듬기');
    await page.waitForFunction(()=>window.observed().cues>0);
    await ready(page);
    await quiet(page,250,true);
    await click(page,'쓰다듬기');
    const show=visible=>page.evaluate(visible=>{
      for (const [key,value] of [['hidden',!visible],['visibilityState',visible?'visible':'hidden']]) {
        if (visible) delete document[key];
        else Object.defineProperty(document,key,{value,configurable:true});
      }
      document.dispatchEvent(new Event('visibilitychange'));
    },visible);
    await show(false);
    await released(page);
    const hidden=await quiet(page,400);
    await waitStatus(page,'loading');
    await show(true);
    await waitStatus(page,'gl');
    await next(page,'friend');
    await click(page,'책방으로');
    await click(page,'책 보내기');
    await click(page,'함께 보내기');
    await next(page,'play');
    await show(false);
    await released(page);
    await waitStatus(page,'loading');
    await show(true);
    await next(page,'end');
    await waitStatus(page,'gl');
    assert.deepEqual(start,wallet(host));
    const exit=await run.leave();
    return {cues:exit.cues,hidden};
  });
}

export async function gesture(browser,examples) {
  return scripted(browser,examples.mid,{},async(run,host)=>{
    const {page}=run;
    const start=wallet(host);
    await run.enter();
    await ready(page);
    await click(page,'꾸미기');
    await ready(page);
    const at=async (x,y)=>{
      const rect=await page.locator('.wr-screen').boundingBox();
      await page.mouse.move(rect.x+rect.width*x,rect.y+rect.height*y,{steps:6});
    };
    await at(.354,.854);
    await page.mouse.down();
    await at(.24,.8);
    await lose(page);
    await at(.122,.736);
    await page.mouse.up();
    await click(page,'완료');
    await next(page,'home');
    const row=host.prefs['room.layout'].find(r=>r.item.startsWith('m00-'));
    assert.deepEqual([row.x,row.y],[122,795]);
    await inspect(page);
    await ready(page);
    await at(.5,.44);
    await page.mouse.down();
    await at(.871,.44);
    await page.mouse.up();
    assert(await button(page,'오른쪽으로 돌리기').isDisabled());
    await click(page,'책방으로');
    await click(page,'입체로 다시 보기');
    await waitStatus(page,'gl');
    await run.leave();
    assert.deepEqual(wallet(host),start);
    return {resumed:true};
  });
}

export async function ledger(browser,examples) {
  const saves=await scripted(browser,examples.mid,{reduce:true},async(run,host)=>{
    const {page}=run;
    await run.enter();
    await run.leave();
    const start=wallet(host);
    host.reviews(start.at+5);
    host.fail('offline');
    await run.enter();
    const retry=button(page,'다시 확인');
    await retry.waitFor();
    assert.deepEqual(wallet(host),start);
    host.fail('both');
    await retry.click();
    await waitStore(host,p=>Number(p['room.ledger'].work)===start.work+5);
    const next=wallet(host);
    assert.equal(next.work,start.work+5);assert.equal(next.spent,start.spent);
    await run.leave();
    await run.enter();
    assert.deepEqual(wallet(host),next);
    await run.leave();
  });
  const read=await scripted(browser,examples.part,{reduce:true},async(run,host)=>{
    const {page}=run;
    const start=wallet(host);
    const marker=host.prefs['room.ledger'].welcome;
    // A live fixture legitimately earns money even between two adjacent navigation clicks.
    // Check the exact same instant first, then a measured interval, then the same instant again.
    host.freeze();
    host.fail('read');
    await run.enter();
    const retry=button(page,'다시 확인');
    await retry.waitFor();
    assert.equal(host.prefs['room.ledger'].welcome,marker);
    host.fail('both');
    await retry.click();
    await retry.waitFor({state:'hidden'});
    assert.equal(host.prefs['room.ledger'].welcome,marker);
    const paid=BigInt(host.prefs['room.ledger'].gross);
    await run.leave();
    await run.enter();
    assert(!await page.locator('.mill-return').count());
    assert.equal(BigInt(host.prefs['room.ledger'].gross),paid);
    await run.leave();
    host.elapse(1000);
    await run.enter();
    const earned=BigInt(host.prefs['room.ledger'].gross)-paid;
    const beans=earned*10000n/64152000000000000000n;
    assert(beans>0n && beans<10000n);
    assert.equal(await page.locator('.mill-return b').innerText(),'+'+beans.toLocaleString('ko-KR'));
    await run.leave();
    await run.enter();
    assert(!await page.locator('.mill-return').count());
    assert.equal(BigInt(host.prefs['room.ledger'].gross),paid+earned);
    assert.equal(host.prefs['room.ledger'].welcome,marker);
    assert.deepEqual(wallet(host),start);
    await run.leave();
  });
  return {ok:true,saves,read};
}

export async function renderers(browser,examples) {
  const software=await scripted(browser,examples.one,{software:true},async(run)=>{
    await run.enter();
    await ready(run.page);
    assert(!run.requests.some(path=>/\.glb(?:\.pack)?$|\/Stage-/.test(path)));
    await run.leave();
  });
  const limited=await scripted(browser,examples.dense,{low:true,limited:true,reduce:true},async(run,host)=>{
    const {page}=run;
    const initial=wallet(host);
    await run.enter();
    assert(!run.requests.some(path=>/\.glb(?:\.pack)?$|\/Stage-/.test(path)));
    await click(page,'책방 구경');
    await waitStatus(page,'flat');
    await page.getByRole('button',{name:/가까이 보기/}).first().click();
    await waitStatus(page,'gl');
    await click(page,'책방으로');
    await waitStatus(page,'flat');
    await click(page,'책방 구경');
    await waitStatus(page,'flat');
    await quiet(page,250);
    const idle=await page.evaluate(()=>window.observed());
    assert.equal(idle.contexts,idle.closed);
    assert.equal(idle.bytes,0);
    await next(page,'home');
    await waitStatus(page,'flat');
    await click(page,'책방 설정');
    await click(page,'그림으로 계속 보기');
    await waitStore(host,p=>p['room.ledger'].options[2]==='flat');
    await waitStatus(page,'flat');
    await inspect(page);
    await waitStatus(page,'flat');
    await click(page,'책방으로');
    await click(page,'책방 설정');
    await click(page,'입체로 다시 보기');
    await waitStore(host,p=>p['room.ledger'].options[2]==='3d');
    await waitStatus(page,'flat');
    assert.deepEqual(wallet(host),initial);
    await run.leave();
  });
  const toggle=await scripted(browser,examples.one,{reduce:true},async run=>{
    const {page}=run;
    await run.enter();
    for (let i=0;i<3;i++) {
      await click(page,'책방 설정');
      await click(page,'그림으로 보기');
      await waitStatus(page,'flat');
      await click(page,'책방 설정');
      await click(page,'입체로 다시 보기');
      await waitStatus(page,'gl');
    }
    await run.leave();
  });
  return {ok:true,software,limited,toggle};
}

export async function contrast(browser,examples) {
  const samples=[];
  for (const dark of [false,true]) await scripted(browser,{...examples.mid,theme:dark?'dark':'light'},
    {dark},async run=>{
      await run.enter();
      const ratios=await run.page.locator('.mill-buy.can-buy').first().evaluate(async node=>{
        const l=style=>{
          const [r,g,b]=style.match(/[0-9.]+/g).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
          return .2126*r+.7152*g+.0722*b;
        };
        const next=()=>new Promise(done=>requestAnimationFrame(done));
        node.disabled=true;
        await next();
        await next();
        node.disabled=false;
        const ratios=[];
        const start=performance.now();
        do {
          const css=getComputedStyle(node);
          const fg=l(css.color),bg=l(css.backgroundColor);
          ratios.push((Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05));
          await next();
        } while(performance.now()-start<330);
        return ratios;
      });
      assert(Math.min(...ratios)>=4.5);
      samples.push({dark,minimum:Math.min(...ratios),frames:ratios.length});
      await run.leave();
    });
  return {ok:true,samples};
}
