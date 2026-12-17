import { FRIEND_DATA, FRIENDS, type Counts, type Friend } from './friends';
import { BOOK_EGGS, earnedEggs, friendForEgg, MAX_DRAWS, readDraws } from './hatching';

export const PAIRS = [
  ['토끼', '거북이'], ['곰', '판다'], ['고양이', '생쥐'], ['개구리', '수달'],
  ['여우', '너구리'], ['펭귄', '물범'], ['강아지', '고양이'], ['햄스터', '다람쥐'],
  ['병아리', '부엉이'], ['돼지', '카피바라'], ['양', '알파카'], ['생쥐', '고슴도치'],
] as const satisfies readonly [Friend, Friend][];

type Profile = { start: string; hatched: number; wallet: { work: number } };
type Prefs = Record<string, unknown>;

function addEgg(draws: Counts, seed: number, k: number) {
  const f = friendForEgg(seed, k, draws);
  draws[f] = Math.min(MAX_DRAWS, (draws[f] ?? 0) + 1);
}

// 공개한 기록은 그대로 두고, 아직 열지 않은 알도 같은 순서로 계산한다.
// 다시 시작하면 저장된 날짜·횟수와 추첨 기록만으로 똑같이 복원할 수 있다.
let memo: { key: string; count: number; draws: Counts } | undefined;

export function workingDraws(prefs: Prefs, state: Profile) {
  const draws = readDraws(prefs);
  const seed = Number(state.start.replaceAll('-', ''));
  const count = earnedEggs(state.wallet.work);
  if (count === state.hatched) return draws;
  const key = JSON.stringify([seed, state.hatched, draws]);
  const reuse = memo?.key === key && memo.count <= count ? memo : undefined;
  const active = reuse ? { ...reuse.draws } : draws;
  for (let k = (reuse?.count ?? state.hatched) + 1; k <= count; k++) addEgg(active, seed, k);
  memo = { key, count, draws: { ...active } };
  return active;
}

export function production(draws: Counts) {
  const grades = { 흔함: 0n, 드묾: 0n, 특별: 0n, 전설: 0n };
  let repeats = 0n, familiar = 0n;
  for (const f of FRIENDS) {
    if (!draws[f]) continue;
    grades[FRIEND_DATA[f].grade]++;
    if (draws[f] > 1) {
      familiar++;
      repeats += BigInt(draws[f] - 1);
    }
  }
  const has = (f: Friend) => draws[f] ? 1n : 0n;
  const pairs = BigInt(PAIRS.filter(([a, b]) => draws[a] && draws[b]).length);
  const { 흔함: c, 드묾: r, 특별: s, 전설: l } = grades;
  const rare = 10n * r + has('판다') * c + has('코알라') * 2n * pairs
    + has('다람쥐') * (repeats >= 100n ? 20n : repeats / 5n)
    + has('너구리') * (r - 1n) + has('고슴도치') * familiar;
  const extra = 1n + has('레서판다');
  const base = 10n + 4n * c + 20n * s + 40n * l + repeats * (1n + has('카피바라')) + rare * extra;
  const joint = 100n + 5n * pairs * (1n + has('사자'));
  function amount(i: number) {
    const at = (n: number, f: Friend) => i % n === 0 ? has(f) : 0n;
    const bonus = 6n * at(2, '수달') + 12n * at(4, '부엉이') + 15n * at(5, '사슴')
      + 30n * at(10, '알파카') + 60n * at(20, '거북이');
    const power = 1n + 4n * at(10, '호랑이') + 10n * at(20, '나무늘보') + at(5, '물범');
    const magic = (1n + has('유니콘')) * (1n + 5n * at(5, '아기용'));
    return (base + bonus * extra) * joint * power * magic / 100n;
  }
  return { base, joint, pairs, repeats, amount };
}

// (from, to]에서 20과의 최대공약수가 같은 카드끼리만 묶는다. 반올림 없이 카드별로 버림.
export function earnings(draws: Counts, from: number, to: number) {
  if (to <= from) return 0n;
  const { amount } = production(draws);
  const multiples = (n: number) => BigInt(Math.floor(to / n) - Math.floor(from / n));
  const twenty = multiples(20), ten = multiples(10), five = multiples(5);
  const four = multiples(4), two = multiples(2);
  return amount(20) * twenty + amount(10) * (ten - twenty)
    + amount(5) * (five - ten) + amount(4) * (four - twenty)
    + amount(2) * (two - four - ten + twenty)
    + amount(1) * (BigInt(to - from) - two - five + ten);
}

export function studyIncome(prefs: Prefs, state: Profile, end: number) {
  let cursor = state.wallet.work;
  if (cursor >= end) return 0n;
  const seed = Number(state.start.replaceAll('-', ''));
  const draws = workingDraws(prefs, state);
  const last = earnedEggs(end);
  let total = 0n;
  for (let k = earnedEggs(cursor) + 1; k <= last; k++) {
    const at = Math.floor((k - 1) / 5) * 100 + BOOK_EGGS[(k - 1) % 5];
    total += earnings(draws, cursor, at);
    addEgg(draws, seed, k);
    cursor = at;
  }
  return total + earnings(draws, cursor, end);
}
