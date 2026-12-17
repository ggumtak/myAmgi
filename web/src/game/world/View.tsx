import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import { useApp } from '../../context/AppContext';
import { GameContext, type StudyGame } from '../../gameGate';
import { useProgress } from '../progress';
import { readGame } from '../../components/study/studyGame';
import { FRIEND_DATA } from '../../components/study/friends';
import { IconArrowLeft, SheetOrDialog } from '../../ui';
import { ButtonArt, Friends, Head, Inspect, Receipt, Role, Seats, Wardrobe, Talk, type Delta } from './Cards';
import { Editor, Shop } from './Shop';
import { After, BoardGrid, Pages, Puzzle } from './SendBook';
import { resolveHaptics, resolveSoundEffects } from '../../studyPrefs';
import { walletText } from '../numbers';
import { useCounter } from './counter';
import { reactions } from './placement';
import { movable, pieceName } from './inventory';
import { readWorld } from './records';
import type { World } from './state';
import { useVisit, type Visit } from './useVisit';
import './world.css';
import { Workshop } from './Workshop';

const titles={home:'동물키우기',room:'창가 책방',cast:'친구들',friend:'친구 만나기',shop:'가게',edit:'꾸미기',
  route:'책 보내기',play:'책 보내기',end:'책이 도착했어요',saved:'간직한 장면'};
const sheets={detail:'자세히 보기',pack:'묶음 보기',goals:'목표 고르기',settings:'책방 메뉴',receipt:'새김콩 내역',choice:'친구 고르기',pages:'장면 고르기',
  discard:'꾸미기를 마칠까요?',role:'하는 일',seats:'자리 고르기',wardrobe:'옷 입히기',replace:'장면 간직하기',objects:'둘러보기'};

function Retry({v}:{v:Visit}) {
  return v.tx.retry && <div className="wr-retry" role="alert">저장하지 못했어요.<button onClick={v.tx.retry}>다시 저장</button></div>;
}

function Room({v}:{v:Visit}) {
  const reaction=v.suggestion(reactions(v.room,v.world.owned));
  return <>
    <Talk v={v}/>
    <div className="wr-row">
      <button onClick={()=>v.change('cast')}><Head a={v.guest}/>친구들</button>
      <button onClick={()=>v.startEdit()}><ButtonArt icon="paint"/>꾸미기</button>
      <button onClick={()=>v.setSheet('objects')}>둘러보기</button>
    </div>
    {v.guest && <button onClick={()=>v.openFriend(v.guest!.friend)}>{v.name} 가까이 보기</button>}
    {v.world.pages.length>0 && <button className="wr-primary" onClick={()=>v.route()}>
      <ButtonArt icon="letter"/>책 보내기</button>}
    {reaction && v.speech!==reaction.words &&
      <button className="wr-note" onClick={()=>v.react(reaction)}>{reaction.words}</button>}
  </>;
}

function Menu({v}:{v:Visit}) {
  const {setPref,resolvedTheme}=useApp();
  const [effects,reduce,renderer]=v.world.record.mill.options;
  const off=resolvedTheme==='eink';
  const illustration=v.flat||v.status==='fallback';
  const automatic=v.status==='flat' && !v.flat;
  return <>
    <button onClick={()=>v.setSheet('receipt')}><ButtonArt icon="bean"/>새김콩 내역</button>
    {v.world.pages.length>0 && <button onClick={()=>v.setSheet('pages')}><ButtonArt icon="letter"/>장면 고르기</button>}
    {v.world.favorite && <button onClick={v.favorite}><ButtonArt icon="book"/>간직한 장면</button>}
    <button onClick={()=>v.change('room')}><ButtonArt icon="book"/>창가 책방 둘러보기</button>
    <button onClick={()=>v.startEdit()}><ButtonArt icon="paint"/>꾸미기</button>
    {v.world.pages.length>0 && <button onClick={()=>v.route()}><ButtonArt icon="letter"/>책 보내기</button>}
    {automatic && <p>지금은 책방이 부드럽게 움직이도록 그림으로 보여 드려요.</p>}
    <button aria-pressed={illustration} onClick={()=>{
      v.setFlat(!illustration);
      if (illustration && !v.flat) v.retryStage();
      v.setSheet(undefined);
    }}>{illustration?'입체로 다시 보기':automatic?'그림으로 계속 보기':'그림으로 보기'}</button>
    <button aria-pressed={reduce} onClick={()=>v.tx.write(()=>v.game.options([effects,!reduce,renderer]),()=>{})}>
      움직임 줄이기 · {reduce?'켬':'끔'}
    </button>
    <button aria-pressed={effects} onClick={()=>v.tx.write(()=>v.game.options([!effects,reduce,renderer]),()=>{})}>
      반짝이는 효과 · {effects?'켬':'끔'}
    </button>
    {([['study.soundEffects','효과음',resolveSoundEffects(v.prefs)],['study.haptics','진동',resolveHaptics(v.prefs)]] as const)
      .map(([key,label,on])=><button key={key} disabled={off} aria-pressed={!off && on}
        onClick={()=>void setPref(key,!on)}>{label} · {!off && on?'켬':'끔'}</button>)}
    <p>원고가 있으면 앱을 닫아도 친구들이 계속 일해요. 다 만들고 나면 편히 쉬어요.</p>
  </>;
}

function Modal({v,delta}:{v:Visit;delta:Delta}) {
  const {sheet,tx}=v;
  if (!sheet || ['goals','pack','detail'].includes(sheet)) return null;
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

function Bookshop({game,world,notice,visit}:{game:StudyGame;world:World;notice:JSX.Element|null;visit:number}) {
  const v=useVisit(game,world);
  const {mode}=v;
  const s=world.record.mill;
  const {node,live,balance}=useCounter(s,game.anchoredAt(),false,mode+'-'+String(v.bundle));
  const [receipt,update]=useState(()=>({visit,notice:s.notice,work:s.work-s.last.work,earned:s.gross-s.last.gross}));
  if (receipt.visit!==visit && !notice) {
    update({visit,notice:s.notice,work:s.work-s.last.work,earned:s.gross-s.last.gross});
  }
  const [dismissed,dismiss]=useState(-1);
  const shown=useRef(-1);
  useEffect(()=>{
    if (shown.current===visit || notice || v.status==='loading' || v.status==='error') return;
    shown.current=visit;
    void game.acknowledge();
  },[game,notice,v.status,visit]);
  useEffect(()=>{
    if (mode!=='home' || v.sheet) dismiss(visit);
  },[mode,v.sheet,visit]);
  const root=useRef<HTMLDivElement>(null);
  const title=useRef<HTMLHeadingElement>(null);
  const first=useRef(true);
  useLayoutEffect(()=>{
    root.current?.scrollTo(0,0);
    if (first.current) { first.current=false; return; }
    title.current?.focus({preventScroll:true});
  },[mode,v.proposal]);
  return <div ref={root} className="wr wr-view" data-mode={mode} aria-busy={v.tx.busy}
    onClickCapture={e=>{
      if (v.tx.busy) { e.preventDefault(); e.stopPropagation(); }
    }}>
    <div className="wr-inner">
      {!v.tx.retry && notice}
      {!v.sheet && <Retry v={v}/>}
      {mode!=='home' && <header className="wr-header">
        <button className="wr-plain" aria-label="뒤로 가기" onClick={v.back}><IconArrowLeft size={22}/></button>
        <h1 tabIndex={-1} ref={title}>{titles[mode]}</h1>
        <button className="wr-balance" onClick={()=>v.setSheet('receipt')} {...balance}>
          <ButtonArt icon="bean"/><span ref={node} data-value={walletText(live)} className="mill-number"/>
        </button>
      </header>}
      <Workshop v={v} arrived={dismissed===visit?undefined:receipt} board={mode==='route' && <BoardGrid v={v}/>}>
        <section className="wr-controls" aria-label={titles[mode]}>
          {mode==='room' && <Room v={v}/>}
          {mode==='shop' && <Shop v={v} mill={live}/>}
          {mode==='edit' && <Editor v={v}/>}
          {mode==='cast' && <Friends v={v}/>}
          {mode==='friend' && <Inspect v={v}/>}
          {mode==='route' && <Puzzle v={v}/>}
          {(mode==='play'||mode==='end'||mode==='saved') && <After v={v}/>}
        </section>
      </Workshop>
    </div>
    <Modal v={v} delta={receipt}/>
  </div>;
}

export default function View():JSX.Element|null {
  const game=useContext(GameContext);
  const {prefs}=useApp();
  const [checking,setChecking]=useState(true);
  const world=useMemo(()=>readWorld(prefs),[prefs]);
  const {unavailable}=useProgress(game);
  const [visit,resume]=useState(0);
  const shownRef=useRef(false);
  function check() {
    if (!shownRef.current) setChecking(true);
    void game?.settle().then(result=>{
      if (result!==undefined && shownRef.current) resume(n=>n+1);
    }).finally(()=>setChecking(false));
  }
  useEffect(()=>{
    check();
    function visibility(){
      if (document.hidden) { if (shownRef.current) void game?.acknowledge(); }
      else check();
    }
    document.addEventListener('visibilitychange',visibility);
    return ()=>{
      document.removeEventListener('visibilitychange',visibility);
      if (!document.hidden && shownRef.current) void game?.acknowledge();
    };
  },[game]);
  if (world && !checking && !unavailable) shownRef.current=true;
  if (!game) return null;
  const record=world?.record ?? readGame(prefs);
  const invalid=!record || (!world && !!prefs['room.goal'] && !record.bookmark.fenced);
  const notice=invalid || (!world && !checking && !unavailable) ? <div className="wr-retry" role="alert">
    저장된 기록을 확인할 수 없어요.<button onClick={check}>다시 확인</button></div>
    : checking ? <p role="status" className="wr-tip">공부 기록을 확인하고 있어요.</p>
    : unavailable ? <div className="wr-retry" role="alert">공부 기록을 확인하지 못했어요.<button onClick={check}>다시 확인</button></div>
    : null;
  if (checking || !world?.record.mill.rev) return <div className="wr wr-view"><div className="wr-inner"><h1>동물키우기</h1>{notice}</div></div>;
  return <Bookshop game={game} world={world} notice={notice} visit={visit}/>;
}
