import { BUNDLES, CHEST, CHESTS, EPIC, GEAR, GEAR_MAXED_DUST, GEAR_MAX_LEVEL, PET, PITY_EVERY } from './raidItems';
import { chestsWaiting, gearLevel, growthBonus, incubating, normalKillGold, type RaidState } from './raidRules';

/** Share of chests that hold a piece of gear, and then pet things (an egg from 희귀 up, else food). */
export const GEAR_SHARE = 0.5;
export const PET_SHARE = 0.15;

/**
 * Opening treasure chests (spec §11). What chest #n of a type holds is a pure function of the
 * type, n and the hero (행운 and stage), so two devices that open the same chest get the same
 * thing and the record merges by max like every other counter. Chests are only opened on
 * `#/raid` › 상자, never in review.
 */

/** A deterministic number in [0, 1) for chest `index` of `type`; `salt` picks the draw. */
export function chestRoll(type: number, index: number, salt: number): number {
  let a = (Math.imul(type + 1, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca6b) ^ Math.imul(salt + 7, 0xc2b2ae35)) >>> 0;
  // mulberry32, two rounds so neighbouring indices decorrelate.
  let t = 0;
  for (let i = 0; i < 2; i++) {
    a = (a + 0x6d2b79f5) >>> 0;
    t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    t = (t ^ (t >>> 14)) >>> 0;
  }
  return t / 4294967296;
}

/** Rarity weights of a chest type with 행운: everything from 희귀 up weighs ×(1 + luck). */
export function chestWeights(type: number, luck: number): number[] {
  return CHESTS[type].weights.map((w, r) => (r >= 2 ? w * (1 + luck) : w));
}

/** Silver and gold chests opened before this one: the count the 영웅+ guarantee runs on. */
const pityCount = (s: RaidState) => CHESTS.filter((c) => c.pity).reduce((a, c) => a + (s.chestsOpened[c.id] ?? 0), 0);

/** Silver or gold chests left until the next guaranteed 영웅+ (1 = the next one). */
export const chestsToPity = (s: RaidState) => PITY_EVERY - (pityCount(s) % PITY_EVERY);

export interface ChestItem {
  type: number;
  index: number;
  rarity: number;
  /** The 영웅+ guarantee lifted this one. */
  pity: boolean;
  kind: 'bundle' | 'gear' | 'egg' | 'food';
  gold: number;
  dust: number;
  shards: number;
  cores: number;
  /** For gear: the piece, its level before (0 = new) and after. At the top level a copy is dust. */
  gearId: number;
  levelFrom: number;
  levelTo: number;
  /** For food: how much. */
  food: number;
}

/** What the next chest of `type` holds for this hero. */
export function nextChestItem(s: RaidState, type: number): ChestItem {
  const index = s.chestsOpened[type] ?? 0;
  const weights = chestWeights(type, growthBonus(s, 'luck'));
  const total = weights.reduce((a, b) => a + b, 0);
  let roll = chestRoll(type, index, 0) * total;
  let rarity = 0;
  while (rarity < weights.length - 1 && roll >= weights[rarity]) roll -= weights[rarity++];
  const lifted = CHESTS[type].pity && (pityCount(s) + 1) % PITY_EVERY === 0 && rarity < EPIC;
  if (lifted) rarity = EPIC;
  const dustScale = 1 + s.stage / 200;
  const none = { gold: 0, dust: 0, shards: 0, cores: 0, gearId: -1, levelFrom: 0, levelTo: 0, food: 0 };
  const kindRoll = chestRoll(type, index, 1);
  // The very first 나무 상자 holds an egg, so a pet comes in the first days.
  const firstEgg = type === CHEST.wood && index === 0;
  if (!firstEgg && !lifted && index > 0 && kindRoll >= GEAR_SHARE && kindRoll < GEAR_SHARE + PET_SHARE) {
    return rarity >= 2
      ? { type, index, rarity, pity: false, kind: 'egg', ...none }
      : { type, index, rarity, pity: false, kind: 'food', ...none, food: PET.foodByRarity[rarity] };
  }
  if (firstEgg) return { type, index, rarity: Math.max(rarity, 2), pity: false, kind: 'egg', ...none };
  // The first chest of each other type, and every guaranteed one, is a piece of gear.
  if (index === 0 || lifted || kindRoll < GEAR_SHARE) {
    const pool = GEAR.filter((g) => g.rarity === rarity);
    const piece = pool[Math.floor(chestRoll(type, index, 2) * pool.length)];
    const from = gearLevel(s, piece.id);
    const maxed = from >= GEAR_MAX_LEVEL;
    return {
      type,
      index,
      rarity,
      pity: lifted,
      kind: 'gear',
      gold: 0,
      dust: maxed ? Math.round(GEAR_MAXED_DUST * (rarity + 1) * dustScale) : 0,
      shards: 0,
      cores: 0,
      gearId: piece.id,
      levelFrom: from,
      levelTo: maxed ? from : from + 1,
      food: 0,
    };
  }
  const b = BUNDLES[rarity];
  return {
    type,
    index,
    rarity,
    pity: lifted,
    kind: 'bundle',
    gold: b.goldKills * normalKillGold(s.stage),
    dust: Math.round(b.dust * dustScale),
    shards: b.shards,
    cores: 0,
    gearId: -1,
    levelFrom: 0,
    levelTo: 0,
    food: 0,
  };
}

export interface OpenResult {
  state: RaidState;
  item: ChestItem | null;
}

/**
 * Opens one chest of `type` if one is waiting. A new piece for an empty slot is worn at once, so
 * it counts from the moment it is found; `now` orders that choice like any equip.
 */
export function openChest(s: RaidState, type: number, now = 0): OpenResult {
  if (chestsWaiting(s, type) <= 0) return { state: s, item: null };
  const item = nextChestItem(s, type);
  const chestsOpened = s.chestsOpened.slice();
  chestsOpened[type] = (chestsOpened[type] ?? 0) + 1;
  let { gear, equipped, equippedAt } = s;
  if (item.kind === 'gear' && item.levelTo > item.levelFrom) {
    gear = gear.slice();
    gear[item.gearId] = (gear[item.gearId] ?? 0) + 1;
    const slot = GEAR[item.gearId].slot;
    if (equipped[slot] < 0) {
      equipped = equipped.slice();
      equipped[slot] = item.gearId;
      equippedAt = Math.max(now, equippedAt + 1);
    }
  }
  // An egg starts cracking at once unless another one is already cracking.
  const egg = item.kind === 'egg' ? 1 : 0;
  return {
    state: {
      ...s,
      chestsOpened,
      gear,
      equipped,
      equippedAt,
      eggs: s.eggs + egg,
      eggStart: egg && !incubating(s) ? s.hits : s.eggStart,
      foodEarned: s.foodEarned + item.food,
      goldEarned: s.goldEarned + item.gold,
      dustEarned: s.dustEarned + item.dust,
      shardsEarned: s.shardsEarned + item.shards,
      coresEarned: s.coresEarned + item.cores,
    },
    item,
  };
}

/** "모두 열기": every waiting chest, type by type. */
export function openAllChests(s: RaidState, now = 0): { state: RaidState; items: ChestItem[] } {
  const items: ChestItem[] = [];
  for (const c of CHESTS) {
    while (chestsWaiting(s, c.id) > 0) {
      const r = openChest(s, c.id, now);
      if (!r.item) break;
      s = r.state;
      items.push(r.item);
    }
  }
  return { state: s, items };
}
