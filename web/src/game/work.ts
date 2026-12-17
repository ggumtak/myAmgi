import { FRIEND_DATA, FRIENDS, GRADES } from '../components/study/friends';
import { PAIRS } from '../components/study/friendIncome';
import type { Owned } from './world/inventory';

// Keep the original unit as an exact internal accounting unit. All presentation uses the same scale.
export const GRID = 900_000;
export const AREA = BigInt(GRID) * 64_800_000n;
export const UNIT = AREA * 1_100_000n;
export type Stamp = [string, string, string, string];
export type Pin = ['A' | 'T' | 'M' | 'B' | 'P', number, bigint];
export type Options = [boolean, boolean, 'auto' | 'flat' | '3d'];

export interface Ledger {
  rev: bigint;
  tx: string;
  open: bigint;
  prior: bigint;
  bal: bigint;
  gross: bigint;
  spent: bigint;
  ink: bigint;
  anchor: bigint;
  work: bigint;
  at: bigint;
  origin: bigint;
  welcome: bigint;
  fence: string | null;
  last: { work: bigint; gross: bigint; spent: bigint };
  stamp: Stamp;
  phase: number;
  exp: bigint[];
  duty: bigint;
  used: bigint;
  all: bigint[];
  over: [number, bigint][];
  order: number[];
  levels: bigint[];
  tools: bigint[];
  grade: bigint;
  part: number;
  tap: [bigint, number, number, number];
  pin: Pin | null;
  options: Options;
  notice: boolean;
}

export interface Mill extends Ledger {
  // These values are reconstructed from the permanent records.
  owned: Owned;
  revealed: readonly boolean[];
  force: bigint;
  power: bigint;
  weight: bigint;
}

export const min = (a: bigint, b: bigint) => a < b ? a : b;
export const max = (a: bigint, b: bigint) => a > b ? a : b;
export const zeros = (n: number): bigint[] => Array(n).fill(0n);
export function copy(s: Mill): Mill {
  return { ...s, owned: { ...s.owned }, tools: s.tools.slice(), levels: s.levels.slice(),
    exp: s.exp.slice(), tap: [...s.tap], order: s.order.slice(), all: s.all.slice() };
}

export function remaining(s: Ledger) {
  return s.exp.reduce((sum, n, i) => sum + n * BigInt((i + 1) * GRID - s.phase), 0n);
}

function root(n: bigint) {
  if (n < 2n) return n;
  let x = n, y = (n + 1n) / 2n;
  while (y < x) { x = y; y = (y + n / y) / 2n; }
  return x;
}

export function collection(s: Ledger) {
  const repeats = s.all.reduce((a, n) => a + max(n - 1n, 0n), 0n);
  const pairs = PAIRS.filter(pair => pair.every(f => s.all[FRIENDS.indexOf(f)])).length;
  let value = 1000n + root(49n * repeats) + 10n * BigInt(pairs);
  let legends = 0n;
  for (const index of s.order) {
    const grade = FRIEND_DATA[FRIENDS[index]].grade;
    value += BigInt(20 + 10 * GRADES.indexOf(grade));
    if (grade === '전설') legends++;
  }
  return { value, legends, repeats, pairs };
}

export function installed(s: Mill) {
  const { value, legends } = collection(s);
  return (s.force * value * BigInt(100 + 7 * s.part)) << (s.grade + legends);
}

export function strengthen(s: Mill, power = installed(s)) {
  if (power < s.power) throw new Error('작업 기록을 확인해 주세요.');
  s.ink += remaining(s) * (power - s.power);
  s.power = power;
}

/** Adjacent expiry weights have exactly the same integral for every arrival millisecond. */
export function deposit(s: Mill, n: bigint) {
  if (n <= 0n) return;
  s.exp[71] += n * BigInt(GRID - s.phase);
  s.exp[72] += n * BigInt(s.phase);
  s.weight += n * BigInt(GRID);
  s.ink += n * AREA * s.power;
}

export function rate(s: Mill, power = s.power) {
  const fast = s.ink || power > s.power;
  return s.weight * power * (fast ? BigInt(s.tap[2] * 11000) : 10000n);
}

export function forecast(s: Mill, power = s.power) {
  return power * 110n * AREA;
}

function pay(s: Mill, regular: bigint, early: bigint) {
  const draw = min(early, s.ink);
  s.ink -= draw;
  s.bal += regular + draw;
  s.gross += regular + draw;
  if (!s.ink) { s.tap[2] = 1; s.tap[3] = 0; }
  return draw;
}

export function tap(s: Mill, seed: number) {
  if (!s.weight || !s.ink || s.tap[1]) return 0n;
  const advance = max(88000n * s.weight * s.power, s.tap[0] ? 0n : UNIT);
  const paid = pay(s, 0n, advance);
  s.tap[1] = 500;
  if (++s.tap[0] % 5n === 0n && s.ink) {
    const group = Number(BigInt.asUintN(32, s.tap[0] / 5n));
    const special = (Math.imul(group ^ seed, 2654435761) >>> 0) % 7 === 0;
    s.tap[2] = Math.max(s.tap[2], special ? 5 : 3);
    s.tap[3] = 8000;
  }
  return paid;
}

/** At most one pass through the finite grid, including after years away. */
export function advance(s: Mill, elapsed: number) {
  if (!Number.isSafeInteger(elapsed) || elapsed < 0) throw new Error('시간 기록을 확인해 주세요.');
  s.tap[1] = Math.max(0, s.tap[1] - elapsed);
  while (s.weight && elapsed > 0) {
    const ms = Math.min(elapsed, GRID - s.phase, s.tap[3] || Infinity);
    const area = BigInt(ms) * s.weight;
    const base = area * s.power;
    s.used += area;
    s.duty += BigInt(ms);
    pay(s, base * 10n, base * BigInt(11 * s.tap[2] - 10));
    if (s.tap[3] && !(s.tap[3] -= ms)) s.tap[2] = 1;
    s.phase += ms;
    elapsed -= ms;
    if (s.phase === GRID) {
      s.phase = 0;
      s.weight -= s.exp.shift()!;
      s.exp.push(0n);
    }
  }
  s.phase = (s.phase + elapsed % GRID) % GRID;
}

export function elapsedSince(previous: Stamp, now: Stamp) {
  const [device, boot, elapsed, high] = previous;
  const next = BigInt(now[2]), utc = BigInt(now[3]), prior = BigInt(high);
  const same = device === now[0] && boot === now[1];
  // A padded Android boot count can prove a reboot. A process UUID cannot.
  const count = /^0{24}[0-7][0-9a-f]{7}$/;
  const reboot = device === now[0] && count.test(boot) && count.test(now[1]) && now[1] > boot;
  const delta = same ? max(0n, next - BigInt(elapsed)) : max(utc - prior, reboot ? next : 0n);
  const anchor = same ? max(next, BigInt(elapsed)) : next;
  const stamp: Stamp = [now[0], now[1], anchor.toString(), max(utc, prior + delta).toString()];
  return { ms: Number(delta), stamp };
}
