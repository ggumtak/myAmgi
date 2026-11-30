import { BUNDLES, CHESTS, EPIC, PITY_EVERY } from './raidItems';
import { chestsWaiting, growthBonus, normalKillGold, type RaidState } from './raidRules';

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
  kind: 'bundle';
  gold: number;
  dust: number;
  shards: number;
  cores: number;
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
  const b = BUNDLES[rarity];
  const dustScale = 1 + s.stage / 200;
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
  };
}

export interface OpenResult {
  state: RaidState;
  item: ChestItem | null;
}

/** Opens one chest of `type` if one is waiting. */
export function openChest(s: RaidState, type: number): OpenResult {
  if (chestsWaiting(s, type) <= 0) return { state: s, item: null };
  const item = nextChestItem(s, type);
  const chestsOpened = s.chestsOpened.slice();
  chestsOpened[type] = (chestsOpened[type] ?? 0) + 1;
  return {
    state: {
      ...s,
      chestsOpened,
      goldEarned: s.goldEarned + item.gold,
      dustEarned: s.dustEarned + item.dust,
      shardsEarned: s.shardsEarned + item.shards,
      coresEarned: s.coresEarned + item.cores,
    },
    item,
  };
}

/** "모두 열기": every waiting chest, type by type. */
export function openAllChests(s: RaidState): { state: RaidState; items: ChestItem[] } {
  const items: ChestItem[] = [];
  for (const c of CHESTS) {
    while (chestsWaiting(s, c.id) > 0) {
      const r = openChest(s, c.id);
      if (!r.item) break;
      s = r.state;
      items.push(r.item);
    }
  }
  return { state: s, items };
}
