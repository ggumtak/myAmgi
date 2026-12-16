import { describe, expect, it } from 'vitest';
import { FRIENDS, PAIRS, type Counts } from './friends';
import { incomeForCards, twentyIncome } from './friendIncome';

// Independent card-at-a-time reference. No interval grouping or precomputed payouts.
function one(draws: Counts, i: number, u = 100, v = 100) {
  const has = (name: string) => Number(!!draws[name]);
  const every = (name: string, n: number) => has(name) && i % n === 0 ? 1 : 0;
  const species = (start: number, end: number) => FRIENDS.slice(start, end).filter(f => draws[f]).length;
  const common = species(0, 12), rare = species(12, 22);
  const duplicates = FRIENDS.reduce((sum, f) => sum + Math.max(0, (draws[f] ?? 0) - 1), 0);
  const pairs = PAIRS.reduce((n, [a, b]) => n + has(a) * has(b), 0);
  const r = rare * 10 + has('판다') * common + has('코알라') * pairs * 2
    + has('다람쥐') * Math.min(Math.floor(duplicates / 5), 20) + has('너구리') * (rare - 1)
    + has('고슴도치') * FRIENDS.filter(f => draws[f] > 1).length
    + every('수달', 2) * 6 + every('부엉이', 4) * 12 + every('사슴', 5) * 15
    + every('알파카', 10) * 30 + every('거북이', 20) * 60;
  const b = 10 + 4 * common + 20 * species(22, 28) + 40 * species(28, 30)
    + duplicates * (1 + has('카피바라')) + r * (1 + has('레서판다'));
  const j = 100 + 5 * pairs * (1 + has('사자'));
  const p = 1 + 4 * every('호랑이', 10) + 10 * every('나무늘보', 20) + every('물범', 5);
  const z = (1 + has('유니콘')) * (1 + 5 * every('아기용', 5));
  return BigInt(b) * BigInt(j) * BigInt(p) * BigInt(z) * BigInt(u) * BigInt(v) / 1_000_000n;
}

describe('friend production', () => {
  it('matches the four fixed 20-card examples and the full stack on card 20', () => {
    const draws: Counts = {};
    expect(twentyIncome(draws)).toBe(200);
    for (const [name, total] of [['토끼', 280], ['호랑이', 952], ['아기용', 6512], ['유니콘', 20064]] as const) {
      draws[name] = 1;
      expect(twentyIncome(draws)).toBe(total);
    }
    expect([1, 5, 10, 20].map(i => incomeForCards(draws, i, i))).toEqual([228n, 1368n, 6840n, 6840n]);
    expect(incomeForCards({ ...draws, 물범: 1, 나무늘보: 1 }, 20, 20)).toBe(154n * 192n);
  });

  it('counts each pair once, handles every rare perk, and keeps repeats outside the rare multiplier', () => {
    for (const [a, b] of PAIRS) {
      const both = { [a]: 1, [b]: 1 };
      expect(incomeForCards(both, 1, 20)).toBeGreaterThan(incomeForCards({ [b]: 1 }, 1, 20));
      const lion = { ...both, 사자: 1 };
      expect(incomeForCards(lion, 1, 1)).toBe(one(lion, 1));
    }
    expect(incomeForCards({ 고양이: 1, 생쥐: 1, 강아지: 3, 사자: 1 }, 1, 1)).toBe(52n);
    expect(incomeForCards({ 다람쥐: 200, 고슴도치: 2, 레서판다: 1, 카피바라: 1 }, 1, 1)).toBe(534n);
    expect(incomeForCards({ 토끼: 2, 판다: 1, 코알라: 1, 너구리: 1, 거북이: 1 }, 20, 20)).toBe(127n);
    expect(incomeForCards({ 수달: 1, 부엉이: 1, 사슴: 1, 알파카: 1, 거북이: 1 }, 20, 20)).toBe(183n);
  });

  it('matches individual cards on arbitrary intervals, floors before summing, and ignores insertion order', () => {
    const draws: Counts = {};
    for (let j = 0; j < FRIENDS.length; j++) {
      draws[FRIENDS[(j * 7) % 30]] = 1 + (j % 12);
      const first = 1 + j * 17, last = first + 147 + j;
      const u = 101 + 3 * j, v = 100 + 10 * (j % 5);
      let sum = 0n;
      for (let i = first; i <= last; i++) sum += one(draws, i, u, v);
      const reversed = Object.fromEntries(Object.entries(draws).reverse());
      expect(incomeForCards(draws, first, last, u, v)).toBe(sum);
      expect(incomeForCards({ ...reversed, 미래친구: 999 }, first, last, u, v)).toBe(sum);
      expect(incomeForCards(draws, first, first + 19)).toBe(BigInt(twentyIncome(draws)));
    }
    expect(incomeForCards({}, 101, 100)).toBe(0n);
  });

  it('keeps exact products and totals beyond the safe integer range', () => {
    const all = Object.fromEntries(FRIENDS.map((f, i) => [f, 999_999 - i]));
    let cycle = 0n;
    for (let i = 1; i <= 20; i++) cycle += one(all, i, 259, 139);
    const total = incomeForCards(all, 1, 200_000_000, 259, 139);
    expect(total).toBeGreaterThan(BigInt(Number.MAX_SAFE_INTEGER));
    expect(total).toBe(cycle * 10_000_000n);
  });
});
