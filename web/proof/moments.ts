import type { HostPrefs } from '../src/host';
import { earnedEggs, hatchEggs } from '../src/components/study/hatching';
import { packBookmark, readGame, settleGame } from '../src/components/study/settlement';
import { studyIncome } from '../src/components/study/friendIncome';
import { items, product, type Owned } from '../src/game/world/inventory';
import { readWorld, roomPatch } from '../src/game/world/records';
import { actor, initialRoom, type Room } from '../src/game/world/state';
import { solutions } from '../src/game/world/delivery';

const start='2025-11-01';
const work=110000;
const amount=earnedEggs(work);
const days=['2025-11-02','2025-11-03','2025-11-04'];
const zero:HostPrefs={
  'room.start':start,'room.day':start,'friends.hatched':0,
  'room.goal':packBookmark({origin:0,shownEarned:0,shownWork:0,fenced:false}),
  'room.wallet': {earned:0,coins:0,work:0,at:0},
};

export function profiles() {
  const earned=Number(studyIncome(zero,readGame(zero)!,work));
  const unopened:HostPrefs={...zero,'room.wallet':{work,at:work,coins:earned,earned},
    'room.goal':packBookmark({origin:0,shownEarned:earned,shownWork:work,fenced:false})};
  const opened=structuredClone(unopened);
  let first=1;
  for (const [i,day] of days.entries()) {
    const last=Math.floor((i+1)*amount/days.length);
    Object.assign(opened,hatchEggs(opened,start,day,first,last).patch,{'room.day':day});
    first=last+1;
  }
  const owned:Owned={};
  let spent=0;
  for (const id of items) {
    owned[id]=product(id).costs.length;
    for(const price of product(id).costs) spent+=price;
  }
  const recorded={
    ...opened,'friends.outfits':{아기용:'scarf',토끼:'basic',곰:'ribbon'},
    'room.owned':owned,'room.wallet':{work,at:work,earned,coins:earned-spent},
  } as HostPrefs;
  const world=readWorld(recorded)!;
  function arrange(cast:Room['cast'],pieces:Room['pieces'], prefs=recorded, full=false) {
    const room:Room={...initialRoom(prefs),cast,pieces,wall:true,floor:true,double:true};
    const b=world.pages[0],route=solutions(b,b.minimum)[0];
    const favorite=full?{room,owned,route,ending:1}:null;
    return {...prefs,...roomPatch(prefs,{room,owned,draft:null,favorite})};
  }
  const cast=[actor(recorded,'아기용'),actor(recorded,'토끼',3),actor(recorded,'곰',1)];
  const layout:Room['pieces']={
    m03:{socket:0,turn:0},m02:{socket:8,turn:0},m09:{socket:10,turn:0},m07:{socket:11,turn:0},
    m01:{socket:6,turn:0},m00:{socket:9,turn:0},
  };
  const mid=arrange(cast.slice(0,2),layout);
  const large=arrange(cast,{...layout,m04:{socket:3,turn:0},m10:{socket:4,turn:0}},recorded,true);
  const one=arrange(cast.slice(0,1),{m03:layout.m03,m09:layout.m09});
  const busy={...recorded,'friends.outfits':{유니콘:'wings',아기용:'wings',알파카:'wings'}};
  const dense=arrange([actor(busy,'유니콘'),actor(busy,'아기용'),actor(busy,'알파카')],readWorld(large)!.room.pieces,busy);
  const current=137;
  const balance=Number(studyIncome(zero,readGame(zero)!,current));
  const before=current-41;
  const shown=Number(studyIncome(zero,readGame(zero)!,before));
  const part:HostPrefs={
    ...zero,...hatchEggs(zero,start,days[0],1,earnedEggs(current)).patch,
    'room.day':days[0],
    'room.wallet':{work:current,at:current,earned:balance,coins:balance},
    'room.goal':packBookmark({origin:0,shownEarned:shown,shownWork:before,fenced:false}),
  };
  return {opened,unopened,mid,large,one,dense,part};
}

type Sample=Parameters<typeof settleGame>[1];
function graph(value:number) {
  return {
    buttons:{allTime:{learning:[0,0,0,0],young:[0,0,value,0],mature:[0,0,0,0]}},
    reviews:{count:Object.fromEntries(Array.from({length:366},(_,i)=>[-i,{young:i===0?value-365:1}]))},
    rolloverHour:4,today:{answerCount:300},
  } as unknown as Sample;
}

export function bench() {
  const {large,unopened}=profiles();
  const sample=graph(work+300);
  function measure(f:(i:number)=>unknown,n=80) {
    const times=[];
    for (let i=-5;i<n;i++) {
      const start=performance.now();
      if (!f(i)) throw new Error('기록 확인 실패');
      if (i>=0) times.push(performance.now()-start);
    }
    return times;
  }
  return {
    settle:measure(()=>settleGame(large,sample,new Date())),
    save:measure(()=>readWorld(JSON.parse(JSON.stringify(large)))),
    rebuild:measure(i=>settleGame({...unopened,'room.start':'2025-10-'+String(i%2===0?11:12)},sample,new Date()),24),
  };
}
