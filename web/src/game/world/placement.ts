import { PAIRS } from '../../components/study/friendIncome';
import type { Friend } from '../../components/study/friends';
import { isPiece, movable, pieceName, type Item, type Owned, type Piece } from './inventory';
import { customize, type Actor, type Position, type Room } from './state';

export const width = 8.8, height = 1.62, slope = .42, rise = 1/Math.hypot(1,slope);
export const portraitSlope = .155;
export const clamp = (n: number, min=0, max=1) => Math.max(min, Math.min(n,max));
export type Spot = { u: number; v: number };
export const sockets = [666,795,913].flatMap((y,row) => [122,354,646,878].map((x,col) => ({
  x, y, u:x/1000, v:y/1000, label:['안쪽','가운데','앞쪽'][row]+' '+['왼쪽','왼편','오른편','오른쪽'][col],
})));
export const seats: Spot[] = [{u:.5,v:.821},{u:.354,v:.49},{u:.708,v:.766}];
export function spot(id:Piece, socket:number): Spot {
  const {u,v}=sockets[socket];
  if (id==='m01' && socket===6) return {u:u+.042,v};
  return {u,v};
}
export function seatAt(room:Room,index:number): Spot {
  if (index===0 && room.cast.length>2) return {u:.451,v:seats[0].v};
  if (index===2 && room.pieces.m01) {
    const p=spot('m01',room.pieces.m01.socket);
    if (distance(p,seats[index])<.177) return {u:p.u,v:p.v-.068};
  }
  return seats[index];
}
export const distance = (a: Spot, b: Spot) => Math.hypot(a.u-b.u,.75*(a.v-b.v));
export type Hit = Piece | 'book' | 'window' | 'shelf' | number;

const preferred: Record<Piece, number[]> = {
  m09:[10,9], m10:[0,4,3], m00:[8,9,10], m01:[6,5,10], m02:[7,4,11], m03:[4,0,3], m04:[3,0], m07:[10,9,11],
};

export function compatible(id: Piece, socket: number) {
  if (!Number.isInteger(socket) || !sockets[socket]) return false;
  if (id === 'm03' || id === 'm04') return [0,3,4,7,8,11].includes(socket);
  return true;
}

export function atSocket(room: Room, socket: number) {
  return movable.find(key=>room.pieces[key]?.socket===socket);
}

export function validPosition(room: Room, id: Piece, position: Position) {
  const owner = atSocket(room,position.socket);
  return Number.isInteger(position.turn) && position.turn>=0 && position.turn<4
    && compatible(id,position.socket) && (!owner || owner===id);
}

export function freeSpot(room: Room, id: Piece) {
  const old = room.pieces[id];
  if (old) return old;
  const socket = [...preferred[id],...sockets.keys()].find(s=>compatible(id,s) && !atSocket(room,s));
  return socket===undefined ? undefined : { socket, turn:0 };
}

export function place(room: Room, id: Piece, position?: Position): Room {
  const pieces = { ...room.pieces };
  if (!position) delete pieces[id];
  else if (validPosition(room,id,position)) pieces[id] = position;
  else return room;
  return { ...room, pieces };
}

export function bringOut(room: Room, id: Piece): Room {
  const position=freeSpot(room,id);
  if (position) return place(room,id,position);
  // 큰 물건의 자리가 다 차면 가장 가까운 빈자리로 작은 물건 하나만 비켜 놓는다.
  const options=movable.flatMap(key=>{
    const old=room.pieces[key];
    if (!old || !compatible(id,old.socket)) return [];
    return sockets.flatMap((s,socket)=>{
      if (atSocket(room,socket) || !compatible(key,socket)) return [];
      return [{key,old,socket,d:distance(s,sockets[old.socket])}];
    });
  });
  const best=options.sort((a,b)=>a.d-b.d)[0];
  if (!best) return room;
  const moved=place(room,best.key,{...best.old,socket:best.socket});
  return place(moved,id,{socket:best.old.socket,turn:0});
}

export function adjusted(before: Room, after: Room) {
  const key=movable.find(k=>before.pieces[k] && after.pieces[k]?.socket!==before.pieces[k]?.socket);
  return key ? pieceName(key)+'도 살짝 옮겨 자리를 만들었어요.' : '';
}

export function preview(room: Room, id: Item): Room {
  if (id==='m06'||id==='m07'||id==='m08') room=customize(room,id,false);
  if (isPiece(id)) return bringOut(id==='m02'?{...room,double:false}:room,id);
  if (id === 'm05') return { ...room, wall:true };
  if (id === 'm06') return { ...room, floor:true };
  return { ...preview(room,'m02'), double:true };
}

export function moveTo(room: Room, id: Piece, where: Spot) {
  const candidates = sockets.map((s,socket)=>({ socket,d:distance(where,s) }))
    .sort((a,b)=>a.d-b.d);
  const position = { socket:candidates[0].socket, turn:room.pieces[id]?.turn??0 };
  return candidates[0].d<.134 && validPosition(room,id,position) ? position : null;
}

export const small = (friend: Friend) => ['생쥐','햄스터','병아리','고슴도치','다람쥐'].includes(friend);
export const hasWings = (a: Actor) => a.look==='wings'||['아기용','부엉이','병아리','펭귄'].includes(a.friend);
const tricks: Record<Friend,string> = {
  토끼:'깡충! 방금 책장 맨 위가 살짝 보였어.',
  곰:'이만큼 꼭 안아 줄게. 책이랑 너랑 다 같이!',
  고양이:'저기 움직이는 점, 내가 잡아 줄까? 냥!',
  개구리:'한 번은 작게, 또 한 번은 폴짝!',
  여우:'쉿, 꼬리 뒤에 이야기 하나를 숨겨 뒀어.',
  펭귄:'뒤뚱뒤뚱, 줄을 따라가면 한 쪽을 다 읽지.',
  강아지:'손! 아, 반대쪽이었어? 그럼 이 손!',
  햄스터:'볼 안에 뭐가 있냐고? 음… 바삭한 비밀!',
  병아리:'파닥파닥! 바람으로 책장을 넘겨 볼래.',
  돼지:'킁킁, 갓 구운 빵이 나오는 대목이야.',
  양:'나 하나, 나 둘… 내가 먼저 잠들겠어.',
  생쥐:'쉿, 종이 뒤에서 누가 바스락거려.',
  판다:'짜잔! 두 팔을 펴면 여기까지 내 그늘이야.',
  코알라:'잠깐만, 나무 꼭대기에 책을 걸어 둘게.',
  다람쥐:'왼쪽 주머니, 오른쪽 주머니… 찾았다, 도토리!',
  너구리:'손바닥을 싹싹. 이제 하얀 종이를 만져도 돼.',
  고슴도치:'동그랗게 숨었다가, 빼꼼!',
  수달:'조약돌을 돌리다 보니 물방울이 뽀글뽀글!',
  부엉이:'이쪽 한 줄, 저쪽 한 줄. 고개만 돌려도 잘 보여!',
  사슴:'발끝으로 톡. 숲에서는 이렇게 인사해.',
  알파카:'목을 쭉 뻗으면 창밖의 먼 산도 보여.',
  거북이:'쏙 들어갔다가… 네 목소리가 들려서 나왔어.',
  호랑이:'어흥! 이 발로 책갈피를 꼭 눌러 줄게.',
  사자:'으아아… 어때? 하품인 줄 몰랐지?',
  레서판다:'두 손을 번쩍! 오늘도 네 편이야.',
  나무늘보:'기지개를 켜는 동안… 한 줄만 읽어 줄래?',
  물범:'짝짝짝! 방금 읽은 구절이 참 좋았어.',
  카피바라:'눈을 감으면 마루가 따끈한 온천 같아.',
  유니콘:'고개를 까딱하면 무지개가 톡 떨어져.',
  아기용:'후우… 오늘은 불꽃 대신 하트가 나왔어!',
};

export type Reaction = { id: string; who: number; partner?:number; words: string; prop?: Piece };

export function reactions(room: Room, owned: Owned, carrying=false, portrait=false) {
  const found: Reaction[] = [];
  const { cast, pieces } = room;
  const near = (n: number, id: Piece) => !!pieces[id] && distance(seatAt(room,n),spot(id,pieces[id]!.socket))<.275;
  const pair = PAIRS.find(p=>p.every(f=>cast.some(c=>c.friend===f)));
  if (pair) found.push({id:'r0',who:cast.findIndex(c=>c.friend===pair[0]),
    partner:cast.findIndex(c=>c.friend===pair[1]),words:'짝꿍이랑 한 줄씩 번갈아 읽을래!'});
  function beside(id: string, prop: Piece, words: string, test = (_: Actor)=>true) {
    const who = cast.findIndex((actor,i)=>near(i,prop) && test(actor));
    if (who!==-1) found.push({id,who,words,prop});
  }
  beside('r1','m03','불빛이 내 코끝까지 왔어. 여기서 읽자.');
  beside('r2','m07','살짝 건드렸더니 딸랑! 들었어?');
  if (pieces.m00 && pieces.m04 && distance(sockets[pieces.m00.socket],sockets[pieces.m04.socket])<.27)
    found.push({id:'r3',who:0,prop:'m00',words:'책을 꺼내자마자 도장을 콕!'});
  beside('r4','m02','수레가 바로 옆에 왔네. 내가 책을 받을게.');
  if (cast.length>=2 && pieces.m02 && owned.m08 && room.double)
    found.push({id:'r5',who:1,prop:'m02',words:'조금만 옆으로. 나도 같이 탈래!'});
  beside('r6','m04','책장보다 내가 조금 작네. 까치발을 해 볼까?',a=>small(a.friend));
  if (room.wall && cast[1] && hasWings(cast[1])) found.push({id:'r7',who:1,words:'창바람이 날개를 간질여!'});
  beside('r8','m01','한 장만 더 읽고… 새근새근.');
  if (carrying && cast[0]?.look==='cape') found.push({id:'r9',who:0,words:'망토가 펄럭이니까 더 신나!'});
  if (cast.length===3 && cast.every(a=>a.angle===cast[0].angle))
    found.push({id:'ra',who:2,words:'우리 셋이 똑같은 곳을 보고 있었네!'});
  if (portrait && cast[0]) found.push({id:'rb',who:0,words:tricks[cast[0].friend]});
  return found;
}
