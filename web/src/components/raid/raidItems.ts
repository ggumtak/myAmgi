/**
 * 기억 레이드 item tables (spec §11): rarities and treasure chests as plain data. The rules in
 * `raidRules.ts` (earning) and `raidChest.ts` (opening) read these and never name an entry.
 */

export interface RarityDef {
  id: number;
  name: string;
}

/** 일반 → 전설. raid.css colours each one (`.rarity-0` … `.rarity-4`). */
export const RARITIES: readonly RarityDef[] = [
  { id: 0, name: '일반' },
  { id: 1, name: '고급' },
  { id: 2, name: '희귀' },
  { id: 3, name: '영웅' },
  { id: 4, name: '전설' },
];
export const EPIC = 3;

export interface ChestDef {
  id: number;
  name: string;
  /** Relative weight of each rarity, 일반 first. 행운 raises the weights from 희귀 up. */
  weights: readonly number[];
  /** Counts towards the 영웅+ guarantee (spec: at least one in every `PITY_EVERY`). */
  pity: boolean;
}

export const CHEST = { wood: 0, silver: 1, gold: 2, hero: 3 } as const;

export const CHESTS: readonly ChestDef[] = [
  { id: CHEST.wood, name: '나무 상자', weights: [56, 30, 11, 2.6, 0.4], pity: false },
  { id: CHEST.silver, name: '은 상자', weights: [0, 46, 36, 14, 4], pity: true },
  { id: CHEST.gold, name: '금 상자', weights: [0, 0, 52, 34, 14], pity: true },
  // Every 5 hero levels; derived from the level, so a save from before chests gets exactly these.
  { id: CHEST.hero, name: '용사의 상자', weights: [0, 40, 38, 17, 5], pity: false },
];

/** A 영웅+ item at least once in every this many silver and gold chests. */
export const PITY_EVERY = 20;
/** A 용사의 상자 every this many hero levels. */
export const HERO_CHEST_LEVELS = 5;

/**
 * Where chests come from, besides stage bosses (one 나무 상자 each), raid first clears (은, or 금
 * for a 관문 보스) and hero levels: today's cumulative thresholds by index (30, 60, 100, 150,
 * 200, 300, 400 … → 0, 1, 2 …) and the expedition's deck count.
 */
export const DAILY_CHESTS = {
  /** Thresholds before `silverFrom` that pay a 나무 상자. */
  wood: [1, 3] as readonly number[],
  /** From this threshold on, every one pays an 은 상자. */
  silverFrom: 5,
} as const;
export const EXPEDITION_CHEST_DECKS: readonly number[] = [3, 5];

/**
 * What a resource bundle holds by rarity: gold in normal kills of the hero's stage, rune dust
 * (scaled up with the stage, like the stage bosses' dust) and memory shards. No cores: they
 * gate the weapon's evolution and come from bosses only.
 */
export const BUNDLES: ReadonlyArray<{ goldKills: number; dust: number; shards: number }> = [
  { goldKills: 2, dust: 0, shards: 0 },
  { goldKills: 2, dust: 5, shards: 0 },
  { goldKills: 3, dust: 12, shards: 1 },
  { goldKills: 5, dust: 25, shards: 3 },
  { goldKills: 8, dust: 50, shards: 6 },
];
