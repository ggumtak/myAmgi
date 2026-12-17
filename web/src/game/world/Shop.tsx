import { amountText, benefit, priceText } from '../numbers';
import { offer as effect } from '../offers';
import { UNIT, type Mill } from '../work';
import { useState } from 'react';
import { IconChevronRight, IconUndo } from '../../ui';
import { ButtonArt, Head } from './Cards';
import { FRIEND_DATA } from '../../components/study/friends';
import { countMarks, solutions } from './delivery';
import { hasPiece, isPiece, items, movable, offered, pieceName, product, quote, type Item, type Piece } from './inventory';
import { propKey } from './paths';
import { reactions, sockets } from './placement';
import { angles, customize, decorations, lamps } from './state';
import type { Visit } from './useVisit';
import { plate } from './visual/FlatView';

export function ItemArt({v,id}:{v:Visit;id:Item|Piece}) {
  const owned=v.world.owned;
  const preview=v.mode!=='shop'||v.purchase||id==='m09'||id==='m10'?undefined:quote(id,owned,v.bundle);
  const key=propKey(id,preview?{...owned,[id]:preview.to}:owned,id==='m08'||(v.mode==='edit' && v.room.double),
    v.mode==='edit'?v.room.plain:undefined);
  const paper=key.startsWith('f');
  return <span className={'wr-item-art '+(paper?'wr-prop '+key:'wr-finish')} aria-hidden>
    <img alt="" draggable={false} src={plate(key)}/>
  </span>;
}

const departments: Record<Item,string>={
  m00:'소품',m01:'가구',m02:'탈것',m03:'소품',m04:'가구',m05:'벽과 바닥',m06:'벽과 바닥',m07:'소품',m08:'탈것',
};

export function Shop({v,mill}:{v:Visit;mill:Mill}) {
  const [filter,set]=useState('');
  const {owned,pages}=v.world;
  const options=offered(pages,owned);
  const groups=Array.from(new Set(options.map(id=>departments[id])));
  if(v.proposal) return <Preview v={v} id={v.proposal} mill={mill}/>;
  return <>
    <div className="wr-heading"><h2>책방 가게</h2><button className="wr-link" onClick={()=>v.startEdit()}>꾸미기 <IconChevronRight size={16}/></button></div>
    {groups.length>1 && <div className="wr-filters" aria-label="가게 물건 고르기">
      {['',...groups].map(label=><button key={label} aria-pressed={label===filter} onClick={()=>set(label)}>{label||'모두'}</button>)}
    </div>}
    {!options.length && <p className="wr-note">가게가 한적하네요. 새싹이가 책방을 지키고 있어요.</p>}
    <div className="wr-stock">
      {options.filter(id=>!filter||departments[id]===filter).map(id=>{
        const offer=quote(id,owned);
        const {name,effects}=product(id);
        const upgrade=offer && effect(mill,'P',items.indexOf(id));
        return <button key={id} onClick={()=>v.browse(id)}>
          <ItemArt v={v} id={id}/>
          <b>{name}</b>
          {offer?<span className="wr-price"><ButtonArt icon="bean"/>{priceText(offer.price)}콩</span>:<span className="wr-owned">내 물건</span>}
          {upgrade && <b className="wr-price">{benefit(mill,upgrade.power)}</b>}
          <small>{effects[offer?.from??effects.length-1]}</small>
          <span className="wr-preview-label">놓아 보기</span>
        </button>;
      })}
    </div>
  </>;
}

function Preview({v,id,mill}:{v:Visit;id:Item;mill:Mill}) {
  const {owned}=v.world;
  const {name,effects}=product(id);
  const offer=quote(id,owned);
  const all=quote(id,owned,true);
  const chosen=v.bundle?all:offer;
  const form=v.purchase?.to??chosen?.to??owned[id]??1;
  const upgrade=chosen && effect(mill, 'P', items.indexOf(id), BigInt(chosen.to));
  const due=BigInt(chosen?.price??0)*UNIT-mill.bal;
  const cart=id==='m02' && v.board;
  const alternative=cart && solutions(v.board,v.board.minimum+1).find(r=>countMarks(r.mask)>v.board.minimum);
  function showPath() {
    if (!alternative) return;
    v.animate({who:0,clip:'p2',page:{board:v.board,mask:alternative.mask}});
    v.say('책갈피를 하나 더 놓고 돌아가는 길이야.');
  }
  return <>
    <div className="wr-heading"><h2>{name}</h2><button className="wr-link" onClick={v.back}>가게로</button></div>
    <div className="wr-product">
      <ItemArt v={v} id={id}/>
      <p>{effects.slice(0,form).join(' ')}</p>
    </div>
    {alternative && <button onClick={showPath} disabled={!!v.motion?.page}>수레로 다른 길 보기</button>}
    {v.speech && <p role="status" className="wr-note">{v.speech}</p>}
    {!v.purchase && offer && chosen && <>
      {all && all.to>offer.to && <div className="wr-row">
        <button aria-pressed={!v.bundle} onClick={()=>v.setBundle(false)}>기본 모습</button>
        <button aria-pressed={v.bundle} onClick={()=>v.setBundle(true)}>장식도 함께</button>
      </div>}
      {upgrade && <p className="wr-note">{benefit(mill,upgrade.power)}</p>}
      <button className="wr-primary" disabled={v.tx.busy || due>0n} onClick={()=>v.buy(chosen)}>
        {chosen.from?'장식 구매':'구매'} · {priceText(chosen.price)}콩
      </button>
      {due>0n && <p className="wr-note">새김콩이 모자라요. {amountText(due)}콩 더 있으면 살 수 있어요.</p>}
    </>}
    {!!owned[id] && <button className={offer && !v.purchase?'':'wr-primary'} onClick={()=>v.startEdit(id)}>
      {isPiece(id) && v.world.room.pieces[id]?'자리 옮기기':'책방에 놓기'}
    </button>}
    {v.purchase && offer && <button onClick={()=>v.browse(id)}>다른 모습도 보기</button>}
  </>;
}

export function Editor({v}:{v:Visit}) {
  const {room,world:{owned},item,position}=v;
  const stored=position===undefined;
  const r=reactions(room,owned).find(r=>r.prop===item);
  const theme=(key:'wall'|'floor'|'double',labels:string[])=>{
    const n=Number(room[key]);
    return <div className="wr-row">
      {labels.map((l,i)=><button key={l} aria-pressed={i===n} onClick={()=>v.layoutChange({...room,[key]:!!i})}>{l}</button>)}
    </div>;
  };
  return <>
    <div className="wr-heading">
      <h2>{pieceName(item)}</h2>
      <small>{stored?'보관 중':sockets[position].label}</small>
      <button className="wr-primary" disabled={v.tx.busy} onClick={v.finishEdit}>완료</button>
    </div>
    <div className="wr-tools">
      <button disabled={stored} aria-pressed={v.moving} onClick={()=>v.move(!v.moving)}>옮기기</button>
      <button disabled={stored} onClick={()=>{
        const pos=room.pieces[item]!;
        v.put(item,{...pos,turn:(pos.turn+1)%4});
      }}>돌리기</button>
      {stored?<button onClick={()=>v.selectPiece(item)}>꺼내기</button>:<button onClick={()=>v.put(item)}>보관</button>}
      <button disabled={!v.canUndo} onClick={v.undo}><IconUndo size={19}/>되돌리기</button>
    </div>
    <div role="status" className="wr-tip">{v.moving?'옮겨 놓을 자리를 눌러 주세요.':v.speech||r?.words||'물건을 눌러 놓거나 손으로 끌어 보세요.'}</div>
    <div className="wr-inventory" aria-label="책방 물건">
      {movable.filter(id=>hasPiece(owned,id)).map(id=><button key={id} aria-pressed={id===item} onClick={()=>v.selectPiece(id)}>
        <ItemArt v={v} id={id}/>
        <span>{pieceName(id)}</span>
        {!room.pieces[id] && <small>보관 중</small>}
      </button>)}
    </div>
    {room.cast.length>0 && <>
      <h3>친구 방향 바꾸기</h3>
      <div className="wr-row wr-angles">
        {room.cast.map((a,i)=><button key={a.friend} onClick={()=>v.rotate(i)}>
          <Head a={a}/>{FRIEND_DATA[a.friend].nickname}<small>{angles[a.angle]}</small>
        </button>)}
      </div>
    </>}
    <h3>빛과 분위기</h3>
    <div className="wr-lights">
      {lamps.map((l,i)=><button key={l} aria-pressed={i===room.light} onClick={()=>{
        v.layoutChange({...room,light:i},'책방의 빛을 '+l+(i===1?'로':'으로')+' 바꿨어요.');
        v.sound('touch');
      }}><span aria-hidden/>{l}</button>)}
    </div>
    {!!owned.m05 && theme('wall',['네모 창문','둥근 창문'])}
    {!!owned.m06 && theme('floor',['나무 마루','꿀빛 마루'])}
    {!!owned.m08 && theme('double',['책 수레','두 친구용'])}
    {decorations.map(({id,label})=>owned[id]===2 && <button key={id}
      className="wr-detail" aria-pressed={!room.plain?.[id]} onClick={()=>{
        v.layoutChange(customize(room,id,!room.plain?.[id]));
        v.sound('touch');
      }}>{label} · {room.plain?.[id]?'장식 달기':'장식 떼기'}</button>)}
  </>;
}
