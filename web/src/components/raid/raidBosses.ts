/**
 * 기억 레이드 content tables (spec §8, §9): raid bosses, relics and runes as plain data. Adding
 * a boss is adding a design (or a tier) and its HP; adding a relic or rune is one entry. The
 * rules in `raidRules.ts` read these tables and never name an entry. A boss design reuses a
 * monster shape from `raidArt.tsx` (`shape`, a species id) with its own colours; each tier
 * repaints it and adds horns, a crown or an aura, so a reused design reads as a new enemy.
 */

/** What a relic or rune changes, per level. The rules map each kind to one place. */
export type GrowthKind =
  | 'attack' // attack +x per level (fraction)
  | 'crit' // 장기기억 일격 multiplier +x per level
  | 'gold' // kill gold +x per level (fraction)
  | 'xp' // XP +x per level (fraction)
  | 'bossDamage' // raid boss damage +x per level (fraction)
  | 'charge' // 번개 강타 charge −1 answer per x levels
  | 'comboStep' // combo factor +x per combo per level
  | 'damage' // all damage +x per level (fraction)
  | 'skillDamage' // 연속 베기 and 번개 강타 hits +x per level (fraction)
  | 'luck'; // chest weights from 희귀 up ×(1 + x)

export interface RaidReward {
  dust: number;
  shards: number;
  cores: number;
  /** Gold as this many normal kills of the stage the hero is on when it is paid. */
  goldKills: number;
}

export interface RaidBossDef {
  id: number;
  name: string;
  /** Monster shape and colours, plus the tier's mark (0 none, 1 horns, 2 crown, 3 aura). */
  art: { shape: number; colors: readonly [string, string, string]; mark: number };
  hp: number;
  /** Damaging answers a challenge lasts. */
  answers: number;
  region: string;
  firstClear: RaidReward;
  repeatClear: RaidReward;
  /** 관문 보스: a bigger step, a bigger frame and a bigger first-clear haul (§10). */
  wall: boolean;
  /**
   * The relic its first clear unlocks; a relic that is already unlocked gets its level cap
   * raised by `RELIC_CAP_STEP` instead.
   */
  relicId?: number;
}

export interface RelicDef {
  id: number;
  name: string;
  kind: GrowthKind;
  perLevel: number;
}

export interface RuneDef {
  id: number;
  name: string;
  kind: GrowthKind;
  perLevel: number;
}

interface BossDesign {
  name: string;
  shape: number;
  colors: readonly [string, string, string];
  region: string;
}

const DESIGNS: readonly BossDesign[] = [
  { name: '왕 슬라임', shape: 10, colors: ['var(--blue)', 'var(--yellow)', 'var(--pink)'], region: '잊힌 숲' },
  { name: '버섯 군주', shape: 1, colors: ['var(--purple)', '#F3DDB6', 'var(--yellow)'], region: '잊힌 숲' },
  { name: '가시 선인장왕', shape: 5, colors: ['#2F8F5B', 'var(--red)', '#F3DDB6'], region: '잊힌 숲' },
  { name: '메아리 박쥐', shape: 3, colors: ['var(--red)', '#F4FAFF', 'var(--yellow)'], region: '메아리 동굴' },
  { name: '거대 두더지', shape: 7, colors: ['#7A4B2A', 'var(--yellow)', '#F3DDB6'], region: '메아리 동굴' },
  { name: '망각 골렘', shape: 11, colors: ['#7D878D', 'var(--red)', 'var(--purple)'], region: '메아리 동굴' },
  { name: '눈보라 거인', shape: 8, colors: ['#DDF4FF', 'var(--blue)', '#7A4B2A'], region: '서리 고개' },
  { name: '서리 늑대왕', shape: 12, colors: ['var(--blue)', 'var(--purple)', '#F4FAFF'], region: '서리 고개' },
  { name: '심해 해파리', shape: 6, colors: ['var(--purple)', 'var(--blue)', '#F4FAFF'], region: '서리 고개' },
  { name: '용암 거북', shape: 13, colors: ['var(--red)', 'var(--orange)', 'var(--yellow)'], region: '불씨 화산' },
  { name: '그믐밤 마녀', shape: 14, colors: ['#3C3C3C', 'var(--purple)', 'var(--yellow)'], region: '별의 회랑' },
  { name: '별 삼킨 도깨비불', shape: 9, colors: ['var(--yellow)', 'var(--purple)', 'var(--blue)'], region: '별의 회랑' },
];

/** 관문 보스 have their own shapes (ids 100+ in raidArt.tsx), in turn. */
const WALL_DESIGNS: readonly BossDesign[] = [
  { name: '고대 용', shape: 100, colors: ['var(--green)', 'var(--yellow)', 'var(--red)'], region: '잊힌 숲' },
  { name: '성채 골렘', shape: 101, colors: ['#8C949A', 'var(--orange)', 'var(--blue)'], region: '메아리 동굴' },
  { name: '심해 크라켄', shape: 102, colors: ['var(--purple)', 'var(--pink)', '#F4FAFF'], region: '서리 고개' },
  { name: '망각의 흑기사', shape: 103, colors: ['#3C4650', 'var(--red)', 'var(--yellow)'], region: '불씨 화산' },
  { name: '별의 눈', shape: 104, colors: ['var(--blue)', 'var(--yellow)', '#F4FAFF'], region: '별의 회랑' },
];

/** Name prefix and look of each pass through the designs. */
const TIERS = [
  { prefix: '', mark: 0, recolor: null },
  { prefix: '분노한 ', mark: 1, recolor: 'var(--red)' },
  { prefix: '고대의 ', mark: 2, recolor: 'var(--yellow)' },
  { prefix: '심연의 ', mark: 3, recolor: '#3B2E5A' },
] as const;

export const RELICS: readonly RelicDef[] = [
  { id: 0, name: '투지의 깃발', kind: 'bossDamage', perLevel: 0.05 },
  { id: 1, name: '현자의 책', kind: 'xp', perLevel: 0.03 },
  { id: 2, name: '용사의 반지', kind: 'attack', perLevel: 0.01 },
  { id: 3, name: '리듬의 북', kind: 'comboStep', perLevel: 0.002 },
  { id: 4, name: '수호자의 방패', kind: 'bossDamage', perLevel: 0.04 },
  { id: 5, name: '달빛 렌즈', kind: 'crit', perLevel: 0.03 },
  { id: 6, name: '번개 피뢰침', kind: 'charge', perLevel: 5 },
  { id: 7, name: '거인 사냥꾼의 창', kind: 'bossDamage', perLevel: 0.04 },
  { id: 8, name: '별의 파편', kind: 'attack', perLevel: 0.01 },
  { id: 9, name: '깨달음의 촛대', kind: 'xp', perLevel: 0.03 },
  { id: 10, name: '천둥 북', kind: 'charge', perLevel: 5 },
  { id: 11, name: '기억의 왕관', kind: 'damage', perLevel: 0.015 },
];

/**
 * HP of boss 1 … 48, solved boss by boss against the simulated player of raidSim.ts (an
 * ordinary player at 150 cards a day, 85% Good, spending sensibly) so that a new boss falls
 * every couple of days and each 관문 보스 holds him a while; see raidSim.test.ts.
 */
const BOSS_HP: readonly number[] = [
  340, 1_770, 3_540, 4_970, 8_540, 11_600, 15_300, 20_400,
  23_800, 38_800, 52_300, 55_600, 64_800, 94_100, 141_300, 149_400,
  160_300, 160_400, 213_500, 388_100, 388_200, 424_100, 535_000, 545_600,
  872_700, 952_900, 1_023_500, 1_153_600, 1_153_700, 1_661_800, 1_928_500, 2_498_500,
  2_998_400, 3_127_500, 4_577_000, 4_577_100, 4_577_200, 4_577_300, 4_577_400, 5_954_200,
  5_954_300, 6_386_700, 6_392_600, 6_872_700, 8_688_300, 9_180_500, 9_180_600, 9_494_300,
];

/** Every 5th boss is a 관문 보스. */
export const isWallBoss = (i: number) => (i + 1) % 5 === 0;
/** A 관문 보스 pays this much more on its first clear. */
export const WALL_REWARD = 3;

/** First-clear rewards grow with the roster; a repeat clear pays this share of dust and gold. */
export const REPEAT_SHARE = 0.35;
/** A failed attempt pays up to this share of the repeat reward, scaled by the damage dealt. */
export const CONSOLATION_SHARE = 0.1;

function firstClearOf(i: number): RaidReward {
  const f = isWallBoss(i) ? WALL_REWARD : 1;
  return {
    dust: Math.round(11 * 1.06 ** i * f),
    shards: (4 + Math.floor(i / 6)) * f,
    cores: (1 + Math.floor(i / 8)) * f,
    goldKills: 15 * f,
  };
}

/** Relic slots: every 관문 보스 and every 4th boss; past the 12 relics a slot raises a cap. */
function relicOf(i: number, slot: number): number | undefined {
  if (!isWallBoss(i) && i % 4 !== 0) return undefined;
  return slot % RELICS.length;
}

let relicSlot = 0;
export const RAID_BOSSES: readonly RaidBossDef[] = BOSS_HP.map((hp, i) => {
  const relicId = relicOf(i, relicSlot);
  if (relicId !== undefined) relicSlot++;
  const wall = isWallBoss(i);
  const wallIndex = Math.floor(i / 5);
  const design = wall ? WALL_DESIGNS[wallIndex % WALL_DESIGNS.length] : DESIGNS[i % DESIGNS.length];
  const tier = wall
    ? TIERS[Math.floor(wallIndex / WALL_DESIGNS.length) % TIERS.length]
    : TIERS[Math.floor(i / DESIGNS.length) % TIERS.length];
  const first = firstClearOf(i);
  return {
    id: i,
    name: `${tier.prefix}${design.name}`,
    art: {
      shape: design.shape,
      colors: tier.recolor ? [tier.recolor, design.colors[1], design.colors[2]] : design.colors,
      mark: tier.mark,
    },
    hp,
    answers: 30,
    region: design.region,
    firstClear: first,
    repeatClear: {
      dust: Math.round(first.dust * REPEAT_SHARE),
      shards: 0,
      cores: 0,
      goldKills: Math.round(first.goldKills * REPEAT_SHARE),
    },
    wall,
    relicId,
  };
});

/** After the roster: "무한 레이드 N단계", the last boss again with HP ×1.4 per step. */
export const ENDLESS = { hpGrowth: 1.4, rewardGrowth: 1.1 } as const;


export const RUNES: readonly RuneDef[] = [
  { id: 0, name: '힘의 룬', kind: 'attack', perLevel: 0.03 },
  { id: 1, name: '예리의 룬', kind: 'crit', perLevel: 0.05 },
  { id: 2, name: '재물의 룬', kind: 'gold', perLevel: 0.03 },
];

/** Rune dust for level `level` → `level + 1`. */
export const RUNE_COST = { base: 40, growth: 1.18 } as const;
/** Memory shards for relic level `level` → `level + 1` (level 1 comes with the first clear). */
export const RELIC_COST = { base: 5, growth: 1.25 } as const;
/** Levels a relic can reach per boss cleared that holds it. */
export const RELIC_CAP_STEP = 10;

/** 숙련도: hits for mastery level L → L + 1 are `base + step × L`; each level is +1% attack. */
export const MASTERY = { base: 40, step: 10, attack: 0.01 } as const;

/** 도감 보너스: kill milestones per species, each worth `bonus` of the species' kind. */
export const CODEX_MILESTONES: readonly number[] = [10, 50, 200, 1000];
export const CODEX_BONUS = { kinds: ['attack', 'gold', 'xp'] as const, bonus: 0.01 };

/**
 * 일일 누적 보상: today's damaging answers pass these, then every `after` more, without end.
 * Tier t pays (2 + t) normal kills of gold, 3 + 2t dust and 1 + ⌊t/2⌋ shards.
 */
export const DAILY = { thresholds: [30, 60, 100, 150, 200, 300] as readonly number[], after: 100 } as const;

/** 원정 보너스: rewards on the 1st … 5th deck of the day (spec §8). */
export const EXPEDITION = {
  answersPerDeck: 10,
  shards: [1, 2, 3, 5, 8],
  /** Gold = this many normal kills of the current stage. */
  killsOfGold: [1, 2, 3, 4, 6],
} as const;

export interface StatEffect {
  kind: GrowthKind;
  /** The front bump: points approach this much, half of it by `STAT_CURVE_HALF` points. */
  early: number;
  /** Every point also adds this, without end. */
  perPoint: number;
}

export interface StatDef {
  id: number;
  name: string;
  effects: readonly StatEffect[];
}

/**
 * Stats (spec §11), 3 points per hero level. The straight line that kept a year of points in
 * balance made the first spend feel like nothing (+5 힘 ≈ +1%), so each effect is a front
 * bump (`early × n / (n + half)`) plus a gentler line: the first twenty points are clearly
 * felt, the middle months land where the old line did, and later points give less each (the
 * other tracks carry the long game). Speed never pays (민첩 has no time bonus).
 */
export const STAT_POINTS_PER_LEVEL = 3;
export const STAT_CURVE_HALF = 15;
export const STATS: readonly StatDef[] = [
  { id: 0, name: '힘', effects: [{ kind: 'attack', early: 0.1227, perPoint: 0.000863 }] },
  { id: 1, name: '민첩', effects: [{ kind: 'comboStep', early: 0.00307, perPoint: 0.0000216 }] },
  {
    id: 2,
    name: '지능',
    effects: [
      { kind: 'xp', early: 0.0613, perPoint: 0.000432 },
      { kind: 'skillDamage', early: 0.1227, perPoint: 0.000863 },
    ],
  },
  {
    id: 3,
    name: '행운',
    effects: [
      { kind: 'gold', early: 0.0613, perPoint: 0.000432 },
      { kind: 'crit', early: 0.1227, perPoint: 0.000863 },
      { kind: 'luck', early: 0.15, perPoint: 0.002 },
    ],
  },
];

/** What `points` in a stat give for one of its effects. */
export const statEffectValue = (e: StatEffect, points: number) =>
  points <= 0 ? 0 : (e.early * points) / (points + STAT_CURVE_HALF) + e.perPoint * points;
