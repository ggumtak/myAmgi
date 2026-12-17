import { canWear, companionFor, readAlbum, readDraws } from '../../components/study/hatching';
import { FRIENDS, OUTFITS, type Friend, type Look } from '../../components/study/friends';
import type { GameRecord } from '../../components/study/studyGame';
import type { HostPrefs } from '../../host';
import type { Board, Route } from './delivery';
import type { Owned, Piece } from './inventory';

export type Clip = 'p0' | 'p1' | 'p2' | 'p3';
export type Angle = 0 | 1 | 2 | 3 | 4;
export type Actor = { friend: Friend; look: Look; angle: Angle };
export type Position = { socket: number; turn: number };
export type Furniture = Partial<Record<Piece, Position>>;
export const decorations = [
  {id:'m06',label:'마루의 별'},
  {id:'m07',label:'종의 매듭'},
  {id:'m08',label:'수레의 리본'},
] as const;
type Finish = typeof decorations[number]['id'];
export type Room = {
  pieces: Furniture;
  cast: Actor[];
  wall: boolean;
  floor: boolean;
  double: boolean;
  plain?: Partial<Record<Finish,boolean>>;
  light: number;
};
export type Scene = { room: Room; owned: Owned; route: Route; ending: number };
export interface World {
  record: GameRecord;
  owned: Owned;
  room: Room;
  draft: Route | null;
  favorite: Scene | null;
  pages: Board[];
  version: string;
}
export const looks: Look[] = ['basic', 'crown', ...OUTFITS.map(o=>o.id)];
export const lamps = ['창가 빛', '아침 햇살', '노을빛', '달빛'] as const;
export const angles = ['왼쪽', '살짝 왼쪽', '정면', '살짝 오른쪽', '오른쪽'] as const;

export function wardrobe(prefs: HostPrefs) {
  const album=readAlbum(prefs);
  const draws=readDraws(prefs,album);
  return {
    discovered: FRIENDS.filter(f=>album[f]?.length),
    allowed:(friend: Friend,look: Look)=>canWear(friend,look,album,draws),
    actor(friend: Friend, angle: Angle=2): Actor {
      const {crowned,outfit}=companionFor(prefs,friend,album,draws);
      return {friend,look:outfit??(crowned?'crown':'basic'),angle};
    },
  };
}

export function actor(prefs:HostPrefs,friend:Friend,angle?:Angle) {
  return wardrobe(prefs).actor(friend,angle);
}

export function initialRoom(prefs: HostPrefs, cast=wardrobe(prefs)): Room {
  const first = cast.discovered[0];
  return { pieces:{m09:{socket:10,turn:0},m10:{socket:0,turn:0}}, cast:first ? [cast.actor(first)] : [], wall:false, floor:false, light:0, double:false };
}

export function customize(room:Room, id:Finish, plain:boolean) {
  const next={...room.plain};
  if (plain) next[id]=true;
  else delete next[id];
  return { ...room,plain:Object.keys(next).length?next:undefined };
}

export function switchSeat(room: Room, index: number, guest?: Actor): Room {
  const cast = [...room.cast];
  if (!guest) cast.splice(index,1);
  else {
    const found = cast.findIndex(a => a.friend === guest.friend);
    if (found >= 0 && found !== index) {
      if (cast[index]) cast[found] = cast[index];
      else cast.splice(found,1);
    }
    if (index<cast.length) cast[index] = guest;
    else if (cast.length<3) cast.push(guest);
  }
  return { ...room, cast };
}
