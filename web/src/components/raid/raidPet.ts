import { CHEST, PET, PETS } from './raidItems';
import { chestRoll } from './raidChest';
import {
  activePetOf,
  food,
  normalKillGold,
  petLevel,
  petOwned,
  tripBack,
  tripOf,
  tripsBackCount,
  type PetTrip,
  type RaidState,
} from './raidRules';

/**
 * What the owner does with pets on `#/raid` › 펫 (spec §11): choose the one at the hero's side,
 * feed, send the others exploring and greet them back. A pet never loses anything: a trip only
 * pays, and a pet can always come home to the hero's side once it is back.
 */

export const canActivate = (s: RaidState, id: number) => petOwned(s, id) && activePetOf(s) !== id && !tripOf(s, id);

export function activatePet(s: RaidState, id: number, now: number): RaidState {
  if (!canActivate(s, id)) return s;
  return { ...s, activePet: id, activePetAt: Math.max(now, s.activePetAt + 1) };
}

/** Feeds up to `n` food to pet `id`. */
export function feedPet(s: RaidState, id: number, n = 1): RaidState {
  const k = Math.min(n, food(s));
  if (k <= 0 || !petOwned(s, id)) return s;
  const petXp = s.petXp.slice();
  petXp[id] += k * PET.xpPerFood;
  return { ...s, petXp, foodSpent: s.foodSpent + k };
}

export const canSendTrip = (s: RaidState, id: number) => petOwned(s, id) && activePetOf(s) !== id && !tripOf(s, id);

export function sendTrip(s: RaidState, id: number): RaidState {
  if (!canSendTrip(s, id)) return s;
  const trip: PetTrip = { species: id, startHits: s.hits, need: PET.tripHits, n: (s.tripsDone[id] ?? 0) + 1 };
  return { ...s, petTrips: [...s.petTrips, trip].sort((a, b) => a.species - b.species) };
}

export interface TripLoot {
  species: number;
  gold: number;
  dust: number;
  food: number;
  xp: number;
  /** A chest found on the way (−1 none). */
  chest: number;
}

/** What trip `n` of pet `id` brings back: deterministic, so two devices agree. */
export function tripLoot(s: RaidState, id: number, n: number): TripLoot {
  const lv = petLevel(s, id).level;
  const roll = chestRoll(20 + id, n, 5);
  return {
    species: id,
    gold: (2 + Math.floor(lv / 10)) * normalKillGold(s.stage),
    dust: Math.round((4 + lv / 2) * (1 + s.stage / 200)),
    food: 1 + Math.floor(chestRoll(20 + id, n, 6) * 2),
    xp: PET.tripXp,
    chest: roll < 0.03 ? CHEST.silver : roll < 0.15 ? CHEST.wood : -1,
  };
}

/** Greets a pet back from its trip and takes what it brought. */
export function claimTrip(s: RaidState, id: number): { state: RaidState; loot: TripLoot | null } {
  const trip = tripOf(s, id);
  if (!trip || !tripBack(s, trip)) return { state: s, loot: null };
  const loot = tripLoot(s, id, trip.n);
  const tripsDone = s.tripsDone.slice();
  tripsDone[id] = Math.max(tripsDone[id] ?? 0, trip.n);
  const petXp = s.petXp.slice();
  petXp[id] += loot.xp;
  return {
    state: {
      ...s,
      petTrips: s.petTrips.filter((t) => t.species !== id),
      tripsDone,
      petXp,
      goldEarned: s.goldEarned + loot.gold,
      dustEarned: s.dustEarned + loot.dust,
      foodEarned: s.foodEarned + loot.food,
      chestsEarned: loot.chest >= 0 ? s.chestsEarned.map((c, t) => (t === loot.chest ? c + 1 : c)) : s.chestsEarned,
    },
    loot,
  };
}

/** Something to do on 펫: a pet back from a trip, food for the companion, or a pet idling. */
export const petsReady = (s: RaidState) =>
  tripsBackCount(s) > 0 ||
  (activePetOf(s) >= 0 && food(s) > 0) ||
  PETS.some((p) => canSendTrip(s, p.id));
