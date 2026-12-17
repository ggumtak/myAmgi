import { useRef, type KeyboardEvent } from 'react';
import { IconChevronRight, IconUndo } from '../../ui';
import { arrows, countMarks, directions, fixedCell, mark, marker, pageFor, results, trace, variant } from './delivery';
import { ButtonArt, Head, Talk } from './Cards';
import { sameScene } from './records';
import type { Visit } from './useVisit';
import { plate } from './visual/FlatView';

const at=(i:number)=>Math.floor(i/4)+1+'행 '+(i%4+1)+'열';

export function BoardGrid({v}:{v:Visit}) {
  const {board,mask,cell,help}=v;
  const grid=useRef<HTMLDivElement>(null);
  const {path}=trace(board,mask);
  function key(e:KeyboardEvent,i:number) {
    let next=i;
    if (e.key==='ArrowDown' && i<8) next=i+4;
    if (e.key==='ArrowUp' && i>3) next=i-4;
    if (e.key==='ArrowLeft' && i%4) next=i-1;
    if (e.key==='ArrowRight' && i%4!==3) next=i+1;
    if (next!==i) {
      e.preventDefault();
      grid.current?.querySelectorAll('button')[next]?.focus();
    }
  }
  return <div ref={grid} className="wr-board" role="grid" aria-label="책을 보낼 길">
    {[0,1,2].map(r=><div key={r} role="row">
      {[0,1,2,3].map(c=>{
        const i=r*4+c;
        const start=board.start===i, stamp=board.stamp===i, target=board.target===i;
        const dir=marker(mask,i);
        const via=i===board.via, skip=i===board.skip;
        const title=start?'출발':stamp?'발도장':target?'도착':via?'우체통':skip?'낮잠':'';
        const step=path.indexOf(i);
        const toward=path[step+1]-i;
        const pathDir=step>=0?[1,4,-1,-4].indexOf(toward):-1;
        return <div key={i} role="gridcell" aria-selected={cell===i}>
          <button className={[start?'from':stamp?'stamp':target?'to':skip?'sleep':via?'mail':'',step>=0?'path':'',help?.cell===i?'hint':''].join(' ')}
            aria-label={[at(i),title,dir>=0?directions[dir]+' 책갈피':target?'':'빈칸'].filter(Boolean).join(' ')}
            aria-pressed={cell===i} onKeyDown={e=>key(e,i)}
            onClick={()=>{
              v.point(i);
              v.sound('touch');
            }}>
            {skip && <b aria-hidden>zZ</b>}
            {via && <ButtonArt icon="letter"/>}
            {target && <Head a={v.room.cast[1]??v.room.cast[0]}/>}
            {start && <img alt="" draggable={false} src={plate('r1')}/>}
            {stamp && <svg viewBox="0 0 36 36" aria-hidden width="34" height="34">
              <circle cx="18" cy="18" r="16" fill="#fff2d4" stroke="currentColor" strokeWidth="2.6"/>
              <g fill="currentColor">
                <ellipse cx="18" cy="21.5" rx="7" ry="5.5"/>
                <circle cx="10" cy="14" r="3"/><circle cx="18" cy="10" r="3"/><circle cx="26" cy="14" r="3"/>
              </g>
            </svg>}
            {title && <small>{title}</small>}
            {dir>=0?<strong aria-hidden>{arrows[dir]}</strong>:pathDir>=0 && !title?<span aria-hidden>{arrows[pathDir]}</span>:null}
          </button>
        </div>;
      })}
    </div>)}
  </div>;
}

export function Puzzle({v}:{v:Visit}) {
  const {mask,board,cell,arrow,help,tx}=v;
  const onTarget=cell!==undefined && fixedCell(board,cell);
  const hard=board.via!==undefined;
  const roomLeft=v.limit-countMarks(mask);
  return <>
    <div className="wr-heading">
      <button className="wr-page" onClick={()=>v.setSheet('pages')}>{board.title}<IconChevronRight size={17}/></button>
      <b>책갈피 {roomLeft}개</b>
    </div>
    <div className="wr-row">
      {['가볍게','한 수 더'].map((label,i)=><button key={label} aria-pressed={hard===!!i}
        onClick={()=>{ if (hard!==!!i) v.route(variant(board,!!i)); }}>{label}</button>)}
    </div>
    <p className="wr-request">{board.request}</p>
    <div className="wr-tip" role="status">
      {v.answer || (cell!==undefined && cell===board.skip?'쉿, 여기는 낮잠 자는 자리예요.':onTarget?'책이 이 칸에 오면 친구가 받아요.':cell!==undefined?at(cell)+'에서 어느 쪽으로 갈까?':
        '책은 오른쪽으로 출발해요. 칸을 누르고 방향을 골라 도장을 거쳐 가세요.')}
    </div>
    {cell!==undefined && !onTarget && <div className="wr-arrows">
      {directions.map((dir,d)=><button key={dir} aria-label={dir+' 책갈피'} aria-pressed={d===arrow}
        onClick={()=>v.markCell(d)}>{arrows[d]}</button>)}
      <button aria-label="책갈피 빼기" disabled={arrow<0} onClick={()=>v.markCell(-1)}>빼기</button>
    </div>}
    {help && <button className="wr-berry" onClick={()=>{ v.point(help.cell); v.setMask(
      mark(mask,help.cell,help.direction)
    );}}>{at(help.cell)} · {help.direction<0?'책갈피 빼기':directions[help.direction]+(help.direction%2?'로':'으로')+' 놓기'}</button>}
    <div className="wr-row">
      <button disabled={!v.canUndo} onClick={v.undo}><IconUndo size={17}/>되돌리기</button>
      <button disabled={!mask} onClick={()=>v.setMask(0)}>지우기</button>
      <button onClick={v.guide}>힌트</button>
    </div>
    <div className="wr-row">
      <button onClick={()=>v.send(true)} disabled={tx.busy}>함께 보내기</button>
      <button className="wr-primary" disabled={tx.busy} onClick={()=>v.send()}>보내기</button>
    </div>
    <small>함께 보내기를 누르면 친구가 길을 찾아 책을 보내요.</small>
  </>;
}

export function Pages({v}:{v:Visit}) {
  return <>
    {v.world.favorite && <button onClick={v.favorite}><ButtonArt icon="book"/>간직한 장면</button>}
    {v.world.pages.map(p=><button key={p.id} onClick={()=>v.route(variant(p,v.board?.via!==undefined))} className="wr-scene-link">
      <span className="wr-route-tile" aria-hidden>
        {Array.from({length:12},(_,i)=><i key={i} className={p.stamp===i?'stamp':p.start===i?'from':p.target===i?'to':''}/>)}
      </span>
      <span><strong>{p.title}</strong><small>{p.request}</small></span>
      <IconChevronRight size={18}/>
    </button>)}
  </>;
}

export function After({v}:{v:Visit}) {
  const saved=v.mode==='saved';
  const scene=saved?v.replay:v.arrival;
  const page=pageFor(v.world.pages,scene?.route.board);
  const showing=!!scene && !!v.world.favorite && sameScene(v.world.favorite,{...scene,ending:v.ending});
  return <>
    <div className="wr-heading"><h2>{page?.title??v.board.title}</h2>
      {saved && <small>간직한 장면 · {results[scene!.ending]}</small>}</div>
    <Talk v={v}/>
    {v.mode==='play'?<button className="wr-primary" onClick={v.done}>바로 도착하기</button>:<>
      {!saved && <>
        <div className="wr-row">
          {results.map((r,i)=><button key={r} aria-pressed={i===v.ending}
            onClick={()=>{ v.end(i);v.sound('leaf');v.say(['네 쪽도 보여 줘. 우리 같이 읽자.','내가 제일 좋아하는 칸에 꽂아 뒀어.','리본도 묶었어. 네가 받아 줄래?'][i]); }}>{r}</button>)}
        </div>
        <button className="wr-berry" disabled={showing||v.tx.busy}
          onClick={()=>v.world.favorite?v.setSheet('replace'):v.keep()}>
          <ButtonArt icon="book"/>{showing?'간직한 장면':'이 장면 간직하기'}
        </button>
      </>}
      {saved && !v.still && <button disabled={!!v.motion} onClick={v.replayScene}>그때처럼 다시 보기</button>}
      <div className="wr-row">
        <button onClick={()=>v.route(page,scene?.route)}>{saved?'이 길로 놀기':'다시 해 보기'}</button>
        {page && !saved && page.via===undefined && <button onClick={()=>v.route(variant(page,true))}>한 수 더</button>}
        <button className="wr-primary" onClick={()=>v.change('home')}>책방으로</button>
      </div>
    </>}
  </>;
}
