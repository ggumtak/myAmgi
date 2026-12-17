import type { HostPrefs } from '../host';
import { FRIENDS, type Counts, type Friend, type Look } from '../components/study/friends';
import { canWear, earnedEggs, friendForEgg, MAX_DRAWS, MAX_HATCHED, readAlbum, readDraws } from '../components/study/hatching';
import { availablePages } from './world/delivery';
import { validStock } from './world/inventory';
import { AREA, max, remaining, UNIT, zeros, type Ledger, type Mill, type Options, type Stamp } from './work';
import { hydrate, offer } from './offers';

const fields = ['rev', 'open', 'prior', 'bal', 'gross', 'spent', 'ink', 'anchor', 'work', 'at',
  'origin', 'welcome', 'duty', 'used', 'grade'] as const;

export function requireValid(test: unknown): asserts test {
  if (!test) throw new Error('저장된 기록을 확인할 수 없어요.');
}

function uint(value: unknown): bigint {
  requireValid(typeof value === 'string' && value.length <= 8192 && /^(0|[1-9]\d*)$/.test(value));
  return BigInt(value);
}

function bounded(value: unknown, limit: number) {
  requireValid(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= limit);
  return value;
}

function vector(value: unknown, length: number) {
  requireValid(Array.isArray(value) && value.length === length);
  return value.map(uint);
}

export function token() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function nonce(n: unknown): n is string {
  return typeof n === 'string' && /^[0-9a-f]{32}$/.test(n);
}

export function clock(t: unknown): Stamp {
  requireValid(Array.isArray(t) && t.length === 4 && nonce(t[0]) && nonce(t[1]));
  bounded(Number(uint(t[2])), Number.MAX_SAFE_INTEGER);
  bounded(Number(uint(t[3])), Number.MAX_SAFE_INTEGER);
  return t as Stamp;
}

export function encode(s: Mill): HostPrefs {
  const { force, power, weight, owned, revealed, ...record } = s;
  return JSON.parse(JSON.stringify({ v: 2, ...record }, (_, v) => typeof v === 'bigint' ? v.toString() : v));
}

export function newMill(stamp: Stamp, legacy?: {
  coins: number; earned: number; work: number; at: number; origin: number;
}): Mill {
  const open = BigInt(legacy?.coins ?? 0), prior = BigInt(legacy?.earned ?? 0) * UNIT;
  const work = BigInt(legacy?.work ?? 0);
  return {
    rev: 0n, tx: '', open, prior, bal: open * UNIT, gross: prior, spent: 0n, ink: 0n,
    anchor: work, work, at: BigInt(legacy?.at ?? 0), origin: BigInt(legacy?.origin ?? 0), welcome: 0n,
    fence: null, last: { work, gross: prior, spent: 0n }, stamp, phase: 0, exp: zeros(73), duty: 0n,
    used: 0n, all: zeros(30), over: [], order: [], levels: [], tools: zeros(4), grade: 0n, part: 0,
    tap: [0n, 0, 1, 0], pin: null, options: [true, false, 'auto'], notice: !!legacy,
    owned: {}, revealed: [], force: 36n, power: 3600000n, weight: 0n,
  };
}

const storedKeys = new Set(Object.keys(encode(newMill(['', '', '0', '0']))));

function decode(raw: unknown): Mill {
  requireValid(raw && typeof raw === 'object' && !Array.isArray(raw));
  const o = raw as HostPrefs;
  const s = newMill(clock(o.stamp));
  for (const key of fields) s[key] = uint(o[key]);
  requireValid(o.v === 2 && s.rev && nonce(o.tx) && (o.fence === null || nonce(o.fence)) &&
    typeof o.notice === 'boolean' && Object.keys(o).length === storedKeys.size && Object.keys(o).every(k => storedKeys.has(k)));
  s.tx = o.tx;
  s.fence = o.fence;
  s.notice = o.notice;
  const last = o.last as HostPrefs;
  requireValid(last && Object.keys(last).length === 3);
  s.last = { work: uint(last.work), gross: uint(last.gross), spent: uint(last.spent) };
  s.phase = bounded(o.phase, 899999);
  s.part = bounded(o.part, 6);
  s.exp = vector(o.exp, 73);
  s.tools = vector(o.tools, 4);
  s.all = vector(o.all, 30);
  requireValid(Array.isArray(o.order) && o.order.length <= FRIENDS.length);
  s.order = o.order.map(v => bounded(v, 29));
  s.levels = vector(o.levels, s.order.length);
  requireValid(new Set(s.order).size === s.order.length && s.all.every((v, i) => !!v === s.order.includes(i)));
  requireValid(Array.isArray(o.over) && o.over.length <= 31);
  for (const pair of o.over) {
    requireValid(Array.isArray(pair) && pair.length === 2);
    const i = bounded(pair[0], 30), n = uint(pair[1]);
    requireValid(i > (s.over.at(-1)?.[0] ?? -1) && n > BigInt(i === 30 ? MAX_HATCHED : MAX_DRAWS));
    bounded(Number(n), Number.MAX_SAFE_INTEGER);
    s.over.push([i, n]);
  }
  const t = o.tap;
  requireValid(Array.isArray(t) && t.length === 4 && [1, 3, 5].includes(t[2]) && (t[2] === 1) === (t[3] === 0));
  s.tap = [uint(t[0]), bounded(t[1], 500), t[2], bounded(t[3], 8000)];
  const p = o.pin;
  if (p !== null) {
    requireValid(Array.isArray(p) && p.length === 3 && ['A', 'T', 'P', 'M', 'B'].includes(p[0]));
    s.pin = [p[0], bounded(p[1], 29), uint(p[2])];
  }
  const a = o.options;
  requireValid(Array.isArray(a) && a.length === 3 && typeof a[0] === 'boolean' && typeof a[1] === 'boolean' &&
    ['auto', 'flat', '3d'].includes(a[2]));
  s.options = a as Options;
  return s;
}

export function openedCounts(prefs: HostPrefs, s: Ledger) {
  const album = readAlbum(prefs);
  const draws = readDraws(prefs, album);
  let hatched = bounded(prefs['friends.hatched'], MAX_HATCHED);
  for (const [i, n] of s.over) {
    if (i === 30) {
      requireValid(hatched === MAX_HATCHED);
      hatched = Number(n);
    } else {
      requireValid(draws[FRIENDS[i]] === MAX_DRAWS);
      draws[FRIENDS[i]] = Number(n);
    }
  }
  for (const [f, look] of Object.entries((prefs['friends.outfits'] ?? {}) as HostPrefs)) {
    requireValid(canWear(f as Friend, look as Look, album, draws));
  }
  return { hatched, draws };
}

export function drawRange(start: string, draws: Counts, from: number, to: number, order?: number[]) {
  const seed = Number(start.replaceAll('-', ''));
  for (let n = from + 1; n <= to; n++) {
    const friend = friendForEgg(seed, n, draws);
    if (!draws[friend] && order) order.push(FRIENDS.indexOf(friend));
    draws[friend] = (draws[friend] ?? 0) + 1;
  }
  return FRIENDS.map(f => BigInt(draws[f] ?? 0));
}

// A single derived prefix cache avoids replaying the same unopened eggs on every press.
let cache: { key: string; through: number; counts: Counts } | undefined;

export function validateMill(prefs: HostPrefs, start: string, legacy?: Mill) {
  const s = legacy ?? decode(prefs['room.ledger']);
  const left = remaining(s);
  const issued = s.work - s.anchor + s.welcome;
  const safe = BigInt(Number.MAX_SAFE_INTEGER);
  requireValid(s.work <= safe && s.at <= safe && s.welcome <= safe && s.all.every(v => v <= safe) && s.origin <= s.anchor && s.anchor <= s.work &&
    s.last.work <= s.work && s.last.gross <= s.gross && s.last.spent <= s.spent &&
    s.gross >= s.prior &&
    s.bal + s.spent * UNIT === s.open * UNIT + s.gross - s.prior &&
    s.used + left === issued * AREA && !!s.used === !!s.duty &&
    (s.tap[2] === 1 || s.ink) && (s.tap[0] || (!s.tap[1] && s.tap[2] === 1)) &&
    (issued || (s.gross === s.prior && !s.tap[0])));
  const owned = prefs['room.owned'] ?? {};
  requireValid(validStock(owned, availablePages(Number(max(s.work - s.origin, s.origin ? 1n : 0n)))));
  s.owned = { ...owned };
  const { draws, hatched } = openedCounts(prefs, s);
  // Capture real introductions before projecting the production from the rest of the eggs.
  s.revealed = FRIENDS.map(f => (draws[f] ?? 0) > 0);
  const count = earnedEggs(Number(s.work));
  requireValid(hatched <= count);
  if (!legacy) {
    const seen = FRIENDS.reduce((sum, f) => sum + BigInt(draws[f] ?? 0), 0n);
    requireValid(s.all.reduce((a, b) => a + b, 0n) === seen + BigInt(count - hatched));
  }
  const key = JSON.stringify([start, hatched, draws]);
  const reuse = cache?.key === key && cache.through <= count ? cache : null;
  const counts = reuse ? { ...reuse.counts } : draws;
  const total = drawRange(start, counts, reuse?.through ?? hatched, count);
  cache = { key, through: count, counts };
  if (legacy) {
    s.all = total;
    s.order = total.flatMap((n, i) => n ? [i] : []);
    s.levels = zeros(s.order.length);
  } else requireValid(total.every((v, i) => v === s.all[i]));
  requireValid(hydrate(s) && s.ink <= s.power * left && (!s.pin || offer(s, ...s.pin)));
  return { mill: s, hatched };
}
