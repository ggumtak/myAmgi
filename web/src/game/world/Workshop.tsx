import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { FRIENDS } from '../../components/study/friends';
import { Egg } from '../../components/study/FriendArt';
import { IconChevronRight, IconMore, IconSpark, SheetOrDialog } from '../../ui';
import { triggerHaptic } from '../../ui/soundEffects';
import { amountText, benefit, exact, priceText, scaleText, walletText, whole } from '../numbers';
import { affordable, bundle, goal, keyOf, machine, materials, offer, parts, patterns, pinOf, ranked,
  type Offer } from '../offers';
import { forecast, GRID, rate, UNIT, type Mill } from '../work';
import { ButtonArt, Head, jobs, type Delta } from './Cards';
import { useCounter } from './counter';
import { items, product } from './inventory';
import { workSeats, tasks, type Act } from './paths';
import { Bird, Press } from './Press';
import { ItemArt } from './Shop';
import { Surface } from './Surface';
import type { Visit } from './useVisit';
import './workshop.css';

type Data = {v:Visit; s:Mill};
type Purchase = (quotes:Offer[]) => void;
const opName = (o:Offer) => o.kind==='P'?'사기':o.kind==='M'?'조립':o.kind==='B'?'만들기'
  :o.kind==='A' && !o.from?'고용':'레벨업';
const animal = (s:Mill,o:Offer) => FRIENDS[s.order[o.index]];
const levelled = (o:Offer) => o.kind==='A'||o.kind==='T';
const fullName = (o:Offer) => o.name+(levelled(o)?' Lv.'+o.to:'');
const titleOf = (o:Offer) => o.kind==='M'||o.kind==='B'?'부품 보기':o.kind==='A'?'일하는 친구':'도구 살펴보기';

function Art({v,s,o}:{o:Offer}&Data) {
  if (o.kind==='A') return <Head a={v.clothes.actor(animal(s,o))}/>;
  if (o.kind==='M'||o.kind==='B') return <Press s={s} preview/>;
  if (o.kind==='T'&&!o.index) return <Head/>;
  const item=items[o.kind==='P'?o.index:[0,0,2,7][o.index]];
  return <ItemArt v={v} id={item}/>;
}

function Result({s,o}:{s:Mill;o:Offer}) {
  const [now,then]=s.weight?[rate(s),rate(s,o.power)]:[forecast(s),forecast(s,o.power)];
  const a=amountText(now), b=amountText(then);
  return <span className="mill-effect">{a===b?benefit(s,o.power):a.length+b.length>12?
    <>{s.weight?'구매 후 초당':'구매 후 10장에'} <b>{b}콩</b></>:
    <>{s.weight?'초당':'10장에'} {a} <span aria-hidden>→</span> <b>{b}콩</b></>}</span>;
}

function Parts({s}:{s:Mill}) {
  return <div className="mill-parts">
    <Press s={s}/>
    <div>
      <b>{materials[Number(s.grade%6n)]} · {patterns[Number(s.grade/6n%4n)]} 무늬</b>
      <p>{s.grade?'제본기 '+s.grade+'단':'제본기 조립 중'}</p>
      {s.part>0 && <p>{parts.slice(0,s.part).join(' · ')}</p>}
    </div>
  </div>;
}

function Quote({s,v,o,buy}:{o:Offer;buy:Purchase}&Data) {
  const enough=affordable(s,o);
  function pin() {
    v.tx.write(()=>v.game.choose(o),()=>{v.setSheet(undefined);v.sound('bell');});
  }
  return <div className="mill-quote">
    <div className="mill-caption">
      <Art s={s} v={v} o={o}/>
      <div><h2>{fullName(o)}</h2><Result s={s} o={o}/></div>
    </div>
    <p className="mill-exact">{exact(o.price*UNIT)}콩</p>
    {!enough && <small>{amountText(o.price*UNIT-s.bal)}콩 더 모으면 살 수 있어요.</small>}
    <div className="mill-actions">
      <button onClick={pin}>목표로 정하기</button>
      {enough && <button className="wr-primary" onClick={()=>buy([o])}>{opName(o)}</button>}
    </div>
  </div>;
}

function Detail({s,v,o,buy}:{o:Offer;buy:Purchase}&Data) {
  const component=offer(s,'M')!;
  const batch=o.kind==='B'?o:s.pin?.[0]==='B'?offer(s,...s.pin)!:machine(s);
  const growth=levelled(o) && offer(s,o.kind,o.index,o.from+4n-o.from%4n);
  if (o.kind==='M'||o.kind==='B') return <>
    <Parts s={s}/>
    <Quote v={v} s={s} o={component} buy={buy}/>
    <h3>한꺼번에 만들기</h3>
    <Quote v={v} s={s} o={batch} buy={buy}/>
  </>;
  return <>
    {o.kind==='A' && <p>{jobs[animal(s,o)]} · {tasks[s.order[o.index]%6]}<br/>{o.exceptional?'고용하면 수입이 껑충 뛰어요!':'함께 책을 만들어요.'}</p>}
    <Quote v={v} s={s} o={o} buy={buy}/>
    {o.kind==='P' && <>
      <p>{product(items[o.index]).effects[Number(o.from)]}</p>
      <button onClick={()=>{v.setSheet(undefined);v.browse(items[o.index]);}}>놓아 보기</button>
    </>}
    {growth && growth.to!==o.to && <>
      <h3>다음 큰 성장까지</h3><Quote v={v} s={s} o={growth} buy={buy}/>
    </>}
    {o.kind==='A' && v.friends.includes(animal(s,o)) &&
      <button onClick={()=>v.openFriend(animal(s,o))}>친구 만나기</button>}
  </>;
}

function Package({s,v,buy}:Data&{buy:Purchase}) {
  const [skip,remove]=useState(new Set<string>());
  const {rows,after,price}=useMemo(()=>bundle(s,skip),[s,skip]);
  const groups=new Map<string,{name:string;price:bigint;count:number}>();
  for (const o of rows) {
    const key=keyOf(o), group=groups.get(key)??{name:o.kind==='M'?'제본기 부품':o.name,price:0n,count:0};
    group.price+=o.price;
    group.count++;
    groups.set(key,group);
  }
  return <>
    <p>수입이 많이 오르는 순서로 골랐어요. 빼고 싶은 항목을 누르면 다시 계산해요.</p>
    {rows.length>0 ? <>
      <dl className="wr-ledger">
        <div><dt>사용할 새김콩</dt><dd>{exact(price*UNIT)}콩</dd></div>
        <div><dt>남는 새김콩</dt><dd>{exact(after.bal)}콩</dd></div>
        <div><dt>{s.weight?'적용 후 수입':'10장 더 공부하면'}</dt>
          <dd>{s.weight?'초당 ':''}{amountText(s.weight?rate(after):forecast(after))}콩</dd></div>
      </dl>
      {[...groups].map(([id,g])=><button key={id} className="mill-remove"
        onClick={()=>remove(new Set([...skip,id]))}>
        {g.name} ×{g.count} <span>{priceText(g.price)}콩 · 빼기</span>
      </button>)}
      <details><summary>구매 순서 보기</summary><ol>{rows.map((o,i)=>
        <li key={i}>{fullName(o)} · {exact(o.price*UNIT)}콩</li>)}</ol></details>
      <button className="wr-primary" disabled={v.tx.busy} onClick={()=>buy(rows)}>이대로 사기</button>
    </> : <p>지금은 목표를 위해 조금 더 모아 볼까요?</p>}
    {!!skip.size && <button onClick={()=>remove(new Set())}>다시 고르기</button>}
  </>;
}

type Beat = {id:number; word:string; gain:string; big?:boolean; bird?:boolean; paid?:boolean};

function Celebration({beat,still}:{beat:Beat;still:boolean}) {
  return <div key={beat.id} role="status" className={'mill-beat'+(beat.big?' is-big':'')+(beat.paid?' is-tap':'')}>
    {!!beat.big && !still && Array.from({length:18},(_,i)=>
      <i key={i} style={{'--n':i,'--x':Math.round((i%2?1:-1)*(32+i*7))+'px'} as CSSProperties}/>)}
    {beat.big && !beat.bird && <span className="mill-stack" aria-hidden><i/><i/><i/></span>}
    <div>{beat.word && <strong>{beat.word}</strong>}<b>{beat.gain}</b></div>
  </div>;
}

function Row({v,s,o,inspect,buy,selected}:{o:Offer;inspect:(o:Offer)=>void;buy:Purchase;selected:boolean}&Data) {
  const hire=o.kind==='A'&&!o.from;
  const can=affordable(s,o);
  const action=opName(o)+(levelled(o)&&o.to===o.from+5n?(hire?' · Lv.5':' ×5'):'');
  return <div className={'mill-row'+(o.exceptional?' is-strong':'')+(selected?' is-selected':'')}>
    <button className="mill-info" onClick={()=>inspect(o)} aria-label={o.name+' 자세히 보기'}>
      <span className="mill-thumb">
        <Art v={v} s={s} o={o}/>
        {o.exceptional && <IconSpark size={18}/>}
        {levelled(o) && o.from>=4n && <i>{'✦✸★✿'[Number(o.from/4n-1n)%4]}</i>}
      </span>
      <span>
        <strong>{o.name}</strong>
        {levelled(o)&& !hire && <em> Lv.{String(o.from)}{o.to>o.from+1n?' → '+o.to:''}</em>}
        {o.exceptional && <em> 특급</em>}
        <small>{benefit(s,o.power)}</small>
      </span>
    </button>
    <button className={'mill-buy'+(can?' can-buy':'')+(o.big?' is-big':'')}
      aria-label={o.name+' '+action+(levelled(o)?' · 레벨 '+o.to:'')+' · '+exact(o.price*UNIT)+'콩 · '+
        benefit(s,o.power)+(can?'':' · 자세히 보기')}
      onClick={()=>can?buy([o]):inspect(o)}>
      <span>{o.big && <IconSpark size={13}/>}{action}</span>
      <b><ButtonArt icon="bean"/>{priceText(o.price)}</b>
    </button>
  </div>;
}

// Keep the canvas and its fallback choice mounted while moving between controls.
export function Workshop({v,arrived,board,children}:{
  v:Visit;arrived?:Delta & {notice:boolean;visit:number};board:ReactNode;children:ReactNode;
}) {
  const home=v.mode==='home';
  const [filter,tab]=useState('추천');
  const [five,setFive]=useState(false);
  const [detail,select]=useState<Offer>();
  const [beat,play]=useState<Beat>();
  const [repeat,keep]=useState<{key:string;slot:number}>();
  useEffect(()=>{
    if (arrived) {
      play(undefined);
      if (navigator.userActivation?.hasBeenActive && (arrived.earned || v.world.record.mill.weight))
        v.sound(arrived.earned?'coins':'leaf');
    }
  },[arrived]);
  useEffect(()=>{ if (!home) play(undefined); },[home]);
  const {node,bar,balance,live:s}=useCounter(v.world.record.mill,v.game.anchoredAt(),five,home?v.sheet:v.mode,detail);
  const {sheet,tx}=v;
  const current=goal(s);
  const ready=affordable(s,current);
  const all=useMemo(()=>ranked(s),[s]);
  function inspect(o:Offer) { select(o); v.setSheet('detail'); }
  const selected=detail&&offer(s,...pinOf(detail));
  const rows=useMemo(()=>{
    const active=all.find(o=>keyOf(o)===repeat?.key);
    const rest=all.filter(o=>o!==active);
    const fresh=rest.find(o=>o.kind==='A' && !o.from);
    const starter=rest.find(o=>o.kind==='T'&&!o.index);
    const urgent=rest.find(o=>affordable(s,o));
    const choices=filter==='도구'?rest.filter(o=>o.kind!=='A'):
      filter==='동물'?rest.filter(o=>o.kind==='A').sort((a,b)=>Number(!b.from)-Number(!a.from)||a.index-b.index):
      [...new Set([fresh,urgent,starter,...rest].filter((o):o is Offer=>!!o))];
    // Keep an upgrade under the same fingertip while its cost and effect change.
    if (active && repeat) choices.splice(repeat.slot,0,active);
    return filter==='추천'?choices.slice(0,6):choices;
  },[s,all,filter,repeat]);
  function feedback(act:Act,big:boolean=false,name?:string) {
    const accent=name==='호랑이'?'tiger':name==='나무늘보'?'sloth':name==='유니콘'?'unicorn':name==='아기용'?'dragon':'flourish';
    v.sound(act==='levelUp'?'growth':act==='finish'?'bind':act==='star'?accent:act==='assemble'?'place':act==='tap'?'seal':act);
    triggerHaptic(big?'milestone':12,v.haptics);
  };
  function buy(list:Offer[]) {
    const end=list.at(-1)!;
    const special=list.some(o=>o.exceptional);
    const big=special||list.some(o=>o.big)||list.length>1;
    const hire=list.find(o=>o.exceptional)??list.find(o=>o.kind==='A'&&!o.from);
    const completed=list.some(o=>o.kind==='B'||o.kind==='M'&&o.big);
    const act:Act=special?'star':completed?'finish':big?'levelUp':hire?'hire':end.kind==='M'?'assemble':'level';
    tx.write(()=>v.game.buy(list),()=>{
      const word=special?hire!.name+' 특급 합류!':completed?'제본기 완성!':list.length>1?'다 같이 성장했어요!':
        hire?hire.name+' 고용!':big?end.name+' 큰 성장!':fullName(end);
      const power=end.power;
      const label=benefit(s,power);
      play({id:performance.now(),word,gain:label,big});
      if (hire) v.setLead(animal(s,hire));
      const slot=rows.findIndex(row=>keyOf(row)===keyOf(end));
      if (list.length===1 && slot>=0 && levelled(end)) keep({key:keyOf(end),slot});
      v.setSheet(undefined);
      feedback(act,big,hire?.name);
      if (!v.still) v.animate({who:0,clip:big?'p3':'p1',act});
    });
  }
  function tap() {
    if (!s.weight || !s.ink) {
      if (!v.still) v.pet(0);
      play({id:performance.now(),word:s.weight?'먼저 받을 몫은 다 받았어요':'포근하게 쉬고 있어요',
        gain:s.weight?'친구들은 계속 일해요':'10장 더 공부하면 '+amountText(forecast(s))+'콩'});
      return;
    }
    tx.write(()=>v.game.tap(),result=>{
      const {paid,boost}=result;
      play({id:performance.now(),word:boost===5?'반가운 손님이 왔어요!':boost>1?'다 같이 착착!':'',
        gain:'+'+amountText(paid)+'콩'+(boost>1?' · 수입 ×'+boost:''),big:boost>1,bird:boost===5,paid:boost===1});
      const act=boost===5?'guest':boost>1?'rally':'tap';
      feedback(act,boost>1);
      if (!v.still) v.animate({who:0,clip:boost>1?'p3':'p1',act});
    });
  }
  const wallet=walletText(s);
  const busy=!!s.weight;
  const digits=whole(s.bal).toString().length;
  const rateText=amountText(rate(s));
  const still=v.still||!s.options[0];
  const seats=workSeats(Math.max(1,v.room.cast.length));
  const returning=!beat && arrived && !arrived.notice && arrived.earned>0n;
  const popup=sheet==='detail'||sheet==='pack'||sheet==='goals';
  const title=sheet==='goals'?'목표 고르기':sheet==='pack'?'묶음 보기':selected?titleOf(selected):'자세히 보기';
  return <div className={home?'mill'+(still?' is-still':'')+(busy?' is-working':''):'wr-layout'}>
    <section className={home?'mill-left':'wr-world'} aria-label="책방">
      {home && <><header className="mill-head">
        <div key={arrived?.visit} className={'mill-brand'+(returning||arrived?.notice&&!beat?' intro':'')}>
          <h1>동물키우기</h1>
          {arrived?.notice && !beat && <p className="mill-notice">
            콩과 가격을 함께 {scaleText()} 배로 바꿨어요.
          </p>}
          {returning && <button className="mill-return" onClick={()=>v.setSheet('receipt')}>
            <span>친구들이 번 콩 <b>+{amountText(arrived.earned)}</b></span><IconChevronRight size={16}/>
          </button>}
        </div>
        <button className="wr-plain mill-egg" aria-label="친구들과 알 보기" onClick={()=>v.change('cast')}>
          <Egg/>{!!v.egg.ready && <b>{v.egg.ready.toLocaleString('ko-KR')}</b>}
        </button>
        <button className="wr-plain" aria-label="책방 설정" onClick={()=>v.setSheet('settings')}><IconMore size={24}/></button>
      </header>
      <button className="mill-wallet" onClick={()=>v.setSheet('receipt')} {...balance}>
        <span className={'mill-cash'+(wallet.length>=12 || busy && digits>=8?' long':'')}><ButtonArt icon="bean"/>
          <span aria-hidden="true" className="mill-number" ref={node} data-value={wallet}/><em>콩</em></span>
        <span key={String(s.power)+rateText} className="mill-rate">
          {busy?<><i/>초당 +{rateText}콩{s.tap[2]>1 && <b>×{s.tap[2]}</b>}</>:
            <>10장 더 공부하면 +{amountText(forecast(s))}콩</>}
        </span>
      </button></>}
      <div className={home?'mill-scene':undefined}>
        <Surface v={v}>{home?<>
          <div key={s.grade+'-'+s.part} className="mill-machine"><Press s={s}/>{s.grade>0n && <b>{String(s.grade)}단</b>}</div>
          {busy && !still && <div key={String(s.power)+rateText} className={'mill-flows'+(beat&&!beat.paid?' delayed'+(beat.big?' big':''):'')} aria-hidden>
            {Array.from({length:5},(_,i)=><span key={i}
              style={{left:'clamp(23%, '+(seats[i%seats.length]*100)+'%, 77%)',animationDelay:(i+.1)+'s'}}>+{rateText}</span>)}
          </div>}
          {s.tap[2]===5 && <Bird/>}
          <button className="mill-touch" aria-label={busy?'톡톡 · 콩 먼저 받기':'친구 쓰다듬기'} onClick={tap}>
            <span>{busy?'톡톡':'쉬는 중'}
              {busy && !!s.ink && <i aria-hidden>{[0,1,2,3,4].map(n=>
                <i key={n} className={n<Number(s.tap[0]%5n)?'lit':''}/>)}</i>}
            </span>
          </button>
          <span className="mill-sheets">{busy?'공부한 '+((s.weight+BigInt(GRID-1))/BigInt(GRID)).toLocaleString('ko-KR')+'장 · 작업 중':'창가 책방'}</span>
          {beat && <Celebration beat={beat} still={still}/>}
        </>:board}</Surface>
      </div>
    </section>
    {home?<><section className="mill-right" aria-label="수입 올리기">
      <div className={'mill-goal'+(ready?' is-ready':'')}>
        <button className="mill-target" onClick={()=>inspect(current)}>
          <Art v={v} s={s} o={current}/>
          <span>
            <small>{ready?'지금 살 수 있어요':'목표 · 모으는 중'}</small>
            <strong>{fullName(current)}</strong>
            <b>{priceText(current.price)}콩</b>
            <Result s={s} o={current}/>
          </span>
        </button>
        <div>
          <button className="wr-link" onClick={()=>v.setSheet('goals')}>바꾸기 <IconChevronRight size={14}/></button>
          <button className="mill-act" onClick={()=>ready?buy([current]):inspect(current)}>
            {ready?opName(current):current.kind==='B'?'부품 보기':'자세히'}
          </button>
        </div>
        <span className="mill-meter" role="img"
          aria-label={ready?'가격만큼 모았어요':exact(s.bal)+'콩 모음 · '+exact(current.price*UNIT)+'콩 필요'}>
          <span ref={bar}/>
        </span>
      </div>
      <div className="mill-tabs">
        {['추천','동물','도구'].map(label=><button aria-pressed={filter===label}
          key={label} onClick={()=>{tab(label);keep(undefined);}}>{label}</button>)}
        <button className="mill-times" aria-label={'구매 횟수 · '+(five?'다섯 번':'한 번')} aria-pressed={five}
          onClick={()=>setFive(prev=>!prev)}>{five?'다섯 번':'한 번'} <span>⇄</span></button>
        <button className="mill-pack" onClick={()=>v.setSheet('pack')}>묶음 보기</button>
      </div>
      <div className="mill-rows">
        {rows.map(op=>{
          const o=five&&levelled(op)?offer(s,op.kind,op.index,op.from+5n)!:op;
          return <Row key={keyOf(o)} s={s} o={o} v={v} inspect={inspect} buy={buy} selected={keyOf(o)===repeat?.key}/>;
        })}
        {v.egg.next && (filter==='동물'||filter==='추천'&&!s.revealed.some(Boolean)) ?
          <button className="mill-introduce" onClick={()=>v.change('cast')}>
            <Egg/><span>{busy?'알 속에서도 함께 일해요':'알 속 친구를 만나 봐요'}</span><b>알 깨기</b>
          </button> :
          !rows.length && <p className="wr-note">새싹이가 책방을 지키고 있어요.</p>}
      </div>
    </section>
    <nav className="mill-more" aria-label="책방에서 놀기">
      <button onClick={()=>v.change('room')}><ButtonArt icon="book"/>책방 구경</button>
      {v.world.pages.length>0 && <button onClick={()=>v.change('shop')}><ButtonArt icon="shop"/>가게</button>}
      <button onClick={()=>v.startEdit()}><ButtonArt icon="paint"/>꾸미기</button>
      {v.world.pages.length>0 && <button onClick={()=>v.route()}><ButtonArt icon="letter"/>책 보내기</button>}
    </nav>
    {popup && <SheetOrDialog open onClose={()=>v.back()} title={title} maxWidth={480} dismissible={!tx.busy}>
      <div className="wr wr-modal mill-panel">
        <b>{wallet}콩</b>
        {tx.retry && <button onClick={tx.retry}>저장하지 못했어요. 다시 확인</button>}
        {sheet==='detail' && selected && <Detail s={s} v={v} o={selected} buy={buy}/>}
        {sheet==='pack' && <Package v={v} s={s} buy={buy}/>}
        {sheet==='goals' && [machine(s),...all].map(o=>
          <button className="mill-choice" key={keyOf(o)} onClick={()=>inspect(o)}>
            <Art v={v} s={s} o={o}/>
            <span>{fullName(o)}<small>{benefit(s,o.power)}</small></span>
            <b>{priceText(o.price)}콩</b>
          </button>)}
      </div>
    </SheetOrDialog>}
    </>:children}
  </div>;
}
