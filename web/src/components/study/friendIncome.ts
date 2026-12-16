import { BASE, FRIENDS, FRIEND_DATA, PAIRS, type Counts } from './friends';

/** Inclusive, one-based lifetime card numbers, with a fixed team throughout the interval. */
export function incomeForCards(draws: Counts, first: number, last: number, upgrade = 100, room = 100): bigint {
  if (first > last) return 0n;
  let common = 0, rare = 0, repeated = 0, duplicates = 0;
  let base = 10;
  for (const f of FRIENDS) {
    const n = draws[f];
    if (!n) continue;
    duplicates += n - 1;
    if (n > 1) repeated++;
    const grade = FRIEND_DATA[f].grade;
    if (grade === '흔함') common++;
    if (grade === '드묾') rare++;
    else base += BASE[grade];
  }

  const pairs = PAIRS.filter(([a, b]) => draws[a] && draws[b]).length;
  const cooperation = 100 + pairs * (draws.사자 ? 10 : 5);
  const rareScale = draws.레서판다 ? 2 : 1;
  const rareBase = BASE.드묾 * rare
    + (draws.판다 ? common : 0)
    + (draws.코알라 ? 2 * pairs : 0)
    + (draws.다람쥐 ? Math.min(20, Math.floor(duplicates / 5)) : 0)
    + (draws.너구리 ? rare - 1 : 0)
    + (draws.고슴도치 ? repeated : 0);
  base += duplicates * (draws.카피바라 ? 2 : 1) + rareBase * rareScale;

  const scale = BigInt(cooperation) * BigInt(upgrade) * BigInt(room) * (draws.유니콘 ? 2n : 1n);
  // All 20 positions reduce to six distinct sets of divisors. Floor once per card, before summing.
  function group(count: number, i: number) {
    if (!count) return 0n;
    const extra = (draws.수달 && i % 2 === 0 ? 6 : 0)
      + (draws.부엉이 && i % 4 === 0 ? 12 : 0)
      + (draws.사슴 && i % 5 === 0 ? 15 : 0)
      + (draws.알파카 && i % 10 === 0 ? 30 : 0)
      + (draws.거북이 && i % 20 === 0 ? 60 : 0);
    const payouts = 1 + (draws.호랑이 && i % 10 === 0 ? 4 : 0)
      + (draws.나무늘보 && i % 20 === 0 ? 10 : 0)
      + (draws.물범 && i % 5 === 0 ? 1 : 0);
    const dragon = draws.아기용 && i % 5 === 0 ? 6n : 1n;
    const card = BigInt(base + extra * rareScale) * scale * BigInt(payouts) * dragon / 1_000_000n;
    return BigInt(count) * card;
  }

  const multiples = (n: number) => Math.floor(last / n) - Math.floor((first - 1) / n);
  const n2 = multiples(2), n4 = multiples(4), n5 = multiples(5), n10 = multiples(10), n20 = multiples(20);
  return group(last - first + 1 - n2 - n5 + n10, 1)
    + group(n2 - n4 - n10 + n20, 2)
    + group(n4 - n20, 4)
    + group(n5 - n10, 5)
    + group(n10 - n20, 10)
    + group(n20, 20);
}

// A full cycle is independent of the next card's position. Don't predict any future eggs.
export function twentyIncome(draws: Counts) {
  return Number(incomeForCards(draws, 1, 20));
}
