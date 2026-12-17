import { afterEach, describe, expect, it, vi } from 'vitest';
import * as anki from '../../anki';
import proto from '../../anki/generated';
import type { HostPrefs } from '../../host';
import { mergeSettings } from '../../gameGate';
import { FRIENDS } from '../../components/study/friends';
import { storage, migrated } from '../testProfile';
import { UNIT } from '../work';
import { affordable, goal, offer as improvement, pinOf } from '../offers';
import { packBookmark } from '../../components/study/settlement';
import { availablePages, countMarks, hint, mark, marker, solutions, trace, validRoute, variant, fixedCell, pageFor } from './delivery';
import { execute, transaction, type Command } from './commands';
import { items, movable, offered, product, quote, type Owned } from './inventory';
import { adjusted, atSocket, compatible, freeSpot, moveTo, place, preview, reactions, sockets } from './placement';
import { readWorld, roomPatch, sameScene } from './records';
import { actor, customize, decorations, switchSeat, type Room } from './state';

function profile(): HostPrefs {
  const day = '2026-12-16';
  const days = ['2026-11-23','2026-11-29',day];
  return {
    'room.start':'2026-11-23', 'room.day':day,
    'room.goal':packBookmark({fenced:false,origin:0,shownEarned:0,shownWork:0}),
    'room.wallet':{work:110000,at:111000,coins:90000000,earned:90000000},
    'friends.hatched':5500, 'friends.draws':Object.fromEntries(FRIENDS.map(f=>[f,180])),
    'friends.album':Object.fromEntries(FRIENDS.map(f=>[f,days])),
    'friends.outfits':{ 곰:'hat',토끼:'scarf',거북이:'cape' },
  };
}
const full = () => Object.fromEntries(items.map(id=>[id,product(id).costs.length])) as Owned;
const stocked = () => ({ ...profile(),'room.owned':full() });
function arranged(prefs: HostPrefs): Room {
  let room = readWorld(prefs)!.room;
  for(const id of items) room = preview(room,id);
  room = switchSeat(room,0,actor(prefs,'토끼',4));
  room = switchSeat(room,1,actor(prefs,'아기용',1));
  return switchSeat({ ...room, light:3 },2,actor(prefs,'곰'));
}

describe('books',()=>{
  it('has an exact minimum for each delivery, and assistance from any legal first move',()=>{
    for(const board of availablePages(Number.MAX_SAFE_INTEGER/2048).flatMap(p=>[p,variant(p,true)])) {
      expect(solutions(board,board.minimum-1)).toHaveLength(0);
      for(const limit of [board.minimum,board.minimum+1]){
        const valid=solutions(board,limit);
        expect(valid.length>0).toBe(true);
        for (const {mask} of valid){
          expect(validRoute(board,mask,limit)).toBe(true);
          expect(trace(board,mask).stop).toBe('arrived');
        }
        for(let cell=0;cell<12;cell++) for(let d=-1;d<4;d++){
          if(fixedCell(board,cell)) continue;
          let mask=mark(0,cell,d);
          expect(marker(mask,cell)).toBe(d);
          for(let i=0;i<12;i++){
            const h=hint(board,mask,limit);
            if(!h) break;
            mask=mark(mask,h.cell,h.direction);
            expect(countMarks(mask)).toBeLessThanOrEqual(limit);
          }
          expect(trace(board,mask).stop).toBe('arrived');
        }
        expect(validRoute(board,mark(0,board.target,0),limit)).toBe(false);
      }
    }
  });
  it('preserves both versions of a route, including the correct stamp and stop order',()=>{
    const prefs=stocked(), world=readWorld(prefs)!;
    for (const base of world.pages) {
      const board=variant(base,true);
      const route=solutions(board,board.minimum)[0];
      const {path}=trace(board,route.mask);
      expect(path).not.toContain(board.skip);
      expect(path.indexOf(board.via!)).toBeGreaterThan(path.indexOf(board.stamp));
      expect(validRoute(board,mark(0,board.skip!,0),board.minimum)).toBe(false);
      const favorite={room:world.room,owned:world.owned,route,ending:0};
      const draft={board:base.id,mask:0};
      const saved={...prefs,...roomPatch(prefs,{...world,draft,favorite})};
      expect(readWorld(saved)).toMatchObject({favorite,draft});
      expect(pageFor([],board.id)).toBeUndefined();
      expect(variant(board,false)).toEqual(base);
    }
  });
  it('takes useful alternate routes and explains a stop without changing the record',()=>{
    const board = availablePages(110000).find(p=>p.start===4 && p.stamp===5 && p.target===3)!;
    const paths=solutions(board,2).map(s=>trace(board,s.mask).path);
    expect(paths).toEqual(expect.arrayContaining([[4,5,6,7,3],[4,5,1,2,3],[4,5,6,2,3]]));
    expect(trace(board,0).stop).toBe('edge');
    expect(trace(board,mark(0,5,2)).stop).toBe('repeat');
    expect(trace(board,mark(mark(0,4,3),0,0)).stop).toBe('miss');
  });
});

describe('portable room',()=>{
  it('round trips placements, finishes, looks, a draft and a favorite after wardrobe changes',()=>{
    const prefs=stocked();
    const world=readWorld(prefs)!;
    const room=arranged(prefs);
    const page=world.pages[0];
    const route=solutions(page,page.minimum)[0];
    const scene={room,owned:world.owned,route,ending:2};
    const draft={board:route.board,mask:0};
    const patch=roomPatch(prefs,{...world,room,draft,favorite:scene});
    const saved=JSON.parse(JSON.stringify({...prefs,...patch}));
    expect(readWorld(saved)).toMatchObject({room,draft,favorite:scene});
    expect(sameScene(readWorld(saved)!.favorite!,scene)).toBe(true);
    expect(sameScene(readWorld(saved)!.favorite!,{...scene,ending:(scene.ending+1)%3})).toBe(false);
    const reordered=JSON.parse(JSON.stringify(saved),(_,value)=>value && typeof value==='object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).reverse()) : value);
    expect(readWorld(reordered)?.version).toBe(readWorld(saved)?.version);
    expect(JSON.stringify(saved).length).toBeLessThan(16384);
    for (const {item,x,y} of saved['room.layout']){
      expect(item).toMatch(/^[a-z0-9-]{1,24}$/);
      for (const n of [x,y]) expect(Number.isInteger(n) && n>=0 && n<=1000).toBe(true);
    }
    saved['friends.outfits']={곰:'wings'};
    const after=readWorld(saved)!;
    expect(after.room.cast[2].look).toBe('wings');
    expect(after.favorite).toEqual(scene);
    const raw=saved['room.layout'];
    for(const bad of [raw.slice(1).concat(raw[1]),raw.slice(0,-1),[...raw,{item:'x',x:0,y:0}],
      raw.map((row: {item:string})=>row.item.startsWith('m')?{...row,x:0}:row),
      raw.map((row: {item:string})=>row.item.startsWith('p')?{...row,item:'p'+'z'.repeat(17)}:row)]){
      expect(readWorld({...saved,'room.layout':bad})).toBeNull();
    }
    expect(readWorld({...saved,'room.owned':{}})).toBeNull();
    expect(readWorld({...saved,'friends.album':{}})).toBeNull();
    expect(readWorld({...saved,'room.theme':{wall:'w0',floor:'x'}})).toBeNull();
  });

  it('rotates, stores and re-places each item, rejects occupied sockets and catches broken saves',()=>{
    const prefs=stocked();
    const world=readWorld(prefs)!;
    let room=arranged(prefs);
    for(const id of movable) {
      const pos=room.pieces[id]!;
      expect(atSocket(room,pos.socket)).toBe(id);
      expect(moveTo(room,id,sockets[pos.socket])).toEqual(pos);
      room=place(room,id);
      const available=freeSpot(room,id);
      expect(available).toBeDefined();
      room=place(room,id,{...available!,turn:3});
      expect(room.pieces[id]?.turn).toBe(3);
    }
    expect(compatible('m04',5)).toBe(false);
    expect(place(room,'m04',room.pieces.m03)).toBe(room);
    const corrupt={...room,pieces:{...room.pieces,m01:room.pieces.m02}};
    expect(()=>roomPatch(prefs,{...world,room:corrupt})).toThrow();
    expect(readWorld({...prefs,'room.owned':{m00:100}})).toBeNull();
  });

  it('previews a tall piece in a crowded room without removing or rotating other belongings',()=>{
    const prefs=stocked();
    const room=readWorld(prefs)!.room;
    const edges=[0,3,4,7,8,11];
    room.pieces={};
    const small=movable.filter(id=>compatible(id,5));
    for (const [i,key] of small.entries()) room.pieces[key]={socket:edges[i],turn:3};
    for (const key of ['m03','m04'] as const) {
      const original=structuredClone(room);
      expect(freeSpot(room,key)).toBeUndefined();
      const next=preview(room,key);
      expect(room).toEqual(original);
      expect(adjusted(room,next)).toBeTruthy();
      expect(small.filter(k=>room.pieces[k]?.socket!==next.pieces[k]?.socket)).toHaveLength(1);
      expect(small.every(k=>next.pieces[k]?.turn===3)).toBe(true);
      const used=Object.values(next.pieces).map(p=>p.socket);
      expect(new Set(used).size).toBe(small.length+1);
      expect(compatible(key,next.pieces[key]!.socket)).toBe(true);
    }
  });

  it('keeps the selected finishes independent of purchases and the saved scene',()=>{
    const prefs=stocked();
    const world=readWorld(prefs)!;
    const board=world.pages[0];
    let room=arranged(prefs);
    for(const {id} of decorations) room=customize(room,id,true);
    const favorite={room,owned:world.owned,route:solutions(board,board.minimum)[0],ending:0};
    for(const {id} of decorations) {
      const current=customize(room,id,false);
      const patch=roomPatch(prefs,{...world,room:current,favorite});
      const loaded=readWorld({...prefs,...patch});
      expect(loaded?.room.plain).toEqual(current.plain);
      expect(loaded?.favorite?.room.plain).toEqual(room.plain);
      expect(loaded?.owned).toEqual(world.owned);
      expect(readWorld({...prefs,...patch,'room.owned':{...world.owned,[id]:1}})).toBeNull();
    }
  });

  it('reacts to the real arrangement and does not pay for a reaction',()=>{
    const prefs=stocked();
    const room=arranged(prefs);
    const seen = new Set<string>();
    const cast=[actor(prefs,'거북이'),actor(prefs,'아기용'),actor(prefs,'토끼')];
    const before=structuredClone(prefs);
    expect(reactions({...room,cast},full()).find(r=>r.id==='r0')).toMatchObject({who:2,partner:0});
    for(const first of [cast[0],actor(prefs,'생쥐')]){
      for(const id of movable)for(const [socket] of sockets.entries()){
        const test=place({...room,cast:[first,...cast.slice(1)],pieces:{m02:{socket:4,turn:0},m04:{socket:3,turn:0}}},id,{socket,turn:0});
        for(const reaction of reactions(test,full(),true,true)) seen.add(reaction.id);
      }
    }
    for (const r of reactions({...room,cast:[cast[0],cast[1],actor(prefs,'생쥐')],
      pieces:{m04:{socket:3,turn:0}}},full())) seen.add(r.id);
    expect(seen.size).toBe(12);
    expect(prefs).toEqual(before);
  });
});

describe('atomic writes',()=>{
  afterEach(()=>vi.restoreAllMocks());
  it('keeps the same shop and route decisions through a profile upgrade and reload',async()=>{
    const day='2026-12-16';
    const start={ 'room.start':day,'room.day':day,'friends.hatched':0 };
    const blankPrefs: HostPrefs={...start,'room.wallet':{work:0,at:0,coins:0,earned:0},
      'room.goal':packBookmark({origin:0,shownWork:0,shownEarned:0,fenced:false})};
    const blank=readWorld(blankPrefs)!;
    expect(blank.pages).toEqual([]);
    expect(offered(blank.pages,blank.owned)).toEqual([]);
    const work=1300;
    const target=storage({...start,'room.wallet':{work,at:work,coins:0,earned:0}});
    vi.spyOn(anki,'graphs').mockResolvedValue(proto.stats.GraphsResponse.create({
      buttons:{allTime:{learning:[work,0,0,0],young:[0,0,0,0],mature:[0,0,0,0]}},
      reviews:{count:{}},rolloverHour:4,
    }));
    await target.game.settle();
    const visit=readWorld(target.get())!;
    expect(visit.record.bookmark.origin).toBe(work);
    expect(visit.record.mill.bal).toBe(13000n*UNIT);
    expect(visit.pages.length).toBeGreaterThan(0);
    const sample={...start,'room.wallet':{work:1,at:1,coins:10,earned:10}};
    for (const origin of [0,1]) {
      const prefs={...sample,'room.goal':packBookmark({origin,shownWork:1,shownEarned:10,fenced:false})};
      expect(readWorld(prefs)?.pages).toEqual(visit.pages);
    }
    const [id]=offered(visit.pages,visit.owned);
    expect(id).toBeDefined();
    const offer=quote(id,visit.owned)!;
    expect(transaction(blankPrefs,blank.version,{kind:'buy',offer})).toBeNull();
    const board=visit.pages[0];
    const draft=solutions(board,board.minimum)[0];
    expect(()=>roomPatch(blankPrefs,{...blank,draft})).toThrow();
    expect(transaction(target.get(),visit.version,{kind:'route',draft})?.result.draft).toEqual(draft);
    const paid=await execute(target.game,visit,{kind:'buy',offer});
    expect(paid?.owned[id]).toBe(offer.to);
    expect((await execute(target.game,paid!,{kind:'route',draft}))?.draft).toEqual(draft);
    await target.game.settle();
    const saved=readWorld(structuredClone(target.get()))!;
    expect(saved.draft).toEqual(draft);
    expect(saved.owned[id]).toBe(offer.to);
    expect(saved.record.mill.bal).toBe(BigInt(13000-offer.price)*UNIT);
    expect(readWorld({...blankPrefs,'room.owned':saved.owned})).toBeNull();
    const layout={'room.layout':target.get()['room.layout'],'room.theme':target.get()['room.theme']};
    expect(readWorld({...blankPrefs,...layout})).toBeNull();
    for(const n of [1,2,17,116,943,10000]) {
      const state=migrated(target.get(),work+n);
      expect(readWorld(state)?.pages).toEqual(availablePages(n));
    }
  });

  it('charges exactly the displayed combined price, once, including when the reply is lost',async()=>{
    const states: HostPrefs[]=[];
    for(const i of [false,true]) {
      const target=storage(migrated(profile()));
      let paid=0;
      for(const id of items) {
        for(;;){
          const world=readWorld(target.get())!;
          expect(offered(world.pages,world.owned).includes(id)).toBe(true);
          const offer=quote(id,world.owned,!!i);
          if(!offer) break;
          const buy: Command={kind:'buy',offer};
          expect(transaction(target.get(),world.version,{kind:'buy',offer:{...offer,price:0}})).toBeNull();
          target.save.mockImplementationOnce(async patch=>{ target.persist(patch); throw new Error(); });
          const [result,duplicate]=await Promise.all([execute(target.game,world,buy),execute(target.game,world,buy)]);
          expect(duplicate).toBeNull();
          expect(result?.owned[id]).toBe(offer.to);
          const patch=target.save.mock.calls.at(-1)![0];
          expect(Object.keys(patch).sort()).toEqual(['room.ledger','room.owned']);
          paid+=offer.price;
          expect(result?.record.mill.bal).toBe(BigInt(90000000-paid)*UNIT);
          expect(result?.record.mill.power).toBeGreaterThan(world.record.mill.power);
          expect(await execute(target.game,world,buy)).toBeNull();
        }
      }
      expect(paid).toBe(items.flatMap(id=>product(id).costs).reduce((a,b)=>a+b,0));
      expect(readWorld(target.get())?.owned).toEqual(full());
      states.push(target.get());
      target.read.mockRestore();
    }
    for (const key of ['owned','power','bal','spent'] as const) {
      expect(readWorld(states[0])!.record.mill[key]).toEqual(readWorld(states[1])!.record.mill[key]);
    }
  });

  it('keeps a goal after buying the selected item in the shop, even when it becomes affordable',async()=>{
    const target=storage(migrated(profile()));
    try {
      const s=readWorld(target.get())!.record.mill;
      const item=improvement(s,'P',0)!;
      expect(await target.game.choose(item)).toBe(true);
      const world=readWorld(target.get())!;
      expect(world.record.mill.pin).toEqual(pinOf(item));
      const result=await execute(target.game,world,{kind:'buy',offer:quote(items[0],world.owned)!});
      expect(result).toBeTruthy();
      const saved=readWorld(target.get())!.record.mill;
      const next=goal(saved);
      expect(saved.pin).toEqual(pinOf(next));
      expect(saved.pin).not.toEqual(pinOf(item));
      saved.bal=next.price*UNIT;
      expect(affordable(saved,goal(saved))).toBe(true);
      expect(goal(saved)).toEqual(next);
    } finally { target.read.mockRestore(); }
  });

  it('checks funds and prerequisites again at commit',async()=>{
    const state=profile();
    const world=readWorld(state)!;
    expect(transaction(state,world.version,{kind:'buy',offer:quote('m08',{})!})).toBeNull();
    const poor=migrated({...state,'room.wallet':{...world.record.wallet,coins:0,earned:0}});
    expect(transaction(poor,world.version,{kind:'buy',offer:quote('m00',{})!})).toBeNull();
  });

  it('serializes a delayed settlement with a purchase, a stale draft, a look and a home change',async()=>{
    const initial=migrated(profile());
    const {game,save,persist,get}=storage(initial);
    const shown=readWorld(initial)!;
    const before=shown.record.wallet;
    const offer=quote('m00',{})!;
    vi.spyOn(anki,'graphs').mockResolvedValue(proto.stats.GraphsResponse.create({
      buttons:{allTime:{learning:[before.at+1,0,0,0],young:[0,0,0,0],mature:[0,0,0,0]}},
      reviews:{count:{}},rolloverHour:4,
    }));
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    save.mockImplementationOnce(async patch=>{ await gate; return persist(patch); })
      .mockImplementationOnce(async patch=>{ persist(patch); throw new Error(); });
    const settling=game.settle();
    const purchase=execute(game,shown,{kind:'buy',offer});
    const stale=execute(game,shown,{kind:'room',room:{...shown.room,light:2}});
    const outfit=game.dress('곰','scarf');
    const home=game.pin('곰',undefined);
    try { await vi.waitFor(()=>expect(save).toHaveBeenCalledOnce()); }
    finally { release(); }
    const [,paid,ignored,dressed,pinned]=await Promise.all([settling,purchase,stale,outfit,home]);
    expect(paid?.owned.m00).toBe(1);
    expect([ignored,dressed,pinned]).toEqual([null,true,true]);
    const saved=get();
    const {record:{wallet,mill}}=readWorld(saved)!;
    expect(wallet.work).toBe(before.work+1);
    expect(mill.gross).toBe(mill.prior);
    expect(mill.gross-mill.bal).toBe(BigInt(offer.price)*UNIT);
    expect(saved['room.layout']).toBeUndefined();
    expect(saved['friends.outfits']).toMatchObject({곰:'scarf'});
    expect(saved['friends.home']).toMatchObject({friend:'곰'});
    expect(mergeSettings(saved,{...initial,theme:'dark'})).toEqual({...saved,theme:'dark'});
    expect(await execute(game,shown,{kind:'buy',offer})).toBeNull();
    expect(save).toHaveBeenCalledTimes(4);
  });

  for(const kind of ['buy','room','route','favorite'] as const) {
    it('handles interruption and retry of '+kind,async()=>{
      const state:HostPrefs=migrated(kind==='buy'?profile():stocked());
      const {read,save,game,get,publish,persist}=storage(state);
      const world=readWorld(state)!;
      const page=world.pages[0], draft=solutions(page,page.minimum)[0];
      const room=arranged(stocked());
      const command: Command=kind==='buy'?{kind,offer:quote('m00',{})!}
        :kind==='room'?{kind,room}:kind==='route'?{kind,draft}
        :{kind,scene:{room,owned:world.owned,route:draft,ending:1}};
      const send=()=>execute(game,world,command);
      read.mockRejectedValueOnce(new Error());
      expect(await send()).toBeUndefined();
      expect(save).not.toHaveBeenCalled();
      save.mockRejectedValueOnce(new Error()).mockRejectedValueOnce(new Error());
      expect(await send()).toBeUndefined();
      expect(publish).not.toHaveBeenCalled();
      expect(get()).toEqual(state);
      save.mockImplementationOnce(async patch=>{ persist(patch); throw new Error(); });
      const [done,repeat]=await Promise.all([send(),send()]);
      expect(done?.version).toEqual(readWorld(get())?.version);
      expect(repeat).toBeNull();
      expect(save.mock.calls[0]).toEqual(save.mock.calls[1]);
      expect(await send()).toBeNull();
      expect(save).toHaveBeenCalledTimes(3);
      if(kind!=='buy') expect(readWorld(get())!.record.mill.bal).toEqual(world.record.mill.bal);
    });
  }
});
