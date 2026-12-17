import { FRIEND_DATA, FRIENDS, type Look } from '../../components/study/friends';
import { trace, type Board } from './delivery';
import { movable, type Item, type Owned, type Piece } from './inventory';
import { clamp, distance, seatAt, seats, spot, type Hit, type Spot } from './placement';
import type { Actor, Clip, Room } from './state';
import { measurements, portraitSize, turns, type ModelId } from './visual/portraits';

export type Page = { board: Board; mask: number };
const beats = { tap:160, level:220, hire:650, levelUp:850, assemble:550, finish:1600, star:1500, rally:650, guest:1100 };
export type Act = keyof typeof beats;
export const tasks = ['원고 나르기','도장 찍기','책 정리하기','책장 넘기기','수레 밀기','책 묶기'];
export type Motion = {
  act?: Act;
  who: number;
  clip: Clip | 'turn' | 'place';
  from?: number;
  prop?: Piece;
  reaction?: string;
  partner?: number;
  target?: 'window' | 'shelf';
  page?: Page;
  work?: boolean;
};
export type Display = {
  room: Room;
  owned: Owned;
  motion?: Motion;
  portrait?: Actor;
  ending?: number;
  dark: boolean;
  workshop?: boolean;
};

type Position = Spot & { span: number; depth: number };
export type Puppet = Position & {
  id: ModelId; index: number; look: Look; yaw: number; clip: Clip|null;
  cycle: number; weight: number; lift: number;
};
export type Placed = Position & {
  id: Piece; key: string; turn: number; lift: number; tilt: number;
};
export interface Frame {
  display: Display;
  time: number;
  focus: number;
  night: boolean;
  actors: Puppet[];
  objects: Placed[];
  trail: Spot[];
  stamped: boolean;
}
export type Gesture = { who: number; yaw: number } | { piece: Piece; spot: Spot };

const ease = (a: number, b: number, t: number) => {
  const x = clamp((t-a)/(b-a));
  return x*x*(3-2*x);
};
const mix = (a: number, b: number, t: number) => a + (b-a)*t;
const reach = (a: number, b: number, c: number, d: number, t: number) => ease(a,b,t)-ease(c,d,t);
const blend = (a: Spot,b: Spot,w: number) => ({ u:mix(a.u,b.u,w), v:mix(a.v,b.v,w) });
const span: Record<Piece,number> = {m00:.236,m01:.243,m02:.277,m03:.251,m04:.261,m07:.239,m09:.32,m10:.237};
const basic: Record<Piece,string> = {m00:'f0',m01:'f1',m02:'f2',m03:'f3',m04:'f4',m07:'f5',m09:'f10',m10:'f9'};
export function propKey(id: Item|Piece, owned: Owned, double = true, plain?:Room['plain']) {
  if (id==='m05'||id==='m06') return 'd'+(id==='m05'?2:owned.m06===2&&!plain?.m06?6:4);
  if (id==='m08'|| (id==='m02' && double && owned.m08)) return owned.m08===2&&!plain?.m08?'f8':'f7';
  if (id==='m07' && owned.m07===2&&!plain?.m07) return 'f6';
  return basic[id];
}

export function duration(motion: Motion) {
  if (motion.act) return beats[motion.act];
  if (motion.work) return 1580;
  if (motion.page) return Math.min(4940, 1550+390*trace(motion.page.board,motion.page.mask).path.length);
  return {p0:1333,p1:910,p2:1940,p3:2180,turn:335,place:466}[motion.clip];
}

export function castOf(display: Display) {
  const guests = display.portrait ? [display.portrait] : display.room.cast;
  return guests.length ? guests.map(a=>({id:FRIEND_DATA[a.friend].file, look:a.look, angle:a.angle}))
    : [{id:'reader' as const, look:'basic' as const, angle:2}];
}

// 좌표는 무대 너비와 높이의 비율이다. 두 화면 모두 발이 닿는 지점을 먼저 잡는다.
export function centerOf(a: Puppet) {
  const ground = measurements[a.id].size[2] / portraitSize(a.id,a.look);
  return a.v - ((.48/1.055-ground)/Math.hypot(1,.155)+a.lift)*a.span*4/3;
}

export function cellAt(cell: number): Spot {
  return { u:.166+(cell%4)*.221, v:.611+Math.floor(cell/4)*.151 };
}

function delivery(frame: Frame, page: Page) {
  const { time:t, actors, objects } = frame;
  const { board, mask } = page;
  const path = trace(board,mask).path;
  const track = path.map(cellAt);
  const book = objects.find(o=>o.id==='m09')!;
  const cart = objects.find(o=>o.id==='m02');
  const shelf = objects.find(o=>o.id==='m04');
  const cushion = objects.find(o=>o.id==='m01');
  const stamp = objects.find(o=>o.id==='m00');
  const bell = objects.find(o=>o.id==='m07');
  const start = shelf ? {u:shelf.u,v:shelf.v-.091} : book;
  const x = clamp((t-.21)/.54)*(track.length-1);
  const i = Math.floor(x);
  const to = track[Math.min(i+1,track.length-1)];
  const at = blend(track[i],to,ease(0,1,x-i));
  if (cart) at.u=clamp(at.u,.178,.796);
  const lift = reach(0,.185,.803,.99,t);
  const grip = reach(.045,.208,.793,.952,t);
  const ride = reach(.072,.216,.755,.939,t);
  const side = clamp((to.u-track[i].u)*4.5,-1,1);
  const courier = actors[0];
  const doubled = !!cart && frame.display.room.double && actors.length>1;
  frame.trail = [...track.slice(0,i+1),at];
  frame.stamped = path.indexOf(board.stamp)>=0 && x>=path.indexOf(board.stamp);
  if (cart) {
    Object.assign(cart,blend(cart,at,ride));
    cart.span = mix(cart.span,doubled ? .389:.351,ride);
    cart.depth = mix(cart.depth,2.1,ride);
    cart.tilt=.016*ride*Math.sin(t*12*Math.PI);
    cart.turn = mix(cart.turn,0,ride);
  }
  for (let k=0;k<(doubled?2:1);k++) {
    const actor=actors[k];
    const seated = { u:at.u + (doubled ? (k===0?-.069:.069) : 0), v:at.v-(cart ? (doubled ? .141:.134)+(k?-.009:.007):0) };
    Object.assign(actor,blend(actor,seated,lift));
    actor.span=mix(actor.span,cart ? doubled ? .213:.272 : .329,lift);
    actor.yaw=mix(actor.yaw, .12+side*.32, lift);
    actor.depth=mix(actor.depth,cart ? cart.depth-.006 : 2.12,lift);
    actor.lift=lift*(cart ? .014:.018)*Math.abs(Math.sin(12*Math.PI*t));
    if (cart) actor.lift+=.21*Math.sin(Math.PI*lift);
    actor.clip='p2';
    actor.cycle=t*6%1;
    actor.weight=lift*(cart ? .54:1);
  }
  const receiver = actors[doubled?2:1];
  const destination = cushion ?? receiver ?? courier;
  if (receiver) {
    if (cushion) {
      const catchUp=ease(.48,.81,t);
      Object.assign(receiver,blend(receiver,{u:cushion.u,v:cushion.v-.072},catchUp));
      receiver.depth=mix(receiver.depth,cushion.depth+.054,catchUp);
      const other=actors[2];
      if (other && receiver!==other && distance(other,cushion)<.15)
        Object.assign(other,blend(other,seats[1],catchUp));
    }
    receiver.clip='p1';
    receiver.cycle=ease(.72,1,t);
    receiver.depth+=.018;
  }
  const carry = {u:at.u+(cart?0:.015+side*.019),v:at.v-(cart ? .133:.05)};
  const perch = {u:destination.u+.031,v:destination.v-(cushion ? .078:.025)};
  const b = blend(t<.5 ? start : perch,carry,grip);
  book.u=b.u; book.v=b.v;
  book.span=mix(book.span,cart ? .231:.26,grip);
  book.tilt=grip;
  book.lift=(t<.5 ? .88:.43)*Math.sin(Math.PI*grip);
  book.depth=2.7;
  book.turn=0;
  if (frame.stamped && stamp) stamp.lift=.046*reach(.01,.07,.12,.2,x-path.indexOf(board.stamp));
  if (bell) bell.tilt=.18*reach(.78,.81,.9,.989,t)*Math.sin(t*68);
}

export const workSeats = (length: number) => length===1?[.41]:length===2?[.263,.551]:[.175,.41,.644];

export function sample(display: Display, time: number, gesture?: Gesture): Frame {
  const {room,motion,owned,portrait} = display;
  const t = clamp(time);
  const focus = motion?.who??0;
  const night = room.light===3 || (!room.light && display.dark);
  const cast = castOf(display);
  const actors = cast.map(({id,look,angle},index): Puppet => {
    const seat = portrait ? {u:.5,v:.93} : seatAt(room,index);
    const span = portrait ? .724 : index===0 ? (cast.length>2 ? .357:.435) : index===1 ? .245:.254;
    const yaw = turns[angle];
    const pose: Puppet = { ...seat, depth:seat.v, index, id, look, span, yaw, clip:null, cycle:t, weight:1,lift:0 };
    if (motion && index===focus) {
      if (motion.clip==='turn') pose.yaw=mix(motion.from??0,yaw,ease(0,1,t));
      else if (motion.clip!=='place') {
        pose.clip=motion.clip;
        if (motion.clip!=='p0') pose.yaw=yaw*(1-reach(0,.28,.72,1,t));
        if (motion.clip==='p2' && !motion.page) {
          pose.u+=Math.sin(2*Math.PI*t)*.044;
          pose.cycle=t*3%1;
          pose.weight=reach(0,.12,.88,1,t);
        }
      }
    }
    if (motion?.target && !index) {
      const heading=motion.target==='window'?-.42:.633;
      pose.yaw=mix(yaw,heading,reach(0,.33,.65,1,t));
    }
    if (gesture && 'who' in gesture && index===gesture.who) pose.yaw=gesture.yaw;
    if (display.workshop) {
      const seats = workSeats(cast.length);
      const stamp = motion?.work ? Math.sin(Math.PI * t) : 0;
      const beat = (t * 2 + index * .24) % 1;
      Object.assign(pose, {u:seats[index],v:index===1?.736:.754,
        span:cast.length===1?.318:cast.length===2?.287:index===1?.257:.243,
        depth:.8+index*.01, yaw:index===cast.length-1 && index ? -.21:.2});
      if (motion?.work) {
        const job=cast.length && room.cast[index] ? FRIENDS.indexOf(room.cast[index].friend)%6 : 0;
        const wave=Math.sin(beat*Math.PI*2)*stamp;
        pose.clip=(['p2','p1','p0','p1','p2','p3'] as const)[job];
        if (job===0||job===4) pose.u+=wave*(job===0?.024:.038);
        if (job===2||job===3) pose.yaw+=wave*.42;
        if (job===5) pose.v+=wave*.014;
        pose.cycle = beat;
        pose.weight = stamp;
        pose.lift = (job===1?.075:.043) * Math.max(0,wave);
      } else if (motion?.act) {
        const act=motion.act;
        const accent=act==='star'||act==='finish'||act==='guest';
        const group=accent||act==='rally'||act==='levelUp';
        const lift=Math.sin(Math.PI*t);
        if (group || index===focus) {
          pose.clip=group?'p3':'p1';
          pose.weight=lift;
          pose.cycle=t;
          pose.lift=lift*(accent?.145:group?.105:.052)*(1+Math.sin(2*Math.PI*t+index*1.4)*.36);
        }
        if (act==='star' && index===focus) {
          pose.span*=1+.15*lift;
          if (id==='tiger') pose.u+=.055*Math.sin(t*2*Math.PI)*lift;
          else if (id==='sloth') pose.yaw+=.8*lift;
          else if (id==='dragon') pose.lift+=.15*lift;
          else if (id==='unicorn') pose.yaw+=Math.sin(t*4*Math.PI)*lift;
        }
        if (act==='hire' && index===focus) pose.u-=.12*(1-ease(0,.62,t));

      }
    }
    return pose;
  });
  const objects: Placed[] = [];
  if (display.workshop) {
    const u = actors[0].u;
    const action = motion?.work ? t * 2 % 1 : motion?.act ? t : 0;
    const carry = motion?.act==='tap'||motion?.act==='level' ? 0 : ease(.1,.84,action);
    objects.push({ id:'m09', key:propKey('m09',owned), u:u+.054+(.747-u)*carry, v:.775, depth:1.24,
      span:.21, turn:0, lift:.104*Math.sin(Math.PI*carry), tilt:1 });
    for (const [id, x, w] of [['m00',u-.084,.127], ['m07',.075,.127], ['m02',.655,.205]] as const) {
      if (!owned[id] || (id==='m07' && u<.3)) continue;
      objects.push({id,key:propKey(id,owned,room.double,room.plain),u:x,v:.786,depth:1.15,span:w,
        lift:id==='m00' ? .059*Math.sin(Math.PI*action) : 0,turn:0,tilt:id==='m02'?.1*Math.sin(Math.PI*action):0});
    }
  } else if (!portrait) for (const id of movable) {
    const pos = room.pieces[id];
    if (!pos && !(id==='m09' && (motion?.page || display.ending!==undefined))) continue;
    const here = spot(id,pos?.socket??10);
    const drag = gesture && 'piece' in gesture && gesture.piece===id;
    const lift = drag ? .038:motion?.prop===id && motion.clip==='place' ? .131*Math.sin(Math.PI*t) : 0;
    objects.push({ ...(drag ? gesture.spot : here), depth:drag?2:here.v, id, key:propKey(id,owned,room.double,room.plain),
      span:span[id], turn:pos?.turn??0, lift, tilt:0 });
  }
  const pouf=objects.find(o=>o.id==='m01');
  if (pouf && actors[2] && distance(pouf,actors[2])<.177 && !motion?.page) {
    Object.assign(actors[2],{u:pouf.u,v:pouf.v-.068,span:.234,depth:pouf.depth+.094});
  }
  const frame: Frame = { display,time:t,night,actors,objects,focus,stamped:false,trail:[] };
  if (motion?.page) delivery(frame,motion.page);
  else if (display.ending!==undefined) {
    const book=objects.find(o=>o.id==='m09')!;
    const friend=actors[0];
    book.turn=0;
    book.depth=2;
    if (display.ending===1) {
      const shelf=objects.find(o=>o.id==='m04');
      book.u=shelf?.u??.776; book.v=shelf?shelf.v-.178:.445; book.span=.215; book.tilt=shelf?0:1;
    } else {
      const reading=display.ending===0;
      friend.u=reading && actors[1] ? .388 : .5;
      if (reading && actors[1]) {
        Object.assign(actors[1],{u:.639,v:.788,depth:1.021,span:.32,yaw:-.45});
        if (actors[2]) Object.assign(actors[2],{...seats[1],depth:seats[1].v,span:.229,yaw:.33});
        if (pouf) Object.assign(pouf,{u:.639,v:.855,depth:.97});
      }
      Object.assign(book,{u:.511,v:.936,span:reading ? .305:.318,key:reading?'f11':'f12'});
    }
  } else if (motion?.reaction) react(frame,motion);
  return frame;
}

function react(frame: Frame, motion: Motion) {
  const a = frame.actors[frame.focus];
  const prop=frame.objects.find(p=>p.id===motion.prop);
  if (!a) return;
  const t=frame.time;
  const w=reach(0,.33,.69,1,t);
  const reaction=motion.reaction;
  if (reaction==='r0') {
    const b=motion.partner===undefined ? undefined : frame.actors[motion.partner];
    if (b) {
      b.yaw=mix(b.yaw,b.u<a.u ? .58:-.45,w);
      b.clip='p1'; b.cycle=ease(.26,1,t);
      a.yaw=mix(a.yaw,b.u<a.u?-.44:.54,w);
    }
  } else if (reaction==='ra') {
    frame.actors.forEach((b,i)=>{ b.clip='p1'; b.cycle=ease(.1*i,1,t); });
  } else if (reaction==='r7'||reaction==='r6') {
    a.lift=w*.105;
  } else if (prop) {
    if (reaction==='r8'||reaction==='r5'||reaction==='r4') {
      const cart=prop.id==='m02';
      Object.assign(a,blend(a,{u:prop.u,v:prop.v-(cart ? (reaction==='r5' ? .141:.111):.052)},w));
      a.span=mix(a.span,cart ? .211:.288,w);
      a.depth=mix(a.depth,prop.depth+(cart?-.01:.011),w);
      if (reaction==='r5') {
        const b=frame.actors[0];
        Object.assign(b,blend(b,{u:prop.u-.071,v:prop.v-.145},w));
        a.u+=.066*w;
        b.span=mix(b.span,.187,w);
        b.depth=mix(b.depth,prop.depth-.012,w);
        prop.span+=.109*w;
      }
    } else if (reaction==='r2') prop.tilt=w*.28*Math.sin(t*16);
    else if (reaction==='r3') prop.lift=.397*reach(0,.4,.42,.55,t);
    else a.yaw=mix(a.yaw,prop.u>a.u ? .39:-.29,w);
  }
}

export function hitTest(frame: Frame, point: Spot): Hit | null {
  const front = [...frame.objects,...frame.actors].sort((a,b)=>b.depth-a.depth);
  for (const node of front) {
    const actor = 'index' in node;
    const center = actor ? centerOf(node) : node.v-node.span*.266;
    if (distance(point,{u:node.u,v:center})<node.span*(actor ? .393:.278)) return actor ? node.index : node.id;
  }
  if (point.v<.38) return point.u<.568?'window':'shelf';
  return null;
}
