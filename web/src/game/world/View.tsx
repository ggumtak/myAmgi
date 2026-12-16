import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import { useApp } from '../../context/AppContext';
import { GameContext, type StudyGame } from '../../gameGate';
import { useProgress } from '../progress';
import { readGame } from '../../components/study/studyGame';
import { FRIEND_DATA } from '../../components/study/friends';
import { IconArrowLeft, IconChevronRight, IconMore, IconSpark, SheetOrDialog } from '../../ui';
import { ButtonArt, EggBar, Friends, Head, Inspect, Receipt, Role, Seats, Talk, Wardrobe } from './Cards';
import { Editor, Shop } from './Shop';
import { After, BoardGrid, Pages, Puzzle } from './SendBook';
import { Surface } from './Surface';
import { movable, money, offered, pieceName, purse } from './inventory';
import { readWorld } from './records';
import { reactions } from './placement';
import type { World } from './state';
import { useVisit, type Visit } from './useVisit';
import './world.css';

const titles={home:'동물키우기',cast:'친구들',friend:'친구 만나기',shop:'가게',edit:'꾸미기',
  route:'책 보내기',play:'책 보내기',end:'책이 도착했어요',saved:'간직한 장면'};
const sheets={settings:'책방 메뉴',receipt:'새김콩 내역',choice:'친구 고르기',pages:'장면 고르기',
  discard:'꾸미기를 마칠까요?',role:'하는 일',seats:'자리 고르기',wardrobe:'옷 입히기',replace:'장면 간직하기',objects:'둘러보기'};

function Retry({v}:{v:Visit}) {
  return v.tx.retry && <div className="wr-retry" role="alert">저장하지 못했어요.<button onClick={v.tx.retry}>다시 저장</button></div>;
}

function Home({v,delta}:{v:Visit;delta:{work:number;earned:number}}) {
  const canBuy=offered(v.world.pages,v.world.owned).length>0;
  const {guest,world}=v;
  const r=v.suggestion(reactions(v.room,world.owned));
  return <>
    <Talk v={v}/>
    {delta.work>0 && <button className="wr-receipt" onClick={()=>v.setSheet('receipt')}>
      <span>공부한 {money(delta.work)}장</span><b>+{money(delta.earned)}콩</b><IconChevronRight size={16}/>
    </button>}
    <EggBar v={v}/>
    <div className="wr-menu">
      {v.friends.length>0 && <button onClick={()=>v.change('cast')}><Head a={guest}/>친구들</button>}
      {canBuy && <button onClick={()=>v.change('shop')}><ButtonArt icon="shop"/>가게</button>}
      <button onClick={()=>v.startEdit()}><ButtonArt icon="paint"/>꾸미기</button>
      {!v.friends.length && <button onClick={()=>v.pet(0,true)}><Head/>새싹이 재주</button>}
    </div>
    {world.pages.length>0 && <button className="wr-primary wr-send" onClick={()=>v.route()} disabled={v.tx.busy}>
      <ButtonArt icon="letter"/>책 보내기<IconChevronRight size={21}/>
    </button>}
    <div className="wr-shortcuts">
      {guest && <button className="wr-link" onClick={()=>v.openFriend(guest.friend)}>{v.name} 가까이 보기</button>}
      <button className="wr-link" onClick={()=>v.setSheet('objects')}>둘러보기</button>
      {v.status==='fallback' && !v.flat &&
        <button className="wr-link" onClick={v.retryStage}>입체로 다시 보기</button>}
      {world.favorite && <button className="wr-link" onClick={v.favorite}>간직한 장면</button>}
    </div>
    {r && v.speech!==r.words && <button className="wr-note" onClick={()=>v.react(r)}>
      <IconSpark size={17}/>{r.words}
    </button>}
  </>;
}

function Menu({v}:{v:Visit}) {
  const illustration=v.flat||v.status==='fallback';
  const automatic=v.status==='flat' && !v.flat;
  return <>
    <button onClick={()=>v.setSheet('receipt')}><ButtonArt icon="bean"/>새김콩 내역</button>
    {v.world.pages.length>0 && <button onClick={()=>v.setSheet('pages')}><ButtonArt icon="letter"/>장면 고르기</button>}
    {v.world.favorite && <button onClick={v.favorite}><ButtonArt icon="book"/>간직한 장면</button>}
    <button onClick={()=>v.setSheet('objects')}>둘러보기</button>
    {automatic && <p>지금은 책방이 부드럽게 움직이도록 그림으로 보여 드려요.</p>}
    <button aria-pressed={illustration} onClick={()=>{
      v.setFlat(!illustration);
      if (illustration && !v.flat) v.retryStage();
      v.setSheet(undefined);
    }}>{illustration?'입체로 다시 보기':automatic?'그림으로 계속 보기':'그림으로 보기'}</button>
    <p>새김콩은 공부한 기록에 따라 모여요. 책방에서는 자유롭게 놀아 보세요.</p>
  </>;
}

function Modal({v,delta}:{v:Visit;delta:{work:number;earned:number}}) {
  const {sheet,tx}=v;
  if (!sheet) return null;
  const close=()=>v.back();
  return <SheetOrDialog open title={sheets[sheet]} onClose={close} dismissible={!tx.busy} maxWidth={480}>
    <div className="wr wr-modal">
      <Retry v={v}/>
      {sheet==='settings' && <Menu v={v}/>}
      {sheet==='pages' && <Pages v={v}/>}
      {sheet==='role' && <Role v={v}/>}
      {sheet==='seats' && <Seats v={v}/>}
      {sheet==='wardrobe' && <Wardrobe v={v}/>}
      {sheet==='objects' && <>
        {v.room.cast.map((a,i)=><button key={a.friend} onClick={()=>{close();v.pet(i);}}>
          <Head a={a}/>{FRIEND_DATA[a.friend].nickname} 쓰다듬기</button>)}
        {v.room.cast.map((a,i)=><button key={'turn'+i} onClick={()=>{close();v.rotate(i);}}>
          <Head a={a}/>{FRIEND_DATA[a.friend].nickname} 방향 바꾸기</button>)}
        {['window','shelf',...movable.filter(k=>v.room.pieces[k])].map((k,i)=>
          <button key={k} onClick={()=>{close();v.touch(k as 'window'|'shelf'|typeof movable[number]);}}>
            {i===0?'창밖 보기':i===1?'책장 살펴보기':pieceName(k as typeof movable[number])}
          </button>)}
      </>}
      {sheet==='receipt' && <Receipt v={v} delta={delta}/>}
      {sheet==='discard' && <>
        <p>저장하지 않고 나가면 방금 옮긴 물건이 원래 자리로 돌아가요.</p>
        <button className="wr-primary" onClick={v.finishEdit} disabled={tx.busy}>저장하고 마치기</button>
        <button onClick={close}>계속 꾸미기</button>
        <button className="wr-link" onClick={v.leaveNow} disabled={tx.busy}>저장하지 않고 나가기</button>
      </>}
      {sheet==='replace' && <>
        <p>전에 간직한 장면 대신 이 장면을 간직할까요?</p>
        <button className="wr-primary" disabled={tx.busy} onClick={v.keep}>이 장면으로 바꾸기</button>
        <button onClick={close}>취소</button>
      </>}
    </div>
  </SheetOrDialog>;
}

function Bookshop({game,world,notice}:{game:StudyGame;world:World;notice:JSX.Element|null}) {
  const v=useVisit(game,world);
  const {mode}=v;
  const {wallet,bookmark}=world.record;
  const receipt=useRef(bookmark);
  const delta={work:wallet.work-receipt.current.shownWork,earned:wallet.earned-receipt.current.shownEarned};
  const visible=mode==='home' && !notice && v.status!=='loading' && v.status!=='error';
  const ack=useRef(0);
  useEffect(()=>{
    if (!visible || wallet.work<=bookmark.shownWork || ack.current===wallet.work || v.tx.busy) return;
    ack.current=wallet.work;
    void game.acknowledge(wallet.work,wallet.earned).then(result=>{ if (!result) ack.current=0; });
  },[wallet.work,wallet.earned,visible,bookmark.shownWork,game,v.tx.busy]);
  const root=useRef<HTMLDivElement>(null);
  const title=useRef<HTMLHeadingElement>(null);
  const first=useRef(true);
  useLayoutEffect(()=>{
    root.current?.scrollTo(0,0);
    if (first.current) { first.current=false; return; }
    title.current?.focus({preventScroll:true});
  },[mode,v.proposal]);
  const amount=money(wallet.coins)+'콩';
  return <div ref={root} className="wr wr-view" data-mode={mode} aria-busy={v.tx.busy}
    onClickCapture={e=>{
      if (v.tx.busy) { e.preventDefault(); e.stopPropagation(); }
    }}>
    <div className="wr-inner">
      <header className="wr-header">
        {mode!=='home' && <button className="wr-plain" aria-label="뒤로 가기" onClick={v.back}><IconArrowLeft size={22}/></button>}
        <h1 tabIndex={-1} ref={title}>{titles[mode]}</h1>
        <button className="wr-balance" onClick={()=>v.setSheet('receipt')} aria-label={'새김콩 내역 · '+amount}>
          <ButtonArt icon="bean"/><span>{purse(wallet.coins)}콩</span></button>
        {mode==='home' && <button className="wr-plain" aria-label="책방 메뉴" onClick={()=>v.setSheet('settings')}><IconMore size={22}/></button>}
      </header>
      {!v.tx.retry && notice}
      {!v.sheet && <Retry v={v}/>}
      <div className="wr-layout">
        <div className="wr-world">
          <Surface v={v}>{mode==='route' && <BoardGrid v={v}/>}</Surface>
          {mode==='home' && <div className="wr-placard">
            <span>창가 책방</span>
            {world.pages.length>0 && <button onClick={()=>v.setSheet('pages')}>장면 고르기 <IconChevronRight size={15}/></button>}
          </div>}
        </div>
        <section className="wr-controls" aria-label={titles[mode]}>
          {mode==='home' && <Home v={v} delta={delta}/>}
          {mode==='shop' && <Shop v={v}/>}
          {mode==='edit' && <Editor v={v}/>}
          {mode==='cast' && <Friends v={v}/>}
          {mode==='friend' && <Inspect v={v}/>}
          {mode==='route' && <Puzzle v={v}/>}
          {(mode==='play'||mode==='end'||mode==='saved') && <After v={v}/>}
        </section>
      </div>
    </div>
    <Modal v={v} delta={delta}/>
  </div>;
}

export default function View():JSX.Element|null {
  const game=useContext(GameContext);
  const {prefs}=useApp();
  const [checking,setChecking]=useState(true);
  const world=useMemo(()=>readWorld(prefs),[prefs]);
  const {unavailable}=useProgress(game);
  function check() {
    setChecking(true);
    void game?.settle().finally(()=>setChecking(false));
  }
  useEffect(check,[game]);
  if (!game) return null;
  const invalid=readGame(prefs)===null || (!world && !!prefs['room.goal'] && !readGame(prefs)?.bookmark.fenced);
  const notice=invalid || (!world && !checking && !unavailable) ? <div className="wr-retry" role="alert">
    저장된 기록을 확인할 수 없어요.<button onClick={check}>다시 확인</button></div>
    : checking ? <p role="status" className="wr-tip">공부 기록을 확인하고 있어요.</p>
    : unavailable ? <div className="wr-retry" role="alert">공부 기록을 확인하지 못했어요.<button onClick={check}>다시 확인</button></div>
    : null;
  if (!world) return <div className="wr wr-view"><div className="wr-inner"><h1>동물키우기</h1>{notice}</div></div>;
  return <Bookshop game={game} world={world} notice={notice}/>;
}
