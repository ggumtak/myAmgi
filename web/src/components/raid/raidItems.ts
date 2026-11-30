/**
 * 기억 레이드 item tables (spec §11): rarities and treasure chests as plain data. The rules in
 * `raidRules.ts` (earning) and `raidChest.ts` (opening) read these and never name an entry.
 */

import type { GrowthKind } from './raidBosses';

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

// --- Gear (spec §11) -----------------------------------------------------------------------

export const GEAR_SLOTS = ['투구', '갑옷', '장갑', '반지', '목걸이'] as const;

export interface GearFamily {
  id: number;
  name: string;
  /** Wearing 2 and 4 pieces of the family adds these (none for 모험가). */
  sets: ReadonlyArray<{ pieces: number; bonus: ReadonlyArray<{ kind: GrowthKind; value: number }> }>;
}

export const GEAR_FAMILIES: readonly GearFamily[] = [
  { id: 0, name: '모험가', sets: [] },
  {
    id: 1,
    name: '숲 수호자',
    sets: [
      { pieces: 2, bonus: [{ kind: 'xp', value: 0.06 }] },
      { pieces: 4, bonus: [{ kind: 'gold', value: 0.1 }, { kind: 'attack', value: 0.04 }] },
    ],
  },
  {
    id: 2,
    name: '서리',
    sets: [
      { pieces: 2, bonus: [{ kind: 'crit', value: 0.15 }] },
      { pieces: 4, bonus: [{ kind: 'attack', value: 0.06 }, { kind: 'crit', value: 0.2 }] },
    ],
  },
  {
    id: 3,
    name: '화염',
    sets: [
      { pieces: 2, bonus: [{ kind: 'bossDamage', value: 0.1 }] },
      { pieces: 4, bonus: [{ kind: 'attack', value: 0.1 }] },
    ],
  },
  {
    id: 4,
    name: '별빛',
    sets: [
      { pieces: 2, bonus: [{ kind: 'skillDamage', value: 0.15 }] },
      { pieces: 4, bonus: [{ kind: 'damage', value: 0.12 }] },
    ],
  },
  // Pieces of their own, without a set.
  { id: 5, name: '유일', sets: [] },
];
export const UNIQUE_FAMILY = 5;

export interface GearDef {
  id: number;
  name: string;
  slot: number;
  family: number;
  rarity: number;
  main: { kind: GrowthKind; value: number };
  sub: { kind: GrowthKind; value: number };
  /** Art palette for uniques; family pieces take their family's. */
  palette?: readonly [string, string, string];
}

/** A slot's main bonus kind for family pieces. */
const SLOT_MAIN: readonly GrowthKind[] = ['crit', 'attack', 'damage', 'gold', 'bossDamage'];
/** A family's sub bonus kind. */
const FAMILY_SUB: readonly GrowthKind[] = ['xp', 'xp', 'crit', 'bossDamage', 'skillDamage'];

/** Bonus of a level-1 piece by kind and rarity (일반 … 전설). */
const GEAR_VALUE: Partial<Record<GrowthKind, readonly number[]>> = {
  attack: [0.02, 0.035, 0.055, 0.08, 0.12],
  damage: [0.015, 0.025, 0.04, 0.06, 0.09],
  crit: [0.04, 0.07, 0.11, 0.16, 0.24],
  gold: [0.03, 0.05, 0.08, 0.12, 0.18],
  xp: [0.03, 0.05, 0.08, 0.12, 0.18],
  bossDamage: [0.03, 0.05, 0.08, 0.12, 0.18],
  skillDamage: [0.04, 0.07, 0.11, 0.16, 0.24],
  luck: [0.05, 0.08, 0.12, 0.18, 0.27],
  comboStep: [0.0006, 0.001, 0.0016, 0.0024, 0.0036],
};
/** A sub bonus is this share of a main bonus of the same kind and rarity. */
const SUB_SHARE = 0.4;
const value = (kind: GrowthKind, rarity: number, share = 1) => (GEAR_VALUE[kind]?.[rarity] ?? 0) * share;

const FAMILY_PIECES: ReadonlyArray<{ family: number; rarity: number; names: readonly string[] }> = [
  { family: 0, rarity: 0, names: ['가죽 모자', '천 튜닉', '가죽 장갑', '구리 반지', '끈 목걸이'] },
  { family: 1, rarity: 1, names: ['잎새 투구', '나무껍질 갑옷', '덩굴 장갑', '도토리 반지', '새싹 목걸이'] },
  { family: 2, rarity: 2, names: ['서리 투구', '서리 갑옷', '서리 건틀릿', '서리 반지', '눈꽃 목걸이'] },
  { family: 3, rarity: 3, names: ['화염 투구', '화염 갑옷', '화염 건틀릿', '불꽃 반지', '용암 목걸이'] },
  { family: 4, rarity: 4, names: ['별빛 왕관 투구', '별빛 갑옷', '별빛 건틀릿', '별빛 반지', '은하 목걸이'] },
];

const UNIQUES: ReadonlyArray<Omit<GearDef, 'id' | 'family' | 'main' | 'sub'> & { main: GrowthKind; sub: GrowthKind }> = [
  { name: '리듬 장갑', slot: 2, rarity: 1, main: 'comboStep', sub: 'attack', palette: ['var(--pink)', 'var(--purple)', 'var(--yellow)'] },
  { name: '현자의 고깔', slot: 0, rarity: 2, main: 'xp', sub: 'skillDamage', palette: ['var(--blue)', 'var(--yellow)', '#F4FAFF'] },
  { name: '네잎 반지', slot: 3, rarity: 2, main: 'luck', sub: 'gold', palette: ['var(--green)', 'var(--yellow)', '#F4FAFF'] },
  { name: '거인의 건틀릿', slot: 2, rarity: 3, main: 'bossDamage', sub: 'attack', palette: ['#8C949A', 'var(--orange)', 'var(--red)'] },
  { name: '시간의 갑옷', slot: 1, rarity: 4, main: 'damage', sub: 'xp', palette: ['var(--blue)', 'var(--yellow)', 'var(--purple)'] },
  { name: '용의 심장', slot: 4, rarity: 4, main: 'attack', sub: 'crit', palette: ['var(--red)', 'var(--yellow)', 'var(--orange)'] },
];

/** The catalogue: 25 family pieces (one per slot and family), then the uniques. Ids are stable. */
export const GEAR: readonly GearDef[] = [
  ...FAMILY_PIECES.flatMap((f) =>
    f.names.map((name, slot) => ({
      name,
      slot,
      family: f.family,
      rarity: f.rarity,
      main: { kind: SLOT_MAIN[slot], value: value(SLOT_MAIN[slot], f.rarity) },
      sub: { kind: FAMILY_SUB[f.family], value: value(FAMILY_SUB[f.family], f.rarity, SUB_SHARE) },
    }))
  ),
  ...UNIQUES.map((u) => ({
    ...u,
    family: UNIQUE_FAMILY,
    main: { kind: u.main, value: value(u.main, u.rarity) },
    sub: { kind: u.sub, value: value(u.sub, u.rarity, SUB_SHARE) },
  })),
].map((g, id) => ({ ...g, id }));

/** Duplicates raise a piece to this level; each level adds `GEAR_LEVEL_STEP` of its bonus. */
export const GEAR_MAX_LEVEL = 10;
export const GEAR_LEVEL_STEP = 0.15;
/** A duplicate of a piece at its top level turns into rune dust: this × (rarity + 1). */
export const GEAR_MAXED_DUST = 15;

// --- Pets (spec §11) -----------------------------------------------------------------------

export interface PetDef {
  id: number;
  /** One name per evolution stage. */
  names: readonly [string, string, string];
  /** The passive: `base` at level 1, +`perLevel` of it each level, ×`STAGE_POWER` per stage. */
  passive: { kind: GrowthKind; base: number };
}

export const PETS: readonly PetDef[] = [
  { id: 0, names: ['불씨 여우', '불꽃 여우', '구미호'], passive: { kind: 'attack', base: 0.03 } },
  { id: 1, names: ['솜털 토끼', '달토끼', '월광 토끼'], passive: { kind: 'xp', base: 0.04 } },
  { id: 2, names: ['꼬마 용', '비룡', '고룡'], passive: { kind: 'bossDamage', base: 0.05 } },
  { id: 3, names: ['아기 부엉이', '부엉이 현자', '별 부엉이'], passive: { kind: 'skillDamage', base: 0.06 } },
  { id: 4, names: ['이끼 거북', '바위 거북', '대지 거북'], passive: { kind: 'gold', base: 0.05 } },
  { id: 5, names: ['별 고양이', '은하 고양이', '성운 고양이'], passive: { kind: 'crit', base: 0.06 } },
  { id: 6, names: ['번개 다람쥐', '천둥 다람쥐', '뇌신 다람쥐'], passive: { kind: 'charge', base: 1 } },
  { id: 7, names: ['구름 양', '뭉게 양', '하늘 양'], passive: { kind: 'comboStep', base: 0.0008 } },
];

export const PET = {
  /** Levels at which a pet reaches its 2nd and 3rd stage. */
  stageLevels: [10, 25] as readonly number[],
  /** Pet XP for level L → L + 1 is `xpBase + xpStep × L`. */
  xpBase: 20,
  xpStep: 6,
  /** Pet XP per damaging answer for the pet at the hero's side, and per food. */
  xpPerHit: 1,
  xpPerFood: 25,
  /** A duplicate egg hatches as this much XP for the pet it holds. */
  duplicateXp: 300,
  /** The pet strikes on every this-many-th damaging answer. */
  strikeEvery: 3,
  /** Its hit is hero attack × (strikeBase + strikeStep × (level − 1)) × the stage's power. */
  strikeBase: 0.25,
  strikeStep: 0.008,
  stagePower: [1, 1.2, 1.45] as readonly number[],
  /** Passive grows by this share of its base per level past the first. */
  passiveStep: 0.04,
  /** Damaging answers an egg needs: the first hatches in a first session, later ones take longer. */
  firstEggHits: 30,
  eggHits: 120,
  /** First eggs bring each species once, in this order; later eggs are drawn. */
  hatchOrder: [0, 2, 5, 1, 6, 3, 7, 4] as readonly number[],
  /** Exploring: the owner's damaging answers a trip takes, and the XP the pet brings back. */
  tripHits: 150,
  tripXp: 30,
  /** Food per pet-food item by rarity. */
  foodByRarity: [1, 2, 3, 5, 8] as readonly number[],
} as const;
