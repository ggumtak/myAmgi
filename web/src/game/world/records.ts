import type { HostPrefs } from '../../host';
import { FRIENDS } from '../../components/study/friends';
import { readGame } from '../../components/study/settlement';
import { availablePages, pageFor, results, trace, validRoute, type Board, type Route } from './delivery';
import { hasPiece, items, movable, validStock, type Owned } from './inventory';
import { sockets, validPosition } from './placement';
import { decorations, initialRoom, looks, wardrobe, type Actor, type Angle, type Room, type Scene, type World } from './state';

type Apparel = ReturnType<typeof wardrobe>;
type Row = { item: string; x: number; y: number };
type Revision = Pick<World, 'owned'|'room'|'draft'|'favorite'>;

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('저장한 책방을 확인할 수 없어요.');
}

function fixed(n: number, width: number) {
  check(Number.isSafeInteger(n) && n>=0 && n<36**width);
  return n.toString(36).padStart(width,'0');
}

const number = (s: string) => parseInt(s,36);
function pack(values: number[], radix: number, width: number) {
  return fixed(values.reduceRight((sum,n)=>sum*radix+n,0),width);
}

function decode(s: string, radix: number, count: number) {
  let n = number(s);
  const values = Array.from({length:count},()=>{
    const value = n%radix;
    n = Math.floor(n/radix);
    return value;
  });
  check(n===0);
  return values;
}

function castCode(cast: Actor[], snapshot: boolean) {
  return cast.map(a=>{
    const look = snapshot ? looks.indexOf(a.look) : 0;
    return fixed((FRIENDS.indexOf(a.friend)*looks.length + look)*5 + a.angle,2);
  }).join('').padEnd(6,'-');
}

function castFrom(s: string, clothes: Apparel, snapshot: boolean) {
  check(/^(?:[a-z0-9]{2})*(?:--)*$/.test(s) && s.length===6);
  const out: Actor[] = [];
  for (let i=0; i<6 && s[i]!=='-'; i+=2) {
    const code = number(s.slice(i,i+2));
    const f = FRIENDS[Math.floor(code/(5*looks.length))];
    const angle = code%5 as Angle;
    const look = looks[Math.floor(code/5)%looks.length];
    check(f && clothes.discovered.includes(f) && !out.some(a=>a.friend===f));
    check(snapshot ? clothes.allowed(f,look) : look==='basic');
    out.push(snapshot ? {friend:f,angle,look} : clothes.actor(f,angle));
  }
  return out;
}

function theme(room: Room) {
  const simple=decorations.reduce((n,{id},i)=>n+Number(!!room.plain?.[id])*2**i,0);
  return simple*32 + room.light*8 + Number(room.wall) + Number(room.floor)*2 + Number(room.double)*4;
}

function themeFrom(n: number, owned: Owned) {
  check(Number.isInteger(n) && n>=0 && n<32*2**decorations.length);
  const simple=decorations.filter((_,i)=>n & (32<<i));
  check(simple.every(({id})=>owned[id]===2));
  const plain=simple.length?Object.fromEntries(simple.map(({id})=>[id,true])):undefined;
  const wall = !!(n&1), floor = !!(n&2), double = !!(n&4);
  check((!wall || owned.m05) && (!floor || owned.m06) && (!double || owned.m08));
  return {wall,floor,double,plain,light:Math.floor((n%32)/8)};
}

function verifyRoom(room: Room, owned: Owned, clothes: Apparel) {
  check(room.cast.length<=3 && Number.isInteger(room.light) && room.light>=0 && room.light<=3);
  check(room.cast.every(a=>Number.isInteger(a.angle) && a.angle>=0 && a.angle<5 && looks.includes(a.look)));
  check(new Set(room.cast.map(a=>a.friend)).size===room.cast.length
    && room.cast.every(a=>clothes.allowed(a.friend,a.look)));
  themeFrom(theme(room),owned);
  check(Object.keys(room.pieces).every(id=>movable.includes(id as typeof movable[number])));
  for (const id of movable) {
    const p=room.pieces[id];
    if (p) check(hasPiece(owned,id) && validPosition(room,id,p));
  }
}

function verifyRoute(route: Route, pages: Board[], owned: Owned, finished=false) {
  const board = pageFor(pages,route.board);
  check(board && validRoute(board,route.mask,board.minimum+Number(!!owned.m02)));
  if (finished) check(trace(board,route.mask).stop==='arrived');
}

function sceneRows(scene: Scene): Row[] {
  const {room,owned,route,ending}=scene;
  const forms=pack(items.map(id=>owned[id]??0),4,4);
  const pieces=pack(movable.map(id=>{
    const pos=room.pieces[id];
    return pos ? pos.socket*4+pos.turn+1 : 0;
  }),49,9);
  return [
    {item:'p'+forms+pieces+castCode(room.cast,true),x:theme(room),y:ending},
    {item:'q'+fixed(route.mask,6),x:route.board,y:0},
  ];
}

export function sameScene(a: Scene, b: Scene) {
  return JSON.stringify(sceneRows(a))===JSON.stringify(sceneRows(b));
}

function sceneFrom(p: Row, q: Row, clothes: Apparel, current: Owned, pages: Board[]): Scene {
  check(/^p[a-z0-9]{13}[a-z0-9-]{6}$/.test(p.item) && /^q[a-z0-9]{6}$/.test(q.item));
  check(p.y<results.length && !q.y);
  const owned: Owned = {};
  decode(p.item.slice(1,5),4,items.length).forEach((value,i)=>{
    if (value) {
      check(value <= (current[items[i]]??0));
      owned[items[i]]=value;
    }
  });
  check(validStock(owned,pages));
  const cast = castFrom(p.item.slice(14),clothes,true);
  const room: Room = { ...themeFrom(p.x,owned),pieces:{},cast };
  decode(p.item.slice(5,14),49,movable.length).forEach((value,i)=>{
    if (value) room.pieces[movable[i]]={socket:Math.floor((value-1)/4),turn:(value-1)%4};
  });
  const route = {board:q.x,mask:number(q.item.slice(1))};
  verifyRoom(room,owned,clothes);
  verifyRoute(route,pages,owned,true);
  return {room,owned,route,ending:p.y};
}

function version(prefs: HostPrefs) {
  // 환경 설정을 다시 읽을 때 호스트가 속성 순서를 바꿔도 같은 배치다.
  return JSON.stringify(['room.start','room.layout','room.theme','room.owned'].map(key=>prefs[key]),
    (_,value)=>value && typeof value==='object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])) : value);
}

export function readWorld(prefs: HostPrefs): World | null {
  try {
    const record = readGame(prefs);
    check(record && prefs['room.goal'] && !record.bookmark.fenced);
    const { origin } = record.bookmark;
    const pages = availablePages(Math.max(record.wallet.work - origin, origin > 0 ? 1 : 0));
    const owned = prefs['room.owned']===undefined ? {} : prefs['room.owned'];
    check(validStock(owned,pages));
    const clothes=wardrobe(prefs);
    let room = initialRoom(prefs,clothes);
    let draft: Route | null = null;
    let favorite: Scene | null = null;
    const raw = prefs['room.layout'];
    const finish = prefs['room.theme'] as HostPrefs | undefined;
    if (raw!==undefined) {
      room.pieces = {};
      check(Array.isArray(raw) && raw.length<=100);
      const rows = new Map<string, Row>();
      for (const row of raw) {
        check(row && Object.keys(row).length===3 && typeof row.item==='string'
          && /^[a-z0-9-]{1,24}$/.test(row.item) && [row.x,row.y].every(n=>Number.isInteger(n) && n>=0 && n<=1000));
        if (row.item[0]==='m') {
          const id = movable.find(k=>row.item.startsWith(k+'-'));
          check(id && !room.pieces[id] && /^[a-z0-9]{3}-[0-3]$/.test(row.item));
          const socket = sockets.findIndex(s=>s.x===row.x && s.y===row.y);
          room.pieces[id]={socket,turn:number(row.item.slice(-1))};
        } else {
          const key = row.item[0];
          check('ctdpq'.includes(key) && !rows.has(key));
          rows.set(key,row);
        }
      }
      const c=rows.get('c'), t=rows.get('t'), d=rows.get('d'), p=rows.get('p'), q=rows.get('q');
      check(c && !c.x && !c.y && t?.item==='t' && !t.y);
      room = { ...room, ...themeFrom(t.x,owned), cast:castFrom(c.item.slice(1),clothes,false) };
      check(finish && Object.keys(finish).length===2 && finish.wall===(room.wall?'w1':'w0') && finish.floor===(room.floor?'f1':'f0'));
      verifyRoom(room,owned,clothes);
      if (d) {
        check(/^d[a-z0-9]{6}$/.test(d.item) && !d.y);
        draft = { board:d.x,mask:number(d.item.slice(1)) };
        verifyRoute(draft,pages,owned);
      }
      if (p || q) {
        check(p && q);
        favorite = sceneFrom(p,q,clothes,owned,pages);
      }
    } else check(finish===undefined);
    return { record,owned,room,draft,favorite,pages,version:version(prefs) };
  } catch { return null; }
}

export function roomPatch(prefs: HostPrefs, world: Revision): HostPrefs {
  const { room,owned,draft,favorite }=world;
  const clothes=wardrobe(prefs);
  verifyRoom(room,owned,clothes);
  const layout: Row[] = [];
  for (const id of movable) {
    const p=room.pieces[id];
    if (!p) continue;
    const {x,y}=sockets[p.socket];
    layout.push({item:id+'-'+p.turn,x,y});
  }
  layout.push({item:'c'+castCode(room.cast,false),x:0,y:0},{item:'t',x:theme(room),y:0});
  if (draft) layout.push({item:'d'+fixed(draft.mask,6),x:draft.board,y:0});
  if (favorite) {
    verifyRoom(favorite.room,favorite.owned,clothes);
    check(Number.isInteger(favorite.ending) && favorite.ending>=0 && favorite.ending<results.length);
    layout.push(...sceneRows(favorite));
  }
  const patch = { 'room.layout':layout,'room.theme':{wall:room.wall?'w1':'w0',floor:room.floor?'f1':'f0'} };
  check(readWorld({ ...prefs, ...patch, 'room.owned':owned }));
  return patch;
}
