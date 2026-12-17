import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { movable, pieceName } from './inventory';
import { clamp, moveTo, seatAt, sockets, spot, validPosition, type Hit, type Spot } from './placement';
import { type Angle } from './state';
import { mount } from './visual/lifecycle';
import { turns } from './visual/portraits';
import type { Visit } from './useVisit';

function point(e: PointerEvent<HTMLElement>): Spot {
  const box=e.currentTarget.getBoundingClientRect();
  return {u:clamp((e.clientX-box.left)/box.width),v:clamp((e.clientY-box.top)/box.height)};
}

type Hand = { finger: number; start: Spot; target: Hit; yaw?: number; drag?: Spot };

export function Surface({v,children}:{v:Visit;children?:ReactNode}) {
  const surface=useRef<HTMLDivElement>(null);
  const view=useRef<ReturnType<typeof mount>>(undefined);
  const hand=useRef<Hand>(undefined);
  const [hover,setHover]=useState<number>();
  const latest=useRef(v);
  latest.current=v;
  const {display,still,mode,room,index,item,flat}=v;
  const editing=mode==='edit';
  const selection=room.pieces[item];

  useLayoutEffect(()=>{
    const session=mount(surface.current!,{
      display, still, illustrated:flat, status:v.setStatus,
      done:()=>latest.current.done(),
      cue:s=>latest.current.sound(s==='step' && latest.current.room.floor?'soft':s),
    });
    view.current=session;
    return ()=>{ session.dispose(); view.current=undefined; };
  },[]);
  useLayoutEffect(()=>{ view.current?.update(display,still); },[display,still]);
  const previous=useRef(flat);
  useLayoutEffect(()=>{
    if (previous.current!==flat) {
      previous.current=flat;
      view.current?.use3d(!flat);
    }
  },[flat]);

  const lastRetry=useRef(v.retries);
  useLayoutEffect(()=>{
    if (lastRetry.current!==v.retries) view.current?.use3d(true);
    lastRetry.current=v.retries;
  },[v.retries]);

  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button!==0 || !e.isPrimary || v.tx.busy || mode==='play' || mode==='route') return;
    const start=point(e);
    const target=view.current?.hit(start);
    if (target===null || target===undefined) return;
    hand.current={finger:e.pointerId,start,target};
    e.currentTarget.setPointerCapture(e.pointerId);
    if (editing && typeof target==='string' && target!=='window' && target!=='shelf' && target!=='book')
      v.pick(target);
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    const current=hand.current;
    if (current?.finger!==e.pointerId) return;
    const {target,start}=current;
    const p=point(e);
    if (Math.hypot(start.u-p.u,start.v-p.v)<.022 && !current.drag && current.yaw===undefined) return;
    if (typeof target==='number' && (mode==='friend'||mode==='home'||editing)) {
      const a=display.portrait??room.cast[target];
      if (!a) return;
      current.yaw=clamp(turns[a.angle]+(p.u-start.u)*3.1,turns[0],turns[4]);
      if (!still) view.current?.preview({who:target,yaw:current.yaw});
    } else if (editing && target!=='window' && target!=='shelf' && target!=='book' && typeof target==='string') {
      const from=spot(target,room.pieces[target]!.socket);
      current.drag={u:clamp(from.u+p.u-start.u),v:clamp(from.v+p.v-start.v)};
      if (!still) view.current?.preview({piece:target,spot:current.drag});
      setHover(moveTo(room,target,current.drag)?.socket??-1);
    }
  }
  function up(e: PointerEvent<HTMLDivElement>, canceled=false) {
    const current=hand.current;
    if (current?.finger!==e.pointerId) return;
    hand.current=undefined;
    view.current?.preview();
    setHover(undefined);
    if (canceled || v.tx.busy) return;
    const {yaw,drag,target}=current;
    if (typeof target==='number' && yaw!==undefined) {
      const angle=turns.reduce((winner,t,i)=>Math.abs(yaw-t)<Math.abs(yaw-turns[winner])?i:winner,0);
      v.turn(angle as Angle,target,yaw);
    } else if (drag && typeof target==='string' && target!=='shelf' && target!=='window' && target!=='book') {
      const p=moveTo(room,target,drag);
      if (p) v.put(target,p);
      else { v.move(true); v.say('표시된 자리에 놓을 수 있어요.'); }
    } else v.touch(target);
  }

  const audience=display.portrait?.friend??(room.cast.map(f=>f.friend).join(', ')||'새싹이');
  const decor=movable.filter(id=>room.pieces[id]).map(pieceName).join(', ');
  const at=hover??(editing?selection?.socket:undefined);
  const seat=seatAt(room,index);
  return <div className={'wr-scene'+(display.portrait?' wr-portrait':'')} data-renderer={v.status} data-acting={!!display.motion && !still}>
    <div ref={surface} className="wr-screen" role="img"
      aria-label={display.portrait?audience+'의 모습':audience+' · 창가 책방'+(decor?' · '+decor:'')}
      onPointerDown={down} onPointerMove={drag} onPointerUp={e=>up(e)}
      onPointerCancel={e=>up(e,true)} onLostPointerCapture={e=>up(e,true)}/>
    {v.status==='loading' && <span className="wr-wait" role="status">책을 펼치는 중이에요.</span>}
    {v.status==='error' && <button className="wr-wait" onClick={()=>view.current?.retry()}>그림 다시 불러오기</button>}
    {editing && at!==undefined && sockets[at] &&
      <span className="wr-ring" aria-hidden style={{left:sockets[at].u*100+'%',top:sockets[at].v*100+'%'}}/>}
    {editing && v.moving && hover===undefined && <div className="wr-slots" role="group" aria-label="놓을 자리">{sockets.map((spot,i)=>{
      const pos={socket:i,turn:selection?.turn??0};
      return validPosition(room,item,pos) && <button key={i} className="wr-socket"
        style={{gridColumn:i%4+1,gridRow:Math.floor(i/4)+1}}
        aria-label={pieceName(item)+' '+spot.label+'에 놓기'} aria-pressed={i===at}
        onClick={()=>v.put(item,pos)}><span aria-hidden>{i===at?'✓':'＋'}</span></button>;
    })}</div>}
    {mode==='home' && room.cast.length>1 && !display.motion && <span className="wr-picked" aria-hidden
      style={{left:seat.u*100+'%',top:seat.v*100+'%'}}>♥</span>}
    {children}
  </div>;
}
