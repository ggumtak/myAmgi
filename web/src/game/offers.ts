import { FRIENDS } from '../components/study/friends';
import { availablePages } from './world/delivery';
import { items, offered, product, quote } from './world/inventory';
import { copy, installed, max, remaining, strengthen, UNIT, type Mill, type Pin } from './work';

const toolNames = ['새싹 작업대', '도장', '수레', '종'];
const strength = [1n, 4n, 6n, 7n, 9n, 12n, 10n, 13n, 12n];
const finishes = ['마루의 별', '종의 매듭', '수레의 리본'];
export const parts = ['손잡이', '잉크통', '종이받이', '톱니바퀴', '누름판', '실감개', '금박틀'];
export const materials = ['꿀나무', '청동', '자작나무', '황동', '남빛 철', '은빛 철'];
export const patterns = ['잎', '별', '물결', '발자국'];
export interface Offer {
  kind: Pin[0];
  index: number;
  from: bigint;
  to: bigint;
  name: string;
  price: bigint;
  power: bigint;
  gain: bigint;
  big: boolean;
  exceptional: boolean;
}

function step(s: Mill, kind: 'A' | 'T', index: number, level: bigint) {
  const animal = kind === 'A';
  const band = animal ? BigInt(Math.floor(index / 2) + 6 * Math.max(0, index - 15)) + 3n * level
    : index ? BigInt(2 * index - 1) + 3n * level : level - 4n;
  const hire = animal && !level;
  const exceptional = hire && (index > 15 ||
    ['호랑이', '나무늘보', '유니콘', '아기용'].includes(FRIENDS[s.order[index]]));
  const price = band < 0n ? 1n << (band + 4n) : (4n * (band + 4n) ** 2n) << band;
  const gain = band < 0n ? 1n : [2n, 3n, 5n][Number(band % 3n)] << (2n * (band / 3n));
  const big = level % 4n === 3n;
  return { price: exceptional ? price * 2n : price,
    gain: gain * (exceptional ? 6n : hire || big ? 2n : 1n), exceptional, big };
}

export function componentPrice(grade: bigint) {
  return (400n * (3n * grade + 9n) ** 2n) << (3n * grade);
}

export function eligible(s: Mill) {
  const pages = availablePages(Number(max(s.work - s.origin, s.origin ? 1n : 0n)));
  return offered(pages, s.owned);
}

const toolEnabled = (s: Mill, i: number) => [true, !!s.owned.m00, !!s.owned.m02, !!s.owned.m07][i];

/** Reconstruct permanent effects instead of trusting a cached rate. Verify expenditure before any shifts. */
export function hydrate(s: Mill) {
  const bits = BigInt(s.spent.toString(2).length);
  if (s.grade * 3n > bits || s.levels.some(l => l > bits) || s.tools.some(l => l > bits + 4n)) return false;
  let accounted = 0n;
  s.force = 36n;
  for (const kind of ['A', 'T'] as const) {
    const levels = kind === 'A' ? s.levels : s.tools;
    for (let i = 0; i < levels.length; i++) {
      if (levels[i] && (kind === 'A' ? i >= 2 && !levels[i - 2] : !toolEnabled(s, i))) return false;
      for (let n = 0n; n < levels[i]; n++) {
        const op = step(s, kind, i, n);
        s.force += op.gain;
        accounted += op.price;
        if (accounted > s.spent) return false;
      }
    }
  }
  for (let n = 0n; n < s.grade; n++) accounted += 7n * componentPrice(n);
  accounted += BigInt(s.part) * componentPrice(s.grade);
  let stock = 0n;
  for (const [i, id] of items.entries()) {
    const count = s.owned[id] ?? 0;
    s.force += BigInt(count) * strength[i];
    stock += BigInt(product(id).costs.slice(0, count).reduce((a, b) => a + b, 0));
  }
  s.weight = s.exp.reduce((sum, n) => sum + n, 0n);
  s.power = installed(s);
  return accounted <= s.spent && s.spent <= accounted + stock;
}

export function offer(s: Mill, kind: Pin[0], index = 0, target?: bigint): Offer | null {
  let name = '', price = 0n, gain = 0n, from = 0n, big = false, exceptional = false;
  let power = s.power;
  if (kind === 'M' || kind === 'B') {
    if (index !== 0) return null;
    const factor = 100n + BigInt(7 * s.part);
    from = s.grade * 7n + BigInt(s.part);
    if (kind === 'M') {
      if (target != null && target !== from + 1n) return null;
      target = from + 1n;
      price = componentPrice(s.grade);
      big = s.part === 6;
      name = '제본기 ' + parts[s.part];
      power = s.power * (big ? 200n : factor + 7n) / factor;
    } else {
      target ??= s.grade + 1n;
      if (target <= s.grade || target > s.grade + BigInt((s.gross + s.open * UNIT).toString(2).length + 1)) return null;
      price = BigInt(7 - s.part) * componentPrice(s.grade);
      for (let n = s.grade + 1n; n < target; n++) price += 7n * componentPrice(n);
      name = '제본기 ' + target + '단';
      power = (s.power * 100n << (target - s.grade)) / factor;
      big = true;
    }
  } else {
    if (kind === 'P') {
      const id = items[index];
      if (!id || !eligible(s).includes(id)) return null;
      from = BigInt(s.owned[id] ?? 0);
      target ??= from + 1n;
      const p = quote(id, s.owned, target > from + 1n);
      if (!p || BigInt(p.to) !== target) return null;
      price = BigInt(p.price);
      gain = (target - from) * strength[index];
      name = from ? finishes[index - 6] : product(id).name;
    } else {
      if (kind === 'A') {
        if (!s.revealed[s.order[index]] || (index >= 2 && !s.levels[index - 2])) return null;
        name = FRIENDS[s.order[index]];
        from = s.levels[index];
      } else {
        if (!toolEnabled(s, index)) return null;
        name = toolNames[index];
        from = s.tools[index];
      }
      target ??= from + 1n;
      if (target <= from || target > from + 5n) return null;
      for (let l = from; l < target; l++) {
        const op = step(s, kind, index, l);
        price += op.price;
        gain += op.gain;
        big ||= op.big;
        exceptional ||= op.exceptional;
      }
    }
    power = s.power + s.power / s.force * gain;
  }
  return { kind, index, name, price, from, to: target, power, gain, big, exceptional };
}

export const keyOf = (o: Offer) => o.kind + o.index;
export const pinOf = (o: Offer): Pin => [o.kind, o.index, o.to];
export const affordable = (s: Mill, o: Offer) => s.bal >= o.price * UNIT;

export function market(s: Mill) {
  const all = [offer(s, 'M'), ...s.tools.map((_, i) => offer(s, 'T', i)),
    ...eligible(s).map(id => offer(s, 'P', items.indexOf(id))), ...s.order.map((_, i) => offer(s, 'A', i))];
  return all.filter((o): o is Offer => o !== null);
}

export function machine(s: Mill) {
  let grade = s.grade + 1n;
  let cost = BigInt(7 - s.part) * componentPrice(s.grade);
  while (cost * UNIT <= s.bal) cost += 7n * componentPrice(grade++);
  return offer(s, 'B', 0, grade)!;
}

export function goal(s: Mill): Offer {
  const manual = s.pin && offer(s, ...s.pin);
  if (manual) return manual;
  const full = items.every(id => s.owned[id] === product(id).costs.length);
  if (full || s.bal >= componentPrice(s.grade) * BigInt(7 - s.part) * UNIT) return machine(s);
  if (s.tools[0] < 4n && !Object.keys(s.owned).length) return offer(s, 'T')!;
  const budget = s.bal + 2n * (10n * remaining(s) * s.power + s.ink);
  const list = market(s);
  return list.filter(o => o.price * UNIT <= budget).sort((a, b) => Number(b.power - a.power))[0]
    ?? list.reduce((a, b) => a.price < b.price ? a : b);
}

function score(s: Mill, a: Offer, b: Offer) {
  return a.price * (b.power - s.power) * (a.kind === 'M' ? 2n : 3n);
}

export function ranked(s: Mill, skip: ReadonlySet<string> = new Set()) {
  return market(s).filter(o => !skip.has(keyOf(o)))
    .sort((a, b) => Number(score(s, a, b) - score(s, b, a)));
}

/** Always requote after settlement and after each row in a bundle. */
export function purchase(s: Mill, expected: Offer) {
  const o = offer(s, ...pinOf(expected));
  if (!o || o.from !== expected.from || o.price !== expected.price || !affordable(s, o)) return false;
  s.bal -= o.price * UNIT;
  s.spent += o.price;
  switch (o.kind) {
    case 'P': s.owned[items[o.index]] = Number(o.to); break;
    case 'A': s.levels[o.index] = o.to; break;
    case 'T': s.tools[o.index] = o.to; break;
    case 'M': s.grade = o.to / 7n; s.part = Number(o.to % 7n); break;
    case 'B': s.grade = o.to; s.part = 0; break;
  }
  s.force += o.gain;
  strengthen(s, o.power);
  if (s.pin && !offer(s, ...s.pin)) s.pin = null;
  return true;
}

/** A reviewable page of recommendations. Each removal rebuilds the sequence and its exact total. */
export function bundle(s: Mill, skip: ReadonlySet<string>) {
  const after = copy(s);
  const rows: Offer[] = [];
  while (rows.length < 40) {
    const list = ranked(after, skip);
    const best = list[0], buy = list.find(o => affordable(after, o));
    if (!buy || 2n * score(after, buy, best) > 5n * score(after, best, buy)) break;
    if (!purchase(after, buy)) break;
    rows.push(buy);
  }
  return { rows, after, price: after.spent - s.spent };
}
