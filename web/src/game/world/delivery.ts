import folio from './folio.json';

export const directions = ['오른쪽', '아래', '왼쪽', '위'] as const;
export const arrows = ['→', '↓', '←', '↑'] as const;
export const results = ['같이 읽기', '책장에 꽂기', '선물하기'] as const;

export interface Board {
  id: number;
  title: string;
  start: number;
  target: number;
  stamp: number;
  minimum: number;
  via?: number;
  skip?: number;
  request: string;
  reply: string;
}
export type Route = { board: number; mask: number };
export type Stops = 'edge' | 'repeat' | 'miss' | 'arrived' | 'blocked' | 'order';
export const reasons: Record<Stops, string> = {
  edge: '여기서 길이 끊겼어. 가장자리에서 방향을 바꿔 볼까?',
  repeat: '같은 자리를 다시 지나왔어. 다른 쪽으로 돌려 보자.',
  miss: '도장을 살짝 지나쳤네. 도장을 찍고 도착해 보자.',
  arrived: '책이 도착했어!',
  blocked: '잠든 친구가 있어. 옆으로 돌아가자.',
  order: '발도장부터 콕! 그다음에 우체통에 들러 줘.',
};

const leaves = [
  ['4351', '첫 발자국', '도장을 콕 찍어서 이쪽으로 보내 줄래?', '내 발자국도 한쪽에 찍어 뒀어.'],
  ['4b51', '아직 따뜻한 자리', '여기 볕이 딱 좋아. 같이 읽을 책 한 권 부탁해.', '네 자리도 따뜻하게 데워 놨어.'],
  ['4302', '뒤집힌 그림책', '그림책 속 나무가 하늘에 매달려 있어!', '아, 책을 거꾸로 들고 있었구나!'],
  ['4b82', '창문에 비친 얼굴', '창문에 나랑 똑 닮은 친구가 보여.', '내가 웃으니까 저 친구도 웃는다.'],
  ['4b92', '잉크 묻은 발', '책 모서리에 조그만 발자국이 보이니?', '발을 씻었는데도 콕, 또 찍혔어.'],
  ['47a3', '책장 뒤의 쪽지', '책장 뒤에서 접은 종이를 찾았어. 책이랑 같이 보내 줘.', '‘오늘도 만나서 반가워.’ 네가 쓴 거야?'],
  ['8752', '나란히 앉아서', '오늘은 큰 책을 펴 놓고 같이 보고 싶어.', '한쪽씩 들고 보니까 잘 펼쳐진다.'],
  ['4713', '접힌 귀퉁이', '전에 읽던 데가 어디였지? 귀퉁이를 접어 뒀는데.', '찾았다! 다음 줄은 내가 읽어 줄게.'],
].map(([code, title, request, reply], id): Board => {
  const [start,target,stamp,minimum] = [...code].map(d => parseInt(d,12));
  return { id, title, start, target, stamp, minimum, request, reply };
});

const harder = [
  [5,7,6,3], [5,7,6,3], [5,10,9,3], [0,1,2,4],
  [0,2,3,4], [0,1,3,4], [5,1,9,5], [1,5,6,5],
].map(([stamp,via,skip,minimum], i): Board => ({
  ...leaves[i], id:900+i, stamp, via, skip, minimum,
  request:'발도장을 찍고 우체통에 들러 책을 전해 주세요. 낮잠 자는 친구는 돌아가요.',
}));

export function variant(board: Board, challenge: boolean) {
  return (challenge ? harder : leaves)[board.id % 900];
}

export function pageFor(pages: Board[], id?: number) {
  const base = pages.find(p=>p.id===id || p.id+900===id);
  return base && variant(base,base.id!==id);
}

export function fixedCell(board: Board, cell: number) {
  return cell===board.target || cell===board.skip;
}

export function availablePages(work: number) {
  return leaves.filter(({ id }) => parseInt(folio.a.slice(5*id, 5*id+5), 36) <= work*131 + 23 + id).reverse();
}

export function marker(mask: number, cell: number) {
  return Math.floor(mask / 5**cell) % 5 - 1;
}

export function mark(mask: number, cell: number, direction: number) {
  return mask + (direction - marker(mask, cell)) * 5**cell;
}

export function countMarks(mask: number) {
  let count = 0;
  for (let i=0; i<12; i++) if (marker(mask,i)>=0) count++;
  return count;
}

export function validRoute(board: Board, mask: number, limit: number) {
  return Number.isInteger(mask) && mask >= 0 && mask < 5**12
    && marker(mask,board.target) < 0 && countMarks(mask) <= limit
    && (board.skip===undefined || marker(mask,board.skip)<0);
}

function neighbor(cell: number, direction: number) {
  if (direction === 0 && cell%4 === 3 || direction === 2 && cell%4 === 0) return -1;
  const next = cell + [1,4,-1,-4][direction];
  return next >= 0 && next < 12 ? next : -1;
}

export function trace(board: Board, mask: number) {
  const path: number[] = [];
  let cell = board.start, direction = 0;
  let stop: Stops = 'edge';
  while (cell >= 0) {
    if (path.includes(cell)) { stop = 'repeat'; break; }
    if (cell===board.skip) { stop='blocked'; break; }
    if (cell===board.via && !path.includes(board.stamp)) { stop='order'; break; }
    path.push(cell);
    if (cell === board.target) {
      stop = !path.includes(board.stamp) ? 'miss' : board.via!==undefined && !path.includes(board.via) ? 'order' : 'arrived';
      break;
    }
    const turn = marker(mask, cell);
    if (turn >= 0) direction = turn;
    cell = neighbor(cell, direction);
  }
  return { path, stop };
}

// 직접 지나간 칸의 방향만 제안한다. 이미 둔 책갈피를 가장 많이 살릴 수 있는 길을 우선한다.
export function solutions(board: Board, limit: number, current = 0) {
  const routes: Route[] = [];
  function walk(cell: number, visited: number, heading: number, left: number, mask: number) {
    if (cell < 0 || cell===board.skip || visited & (1 << cell)) return;
    if (cell===board.via && !(visited & (1 << board.stamp))) return;
    if (cell === board.target) {
      if ((visited & (1 << board.stamp)) && (board.via===undefined || visited & (1 << board.via))) routes.push({ board: board.id, mask });
      return;
    }
    for (let i=0; i<4; i++) {
      const turn = (i+heading)%4;
      if (i && !left) break;
      walk(neighbor(cell,turn), visited | (1 << cell), turn, left-Number(i>0), i ? mark(mask,cell,turn) : mask);
    }
  }
  walk(board.start,0,0,limit,0);
  function cost(route: Route) {
    let edits = 0;
    for (let i=0;i<12;i++) if (marker(route.mask,i)!==marker(current,i)) edits++;
    return 16*edits + countMarks(route.mask);
  }
  return routes.sort((a,b) => cost(a) - cost(b));
}

export function hint(board: Board, mask: number, limit: number) {
  const goal = solutions(board,limit,mask)[0]?.mask;
  if (goal === undefined || trace(board,mask).stop==='arrived') return null;
  const { path } = trace(board,goal);
  for (const cell of path) {
    const d = marker(goal,cell);
    if (marker(mask,cell) === d) continue;
    if (d >= 0 && marker(mask,cell)<0 && countMarks(mask)>=limit) {
      for (let i=0;i<12;i++) if (marker(mask,i)>=0 && marker(goal,i)<0) return { cell:i, direction:-1 };
    }
    return { cell, direction:d };
  }
  return null;
}
