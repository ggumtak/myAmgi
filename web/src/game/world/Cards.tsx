import { useMemo, useState } from 'react';
import { Egg, Figure, FriendArt } from '../../components/study/FriendArt';
import { FRIENDS, FRIEND_DATA, OUTFITS, type Friend, type Look } from '../../components/study/friends';
import { amountText, balanceText, exact, benefit, incomeText } from '../numbers';
import { offer } from '../offers';
import { collection, forecast, remaining, UNIT } from '../work';
import { PAIRS } from '../../components/study/friendIncome';
import { openedCounts } from '../ledger';
import { project } from './counter';
import { IconChevronRight, IconRefresh, IconSpark } from '../../ui';
import { money } from './inventory';
import { angles, looks, type Actor } from './state';
import type { Visit } from './useVisit';

export const jobs:Record<Friend,string> = {
  토끼: '책 배달',
  곰: '책 정리',
  고양이: '창가 지킴이',
  개구리: '책갈피 나르기',
  여우: '포장',
  펭귄: '줄 맞추기',
  강아지: '손님 맞이',
  햄스터: '새김콩 정리',
  병아리: '종 치기',
  돼지: '책 냄새 검사',
  양: '방석 만들기',
  생쥐: '작은 글씨 확인',
  판다: '종이 펴기',
  코알라: '책꽂이 손질',
  다람쥐: '도토리 분류',
  너구리: '잉크 정리',
  고슴도치: '책갈피 꽂기',
  수달: '물결 찍기',
  부엉이: '야간 낭독',
  사슴: '꽃잎 배달',
  알파카: '높은 책 꺼내기',
  거북이: '큰 책 운반',
  호랑이: '힘찬 도장 찍기',
  사자: '짝꿍 이끌기',
  레서판다: '잉크 섞기',
  나무늘보: '커다란 책 내려놓기',
  물범: '박수로 응원하기',
  카피바라: '친구 맞이',
  유니콘: '별빛 입히기',
  아기용: '금박 새기기',
};

export function ButtonArt({icon}:{icon:'shop'|'paint'|'bean'|'letter'|'book'}) {
  const index=['shop','paint','bean','letter','book'].indexOf(icon);
  return <span aria-hidden="true" className="wr-button-art" style={{backgroundPositionX:index*25+'%'}}/>;
}

export function Head({a}:{a?:Actor}) {
  if(!a) return <Figure name="reader"/>;
  const outfit=a.look==='basic'||a.look==='crown'?undefined:a.look;
  return <FriendArt lazy friend={a.friend} crowned={a.look==='crown'} outfit={outfit}/>;
}

export function Talk({v}:{v:Visit}) {
  const {name,index,room,guest,mode,speech}=v;
  const who=v.motion?.reaction ? room.cast[v.motion.who] : undefined;
  const message=speech||(guest?FRIEND_DATA[guest.friend].hello:
    v.egg.ready?'알 안에서 톡톡 소리가 나! 누굴까?':'어서 와! 창가에 네 자리도 비워 뒀어.');
  return <div className="wr-talk">
    <div className="wr-words" role="status">
      <strong>{who?FRIEND_DATA[who.friend].nickname:name}</strong>
      <p>{message}</p>
    </div>
    {mode==='room' && <button className="wr-pet" onClick={()=>v.pet(index)} aria-label={name+' 쓰다듬기'}>
      <svg viewBox="0 0 32 32" width="25" height="25" aria-hidden>
        <path fill="currentColor" d="M16 28C-9 12 7-2 16 8 25-2 41 12 16 28"/>
        <path stroke="#fff3e0" d="M7 13q0-3 3-3" fill="none" strokeWidth="2.5" strokeLinecap="round"/>
      </svg>
    </button>}
  </div>;
}

export function EggBar({v}:{v:Visit}) {
  const {egg,tx}=v;
  const [opened,tap]=useState({id:0,hits:0});
  if (!egg.next) return null;
  const {number,taps,golden}=egg.next;
  const hits=opened.id===number?opened.hits:0;
  function crack() {
    if (hits+1===taps) v.hatch(false);
    else { tap({id:number,hits:hits+1}); v.sound('touch'); }
  }
  return <div className="wr-eggs">
    <button className="wr-egg" onClick={crack} disabled={tx.busy}
      onKeyDown={e=>{if (e.repeat) e.preventDefault();}}>
      <Egg cracked={hits>0}/>
      <span><b>{golden?'황금알':'알'} 깨기</b><small>{hits?taps-hits+'번 더 톡톡!':'톡톡 두드려 보세요.'}</small></span>
    </button>
    {egg.ready>1 && <button disabled={tx.busy} onClick={()=>v.hatch(true)}>{money(egg.ready)}개 한꺼번에</button>}
  </div>;
}

export function Friends({v}:{v:Visit}) {
  const list=v.reveal?.meetings.map(m=>m.friend)??[];
  const shown=Array.from(new Set([...list,...v.friends]));
  return <>
    <EggBar v={v}/>
    {!shown.length && !v.egg.next && <><Talk v={v}/>
      <button onClick={()=>v.pet(0,true)}><Head/>새싹이랑 놀기</button></>}
    {v.reveal && v.reveal.total>1 && <p className="wr-note">알 {money(v.reveal.total)}개를 열었어요. 반가운 얼굴부터 만나 보세요.</p>}
    <div className="wr-friends">
      {shown.map(f=><button key={f} onClick={()=>v.openFriend(f)}>
        <Head a={v.clothes.actor(f)}/>
        <strong>{FRIEND_DATA[f].nickname}</strong><small>{f}</small>
        {list.includes(f) && <span className="wr-star" aria-label="방금 만난 친구"><IconSpark size={18}/></span>}
      </button>)}
    </div>
  </>;
}

const label=(look:Look)=>look==='basic'?'기본 모습':look==='crown'?'왕관':OUTFITS.find(o=>o.id===look)!.label;
export const clothes=(v: Visit)=>v.guest?looks.filter(look=>v.clothes.allowed(v.guest!.friend,look)):[];

export function Inspect({v}:{v:Visit}) {
  const a=v.guest!;
  const profile=FRIEND_DATA[a.friend];
  const meeting=v.reveal?.meetings.find(m=>m.friend===a.friend);
  return <>
    <div className="wr-heading">
      <h2>{a.friend} {profile.nickname}</h2>
      <b>{meeting?.first?'첫 만남':profile.grade} · {jobs[a.friend]}</b>
    </div>
    <Talk v={v}/>
    <div className="wr-row wr-turn">
      <button aria-label="왼쪽으로 돌리기" disabled={!a.angle} onClick={()=>v.step(-1)}>↶</button>
      <button onClick={()=>v.turn(a.angle===2?4:2)} aria-label="돌려 보기">돌려 보기 · {angles[a.angle]}</button>
      <button aria-label="오른쪽으로 돌리기" disabled={a.angle===4} onClick={()=>v.step(1)}>↷</button>
    </div>
    <div className="wr-pair">
      <button onClick={()=>v.pet()}>쓰다듬기</button>
      <button className="wr-berry" onClick={()=>v.pet(0,true)}><IconSpark size={18}/>재주 보기</button>
      <button onClick={()=>v.setSheet('role')}>하는 일</button>
      {clothes(v).length>1 && <button onClick={()=>v.setSheet('wardrobe')}>옷 입히기</button>}
    </div>
    <button className="wr-primary" onClick={()=>v.setSheet('seats')}>자리 고르기</button>
    <button className="wr-link" onClick={()=>v.change('home')}>책방으로</button>
  </>;
}

export function Wardrobe({v}:{v:Visit}) {
  const a=v.guest!;
  return <div className="wr-options">
    {clothes(v).map(look=><button key={look} disabled={v.tx.busy} onClick={()=>v.dress(look)} aria-pressed={look===a.look}>
      <Head a={{...a,look}}/>{label(look)}
    </button>)}
  </div>;
}

export function Seats({v}:{v:Visit}) {
  const cast=v.world.room.cast;
  const here=cast.findIndex(a=>a.friend===v.guest?.friend);
  return <>
    {['가운데 자리','창가 자리','책장 옆 자리'].slice(0,Math.min(3,cast.length+Number(here<0))).map((title,i)=>{
      const a=cast[i];
      return <button key={title} disabled={v.tx.busy} onClick={()=>v.seat(i)} aria-pressed={here===i}>
        {a && <Head a={a}/>}{title}{a && ' · '+FRIEND_DATA[a.friend].nickname}
      </button>;
    })}
    {here>=0 && <button disabled={v.tx.busy} onClick={()=>v.seat(here,true)}>자리 비우기</button>}
  </>;
}

export function Role({v}:{v:Visit}) {
  const f=v.guest!.friend;
  const {nickname,grade}=FRIEND_DATA[f];
  const s=v.world.record.mill;
  const next=offer(s, 'A', s.order.indexOf(FRIENDS.indexOf(f)));
  const friends=PAIRS.flatMap(([a,b])=>a===f?[b]:b===f?[a]:[]).filter(n=>v.friends.includes(n));
  return <>
    <h3>{nickname} · {jobs[f]}</h3>
    <p>{grade==='전설'?'책방 전체의 수입을 두 배로 키워요.':'책방에서 함께 일하면 더 많이 벌어요.'}</p>
    {next && <p>{next.from?'레벨업':'고용'} · {benefit(s,next.power)}</p>}
    <p>지금까지 {money(openedCounts(v.prefs,s).draws[f])}번 만났어요.</p>
    {friends.length>0 && <p>함께 일하는 짝꿍 · {friends.map(f=>FRIEND_DATA[f].nickname).join(', ')}</p>}
    <button onClick={()=>v.setSheet('receipt')}>새김콩 내역 <IconChevronRight size={18}/></button>
  </>;
}

function Amount({text}:{text:string}) {
  // Break compact Korean amounts at the unit boundary. Keep exact receipts in groups of three.
  return <bdi className="wr-amount">{/[ ×]/.test(text) ? text :
    text.match(/[^,]+,?/g)?.map((part,i)=><span key={i}>{part}</span>)}</bdi>;
}

export type Delta = { work: bigint; earned: bigint };
export function Receipt({v,delta}:{v:Visit;delta:Delta}) {
  const [revision,refresh]=useState(0);
  const record=v.world.record.mill, anchor=v.game.anchoredAt();
  const s=useMemo(()=>project(record,anchor),[record,anchor,revision]);
  const {pairs}=collection(s);
  const advanced=s.power*remaining(s)-s.ink;
  const sums=[
    ['지난 방문 후 공부한 카드',delta.work.toLocaleString('ko-KR')+'장'],
    ['가져온 새김콩',exact(s.open*UNIT)+'콩'],
    ['일해서 번 콩',exact(s.gross-s.prior)+'콩'],
    ['남은 일에서 미리 받은 콩',amountText(advanced)+'콩'],
    ['사용한 콩',exact(s.spent*UNIT)+'콩'],
    ['함께하는 짝꿍',pairs+'쌍'],
    ['10장 더 공부하면',amountText(forecast(s))+'콩'],
  ];
  return <>
    <div className="wr-summary">
      {delta.earned>0n && <b>자리를 비운 사이<br/><Amount text={'+'+amountText(delta.earned)+'콩'}/></b>}
      <b>가진 새김콩<br/><Amount text={exact(s.bal)+'콩'}/></b>
    </div>
    <div className="wr-income">
      <b>{incomeText(s)}</b>
      <button onClick={()=>refresh(n=>n+1)} aria-label="새로 보기 · 수입 듣기"><IconRefresh size={18}/>새로 보기</button>
      <span className="amgi-sr-only" role="status" aria-atomic="true">
        {revision>0 && <span key={revision}>{balanceText(s)}</span>}
      </span>
    </div>
    <p>공부한 카드가 원고가 돼요. 앱을 닫아도 친구들이 책을 만들며 콩을 벌어요. 알을 깨기 전부터 함께해요.</p>
    <dl className="wr-ledger">
      {sums.map(([title,value])=><div key={title}><dt>{title}</dt><dd><Amount text={value}/></dd></div>)}
    </dl>
    <p>톡톡 누르면 일해서 벌 콩을 조금 먼저 받아요. 미리 받은 콩은 일해서 번 콩에 포함돼요.</p>
    <p>10장으로 벌 콩은 지금 도구와 친구들을 기준으로 계산했어요.</p>
  </>;
}
