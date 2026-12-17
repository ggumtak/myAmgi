import folio from './folio.json';
import type { Board } from './delivery';

export const items = ['m00','m01','m02','m03','m04','m05','m06','m07','m08'] as const;
const furniture = ['m00','m01','m02','m03','m04','m07'] as const;
export const movable = [...furniture,'m09','m10'] as const;
export type Item = typeof items[number];
export type Piece = typeof movable[number];
export type Owned = Partial<Record<Item, number>>;

const text = [
  ['잉크 도장', '종이 귀퉁이에 발도장을 콕 찍어요.'],
  ['포근 방석', '친구가 폭신한 자리에서 책을 받아요.'],
  ['책 수레', '책을 실어 나르고 책갈피를 하나 더 쓸 수 있어요.'],
  ['버섯등', '곁에 앉은 친구를 환하게 비춰요.'],
  ['낮은 책장', '책장에서 책을 꺼내 출발해요.'],
  ['둥근 창문', '둥근 창 너머로 꽃밭이 보여요.'],
  ['꿀빛 마루', '꿀빛 나무를 깔고 발소리를 바꿔요.', '가장자리에 별을 수놓아요.'],
  ['작은 종', '책이 도착하면 맑은 소리가 나요.', '종에 빨간 매듭을 달아요.'],
  ['두 친구용 책 수레', '수레에 친구 둘이 나란히 타요.', '손잡이에 리본을 달아요.'],
];

export interface Product {
  id: Item;
  name: string;
  effects: string[];
  costs: number[];
  page: number;
}

const catalog = Object.fromEntries(items.map((id, index) => {
  const token = parseInt(folio.b.slice(index*4,index*4+4),36);
  const price = token % 2000;
  const count = Math.floor(token/2000)%4;
  const costs = Array.from({ length: count },(_,i)=>Math.floor((i+1)*price/count)-Math.floor(i*price/count));
  const page = Math.floor(token/8000);
  const [name,...effects] = text[index];
  return [id,{id,name,costs,page,effects:effects.slice(0,count)}];
})) as Record<Item,Product>;

export const product = (id: Item) => catalog[id];
export const isPiece = (id: Item): id is typeof furniture[number] => (movable as readonly Item[]).includes(id);

export function pieceName(id: Piece) {
  return id==='m09'?'종이책':id==='m10'?'종이 꽃':product(id).name;
}

export function hasPiece(owned: Owned, id: Piece) {
  return id==='m09'||id==='m10'||!!owned[id];
}

export function offered(pages: Board[], owned: Owned) {
  return items.filter(id => pages.some(p=>p.id===product(id).page) && (id!=='m08'||!!owned.m02));
}

export type Offer = { id: Item; from: number; to: number; price: number };

export function quote(id: Item, owned: Owned, all = false): Offer | null {
  const { costs } = product(id);
  const from = owned[id] ?? 0;
  if (from >= costs.length) return null;
  const to = all ? costs.length : from + 1;
  return { id, from, to, price: costs.slice(from,to).reduce((a,b)=>a+b,0) };
}

export function validStock(raw: unknown, pages: Board[]): raw is Owned {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const enabled = offered(pages,raw as Owned);
  return Object.entries(raw).every(([key,value]) => enabled.includes(key as Item)
    && Number.isInteger(value) && value>0 && value<=product(key as Item).costs.length);
}

export const money = (beans: number) => beans.toLocaleString('ko-KR');

/** 좁은 머리글에만 큰 수를 줄여 쓴다. 내역과 읽기용 이름에는 정확한 수를 표시한다. */
export function purse(beans: number) {
  if (beans<1_000_000) return money(beans);
  const scale=beans>=1e12?1e12:beans>=1e8?1e8:1e4;
  const units=scale===1e12?'조':scale===1e8?'억':'만';
  const n=Math.floor(beans/(scale/10))/10;
  return money(n)+units;
}
