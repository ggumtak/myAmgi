import { describe, expect, it } from 'vitest';
import { CHEST, GEAR, GEAR_FAMILIES, GEAR_MAX_LEVEL, GEAR_SLOTS, RARITIES } from './raidItems';
import {
  bestLoadout,
  canEquip,
  combatPower,
  equip,
  equipBest,
  gearLevel,
  gearValue,
  growthBonus,
  initialRaidState,
  setCounts,
  type RaidState,
} from './raidRules';
import { nextChestItem, openChest } from './raidChest';
import { mergeRaidStates, normalizeRaidState } from './raidState';

const own = (s: RaidState, ids: number[], copies = 1): RaidState => ({
  ...s,
  gear: s.gear.map((n, id) => (ids.includes(id) ? Math.max(n, copies) : n)),
});
const piece = (family: number, slot: number) => GEAR.find((g) => g.family === family && g.slot === slot)!;

describe('the gear catalogue', () => {
  it('has 30+ pieces over five slots and every rarity, and 3–4 families with 2/4-piece sets', () => {
    expect(GEAR.length).toBeGreaterThanOrEqual(30);
    expect(GEAR.map((g) => g.id)).toEqual(GEAR.map((_, i) => i));
    for (let slot = 0; slot < GEAR_SLOTS.length; slot++) expect(GEAR.some((g) => g.slot === slot)).toBe(true);
    for (const r of RARITIES) expect(GEAR.some((g) => g.rarity === r.id)).toBe(true);
    const sets = GEAR_FAMILIES.filter((f) => f.sets.length > 0);
    expect(sets.length).toBeGreaterThanOrEqual(3);
    expect(sets.length).toBeLessThanOrEqual(4);
    for (const f of sets) expect(f.sets.map((x) => x.pieces)).toEqual([2, 4]);
    // Rarer pieces are stronger.
    const atk = GEAR.filter((g) => g.main.kind === 'attack' && g.family !== 5).sort((a, b) => a.rarity - b.rarity);
    for (let i = 1; i < atk.length; i++) expect(atk[i].main.value).toBeGreaterThan(atk[i - 1].main.value);
  });
});

describe('gear from chests', () => {
  /** The first chest index of `type` that holds gear for this hero. */
  const gearChest = (s: RaidState, type: number) => {
    for (let i = 1; i < 200; i++) {
      const t = { ...s, chestsOpened: s.chestsOpened.map((n, k) => (k === type ? i : n)), chestsEarned: s.chestsEarned.map((n, k) => (k === type ? i + 1 : n)) };
      if (nextChestItem(t, type).kind === 'gear') return t;
    }
    throw new Error('no gear chest');
  };

  it('gives a piece in the first chest and wears it at once in an empty slot', () => {
    const s: RaidState = { ...initialRaidState(), chestsEarned: [0, 1, 0, 0] };
    const r = openChest(s, CHEST.silver, 1000);
    expect(r.item!.kind).toBe('gear');
    expect(r.item!.levelFrom).toBe(0);
    const id = r.item!.gearId;
    expect(r.state.gear[id]).toBe(1);
    expect(r.state.equipped[GEAR[id].slot]).toBe(id);
    expect(r.state.equippedAt).toBe(1000);
    expect(combatPower(r.state)).toBeGreaterThanOrEqual(combatPower(s));
  });

  it('levels a piece up with a duplicate, and turns a copy past the top level into dust', () => {
    const base = gearChest(initialRaidState(), CHEST.silver);
    const id = nextChestItem(base, CHEST.silver).gearId;
    const twice = own(base, [id], 1);
    const r = openChest(twice, CHEST.silver);
    expect(r.item!.gearId).toBe(id);
    expect([r.item!.levelFrom, r.item!.levelTo]).toEqual([1, 2]);
    expect(gearLevel(r.state, id)).toBe(2);
    expect(gearValue(GEAR[id].main.value, 2)).toBeGreaterThan(GEAR[id].main.value);
    const top = own(base, [id], GEAR_MAX_LEVEL);
    const m = openChest(top, CHEST.silver);
    expect(m.item!.levelTo).toBe(GEAR_MAX_LEVEL);
    expect(m.item!.dust).toBeGreaterThan(0);
    expect(m.state.dustEarned).toBe(top.dustEarned + m.item!.dust);
  });
});

describe('wearing gear', () => {
  it('adds the main and sub bonus, scaled by level', () => {
    const helm = piece(2, 0); // 서리 투구: crit main, crit sub
    const s = equip(own(initialRaidState(), [helm.id], 3), helm.id, 5);
    expect(s.equipped[0]).toBe(helm.id);
    expect(growthBonus(s, 'crit') - growthBonus(initialRaidState(), 'crit')).toBeCloseTo(
      gearValue(helm.main.value, 3) + gearValue(helm.sub.value, 3)
    );
    expect(canEquip(s, helm.id)).toBe(false);
    expect(equip(initialRaidState(), helm.id, 5)).toEqual(initialRaidState());
  });

  it('adds the 2- and 4-piece set bonuses', () => {
    const frost = [0, 1, 2, 3].map((slot) => piece(2, slot).id);
    let s = own(initialRaidState(), frost);
    const crit = () => growthBonus(s, 'crit');
    const pieces = (ids: number[]) =>
      ids.reduce((a, id) => a + (GEAR[id].main.kind === 'crit' ? GEAR[id].main.value : 0) + (GEAR[id].sub.kind === 'crit' ? GEAR[id].sub.value : 0), 0);
    s = equip(s, frost[0], 1);
    expect(crit()).toBeCloseTo(pieces(frost.slice(0, 1)));
    s = equip(s, frost[1], 2);
    expect(setCounts(s)[2]).toBe(2);
    expect(crit()).toBeCloseTo(pieces(frost.slice(0, 2)) + 0.15);
    s = equip(equip(s, frost[2], 3), frost[3], 4);
    expect(crit()).toBeCloseTo(pieces(frost) + 0.15 + 0.2);
    expect(growthBonus(s, 'attack')).toBeCloseTo(gearValue(piece(2, 1).main.value, 1) + 0.06);
  });

  it('finds the strongest loadout among owned pieces', () => {
    const weak = piece(0, 1);
    const strong = piece(3, 1);
    let s = own(initialRaidState(), [weak.id, strong.id]);
    s = equip(s, weak.id, 1);
    expect(bestLoadout(s)[1]).toBe(strong.id);
    const best = equipBest(s, 9);
    expect(combatPower(best)).toBeGreaterThan(combatPower(s));
    expect(equipBest(best, 10)).toBe(best);
  });
});

describe('gear across devices', () => {
  it('merges owned copies by max and lets the later loadout win', () => {
    const a = equip(own(initialRaidState(), [0, 5], 2), 0, 100);
    const b = equip(own(initialRaidState(), [5], 3), 5, 200);
    const m = mergeRaidStates(a, b);
    expect(m.gear[0]).toBe(2);
    expect(m.gear[5]).toBe(3);
    expect(m.equipped[0]).toBe(5);
    expect(mergeRaidStates(b, a)).toEqual(m);
  });

  it('reads an old save without gear, and drops a worn piece that is not owned', () => {
    const old = normalizeRaidState({ v: 1, xp: 300, stage: 9 })!;
    expect(old.gear.every((n) => n === 0)).toBe(true);
    expect(old.equipped).toEqual(GEAR_SLOTS.map(() => -1));
    const odd = normalizeRaidState({ v: 1, gear: [1], equipped: [0, 0, 7, -1, 'x'] })!;
    expect(odd.equipped).toEqual([0, -1, -1, -1, -1]);
  });
});
