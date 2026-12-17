import { describe, expect, it } from 'vitest';
import { earnings, production, studyIncome, workingDraws } from './friendIncome';
import { FRIENDS } from './friends';
import { earnedEggs, hatchEggs } from './hatching';

const state = { start: '2026-12-16', hatched: 0, wallet: { work: 0 } };
const all = Object.fromEntries(FRIENDS.map(friend => [friend, 3]));

describe('income', () => {
  it('credits an egg starting with the following review, including when it stays closed', () => {
    expect(studyIncome({}, state, 10)).toBe(100n);
    expect(studyIncome({}, state, 11)).toBe(114n);
    expect(studyIncome({}, state, 25)).toBe(310n);
    expect(studyIncome({}, state, 26)).toBe(334n);
  });

  it('computes the six repeating groups, with per-review truncation', () => {
    const p = production(all);
    expect(p).toMatchObject({ base: 752n, joint: 220n, pairs: 12n, repeats: 60n });
    for (const [index, expected] of [[1, 752 * 2], [2, 764 * 2], [4, 788 * 2],
      [5, 782 * 2 * 12], [10, 854 * 6 * 12], [20, 998 * 16 * 12]]) {
      expect(p.amount(index)).toBe(BigInt(expected) * 220n / 100n);
    }
    for (const draws of [all, { 토끼: 1, 거북이: 1 }, { 수달: 1, 개구리: 3, 고양이: 2 }]) {
      const { amount } = production(draws);
      for (let start = 0; start < 21; start++) {
        let total = 0n;
        for (let i = start + 1; i <= start + 45; i++) {
          total += amount(i);
          expect(earnings(draws, start, i)).toEqual(total);
        }
      }
    }
  });

  it('does exact arithmetic even when the interval sum exceeds Number precision', () => {
    const many = Object.fromEntries(FRIENDS.map(friend => [friend, 999999]));
    const { amount } = production(many);
    const block = Array.from({ length: 20 }, (_, i) => amount(i + 1)).reduce((a, b) => a + b);
    expect(earnings(many, 0, 1_000_000_000)).toBe(block * 50_000_000n);
    expect(block * 50_000_000n).toBeGreaterThan(BigInt(Number.MAX_SAFE_INTEGER));
  });

  it('agrees with a literal per-card simulation and real openings across a changing cast', () => {
    let prefs = {};
    let total = 0n;
    for (let i = 1; i <= 2431; i++) {
      const n = earnedEggs(i - 1);
      total += production(workingDraws(prefs, { ...state, hatched: n, wallet: { work: i - 1 } })).amount(i);
      if (earnedEggs(i) > n) prefs = hatchEggs(prefs, state.start, state.start, n + 1, n + 1).patch;
    }
    expect(studyIncome({}, state, 2431)).toBe(total);
    expect(workingDraws({}, { ...state, wallet: { work: 2431 } })).toEqual(
      workingDraws(prefs, { ...state, hatched: earnedEggs(2431), wallet: { work: 2431 } }));
  });
});
