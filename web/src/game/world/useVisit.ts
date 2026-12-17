import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { weakDevice } from './visual/lifecycle';
import { FRIENDS, FRIEND_DATA, type Friend, type Look } from '../../components/study/friends';
import { eggProgress, type HatchResult } from '../../components/study/hatching';
import type { StudyGame } from '../../gameGate';
import { resolveHaptics, resolveSoundEffects } from '../../studyPrefs';
import { useMotion } from '../../ui/useMotion';
import { execute, type Command } from './commands';
import { countMarks, fixedCell, hint, mark, marker, pageFor, reasons, solutions, trace, variant, type Board, type Route } from './delivery';
import { priceText } from '../numbers';
import { isPiece, pieceName, product, quote, type Item, type Offer, type Piece } from './inventory';
import type { Display, Motion } from './paths';
import { adjusted, bringOut, clamp, freeSpot, place, preview, reactions, sockets, validPosition, type Hit, type Reaction } from './placement';
import type { Sound } from './sound';
import { wardrobe, switchSeat, type Angle, type Position, type Room, type Scene, type World } from './state';
import type { Status } from './visual/lifecycle';
import { turns } from './visual/portraits';

type Mode='home'|'room'|'shop'|'edit'|'cast'|'friend'|'route'|'play'|'end'|'saved';
type Sheet='goals'|'pack'|'detail'|'settings'|'receipt'|'choice'|'pages'|'discard'|'role'|'seats'|'wardrobe'|'replace'|'objects';
type Bookmarks = { draft: Route; trail: number[] };
type Layout = { room: Room; trail: Room[] };
type Focus = { friend: Friend; angle: Angle };
const position = (item: Piece, room: Room) => room.pieces[item]?.socket;
const names = (f: Friend) => FRIEND_DATA[f].nickname;

function useSound(enabled: boolean) {
  const player=useRef<ReturnType<typeof import('./sound').instrument> | undefined>(undefined);
  const epoch=useRef(0);
  useEffect(()=>{
    function stop() {
      epoch.current++;
      player.current?.close();
      player.current=undefined;
    }
    document.addEventListener('visibilitychange',stop);
    return ()=>{
      document.removeEventListener('visibilitychange',stop);
      stop();
    };
  },[enabled]);
  return useCallback((sound: Sound)=>{
    if (!enabled || document.hidden || typeof AudioContext==='undefined') return;
    const current=epoch.current;
    if (player.current) player.current.play(sound);
    else void import('./sound').then(({instrument})=>{
      if (current===epoch.current && !document.hidden) (player.current??=instrument()).play(sound);
    }).catch(()=>{});
  },[enabled]);
}

function useTransaction() {
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const [retry,setRetry]=useState<(()=>void)>();
  function write<T>(submit: ()=> Promise<T|null|undefined>, after: (result:T)=>void, stale?: ()=>void) {
    async function run() {
      if (pending.current) return;
      pending.current=true;
      setBusy(true);
      setRetry(undefined);
      const result=await submit().catch(()=>undefined);
      pending.current=false;
      setBusy(false);
      if (result===undefined) setRetry(()=>run);
      else if (result===null) stale?.();
      else after(result);
    }
    void run();
  }
  return { busy,write,retry,clear:()=>setRetry(undefined) };
}

export function useVisit(game: StudyGame, world: World) {
  const {prefs,resolvedTheme,navigate,registerBackHandler}=useApp();
  const dark=resolvedTheme==='dark';
  const {mill}=world.record;
  const still=!useMotion(resolvedTheme)||mill.options[1];
  const sound=useSound(resolveSoundEffects(prefs) && resolvedTheme!=='eink');
  const haptics=resolvedTheme!=='eink' && resolveHaptics(prefs);
  const tx=useTransaction();
  const [mode,setMode]=useState<Mode>('home');
  const [sheet,setSheet]=useState<Sheet>();
  const [status,setStatus]=useState<Status>('loading');
  const flat=mill.options[2]==='flat';
  const setFlat=(value:boolean)=>tx.write(()=>game.options([mill.options[0],mill.options[1],value?'flat':'3d']),()=>{});
  const [lead,setLead]=useState<Friend>();
  const [retries,retry]=useState(0);
  const retryStage=()=>retry(n=>n+1);
  const [motion,animate]=useState<Motion>();
  const [speech,say]=useState('');
  const [selected,select]=useState(0);
  const [focus,inspect]=useState<Focus>();
  const [reveal,setReveal]=useState<HatchResult>();
  const [proposal,choose]=useState<Item>();
  const [purchase,bought]=useState<Offer>();
  const [bundle,toggleBundle]=useState(false);
  function setBundle(value: boolean) { tx.clear(); toggleBundle(value); }
  const [layout,edit]=useState<Layout>();
  const [item,pick]=useState<Piece>('m09');
  const [moving,move]=useState(false);
  const [puzzle,update]=useState<Bookmarks>();
  const [cell,point]=useState<number>();
  const [help,advise]=useState<ReturnType<typeof hint>>();
  const [ending,finish]=useState(0);
  function end(value: number) { tx.clear(); finish(value); }
  const [replay,show]=useState<Scene>();
  const [answer,explain]=useState('');
  const [arrival,arrive]=useState<Scene>();
  const approved=useRef<string|undefined>(undefined);
  const [leaving,leave]=useState<{url:string}>();
  const [viewAngle,adjust]=useState<Angle>();
  const egg=eggProgress(world.record.wallet.work,world.record.hatched);
  const clothes=useMemo(()=>wardrobe(prefs),[prefs]);
  const friends=clothes.discovered;
  const portrait=focus?clothes.actor(focus.friend,focus.angle):undefined;
  const home=world.room;
  const room=useMemo(()=>{
    if (mode==='home') {
      const hired=mill.order.filter((id,i)=>mill.revealed[id] && mill.levels[i]).map(i=>FRIENDS[i]);
      const met=mill.order.filter(id=>mill.revealed[id]).map(i=>FRIENDS[i]);
      const guests=[...new Set([...(lead?[lead]:[]),...hired,...home.cast.map(a=>a.friend),...met])];
      const cast=guests.slice(0,weakDevice()?2:3).map(friend=>clothes.actor(friend));
      return {...home,cast};
    }
    if (mode==='saved' && replay) return replay.room;
    if (mode==='end' && arrival) return arrival.room;
    if (mode==='shop' && proposal) return preview(home,proposal);
    if (mode==='edit' && layout) return layout.room;
    if (home.cast[selected] && viewAngle!==undefined)
      return {...home,cast:home.cast.map((a,i)=>i===selected?{...a,angle:viewAngle}:a)};
    return home;
  },[mode,home,proposal,layout,selected,viewAngle,arrival,replay,lead,clothes,mill]);
  const owned=useMemo(()=>{
    if (mode==='saved' && replay) return replay.owned;
    if (mode==='end' && arrival) return arrival.owned;
    if (mode==='shop' && proposal && !purchase) return {...world.owned,[proposal]:quote(proposal,world.owned,bundle)?.to??world.owned[proposal]};
    return world.owned;
  },[mode,proposal,world.owned,arrival,replay,bundle,purchase]);
  const display=useMemo<Display>(()=>({
    room,owned,dark,motion,workshop:mode==='home',portrait:mode==='friend'?portrait:undefined,
    ending:mode==='saved'?replay?.ending:mode==='end'?ending:undefined,
  }),[room,owned,motion,dark,mode,portrait?.friend,portrait?.look,portrait?.angle,ending,replay]);
  const index=mode==='friend'?0:Math.min(selected,Math.max(0,room.cast.length-1));
  const guest=display.portrait??room.cast[index];
  const name=guest?names(guest.friend):'새싹이';
  const board=pageFor(world.pages,puzzle?.draft.board)??world.pages[0];
  const drafts=useRef(new Map<number,number>());
  const mask=puzzle?.draft.mask??0;
  const limit=board?board.minimum+Number(!!world.owned.m02):0;
  const dirty=!!(mode==='edit' && layout?.trail.length);
  const seen=useRef(new Set<string>());

  function change(value: Mode) {
    setMode(value);
    setSheet(undefined);
    say(''); choose(undefined); move(false); animate(undefined);
    bought(undefined); setBundle(false);
    tx.clear();
  }

  function commit(command: Command, after: (w:World)=>void) {
    tx.write(()=>execute(game,world,command),after,()=>{
      setSheet(undefined);
      say('저장된 내용을 다시 확인했어요.');
    });
  }

  function suggestion(options: Reaction[]) {
    const history=Array.from(seen.current);
    return options.find(r=>!seen.current.has(r.id)) ??
      history.map(id=>options.find(r=>r.id===id)).find(Boolean);
  }

  function react(r: Reaction) {
    seen.current.delete(r.id);
    seen.current.add(r.id);
    select(r.who);
    say(r.words);
    animate({who:r.who,clip:r.id==='r8'?'p0':'p3',reaction:r.id,prop:r.prop,partner:r.partner});
    sound(r.id==='r2'?'bell':r.id==='r3'?'seal':r.id==='r8'?'cushion':'pet');
  }

  function greet(next: Room, words='', prop?: Piece) {
    const available=reactions(next,world.owned);
    const r=available.find(r=>r.prop===prop && !seen.current.has(r.id)) ??
      available.find(r=>!seen.current.has(r.id));
    if (r) {
      react(r);
    } else {
      say(words);
      if (prop) animate({who:0,clip:'place',prop});
    }
  }

  useEffect(()=>{
    if (mode==='home' && !still && mill.weight) animate({who:0,clip:'p0',work:true});
  },[mode,still,!!mill.weight]);

  function openFriend(friend: Friend, first=false) {
    change('friend');
    inspect({friend,angle:2});
    if (first) {
      say(FRIEND_DATA[friend].hello);
      animate({clip:'p3',who:0});
      sound('flourish');
    } else animate({clip:'p0',who:0});
  }

  function hatch(all: boolean) {
    if (!egg.next) return;
    const number=egg.next.number;
    tx.write(()=>game.settle({number,all}),result=>{
      setReveal(result);
      if (result.total===1) openFriend(result.meetings[0].friend,true);
      else {
        change('cast');
        say('친구들이 모였어! 한 명씩 인사해 볼까?');
        sound('finish');
      }
    },()=>say('이미 인사한 친구야. 친구들 사이에서 찾아볼까?'));
  }

  function dress(look: Look) {
    if (!focus) return;
    tx.write(()=>game.dress(focus.friend,look),()=>{
      setSheet(undefined);
      sound('soft');
      say('어때? 나한테 잘 어울려?');
      animate({who:0,clip:'p1'});
    });
  }

  function seat(n: number, remove=false) {
    if (!portrait) return;
    const next=switchSeat(home,n,remove?undefined:portrait);
    commit({kind:'room',room:next},()=>{
      change('room'); select(remove?0:n); adjust(undefined);
      greet(next,remove?'다 읽으면 또 부를게!':'여기서 보니까 책방이 조금 다르게 보여.');
    });
  }

  function pet(who=index, special=false) {
    const a=display.portrait??room.cast[who];
    if (who!==index && !display.portrait) { select(who); adjust(undefined); }
    if (special) {
      const detail=display.portrait && reactions({...room,cast:[display.portrait]},owned,false,true).find(r=>r.id==='rb');
      say(detail?.words??(a?FRIEND_DATA[a.friend].hello:'내가 잎사귀를 흔들면 바람이 솔솔 불어!'));
      animate({who,clip:'p3'});
      sound('flourish');
    } else {
      say(a?FRIEND_DATA[a.friend].reply:'간질간질! 새잎이 살랑거려.');
      animate({who,clip:'p1'});
      sound('pet');
    }
  }

  function turn(angle: Angle, who=index, from?: number) {
    const actor=display.portrait??room.cast[who];
    if (!actor) return;
    if (display.portrait) inspect({friend:actor.friend,angle});
    else if (mode==='edit') {
      layoutChange({...room,cast:room.cast.map((a,i)=>i===who?{...a,angle}:a)});
      select(who);
    } else {
      select(who);
      adjust(angle);
    }
    animate({who,clip:'turn',from:from??turns[actor.angle]});
    sound('soft');
  }

  function rotate(i: number) {
    const a=room.cast[i];
    turn(((a.angle+1)%5) as Angle,i);
  }

  function browse(id: Item) {
    if (mode!=='shop') change('shop');
    choose(id); bought(undefined); setBundle(false);
    say(adjusted(home,preview(home,id)));
    sound('touch');
    animate(isPiece(id)?{who:0,clip:'place',prop:id}:undefined);
  }

  function buy(offer: Offer) {
    commit({kind:'buy',offer},()=>{
      bought(offer);
      say(product(offer.id).name+' · '+priceText(offer.price)+'콩에 샀어요.');
      sound('bell');
    });
  }

  function startEdit(id?: Item|Piece) {
    const next=id && id!=='m09' && id!=='m10'?preview(home,id):home;
    const initial=id==='m08'?'m02':id && id!=='m06' && id!=='m05'?id:'m09';
    change('edit');
    adjust(undefined);
    pick(initial);
    edit({room:next,trail:next===home?[]:[home]});
    say(adjusted(home,next));
    if (id && next.pieces[initial]) {
      animate({who:0,clip:'place',prop:initial});
      sound('place');
    }
  }

  function layoutChange(next: Room, text='') {
    if (next===room) return;
    tx.clear();
    edit({room:next,trail:[...(layout?.trail??[]).slice(-39),room]});
    say(text); move(false);
  }

  function put(id: Piece, pos?: Position) {
    if (pos && !validPosition(room,id,pos)) {
      say('다른 물건과 겹쳐요. 빈자리를 골라 주세요.');
      return;
    }
    pick(id);
    layoutChange(place(room,id,pos),pos?pieceName(id)+' · '+sockets[pos.socket].label:'다시 꺼낼 수 있게 넣어 뒀어요.');
    if (pos) animate({who:0,clip:'place',prop:id});
    sound(id==='m01'?'cushion':'place');
  }

  function selectPiece(id: Piece) {
    pick(id);
    const s=freeSpot(room,id);
    if (!s) {
      const next=bringOut(room,id);
      layoutChange(next,adjusted(room,next));
      animate({who:0,clip:'place',prop:id});
      sound('place');
      return;
    }
    if (!room.pieces[id]) put(id,s);
    else { say('놓을 자리를 골라 주세요.'); move(true); }
  }

  function finishEdit() {
    if (!dirty) { back(); return; }
    commit({kind:'room',room},()=>{
      if (leaving) { leaveNow(); return; }
      change('room');
      edit(undefined); adjust(undefined);
      greet(room,'우리 책방에 꼭 어울려!',item);
      sound('place');
    });
  }

  function route(page?: Board, path?: Route) {
    const previous=pageFor(world.pages,world.draft?.board);
    const completed=previous && world.draft && trace(previous,world.draft.mask).stop==='arrived';
    const initial=page??(completed ? variant(previous,true) : previous)??world.pages.at(-1);
    if (puzzle) drafts.current.set(puzzle.draft.board,puzzle.draft.mask);
    if (!initial) return;
    change('route');
    point(undefined); advise(null); explain('');
    const route=path ?? world.draft;
    const mask=path?.mask??drafts.current.get(initial.id)??(route?.board===initial.id ? route.mask : 0);
    update({draft:{board:initial.id,mask},trail:[]});
    sound('leaf');
  }

  function setMask(n: number) {
    if (!puzzle || n===mask) return;
    if (countMarks(n)>limit) {
      explain('놓은 책갈피 하나를 옮겨 볼까?');
      return;
    }
    tx.clear();
    update({draft:{board:board.id,mask:n},trail:[...puzzle.trail.slice(-39),mask]});
    point(undefined); advise(null); explain('');
    sound('soft');
  }

  function guide() {
    const move=hint(board,mask,limit);
    advise(move);
    point(move?.cell);
    explain(move?'여기서 길을 살짝 바꿔 보자.':'보내기를 누르면 돼!');
  }

  function send(together=false) {
    if (!puzzle) return;
    const { stop }=trace(board,mask);
    if (stop!=='arrived' && !together) {
      explain(reasons[stop]); sound('soft'); return;
    }
    const draft=stop==='arrived'?puzzle.draft:solutions(board,limit,mask)[0];
    commit({kind:'route',draft},fresh=>{
      update({draft,trail:[]});
      change(still?'end':'play');
      const scene={room,owned,route:draft,ending:0};
      arrive(scene); end(0);
      if (still) { say(board.reply); sound('finish'); return; }
      const r=reactions(room,owned,true).find(a=>a.id==='r9');
      say(r?.words??'책이 출발했어!');
      animate({who:0,clip:'p2',page:{board,mask:draft.mask}});
      sound(fresh.room.pieces.m04?'leaf':'soft');
    });
  }

  function done() {
    animate(undefined);
    if (mode==='play') {
      change('end'); say(board.reply);
      sound('finish');
    }
  }

  function keep() {
    if (!arrival) return;
    commit({kind:'favorite',scene:{...arrival,ending}},()=>{
      say('이 장면을 간직했어요.');
      setSheet(undefined); sound('bell');
    });
  }

  function replayScene() {
    if (!replay) return;
    const page=pageFor(world.pages,replay.route.board);
    if (!page) return;
    if (!still) animate({who:0,clip:'p2',page:{board:page,mask:replay.route.mask}});
    say(page.reply);
    sound('leaf');
  }

  function favorite() {
    if (!world.favorite) return;
    change('saved'); show(world.favorite);
    say(pageFor(world.pages,world.favorite?.route.board)?.reply??'');
    sound('leaf');
  }

  function undo() {
    tx.clear();
    if (mode==='edit' && layout?.trail.length) {
      const trail=layout.trail.slice(0,-1);
      edit({room:layout.trail[trail.length],trail});
      animate(undefined); move(false); say('한 번 되돌렸어요.');
    }
    if (mode==='route' && puzzle?.trail.length) {
      const trail=puzzle.trail.slice(0,-1);
      update({draft:{board:board.id,mask:puzzle.trail[trail.length]},trail});
      point(undefined); advise(null); explain('');
    }
  }

  function leaveNow() {
    change('home'); edit(undefined);
    if (leaving) {
      const {url}=leaving;
      leave(undefined);
      approved.current=url;
      navigate(url);
    }
  }

  function back() {
    if (tx.busy) return true;
    if (sheet) { tx.clear(); setSheet(undefined); leave(undefined); return true; }
    if (mode==='home') return false;
    if (dirty) { setSheet('discard'); return true; }
    if (mode==='shop' && proposal) { change('shop'); return true; }
    if (mode==='friend') { change('cast'); return true; }
    if (mode==='play' || mode==='end') {
      change('route'); point(undefined); explain(''); advise(null); return true;
    }
    if (mode==='route' && puzzle && (world.draft?.mask!==mask || world.draft.board!==board.id)) {
      commit({kind:'route',draft:puzzle.draft},()=>change('home'));
      return true;
    }
    change('home');
    return true;
  }

  useEffect(()=>registerBackHandler(back));
  useEffect(()=>{
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || document.querySelector('[role="dialog"]')) return;
      if (e.key==='Escape') { if (back()) e.preventDefault(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='z') {
        e.preventDefault(); if (!e.shiftKey && !tx.busy) undo();
      }
    }
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  });

  useLayoutEffect(()=>game.tab.onLeave(url=>{
    if (approved.current===url) return true;
    if (tx.busy) { say('잠시만요. 저장하고 있어요.'); return false; }
    if (dirty) { leave({url}); setSheet('discard'); return false; }
    if (mode==='route' && puzzle && (world.draft?.mask!==mask || world.draft.board!==board.id)) {
      commit({kind:'route',draft:puzzle.draft},()=>{
        approved.current=url;
        navigate(url);
      });
      return false;
    }
    return true;
  }));

  function touch(hit: Hit) {
    if (mode==='play' || mode==='route' || tx.busy) return;
    if (typeof hit==='number') { pet(hit); return; }
    if (hit==='window' || hit==='shelf') {
      const night=room.light===3 || (!room.light && dark);
      say(hit==='shelf'?'난 두 번째 칸에 있는 작은 책이 좋아.':night?'달이 창문에 콕 붙었어. 꼭 동그란 책갈피 같아.':
        room.wall?'바람이 불 때마다 꽃이 고개를 끄덕여.':'구름도 저기서 가만히 책을 읽나 봐.');
      select(0);
      animate({who:0,clip:'p0',target:hit});
      sound(hit==='window'?'soft':'leaf');
    }
    else if (hit!=='book') {
      if (mode==='edit') { selectPiece(hit); return; }
      if (hit==='m09' && world.pages.length && mode==='room') { route(); return; }
      const found=suggestion(reactions(room,owned).filter(r=>r.prop===hit));
      if (found) {
        react(found);
        return;
      } else {
        animate({who:0,clip:'place',prop:hit});
        say(({m09:'한 장, 또 한 장. 사각사각 종이 소리!',m10:'내가 접은 꽃이야. 종이 향기가 나!',
          m00:'여기에 내 발자국을 남길래.',m01:'폭신폭신, 내 자리야!',m02:'바퀴가 데굴데굴.',
          m03:'갓 아래 손을 대면 따뜻해.',m04:'좋아하는 책을 손 닿는 곳에 뒀어.',m07:'딸랑! 누가 왔나 봐.'})[hit]);
      }
      sound(hit==='m07'?'bell':hit==='m00'?'seal':hit==='m01'?'cushion':'leaf');
    }
  }

  function markCell(dir: number) {
    if (cell!==undefined && !fixedCell(board,cell)) setMask(mark(mask,cell,dir));
  }
  return {mode,change,back,sheet,setSheet,setLead,room,display,world,prefs,game,egg,friends,clothes,status,setStatus,flat,setFlat,
    speech,say,motion,animate,done,sound,haptics,still,index,name,guest,openFriend,hatch,reveal,dress,seat,turn,pet,
    touch,react,suggestion,proposal,browse,buy,purchase,bundle,setBundle,rotate,retries,retryStage,startEdit,item,pick,moving,move,put,selectPiece,layoutChange,finishEdit,
    leaveNow,position:position(item,room),canUndo:!!(mode==='edit'?layout?.trail.length:puzzle?.trail.length),
    undo,board,mask,limit,route,send,cell,point,help,guide,setMask,markCell,answer,ending,end,arrival,
    favorite,keep,replay,replayScene,tx,dirty,
    step:(delta:number)=>turn(clamp((guest?.angle??2)+delta,0,4) as Angle),
    arrow:cell!==undefined?marker(mask,cell):-1,
  };
}

export type Visit=ReturnType<typeof useVisit>;
