/**
 * 기억 레이드 content tables (spec §8): raid bosses, relics and runes as plain data. Adding a
 * boss, relic or rune is adding one entry here; the rules in `raidRules.ts` read these tables
 * and never name an entry. A boss's art reuses a monster shape from `raidArt.tsx` (`shape`,
 * a species id) with its own colours and a raid crown.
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
  | 'damage'; // all damage +x per level (fraction)

export interface RaidBossDef {
  id: number;
  name: string;
  art: { shape: number; colors: readonly [string, string, string] };
  hp: number;
  /** Damaging answers a challenge lasts. */
  answers: number;
  region: string;
  firstClear: { dust: number; cores: number };
  repeatClear: { dust: number };
  /** The relic its first clear unlocks. */
  relicId: number;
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

// HP climbs ×2.2 per boss (see raidRules.test.ts for the simulated first-clear days).
export const RAID_BOSSES: readonly RaidBossDef[] = [
  {
    id: 0,
    name: '잠꾸러기 왕 슬라임',
    art: { shape: 10, colors: ['var(--blue)', 'var(--yellow)', 'var(--pink)'] },
    hp: 2_400,
    answers: 30,
    region: '잊힌 숲',
    firstClear: { dust: 30, cores: 1 },
    repeatClear: { dust: 8 },
    relicId: 0,
  },
  {
    id: 1,
    name: '깜빡 버섯 군주',
    art: { shape: 1, colors: ['var(--purple)', '#F3DDB6', 'var(--yellow)'] },
    hp: 5_300,
    answers: 30,
    region: '잊힌 숲',
    firstClear: { dust: 45, cores: 1 },
    repeatClear: { dust: 12 },
    relicId: 1,
  },
  {
    id: 2,
    name: '메아리 박쥐 여왕',
    art: { shape: 3, colors: ['var(--red)', '#F4FAFF', 'var(--yellow)'] },
    hp: 11_600,
    answers: 30,
    region: '메아리 동굴',
    firstClear: { dust: 70, cores: 2 },
    repeatClear: { dust: 18 },
    relicId: 2,
  },
  {
    id: 3,
    name: '망각의 거신',
    art: { shape: 11, colors: ['#7D878D', 'var(--red)', 'var(--purple)'] },
    hp: 25_600,
    answers: 30,
    region: '메아리 동굴',
    firstClear: { dust: 100, cores: 2 },
    repeatClear: { dust: 26 },
    relicId: 3,
  },
  {
    id: 4,
    name: '서리 늑대 황제',
    art: { shape: 12, colors: ['var(--blue)', 'var(--purple)', '#F4FAFF'] },
    hp: 56_000,
    answers: 30,
    region: '서리 고개',
    firstClear: { dust: 150, cores: 3 },
    repeatClear: { dust: 38 },
    relicId: 4,
  },
  {
    id: 5,
    name: '용암 거북 대왕',
    art: { shape: 13, colors: ['var(--red)', 'var(--orange)', 'var(--yellow)'] },
    hp: 124_000,
    answers: 30,
    region: '불씨 화산',
    firstClear: { dust: 220, cores: 3 },
    repeatClear: { dust: 55 },
    relicId: 5,
  },
  {
    id: 6,
    name: '그믐밤 마녀',
    art: { shape: 14, colors: ['#3C3C3C', 'var(--purple)', 'var(--yellow)'] },
    hp: 272_000,
    answers: 30,
    region: '별의 회랑',
    firstClear: { dust: 320, cores: 5 },
    repeatClear: { dust: 80 },
    relicId: 6,
  },
  {
    id: 7,
    name: '기억을 삼킨 별',
    art: { shape: 9, colors: ['var(--yellow)', 'var(--purple)', 'var(--blue)'] },
    hp: 600_000,
    answers: 30,
    region: '별의 회랑',
    firstClear: { dust: 480, cores: 8 },
    repeatClear: { dust: 120 },
    relicId: 7,
  },
];

export const RELICS: readonly RelicDef[] = [
  { id: 0, name: '투지의 깃발', kind: 'bossDamage', perLevel: 0.05 },
  { id: 1, name: '현자의 책', kind: 'xp', perLevel: 0.03 },
  { id: 2, name: '번개 피뢰침', kind: 'charge', perLevel: 5 },
  { id: 3, name: '리듬의 북', kind: 'comboStep', perLevel: 0.002 },
  { id: 4, name: '황금 저울', kind: 'gold', perLevel: 0.03 },
  { id: 5, name: '별의 파편', kind: 'attack', perLevel: 0.02 },
  { id: 6, name: '달빛 렌즈', kind: 'crit', perLevel: 0.03 },
  { id: 7, name: '기억의 왕관', kind: 'damage', perLevel: 0.03 },
];

export const RUNES: readonly RuneDef[] = [
  { id: 0, name: '힘의 룬', kind: 'attack', perLevel: 0.03 },
  { id: 1, name: '예리의 룬', kind: 'crit', perLevel: 0.05 },
  { id: 2, name: '재물의 룬', kind: 'gold', perLevel: 0.03 },
];

/** Rune dust for level `level` → `level + 1`. */
export const RUNE_COST = { base: 10, growth: 1.18 } as const;
/** Memory shards for relic level `level` → `level + 1` (level 1 comes with the first clear). */
export const RELIC_COST = { base: 3, growth: 1.25 } as const;

/** 원정 보너스: rewards on the 1st … 5th deck of the day (spec §8). */
export const EXPEDITION = {
  answersPerDeck: 10,
  shards: [1, 2, 3, 5, 8],
  /** Gold = this many normal kills of the current stage. */
  killsOfGold: [1, 2, 3, 4, 6],
} as const;
