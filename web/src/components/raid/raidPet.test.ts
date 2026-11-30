import { describe, expect, it } from 'vitest';
import { CHEST, PET, PETS } from './raidItems';
import {
  activePetOf,
  combatPower,
  eggCracks,
  eggNeed,
  eggProgress,
  food,
  growthBonus,
  heroAttack,
  initialRaidState,
  newGauges,
  petLevel,
  petLevelInfo,
  petPassive,
  petStrikeFactor,
  resolveAnswer,
  tripBack,
  type AnswerInput,
  type RaidGauges,
  type RaidState,
} from './raidRules';
import { openChest } from './raidChest';
import { activatePet, canActivate, claimTrip, feedPet, sendTrip, tripLoot } from './raidPet';
import { RaidSession } from './raidSession';
import { mergeRaidStates, normalizeRaidState } from './raidState';

const good: AnswerInput = { rating: 'good', mature: false, ms: 5000 };
const xpForPetLevel = (level: number) => {
  let xp = 0;
  for (let l = 1; l < level; l++) xp += PET.xpBase + PET.xpStep * l;
  return xp;
};
const answer = (s: RaidState, n: number, g: RaidGauges = newGauges()) => {
  const outs = [];
  for (let i = 0; i < n; i++) {
    const r = resolveAnswer(s, g, good);
    s = r.state;
    g = r.gauges;
    outs.push(r.outcome);
  }
  return { s, g, outs };
};
/** A hero with pets already hatched. */
const withPets = (ids: number[], xp = 0): RaidState => ({
  ...initialRaidState(),
  petHatched: PETS.map((p) => (ids.includes(p.id) ? 1 : 0)),
  petXp: PETS.map((p) => (ids.includes(p.id) ? xp : 0)),
  activePet: ids[0] ?? -1,
});

describe('eggs', () => {
  it('come in the first 나무 상자, crack with damaging answers and hatch the first pet at the hero side', () => {
    const r = openChest({ ...initialRaidState(), chestsEarned: [1, 0, 0, 0], hits: 7 }, CHEST.wood);
    expect(r.item!.kind).toBe('egg');
    expect(r.state.eggs).toBe(1);
    expect(r.state.eggStart).toBe(7);
    const { s, outs } = answer(r.state, eggNeed(0));
    expect(outs.slice(0, -1).every((o) => o.hatched === null)).toBe(true);
    expect(outs[outs.length - 1].hatched).toEqual({ species: PET.hatchOrder[0], duplicate: false });
    expect(s.petHatched[PET.hatchOrder[0]]).toBe(1);
    expect(activePetOf(s)).toBe(PET.hatchOrder[0]);
    expect(s.eggsHatched).toBe(1);
    expect(eggProgress(s)).toBe(0);
  });

  it('shows a crack more on the egg each quarter of the way', () => {
    const egg: RaidState = { ...initialRaidState(), eggs: 1, eggStart: 100 };
    const at = (hits: number) => eggCracks({ ...egg, hits });
    expect([0, 7, 8, 15, 22, 29].map((h) => at(100 + h))).toEqual([0, 0, 1, 2, 2, 3]);
  });

  it('brings each of the 8+ species once, then duplicates turn into XP', () => {
    expect(PETS.length).toBeGreaterThanOrEqual(8);
    expect(new Set(PET.hatchOrder)).toEqual(new Set(PETS.map((p) => p.id)));
    const all = withPets(PETS.map((p) => p.id));
    const s: RaidState = { ...all, eggs: 9, eggsHatched: 8, eggStart: 0, hits: eggNeed(8) - 1 };
    const r = resolveAnswer(s, newGauges(), good);
    expect(r.outcome.hatched?.duplicate).toBe(true);
    const sp = r.outcome.hatched!.species;
    expect(r.state.petXp[sp]).toBeGreaterThanOrEqual(PET.duplicateXp);
  });
});

describe('the pet at the hero side', () => {
  it('strikes on every 3rd damaging answer with its own hit, and gains XP per answer', () => {
    const s = withPets([0]);
    const { s: after, outs } = answer(s, 6);
    expect(outs.map((o) => o.pet > 0)).toEqual([false, false, true, false, false, true]);
    expect(outs[2].pet).toBe(Math.round(heroAttack(s) * petStrikeFactor(1)));
    expect(outs[2].damage).toBe(outs[2].hit + outs[2].slash + outs[2].pet);
    expect(after.petXp[0]).toBe(6 * PET.xpPerHit);
    // Again never strikes and never costs anything.
    const again = resolveAnswer(after, newGauges(), { ...good, rating: 'again' });
    expect(again.state).toBe(after);
  });

  it('evolves at levels 10 and 25 and grows stronger, with a passive by species', () => {
    expect([1, 9, 10, 24, 25].map((l) => petLevelInfo(xpForPetLevel(l)).stage)).toEqual([0, 0, 1, 1, 2]);
    expect(petStrikeFactor(25)).toBeGreaterThan(petStrikeFactor(24) * 1.15);
    const s = withPets([2], xpForPetLevel(10) - 1);
    const r = resolveAnswer(s, newGauges(), good);
    expect(r.outcome.evolved).toEqual({ species: 2, stage: 1 });
    expect(growthBonus(withPets([2]), 'bossDamage')).toBeCloseTo(petPassive(PETS[2], 1));
    expect(combatPower(withPets([0], xpForPetLevel(30)))).toBeGreaterThan(combatPower(withPets([0])));
    expect(combatPower(withPets([0]))).toBeGreaterThan(combatPower(initialRaidState()));
  });

  it('eats food for XP and changes places freely, never while exploring', () => {
    let s: RaidState = { ...withPets([0, 1]), foodEarned: 3 };
    s = feedPet(s, 1, 5);
    expect(food(s)).toBe(0);
    expect(s.petXp[1]).toBe(3 * PET.xpPerFood);
    s = activatePet(s, 1, 50);
    expect(activePetOf(s)).toBe(1);
    s = sendTrip(s, 0);
    expect(canActivate(s, 0)).toBe(false);
  });
});

describe('exploring', () => {
  it('measures a trip in damaging answers and pays its loot once', () => {
    let s = sendTrip(withPets([0, 3]), 3);
    expect(s.petTrips).toEqual([{ species: 3, startHits: 0, need: PET.tripHits, n: 1 }]);
    expect(claimTrip(s, 3).loot).toBeNull();
    const { s: walked, outs } = answer(s, PET.tripHits);
    expect(outs[outs.length - 1].tripsBack).toEqual([3]);
    s = walked;
    expect(tripBack(s, s.petTrips[0])).toBe(true);
    const loot = tripLoot(s, 3, 1);
    const r = claimTrip(s, 3);
    expect(r.loot).toEqual(loot);
    expect(r.state.petTrips).toEqual([]);
    expect(r.state.tripsDone[3]).toBe(1);
    expect(r.state.goldEarned).toBe(s.goldEarned + loot.gold);
    expect(r.state.foodEarned).toBe(s.foodEarned + loot.food);
    expect(claimTrip(r.state, 3).loot).toBeNull();
    expect(tripLoot(s, 3, 1)).toEqual(tripLoot({ ...s, kills: 99 }, 3, 1));
  });
});

describe('pets across devices, undo and old saves', () => {
  it('merges eggs as a pair, pets by max, the later companion, and never repays a claimed trip', () => {
    const base = withPets([0, 3, 5]);
    const a: RaidState = { ...sendTrip(base, 3), eggs: 2, eggsHatched: 1, eggStart: 40, activePetAt: 100 };
    const claimed = claimTrip({ ...sendTrip(base, 3), hits: PET.tripHits }, 3).state;
    const b: RaidState = { ...sendTrip(activatePet(claimed, 5, 200), 0), eggs: 2, eggsHatched: 2, eggStart: 90 };
    const m = mergeRaidStates(a, b);
    expect([m.eggsHatched, m.eggStart]).toEqual([2, 90]);
    expect(m.activePet).toBe(5);
    expect(m.tripsDone[3]).toBe(1);
    expect(m.petTrips.map((t) => t.species)).toEqual([0]);
    expect(mergeRaidStates(b, a)).toEqual(m);
  });

  it('takes back what an answer gave the pets: hatch, XP, strike and trip progress', () => {
    const s: RaidState = { ...sendTrip(withPets([0, 1], 50), 1), eggs: 1, eggsHatched: 0, eggStart: 0, hits: eggNeed(0) - 1 };
    const session = new RaidSession();
    const r = session.answer(s, good, 901);
    expect(r.outcome.hatched).not.toBeNull();
    expect(r.outcome.pet).toBeGreaterThan(0); // hits 30 is a 3rd answer
    const undone = session.undo(r.state, 901, 902)!;
    expect(undone).toEqual(s);
    expect(session.redo(undone, 902, 903)).toEqual(r.state);
  });

  it('reads a save from before pets with nothing taken and nothing given', () => {
    const old = normalizeRaidState({ v: 1, xp: 5000, hits: 700, stage: 50 })!;
    expect([old.eggs, old.eggsHatched, old.activePet, food(old)]).toEqual([0, 0, -1, 0]);
    expect(old.petTrips).toEqual([]);
    expect(petLevel(old, 0).level).toBe(1);
    const odd = normalizeRaidState({ v: 1, petHatched: [1], activePet: 0, petTrips: [{ species: 0, startHits: 1, need: 5, n: 1 }] })!;
    // A pet at the hero's side is not also away.
    expect(odd.petTrips).toEqual([]);
  });
});
