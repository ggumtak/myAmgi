/**
 * 기억 레이드 rules (docs/RAID_SPEC.md §2 and §7). Pure functions over a plain record, so the
 * reviewer, the raid screen and the tests share one source of truth. Every number lives in
 * `RAID`; tune there.
 *
 * The raid sits on top of Anki: nothing here reads or changes scheduling. An answer only turns
 * into damage, gold and XP after the backend has saved it.
 */

import {
  CODEX_BONUS,
  CODEX_MILESTONES,
  CONSOLATION_SHARE,
  DAILY,
  ENDLESS,
  EXPEDITION,
  MASTERY,
  RELIC_CAP_STEP,
  RAID_BOSSES,
  RELICS,
  RELIC_COST,
  RUNES,
  RUNE_COST,
  STATS,
  STAT_POINTS_PER_LEVEL,
  statEffectValue,
  type GrowthKind,
  type RaidBossDef,
  type RaidReward,
} from './raidBosses';
import {
  CHEST,
  CHESTS,
  DAILY_CHESTS,
  EXPEDITION_CHEST_DECKS,
  GEAR,
  GEAR_FAMILIES,
  GEAR_LEVEL_STEP,
  GEAR_MAX_LEVEL,
  GEAR_SLOTS,
  HERO_CHEST_LEVELS,
  PET,
  PETS,
  type GearDef,
  type PetDef,
} from './raidItems';

export const RAID = {
  rating: { again: 0, hard: 0.6, good: 1, easy: 1.25 },
  comboStep: 0.02,
  comboCap: 30,
  critFactor: 2,
  matureIvlDays: 21,
  /** Answers faster than this give nothing (anti-farming). */
  minAnswerMs: 1200,

  // Monster HP and gold. The spec's 60 × 1.11^(s-1) and 12 × 1.08^(s-1) with a first upgrade at
  // 40 gold could not hold 8–12 answers per monster: a monster falls every ~10 answers, so HP
  // rose 11% per ten answers and outran every weapon (simulated with "buy whenever
  // affordable": 4 answers per monster at the start, 38 after 2,000 and climbing). These keep
  // 7–14 answers through roughly 30,000 Good answers (about the 별빛 검), see raidRules.test.ts.
  // Stats, gear and pets (§11) add a good share of power on top of the forge, so the curve
  // climbs faster than before them; otherwise a monster fell every 3–4 answers for most of
  // the year.
  hpBase: 420,
  hpGrowth: 1.00669,
  // A gentler middle stretch: a player who never raids reaches it while still behind.
  hpGrowthMid: 1.0046,
  hpMidFrom: 574,
  hpGrowthLate: 1.00163,
  hpLateFrom: 1150,
  bossEvery: 5,
  bossHpFactor: 4,
  // The first stages are easier, so a new hero kills several monsters in his first 30 answers
  // (the owner's "first five minutes" wish): stage 1 has this share of its HP, rising to the
  // full curve at `earlyStages`.
  earlyHpShare: 0.18,
  earlyStages: 16,

  goldBase: 10,
  goldGrowth: 1.003,
  // §9: stage bosses pay ×8 (was ×6) and, from stage 20, a little rune dust.
  bossGoldFactor: 8,
  stageBossDustFrom: 20,
  goldPerHit: 1,
  coresPerBoss: 1,

  xp: { hard: 6, good: 10, easy: 12, crit: 10, kill: 15, bossKill: 80 },
  // Level L → L + 1 needs base + step × L XP (80 for the first, as in §2). The spec's
  // 80 × L^1.6 put 마검사 and 기억의 군주 years away; a straight line keeps a level every day or
  // two all year (owner's fun-first rule, 2026-11-30).
  levelXpBase: 60,
  levelXpStep: 20,
  // Levels come every day or two now; the spec's +2 per level outgrew the monsters.
  attackPerLevel: 0.5,

  weaponBase: [10, 26, 62, 140, 310, 680],
  plusStep: 0.12,
  maxPlus: 10,
  upgradeBase: 400,
  /** The first 나무 검 upgrades cost this share, so two come within the first 30 answers. */
  earlyUpgradeShare: [0.05, 0.08, 0.18, 0.4, 0.7] as readonly number[],
  upgradeFormGrowth: 1.9,
  upgradePlusGrowth: 1.22,
  evolveCores: [1, 2, 3, 5, 8],
  /** Past +10 of 별빛 검: attack ×this per plus, cost ×`lastFormCostGrowth` per plus. */
  lastFormPlusGrowth: 1.05,
  lastFormCostGrowth: 1.12,
  // The spec's 3× held a player on +10 for weeks in the middle forms.
  evolveGoldFactor: 2,

  regionStages: 20,
  // 전직 levels, retuned with the XP curve so each job comes within the owner's first months.
  jobLevels: [1, 10, 50, 80, 125],
  skillMaxLevel: 20,
  /** Skill reset: round(base × level^exp) gold. */
  resetBase: 20,
  resetExp: 1.5,
} as const;

export type RaidRating = 'again' | 'hard' | 'good' | 'easy';

/** The persisted record (spec §3 + §7). Counters only grow, so two copies merge by max. */
export interface RaidState {
  v: 1;
  xp: number;
  goldEarned: number;
  goldSpent: number;
  coresEarned: number;
  coresSpent: number;
  weaponForm: number;
  weaponPlus: number;
  stage: number;
  stageDamage: number;
  /** Monsters killed, bosses included. */
  kills: number;
  bossKills: number;
  bestCombo: number;
  /** Species ids met so far (the current monster counts as met). */
  codex: number[];
  /** Level per skill id (0 = not learned). */
  skills: number[];
  skillResets: number;
  /** Points per stat id (힘, 민첩, 지능, 행운). */
  stats: number[];
  statResets: number;
  /** Level per rune id. */
  runes: number[];
  /** Levels bought per relic, beyond the first level a boss's first clear gives. */
  relics: number[];
  dustEarned: number;
  dustSpent: number;
  shardsEarned: number;
  shardsSpent: number;
  /** Per raid boss: best damage fraction × 1000. */
  raidBest: number[];
  /** Per raid boss: number of clears. */
  raidClears: number[];
  /** Per raid boss: challenges started, so a first clear can say "3번째 도전". */
  raidAttempts: number[];
  /** Steps of 무한 레이드 cleared after the roster. */
  endless: number;
  challenge: RaidChallenge | null;
  /** `startedAt` of the last challenge that ended, so a merge never revives it. */
  challengeClosed: number;
  expedition: Expedition;
  /** Damaging answers ever (숙련도). */
  hits: number;
  /** Stage kills per species (도감 보너스). */
  speciesKills: number[];
  /** 일일 누적 보상 for one Anki day. */
  daily: Daily;
  /** Chests earned and opened per chest type (용사의 상자 earned derives from the level). */
  chestsEarned: number[];
  chestsOpened: number[];
  /** Copies owned per gear piece (0 = not found; the level is the copies, up to the top). */
  gear: number[];
  /** Gear id worn per slot, −1 for none; the record with the later `equippedAt` wins. */
  equipped: number[];
  equippedAt: number;
  /** Eggs found and hatched; the egg after the hatched ones cracks from `eggStart` (in `hits`). */
  eggs: number;
  eggsHatched: number;
  eggStart: number;
  /** Per pet species: eggs of it hatched (0 = not met yet) and its XP. */
  petHatched: number[];
  petXp: number[];
  /** The pet at the hero's side (−1 none); the record with the later `activePetAt` wins. */
  activePet: number;
  activePetAt: number;
  foodEarned: number;
  foodSpent: number;
  /** Pets out exploring, measured in the owner's damaging answers (`hits`). */
  petTrips: PetTrip[];
  /** Trips claimed per species; trip `n` of a species is the (n)th, so it is never paid twice. */
  tripsDone: number[];
}

export interface PetTrip {
  species: number;
  startHits: number;
  need: number;
  n: number;
}

/** Today's damaging answers and how many thresholds were paid. */
export interface Daily {
  day: number;
  hits: number;
  claimed: number;
}

/** An armed raid-boss challenge (spec §8). */
export interface RaidChallenge {
  bossId: number;
  answersLeft: number;
  damage: number;
  startedAt: number;
}

/** 원정 보너스 for one Anki day: decks done, tiers granted, answers so far per unfinished deck. */
export interface Expedition {
  day: number;
  decks: number[];
  claimed: number;
  tally: Record<string, number>;
}

export function initialRaidState(): RaidState {
  return {
    v: 1,
    xp: 0,
    goldEarned: 0,
    goldSpent: 0,
    coresEarned: 0,
    coresSpent: 0,
    weaponForm: 0,
    weaponPlus: 0,
    stage: 1,
    stageDamage: 0,
    kills: 0,
    bossKills: 0,
    bestCombo: 0,
    codex: [speciesOfStage(1).id],
    // A new hero already knows 연속 베기, so his first combo of five shows a skill at work.
    skills: SKILLS.map((sk) => (sk.id === SKILL.doubleSlash ? STARTER_SKILL_POINTS : 0)),
    skillResets: 0,
    stats: STATS.map(() => 0),
    statResets: 0,
    runes: RUNES.map(() => 0),
    relics: RELICS.map(() => 0),
    dustEarned: 0,
    dustSpent: 0,
    shardsEarned: 0,
    shardsSpent: 0,
    raidBest: RAID_BOSSES.map(() => 0),
    raidClears: RAID_BOSSES.map(() => 0),
    raidAttempts: RAID_BOSSES.map(() => 0),
    endless: 0,
    challenge: null,
    challengeClosed: 0,
    expedition: { day: 0, decks: [], claimed: 0, tally: {} },
    hits: 0,
    speciesKills: SPECIES.map(() => 0),
    daily: { day: 0, hits: 0, claimed: 0 },
    chestsEarned: CHESTS.map(() => 0),
    chestsOpened: CHESTS.map(() => 0),
    gear: GEAR.map(() => 0),
    equipped: GEAR_SLOTS.map(() => -1),
    equippedAt: 0,
    eggs: 0,
    eggsHatched: 0,
    eggStart: 0,
    petHatched: PETS.map(() => 0),
    petXp: PETS.map(() => 0),
    activePet: -1,
    activePetAt: 0,
    foodEarned: 0,
    foodSpent: 0,
    petTrips: [],
    tripsDone: PETS.map(() => 0),
  };
}

export const gold = (s: RaidState) => Math.max(0, s.goldEarned - s.goldSpent);
export const cores = (s: RaidState) => Math.max(0, s.coresEarned - s.coresSpent);
export const dust = (s: RaidState) => Math.max(0, s.dustEarned - s.dustSpent);
export const shards = (s: RaidState) => Math.max(0, s.shardsEarned - s.shardsSpent);

/** Chests of a type earned so far; 용사의 상자 come from the level, one per 5 levels. */
export const chestsEarnedOf = (s: RaidState, type: number) =>
  type === CHEST.hero ? Math.floor(levelOf(s.xp) / HERO_CHEST_LEVELS) : s.chestsEarned[type] ?? 0;
export const chestsWaiting = (s: RaidState, type: number) =>
  Math.max(0, chestsEarnedOf(s, type) - (s.chestsOpened[type] ?? 0));
export const chestsWaitingAll = (s: RaidState) => CHESTS.reduce((a, c) => a + chestsWaiting(s, c.id), 0);

// --- Runes and relics (§8) ----------------------------------------------------------------

export const runeLevel = (s: RaidState, id: number) => s.runes[id] ?? 0;
export const runeCost = (level: number) => Math.round(RUNE_COST.base * RUNE_COST.growth ** level);
export const canRaiseRune = (s: RaidState, id: number) => dust(s) >= runeCost(runeLevel(s, id));

export function raiseRune(s: RaidState, id: number): RaidState {
  if (!canRaiseRune(s, id)) return s;
  const runes = s.runes.slice();
  const cost = runeCost(runeLevel(s, id));
  runes[id] = runeLevel(s, id) + 1;
  return { ...s, runes, dustSpent: s.dustSpent + cost };
}

/** Cleared bosses that hold relic `id`: the first unlocks it, each one raises its cap. */
const relicHolders = (s: RaidState, id: number) =>
  RAID_BOSSES.filter((b) => b.relicId === id && (s.raidClears[b.id] ?? 0) > 0).length;
export const relicUnlocked = (s: RaidState, id: number) => relicHolders(s, id) > 0;
export const relicCap = (s: RaidState, id: number) => relicHolders(s, id) * RELIC_CAP_STEP;
/** Level 1 comes with the unlock; shards buy the rest, up to the cap. */
export const relicLevel = (s: RaidState, id: number) =>
  relicUnlocked(s, id) ? Math.min(relicCap(s, id), 1 + (s.relics[id] ?? 0)) : 0;
export const relicCost = (level: number) => Math.round(RELIC_COST.base * RELIC_COST.growth ** (level - 1));
export const canRaiseRelic = (s: RaidState, id: number) =>
  relicUnlocked(s, id) && relicLevel(s, id) < relicCap(s, id) && shards(s) >= relicCost(relicLevel(s, id));

export function raiseRelic(s: RaidState, id: number): RaidState {
  if (!canRaiseRelic(s, id)) return s;
  const relics = s.relics.slice();
  const cost = relicCost(relicLevel(s, id));
  relics[id] = (relics[id] ?? 0) + 1;
  return { ...s, relics, shardsSpent: s.shardsSpent + cost };
}

// --- Gear (§11) ----------------------------------------------------------------------------------

export const gearLevel = (s: RaidState, id: number) => Math.min(GEAR_MAX_LEVEL, s.gear[id] ?? 0);
/** A piece's bonus at `level`: each level past the first adds `GEAR_LEVEL_STEP` of it. */
export const gearValue = (value: number, level: number) => value * (1 + GEAR_LEVEL_STEP * Math.max(0, level - 1));

/** Pieces worn per family, for the 2- and 4-piece set bonuses. */
export function setCounts(s: RaidState): number[] {
  const n = GEAR_FAMILIES.map(() => 0);
  for (const id of s.equipped) if (id >= 0 && GEAR[id]) n[GEAR[id].family]++;
  return n;
}

/** What the worn gear and its set bonuses add for one kind of effect. */
export function gearBonus(s: RaidState, kind: GrowthKind): number {
  let sum = 0;
  for (const id of s.equipped) {
    const g: GearDef | undefined = id >= 0 ? GEAR[id] : undefined;
    if (!g) continue;
    const lv = gearLevel(s, id);
    if (g.main.kind === kind) sum += gearValue(g.main.value, lv);
    if (g.sub.kind === kind) sum += gearValue(g.sub.value, lv);
  }
  setCounts(s).forEach((n, f) => {
    for (const set of GEAR_FAMILIES[f].sets) {
      if (n < set.pieces) continue;
      for (const b of set.bonus) if (b.kind === kind) sum += b.value;
    }
  });
  return sum;
}

export const canEquip = (s: RaidState, id: number) => (s.gear[id] ?? 0) > 0 && s.equipped[GEAR[id].slot] !== id;

/** Wears piece `id` in its slot; `now` orders this choice against the other device's. */
export function equip(s: RaidState, id: number, now: number): RaidState {
  if (!canEquip(s, id)) return s;
  const equipped = s.equipped.slice();
  equipped[GEAR[id].slot] = id;
  return { ...s, equipped, equippedAt: Math.max(now, s.equippedAt + 1) };
}

/**
 * The loadout with the highest 전투력 among owned pieces: slot by slot, twice round, so a set
 * bonus that needs two slots to agree is found too.
 */
export function bestLoadout(s: RaidState): number[] {
  let cur = s;
  for (let pass = 0; pass < 2; pass++) {
    for (let slot = 0; slot < GEAR_SLOTS.length; slot++) {
      const options = GEAR.filter((g) => g.slot === slot && (cur.gear[g.id] ?? 0) > 0);
      let best = cur;
      let bestCp = combatPower(cur);
      for (const g of options) {
        if (cur.equipped[slot] === g.id) continue;
        const equipped = cur.equipped.slice();
        equipped[slot] = g.id;
        const t = { ...cur, equipped };
        const cp = combatPower(t);
        if (cp > bestCp) {
          best = t;
          bestCp = cp;
        }
      }
      cur = best;
    }
  }
  return cur.equipped;
}

/** "최고로 장착": the best loadout, or the same record when it is already worn. */
export function equipBest(s: RaidState, now: number): RaidState {
  const equipped = bestLoadout(s);
  if (equipped.every((id, i) => id === s.equipped[i])) return s;
  return { ...s, equipped, equippedAt: Math.max(now, s.equippedAt + 1) };
}

// --- Pets (§11) ----------------------------------------------------------------------------------

export interface PetLevel {
  level: number;
  into: number;
  need: number;
  /** Evolution stage 0–2. */
  stage: number;
}

export const petXpToNext = (level: number) => PET.xpBase + PET.xpStep * level;

export function petLevelInfo(xp: number): PetLevel {
  let level = 1;
  let rest = Math.max(0, xp);
  while (rest >= petXpToNext(level)) rest -= petXpToNext(level++);
  return { level, into: rest, need: petXpToNext(level), stage: petStage(level) };
}

export const petStage = (level: number) => PET.stageLevels.filter((l) => level >= l).length;
export const petOwned = (s: RaidState, id: number) => (s.petHatched[id] ?? 0) > 0;
export const petLevel = (s: RaidState, id: number) => petLevelInfo(s.petXp[id] ?? 0);
export const petName = (s: RaidState, id: number) => PETS[id].names[petLevel(s, id).stage];
export const activePetOf = (s: RaidState) => (s.activePet >= 0 && petOwned(s, s.activePet) ? s.activePet : -1);
export const food = (s: RaidState) => Math.max(0, s.foodEarned - s.foodSpent);

/** A pet's passive at `level`; 번개 다람쥐's charge counts whole answers, one more per stage. */
export function petPassive(def: PetDef, level: number): number {
  const stage = petStage(level);
  if (def.passive.kind === 'charge') return def.passive.base + stage;
  return def.passive.base * (1 + PET.passiveStep * (level - 1)) * PET.stagePower[stage];
}

/** The pet's own hit as a share of hero attack. */
export const petStrikeFactor = (level: number) =>
  (PET.strikeBase + PET.strikeStep * (level - 1)) * PET.stagePower[petStage(level)];

/** Damaging answers egg `n` (0-based) needs to hatch. */
export const eggNeed = (n: number) => (n === 0 ? PET.firstEggHits : PET.eggHits);

/** The species in egg `n`: each species once in a fixed order, then a deterministic draw. */
export function eggSpecies(n: number): number {
  if (n < PET.hatchOrder.length) return PET.hatchOrder[n];
  let t = Math.imul(n + 0x9e37, 0x85ebca6b) >>> 0;
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35) >>> 0;
  return ((t ^ (t >>> 16)) >>> 0) % PETS.length;
}

export const incubating = (s: RaidState) => s.eggs > s.eggsHatched;
/** Damaging answers given to the cracking egg so far. */
export const eggProgress = (s: RaidState) => (incubating(s) ? Math.max(0, s.hits - s.eggStart) : 0);
/** Cracks drawn on the cracking egg (0–3), one more each quarter of the way. */
export const eggCracks = (s: RaidState) => Math.min(3, Math.floor((4 * eggProgress(s)) / eggNeed(s.eggsHatched)));

export const tripProgress = (s: RaidState, t: PetTrip) => Math.min(t.need, Math.max(0, s.hits - t.startHits));
export const tripBack = (s: RaidState, t: PetTrip) => s.hits - t.startHits >= t.need;
export const tripOf = (s: RaidState, id: number) => s.petTrips.find((t) => t.species === id) ?? null;
export const tripsBackCount = (s: RaidState) => s.petTrips.filter((t) => tripBack(s, t)).length;

// --- 숙련도 and 도감 보너스 (§10) --------------------------------------------------------------

export interface MasteryInfo {
  level: number;
  into: number;
  need: number;
}

export function masteryInfo(hits: number): MasteryInfo {
  let level = 0;
  let rest = Math.max(0, hits);
  for (let need = MASTERY.base; rest >= need; need = MASTERY.base + MASTERY.step * level) {
    rest -= need;
    level++;
  }
  return { level, into: rest, need: MASTERY.base + MASTERY.step * level };
}

/** The kind of bonus a species' kill milestones give. */
export const codexKind = (speciesId: number) => CODEX_BONUS.kinds[speciesId % CODEX_BONUS.kinds.length];
export const codexMilestones = (kills: number) => CODEX_MILESTONES.filter((m) => kills >= m).length;
export const nextCodexMilestone = (kills: number) => CODEX_MILESTONES.find((m) => kills < m) ?? null;

/** Everything stats, gear, runes, relics, mastery and the codex add for one kind of effect. */
export function growthBonus(s: RaidState, kind: GrowthKind): number {
  let sum = gearBonus(s, kind);
  const pet = activePetOf(s);
  if (pet >= 0 && PETS[pet].passive.kind === kind) sum += petPassive(PETS[pet], petLevel(s, pet).level);
  for (const st of STATS) {
    for (const e of st.effects) if (e.kind === kind) sum += statEffectValue(e, s.stats[st.id] ?? 0);
  }
  if (kind === 'attack') sum += MASTERY.attack * masteryInfo(s.hits).level;
  s.speciesKills.forEach((k, id) => {
    if (codexKind(id) === kind) sum += CODEX_BONUS.bonus * codexMilestones(k);
  });
  for (const r of RUNES) if (r.kind === kind) sum += r.perLevel * runeLevel(s, r.id);
  for (const r of RELICS) {
    if (r.kind !== kind) continue;
    const lv = relicLevel(s, r.id);
    // `charge` counts whole steps: one answer less per `perLevel` levels.
    sum += kind === 'charge' ? Math.floor(lv / r.perLevel) : r.perLevel * lv;
  }
  return sum;
}

// --- Hero ---------------------------------------------------------------------------------

/** XP needed to go from level `level` to `level + 1`. */
export const xpToNext = (level: number) => RAID.levelXpBase + RAID.levelXpStep * level;

/** XP needed to reach `level` from level 1. */
const xpForLevel = (level: number) =>
  RAID.levelXpBase * (level - 1) + (RAID.levelXpStep * (level - 1) * level) / 2;

export interface LevelInfo {
  level: number;
  /** XP gathered inside the current level. */
  into: number;
  /** XP the current level needs in total. */
  need: number;
}

export function levelInfo(xp: number): LevelInfo {
  const x = Math.max(0, xp);
  // Solve xpForLevel(L) <= x for the largest L, then correct for rounding.
  const b = RAID.levelXpBase + RAID.levelXpStep / 2;
  let level = Math.max(1, Math.floor(1 + (-b + Math.sqrt(b * b + 2 * RAID.levelXpStep * x)) / RAID.levelXpStep));
  while (xpForLevel(level + 1) <= x) level++;
  while (level > 1 && xpForLevel(level) > x) level--;
  return { level, into: x - xpForLevel(level), need: xpToNext(level) };
}

export const levelOf = (xp: number) => levelInfo(xp).level;

const TITLES = [
  '새내기 모험가',
  '단어 사냥꾼',
  '카드 수집가',
  '복습 꿈나무',
  '망각 퇴치자',
  '기억의 파수꾼',
  '암기 장인',
  '장기기억 수호자',
  '지식 탐험가',
  '기억의 현자',
  '망각을 모르는 자',
  '시간을 이긴 자',
  '별빛 학자',
  '전설의 복습러',
  '영원의 기억',
] as const;

/** A new title every 5 levels; past the list the last one gains a rank, without end. */
export function heroTitle(level: number): string {
  const i = Math.floor(Math.max(1, level) / 5);
  if (i < TITLES.length) return TITLES[i];
  return `${TITLES[TITLES.length - 1]} ${i - TITLES.length + 2}단`;
}

export const JOBS = ['견습 검사', '검사', '기사', '마검사', '기억의 군주'] as const;

/** Job tier 0–4 (전직 at levels 10, 30, 60, 100). */
export function jobTier(level: number): number {
  let tier = 0;
  RAID.jobLevels.forEach((min, i) => {
    if (level >= min) tier = i;
  });
  return tier;
}

// --- Weapon and forge ---------------------------------------------------------------------

export const WEAPON_NAMES = ['나무 검', '청동 검', '강철 검', '룬 검', '용의 검', '별빛 검'] as const;
export const LAST_FORM = WEAPON_NAMES.length - 1;

/**
 * Beyond +10 of the last form each plus multiplies the attack: the spec's straight line could
 * not keep up with the monsters after months, and the long game stalled.
 */
export function weaponAttack(form: number, plus: number): number {
  const steps = form === LAST_FORM ? Math.min(plus, RAID.maxPlus) : plus;
  return RAID.weaponBase[form] * (1 + RAID.plusStep * steps) * RAID.lastFormPlusGrowth ** (plus - steps);
}

/** Attack before rating, combo and crit: weapon + level, raised by runes and relics. */
export const heroAttack = (s: RaidState) =>
  (weaponAttack(s.weaponForm, s.weaponPlus) + levelOf(s.xp) * RAID.attackPerLevel) * (1 + growthBonus(s, 'attack'));

export const weaponLabel = (s: Pick<RaidState, 'weaponForm' | 'weaponPlus'>) =>
  `${WEAPON_NAMES[s.weaponForm]} +${s.weaponPlus}`;

export function upgradeCost(form: number, plus: number): number {
  const steps = form === LAST_FORM ? Math.min(plus, RAID.maxPlus) : plus;
  return Math.round(
    RAID.upgradeBase *
      RAID.upgradeFormGrowth ** form *
      RAID.upgradePlusGrowth ** steps *
      RAID.lastFormCostGrowth ** (plus - steps) *
      (form === 0 ? RAID.earlyUpgradeShare[plus] ?? 1 : 1)
  );
}

export type ForgeAction =
  | { kind: 'upgrade'; gold: number }
  | { kind: 'evolve'; gold: number; cores: number };

/** What the forge offers now: +1, or (at +10 below the last form) evolution. */
export function forgeAction(s: RaidState): ForgeAction {
  if (s.weaponPlus >= RAID.maxPlus && s.weaponForm < LAST_FORM) {
    return {
      kind: 'evolve',
      gold: RAID.evolveGoldFactor * upgradeCost(s.weaponForm, RAID.maxPlus - 1),
      cores: RAID.evolveCores[s.weaponForm],
    };
  }
  return { kind: 'upgrade', gold: upgradeCost(s.weaponForm, s.weaponPlus) };
}

export function canForge(s: RaidState): boolean {
  const a = forgeAction(s);
  return gold(s) >= a.gold && (a.kind === 'upgrade' || cores(s) >= a.cores);
}

/** Forges once if affordable (never fails); returns the same object when it is not. */
export function forge(s: RaidState): RaidState {
  if (!canForge(s)) return s;
  const a = forgeAction(s);
  if (a.kind === 'evolve') {
    return {
      ...s,
      goldSpent: s.goldSpent + a.gold,
      coresSpent: s.coresSpent + a.cores,
      weaponForm: s.weaponForm + 1,
      weaponPlus: 0,
    };
  }
  return { ...s, goldSpent: s.goldSpent + a.gold, weaponPlus: s.weaponPlus + 1 };
}

/** The weapon after the next forge step, for "attack now → after". */
export function nextWeapon(s: RaidState): Pick<RaidState, 'weaponForm' | 'weaponPlus'> {
  return forgeAction(s).kind === 'evolve'
    ? { weaponForm: s.weaponForm + 1, weaponPlus: 0 }
    : { weaponForm: s.weaponForm, weaponPlus: s.weaponPlus + 1 };
}

// --- Stages, monsters, regions -------------------------------------------------------------

export const isBossStage = (stage: number) => stage % RAID.bossEvery === 0;

export function monsterHp(stage: number): number {
  const ramp =
    stage >= RAID.earlyStages ? 1 : RAID.earlyHpShare + ((1 - RAID.earlyHpShare) * (stage - 1)) / (RAID.earlyStages - 1);
  // After `hpLateFrom` the curve flattens, so months of play keep the same pace.
  const early = Math.min(stage, RAID.hpMidFrom) - 1;
  const mid = Math.max(0, Math.min(stage, RAID.hpLateFrom) - RAID.hpMidFrom);
  const late = Math.max(0, stage - RAID.hpLateFrom);
  const hp = Math.max(
    1,
    Math.round(RAID.hpBase * RAID.hpGrowth ** early * RAID.hpGrowthMid ** mid * RAID.hpGrowthLate ** late * ramp)
  );
  return isBossStage(stage) ? hp * RAID.bossHpFactor : hp;
}

/** Gold of a normal kill at this stage (the expedition bonus pays in these). */
export const normalKillGold = (stage: number) => Math.round(RAID.goldBase * RAID.goldGrowth ** (stage - 1));

export function killGold(stage: number): number {
  const g = normalKillGold(stage);
  return isBossStage(stage) ? g * RAID.bossGoldFactor : g;
}

/** Rune dust a stage boss drops: 1 from stage 20, one more every 50 stages. */
export const stageBossDust = (stage: number) =>
  isBossStage(stage) && stage >= RAID.stageBossDustFrom ? 1 + Math.floor(stage / 50) : 0;

export interface Species {
  id: number;
  name: string;
  boss: boolean;
}

/** Ids 0–9 normal, 10–14 bosses; the art for each id is in `raidArt.tsx`. */
export const SPECIES: readonly Species[] = [
  { id: 0, name: '슬라임', boss: false },
  { id: 1, name: '버섯돌이', boss: false },
  { id: 2, name: '꼬마 유령', boss: false },
  { id: 3, name: '박쥐', boss: false },
  { id: 4, name: '돌멩이', boss: false },
  { id: 5, name: '선인장', boss: false },
  { id: 6, name: '해파리', boss: false },
  { id: 7, name: '두더지', boss: false },
  { id: 8, name: '눈덩이', boss: false },
  { id: 9, name: '도깨비불', boss: false },
  { id: 10, name: '대왕 슬라임', boss: true },
  { id: 11, name: '망각 골렘', boss: true },
  { id: 12, name: '서리 늑대왕', boss: true },
  { id: 13, name: '불꽃 거북', boss: true },
  { id: 14, name: '밤의 마녀', boss: true },
];
const NORMALS = SPECIES.filter((sp) => !sp.boss);
const BOSSES = SPECIES.filter((sp) => sp.boss);

export interface Monster {
  stage: number;
  species: Species;
  /** 0 on the first pass through the roster, then 1, 2, …: a new colour and "Ⅱ", "Ⅲ". */
  tier: number;
  name: string;
  hp: number;
  boss: boolean;
}

export const ROMAN = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ', 'Ⅸ', 'Ⅹ'] as const;
/** "Ⅱ" … "Ⅹ", then plain numbers. Tier 0 has no mark. */
export const tierMark = (tier: number) => (tier <= 0 ? '' : tier < ROMAN.length ? ROMAN[tier] : String(tier + 1));
const withTier = (name: string, tier: number) => (tier > 0 ? `${name} ${tierMark(tier)}` : name);

function speciesOfStage(stage: number): { id: number; tier: number } {
  if (isBossStage(stage)) {
    const i = stage / RAID.bossEvery - 1;
    return { id: BOSSES[i % BOSSES.length].id, tier: Math.floor(i / BOSSES.length) };
  }
  const i = stage - Math.floor(stage / RAID.bossEvery) - 1;
  return { id: NORMALS[i % NORMALS.length].id, tier: Math.floor(i / NORMALS.length) };
}

export function monsterOf(stage: number): Monster {
  const { id, tier } = speciesOfStage(stage);
  const species = SPECIES[id];
  return { stage, species, tier, name: withTier(species.name, tier), hp: monsterHp(stage), boss: species.boss };
}

const REGION_NAMES = ['잊힌 숲', '메아리 동굴', '서리 고개', '불씨 화산', '별의 회랑'] as const;

export interface Region {
  index: number;
  /** 0–4: which of the five lands (and strip tint) it is. */
  kind: number;
  name: string;
  firstStage: number;
  lastStage: number;
}

export function regionOf(stage: number): Region {
  const index = Math.floor((Math.max(1, stage) - 1) / RAID.regionStages);
  const kind = index % REGION_NAMES.length;
  const firstStage = index * RAID.regionStages + 1;
  return {
    index,
    kind,
    name: withTier(REGION_NAMES[kind], Math.floor(index / REGION_NAMES.length)),
    firstStage,
    lastStage: firstStage + RAID.regionStages - 1,
  };
}

// --- Skills (§7) --------------------------------------------------------------------------

export interface SkillDef {
  id: number;
  name: string;
  /** Job tier that unlocks it. */
  tier: number;
  /** One line for the raid screen at a given level (level 0 describes level 1). */
  describe: (level: number) => string;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export const STARTER_SKILL_POINTS = 1;

export const SKILL = {
  doubleSlash: 0,
  weakSpot: 1,
  goldenHand: 2,
  aura: 3,
  grit: 4,
  lightning: 5,
  storm: 6,
} as const;

export const slashPower = (lv: number) => 0.6 + 0.08 * lv;
export const SLASH_EVERY = 5;
export const critFactorOf = (lv: number) => RAID.critFactor + 0.1 * lv;
export const goldBonus = (lv: number) => 0.04 * lv;
export const comboCapOf = (lv: number) => RAID.comboCap + 2 * lv;
export const AURA_MIN_COMBO = 10;
export const gritCooldown = (lv: number) => Math.max(3, Math.ceil(12 - lv / 2));
export const lightningCharge = (lv: number) => Math.max(10, Math.ceil(20 - lv / 2));
export const lightningPower = (lv: number) => 4 + 0.3 * lv;
export const STORM_ANSWERS = 10;
export const stormBonus = (lv: number) => 0.5 + 0.05 * lv;

const at = (lv: number) => Math.max(1, lv);

export const SKILLS: readonly SkillDef[] = [
  {
    id: SKILL.doubleSlash,
    name: '연속 베기',
    tier: 0,
    describe: (lv) => `콤보 ${SLASH_EVERY}회마다 ${pct(slashPower(at(lv)))} 추가 타격`,
  },
  {
    id: SKILL.weakSpot,
    name: '급소 간파',
    tier: 1,
    describe: (lv) => `장기기억 일격 ×${critFactorOf(at(lv)).toFixed(1)}`,
  },
  {
    id: SKILL.goldenHand,
    name: '황금 손',
    tier: 1,
    describe: (lv) => `처치 골드 +${pct(goldBonus(at(lv)))}`,
  },
  {
    id: SKILL.aura,
    name: '집중의 오라',
    tier: 2,
    describe: (lv) => `콤보 보너스 상한 ${comboCapOf(at(lv))}회`,
  },
  {
    id: SKILL.grit,
    name: '끈기',
    tier: 2,
    describe: (lv) => `${gritCooldown(at(lv))}번에 한 번 '다시'에도 콤보 유지`,
  },
  {
    id: SKILL.lightning,
    name: '번개 강타',
    tier: 3,
    describe: (lv) => `${lightningCharge(at(lv))}회 충전 후 ${pct(lightningPower(at(lv)))} 번개`,
  },
  {
    id: SKILL.storm,
    name: '기억의 폭풍',
    tier: 4,
    describe: (lv) => `보스 처치 후 ${STORM_ANSWERS}회 피해 +${pct(stormBonus(at(lv)))}`,
  },
];

/** Skill points earned: one per level gained, plus the starter point in 연속 베기. */
export const skillPointsEarned = (s: RaidState) => levelOf(s.xp) - 1 + STARTER_SKILL_POINTS;
/**
 * Points a skill level costs: level n takes n points (the spec's 1 per level). With levels now
 * coming every day or two, a flat cost maxed every skill within weeks and the hero outgrew the
 * monsters; a rising cost spreads skill growth over the year and makes the build a choice.
 */
export const skillLevelCost = (level: number) => level;
/** Points held by a skill at `level`. */
export const skillPointsIn = (level: number) => (level * (level + 1)) / 2;
export const skillPointsSpent = (s: RaidState) => s.skills.reduce((a, lv) => a + skillPointsIn(lv), 0);
export const skillPointsFree = (s: RaidState) => Math.max(0, skillPointsEarned(s) - skillPointsSpent(s));

/** A skill's level as it acts in battle: 0 while its job tier is not reached. */
export function skillLevel(s: RaidState, id: number): number {
  return jobTier(levelOf(s.xp)) >= SKILLS[id].tier ? s.skills[id] ?? 0 : 0;
}

export function canLearn(s: RaidState, id: number): boolean {
  return (
    skillPointsFree(s) >= skillLevelCost((s.skills[id] ?? 0) + 1) &&
    jobTier(levelOf(s.xp)) >= SKILLS[id].tier &&
    (s.skills[id] ?? 0) < RAID.skillMaxLevel
  );
}

export function learn(s: RaidState, id: number): RaidState {
  if (!canLearn(s, id)) return s;
  const skills = s.skills.slice();
  skills[id] = (skills[id] ?? 0) + 1;
  return { ...s, skills };
}

export const resetCost = (s: RaidState) =>
  Math.round(RAID.resetBase * levelOf(s.xp) ** RAID.resetExp);

export const canResetSkills = (s: RaidState) => skillPointsSpent(s) > 0 && gold(s) >= resetCost(s);

export function resetSkills(s: RaidState): RaidState {
  if (!canResetSkills(s)) return s;
  return {
    ...s,
    goldSpent: s.goldSpent + resetCost(s),
    skills: s.skills.map(() => 0),
    skillResets: s.skillResets + 1,
  };
}

// --- Effective numbers (skills + runes + relics) --------------------------------------------

/** 장기기억 일격 multiplier. */
export const critFactorFor = (s: RaidState) => critFactorOf(skillLevel(s, SKILL.weakSpot)) + growthBonus(s, 'crit');
export const comboStepFor = (s: RaidState) => RAID.comboStep + growthBonus(s, 'comboStep');
export const comboCapFor = (s: RaidState) => comboCapOf(skillLevel(s, SKILL.aura));
/** 번개 강타 charge needed (0 while the skill is not learned). */
export function lightningChargeFor(s: RaidState): number {
  const lv = skillLevel(s, SKILL.lightning);
  return lv > 0 ? Math.max(5, lightningCharge(lv) - growthBonus(s, 'charge')) : 0;
}
export const goldFactorFor = (s: RaidState) =>
  1 + goldBonus(skillLevel(s, SKILL.goldenHand)) + growthBonus(s, 'gold');
export const xpFactorFor = (s: RaidState) => 1 + growthBonus(s, 'xp');
export const damageFactorFor = (s: RaidState) => 1 + growthBonus(s, 'damage');
export const bossDamageFactorFor = (s: RaidState) => 1 + growthBonus(s, 'bossDamage');

// --- 전투력 (§8) -------------------------------------------------------------------------------

/** Share of answers assumed to be mature reviews when combat power estimates crits. */
const CP_CRIT_SHARE = 0.3;

/**
 * 전투력: ten times the expected damage of one damaging answer over a 30-answer raid run,
 * from the real rules (attack, combo ramp and cap, crit, skills, runes, relics). For display
 * and the raid boss hints only; damage itself always comes from `resolveAnswer`.
 */
export function combatPower(s: RaidState): number {
  const step = comboStepFor(s);
  const cap = comboCapFor(s);
  let combo = 0;
  for (let c = 0; c < 30; c++) combo += 1 + Math.min(c, cap) * step;
  combo /= 30;
  const crit = 1 + CP_CRIT_SHARE * (critFactorFor(s) - 1);
  const slashLv = skillLevel(s, SKILL.doubleSlash);
  const slash = slashLv > 0 ? slashPower(slashLv) / SLASH_EVERY : 0;
  const boltNeed = lightningChargeFor(s);
  const bolt = boltNeed > 0 ? lightningPower(skillLevel(s, SKILL.lightning)) / (boltNeed + 1) : 0;
  const skills = (slash + bolt) * (1 + growthBonus(s, 'skillDamage'));
  const pet = activePetOf(s);
  const petHit = pet >= 0 ? petStrikeFactor(petLevel(s, pet).level) / PET.strikeEvery : 0;
  const dmg = heroAttack(s) * (combo * crit * (1 + skills) + petHit) * damageFactorFor(s) * bossDamageFactorFor(s);
  return Math.round(dmg * 10);
}

/** Boss `id`; ids past the roster are the steps of 무한 레이드. */
export function bossDef(id: number): RaidBossDef {
  if (id < RAID_BOSSES.length) return RAID_BOSSES[id];
  const last = RAID_BOSSES[RAID_BOSSES.length - 1];
  const step = id - RAID_BOSSES.length + 1;
  // Gold is paid in kills of the hero's own stage, so it already grows with him; growing it per
  // step as well fed a runaway in the long game.
  const scale = (r: RaidReward, f: number): RaidReward => ({
    dust: Math.round(r.dust * f),
    shards: Math.round(r.shards * f),
    cores: Math.round(r.cores * f),
    goldKills: r.goldKills,
  });
  const reward = scale(last.repeatClear, ENDLESS.rewardGrowth ** step);
  return {
    ...last,
    id,
    name: `무한 레이드 ${step}단계`,
    art: { ...last.art, mark: 3 },
    hp: Math.round(last.hp * ENDLESS.hpGrowth ** step),
    firstClear: reward,
    repeatClear: reward,
    relicId: undefined,
  };
}

/** Expected hits to fell the monster of `stage` with this hero (the "N타" of the session end). */
export function hitsToKill(s: RaidState, stage: number): number {
  return Math.max(1, Math.ceil(monsterHp(stage) / Math.max(1, combatPower(s) / 10)));
}

/** The combat power at which a boss's challenge is expected to just about succeed. */
export const recommendedPower = (bossId: number) => {
  const b = bossDef(bossId);
  return Math.round((b.hp / b.answers) * 10);
};

/** The boss to beat next: the first uncleared one, then the next 무한 레이드 step. */
export function nextBossId(s: RaidState): number {
  const i = RAID_BOSSES.findIndex((b) => (s.raidClears[b.id] ?? 0) === 0);
  return i >= 0 ? i : RAID_BOSSES.length + s.endless;
}

// --- 레이드 보스 challenges (§8) -----------------------------------------------------------------

/** The first boss is always open; each clear opens the next one; 무한 레이드 goes one step at a time. */
export function bossOpen(s: RaidState, id: number): boolean {
  if (id >= RAID_BOSSES.length) return id === nextBossId(s);
  return id === 0 || (s.raidClears[id - 1] ?? 0) > 0;
}
export const canChallenge = (s: RaidState, id: number) => !s.challenge && bossOpen(s, id);

export function startChallenge(s: RaidState, id: number, now: number): RaidState {
  if (!canChallenge(s, id)) return s;
  const raidAttempts = s.raidAttempts.slice();
  if (id < RAID_BOSSES.length) raidAttempts[id] = (raidAttempts[id] ?? 0) + 1;
  return {
    ...s,
    raidAttempts,
    challenge: {
      bossId: id,
      answersLeft: bossDef(id).answers,
      damage: 0,
      startedAt: Math.max(now, s.challengeClosed + 1),
    },
  };
}

const bestOf = (s: RaidState, id: number, damage: number) => {
  if (id >= RAID_BOSSES.length) return s.raidBest;
  const best = s.raidBest.slice();
  best[id] = Math.max(best[id] ?? 0, Math.min(1000, Math.floor((1000 * damage) / RAID_BOSSES[id].hp)));
  return best;
};

/** Gives up freely: nothing is lost and the damage so far still counts as a result. */
export function abandonChallenge(s: RaidState): RaidState {
  const c = s.challenge;
  if (!c) return s;
  return { ...s, challenge: null, challengeClosed: c.startedAt, raidBest: bestOf(s, c.bossId, c.damage) };
}

// --- Stats (§11) -------------------------------------------------------------------------------

export const statPointsEarned = (s: RaidState) => STAT_POINTS_PER_LEVEL * (levelOf(s.xp) - 1);
export const statPointsSpent = (s: RaidState) => s.stats.reduce((a, b) => a + b, 0);
export const statPointsFree = (s: RaidState) => Math.max(0, statPointsEarned(s) - statPointsSpent(s));

/** Puts up to `points` free points into stat `id`. */
export function raiseStat(s: RaidState, id: number, points = 1): RaidState {
  const n = Math.min(points, statPointsFree(s));
  if (n <= 0 || id < 0 || id >= STATS.length) return s;
  const stats = s.stats.slice();
  stats[id] = (stats[id] ?? 0) + n;
  return { ...s, stats };
}

export const statResetCost = resetCost;
export const canResetStats = (s: RaidState) => statPointsSpent(s) > 0 && gold(s) >= statResetCost(s);

export function resetStats(s: RaidState): RaidState {
  if (!canResetStats(s)) return s;
  return {
    ...s,
    goldSpent: s.goldSpent + statResetCost(s),
    stats: s.stats.map(() => 0),
    statResets: s.statResets + 1,
  };
}

// --- One answer -----------------------------------------------------------------------------

/** Gauges of the running app (not persisted, spec §7). */
export interface RaidGauges {
  combo: number;
  /** 번개 강타 charge. */
  charge: number;
  /** Counted answers since 끈기 last saved the combo. */
  sinceGrit: number;
  /** Damaging answers left with 기억의 폭풍. */
  storm: number;
}

export const newGauges = (): RaidGauges => ({ combo: 0, charge: 0, sinceGrit: Number.MAX_SAFE_INTEGER, storm: 0 });

export interface AnswerInput {
  rating: RaidRating;
  /** The card was a review with an interval of at least 21 days before this answer. */
  mature: boolean;
  /** Milliseconds between the card appearing and the answer. */
  ms: number;
  /** Top-level deck of the card, for 원정 보너스. */
  deckId?: number;
  /** Anki day of the answer (collection rollover), for 원정 보너스. */
  day?: number;
}

export interface Kill {
  stage: number;
  speciesId: number;
  boss: boolean;
  gold: number;
}

export interface RaidHit {
  bossId: number;
  /** Boss HP left after this answer. */
  hpLeft: number;
  answersLeft: number;
  won: boolean;
  /** The answers ran out first. */
  lost: boolean;
  firstClear: boolean;
  /** Best result (×1000) before this attempt, and how many attempts this was. */
  prevBest: number;
  attempt: number;
  /** Paid by this answer: the clear's haul, or the consolation for a failed attempt. */
  reward: { gold: number; dust: number; shards: number; cores: number };
}

export interface ExpeditionGain {
  decks: number;
  shards: number;
  gold: number;
}

export interface DailyGain {
  /** Thresholds passed today, after this answer. */
  claimed: number;
  gold: number;
  dust: number;
  shards: number;
}

/** The n-th threshold of 일일 누적 보상 (0-based), without end. */
export function dailyThreshold(n: number): number {
  const t = DAILY.thresholds;
  return n < t.length ? t[n] : t[t.length - 1] + DAILY.after * (n - t.length + 1);
}

export interface AnswerOutcome {
  /** Too fast: nothing happened. */
  ignored: boolean;
  /** Again: the monster blocked. */
  blocked: boolean;
  /** 끈기 kept the combo through this Again. */
  grit: boolean;
  /** Main hit (0 when blocked). */
  hit: number;
  crit: boolean;
  /** 연속 베기 extra hit, 0 when it did not trigger. */
  slash: number;
  /** 번개 강타 strike, 0 when it did not trigger. */
  lightning: number;
  /** 기억의 폭풍 raised this answer's damage. */
  storm: boolean;
  damage: number;
  kills: Kill[];
  /** Set when the answer hit a raid boss instead of the stage monster. */
  raid: RaidHit | null;
  expedition: ExpeditionGain | null;
  daily: DailyGain | null;
  gold: number;
  cores: number;
  dust: number;
  shards: number;
  xp: number;
  levelsGained: number;
  /** Chests this answer earned, per type (all zero when none). */
  chests: number[];
  /** The pet's own hit (0 when it did not strike) and which pet. */
  pet: number;
  petId: number;
  /** An egg hatched: its species, and whether it was one already met (XP instead). */
  hatched: { species: number; duplicate: boolean } | null;
  /** A pet reached a new evolution stage. */
  evolved: { species: number; stage: number } | null;
  /** Pets whose trip this answer completed. */
  tripsBack: number[];
}

const emptyOutcome = (): AnswerOutcome => ({
  ignored: false,
  blocked: false,
  grit: false,
  hit: 0,
  crit: false,
  slash: 0,
  lightning: 0,
  storm: false,
  damage: 0,
  kills: [],
  raid: null,
  expedition: null,
  daily: null,
  gold: 0,
  cores: 0,
  dust: 0,
  shards: 0,
  xp: 0,
  levelsGained: 0,
  chests: CHESTS.map(() => 0),
  pet: 0,
  petId: -1,
  hatched: null,
  evolved: null,
  tripsBack: [],
});

export interface AnswerResult {
  state: RaidState;
  gauges: RaidGauges;
  outcome: AnswerOutcome;
}

/** Counts a damaging answer towards today's expedition and grants the tiers it reaches. */
function countExpedition(s: RaidState, input: AnswerInput, out: AnswerOutcome): Expedition {
  if (input.deckId === undefined || input.day === undefined) return s.expedition;
  const e: Expedition =
    s.expedition.day === input.day ? s.expedition : { day: input.day, decks: [], claimed: 0, tally: {} };
  if (e.decks.includes(input.deckId)) return e;
  const key = String(input.deckId);
  const n = (e.tally[key] ?? 0) + 1;
  const done = n >= EXPEDITION.answersPerDeck;
  const tally = { ...e.tally };
  if (done) delete tally[key];
  else tally[key] = n;
  const decks = done ? [...e.decks, input.deckId] : e.decks;
  let claimed = e.claimed;
  const gain: ExpeditionGain = { decks: decks.length, shards: 0, gold: 0 };
  while (claimed < Math.min(decks.length, EXPEDITION.shards.length)) {
    gain.shards += EXPEDITION.shards[claimed];
    gain.gold += EXPEDITION.killsOfGold[claimed] * normalKillGold(s.stage);
    claimed++;
    if (EXPEDITION_CHEST_DECKS.includes(claimed)) out.chests[CHEST.silver]++;
  }
  if (gain.shards > 0) {
    out.expedition = gain;
    out.shards += gain.shards;
    out.gold += gain.gold;
  }
  return { day: e.day, decks, claimed, tally };
}

/** Counts a damaging answer towards today's 일일 누적 보상 and pays each threshold it passes. */
function countDaily(s: RaidState, input: AnswerInput, out: AnswerOutcome): Daily {
  if (input.day === undefined) return s.daily;
  const d: Daily = s.daily.day === input.day ? s.daily : { day: input.day, hits: 0, claimed: 0 };
  const hits = d.hits + 1;
  let claimed = d.claimed;
  const gain: DailyGain = { claimed, gold: 0, dust: 0, shards: 0 };
  while (hits >= dailyThreshold(claimed)) {
    gain.gold += (2 + claimed) * normalKillGold(s.stage);
    gain.dust += 3 + 2 * claimed;
    gain.shards += 1 + Math.floor(claimed / 2);
    if (claimed >= DAILY_CHESTS.silverFrom) out.chests[CHEST.silver]++;
    else if (DAILY_CHESTS.wood.includes(claimed)) out.chests[CHEST.wood]++;
    claimed++;
  }
  if (claimed > d.claimed) {
    gain.claimed = claimed;
    out.daily = gain;
    out.gold += gain.gold;
    out.dust += gain.dust;
    out.shards += gain.shards;
  }
  return { day: d.day, hits, claimed };
}

/**
 * A damaging answer's effect on the pets: XP for the one at the hero's side, the cracking egg
 * hatching, trips coming home. Egg cracks and trip progress are counted in `hits`, so taking the
 * answer back takes them back too.
 */
function petsAfterHit(
  s: RaidState,
  out: AnswerOutcome
): Pick<RaidState, 'petXp' | 'petHatched' | 'eggsHatched' | 'eggStart' | 'activePet' | 'activePetAt'> {
  const hits = s.hits + 1;
  let { petXp, petHatched, eggsHatched, eggStart, activePet, activePetAt } = s;
  const stages = PETS.map((p) => (petOwned(s, p.id) ? petLevel(s, p.id).stage : -1));
  const active = activePetOf(s);
  if (active >= 0) {
    petXp = petXp.slice();
    petXp[active] += PET.xpPerHit;
  }
  if (incubating(s) && hits - eggStart >= eggNeed(eggsHatched)) {
    const species = eggSpecies(eggsHatched);
    const duplicate = (petHatched[species] ?? 0) > 0;
    petHatched = petHatched.slice();
    petHatched[species]++;
    if (duplicate) {
      petXp = petXp === s.petXp ? petXp.slice() : petXp;
      petXp[species] += PET.duplicateXp;
    }
    out.hatched = { species, duplicate };
    eggsHatched++;
    eggStart = hits;
    // The first pet comes straight to the hero's side.
    if (active < 0) {
      activePet = species;
      activePetAt = s.activePetAt + 1;
    }
  }
  for (const p of PETS) {
    if (stages[p.id] >= 0 && petLevelInfo(petXp[p.id]).stage > stages[p.id]) {
      out.evolved = { species: p.id, stage: petLevelInfo(petXp[p.id]).stage };
    }
  }
  out.tripsBack = s.petTrips.filter((t) => t.startHits + t.need === hits).map((t) => t.species);
  return { petXp, petHatched, eggsHatched, eggStart, activePet, activePetAt };
}

/** The whole effect of one saved answer. */
export function resolveAnswer(s: RaidState, g: RaidGauges, input: AnswerInput): AnswerResult {
  const out = emptyOutcome();
  if (input.ms < RAID.minAnswerMs) {
    out.ignored = true;
    return { state: s, gauges: g, outcome: out };
  }
  const lv = (id: number) => skillLevel(s, id);

  if (input.rating === 'again') {
    out.blocked = true;
    const gritLv = lv(SKILL.grit);
    if (gritLv > 0 && g.combo > 0 && g.sinceGrit >= gritCooldown(gritLv)) {
      out.grit = true;
      return { state: s, gauges: { ...g, sinceGrit: 0 }, outcome: out };
    }
    return { state: s, gauges: { ...g, combo: 0, sinceGrit: g.sinceGrit + 1 }, outcome: out };
  }

  const comboFactor = 1 + Math.min(g.combo, comboCapFor(s)) * comboStepFor(s);
  out.crit = input.mature;
  const critFactor = out.crit ? critFactorFor(s) : 1;
  const stormLv = lv(SKILL.storm);
  out.storm = stormLv > 0 && g.storm > 0;
  const stormFactor = out.storm ? 1 + stormBonus(stormLv) : 1;
  out.hit = Math.max(
    1,
    Math.round(
      heroAttack(s) * RAID.rating[input.rating] * comboFactor * critFactor * stormFactor * damageFactorFor(s)
    )
  );

  const combo = g.combo + 1;
  const slashLv = lv(SKILL.doubleSlash);
  const skillFactor = 1 + growthBonus(s, 'skillDamage');
  if (slashLv > 0 && combo % SLASH_EVERY === 0) out.slash = Math.round(out.hit * slashPower(slashLv) * skillFactor);

  let charge = g.charge;
  const boltNeed = lightningChargeFor(s);
  if (boltNeed > 0) {
    if (charge >= boltNeed) {
      out.lightning = Math.round(out.hit * lightningPower(lv(SKILL.lightning)) * skillFactor);
      charge = 0;
    } else {
      charge++;
    }
  }
  // The pet at the hero's side strikes on every 3rd damaging answer.
  const pet = activePetOf(s);
  if (pet >= 0 && (s.hits + 1) % PET.strikeEvery === 0) {
    out.petId = pet;
    out.pet = Math.max(1, Math.round(heroAttack(s) * petStrikeFactor(petLevel(s, pet).level) * damageFactorFor(s)));
  }
  out.damage = out.hit + out.slash + out.lightning + out.pet;

  let storm = out.storm ? g.storm - 1 : g.storm;
  let stage = s.stage;
  let stageDamage = s.stageDamage;
  let { challenge, challengeClosed, raidBest, raidClears, endless } = s;
  const codex = new Set(s.codex);
  let speciesKills = s.speciesKills;
  out.gold = RAID.goldPerHit;
  let xp = RAID.xp[input.rating] + (out.crit ? RAID.xp.crit : 0);

  if (challenge) {
    // A raid boss takes this answer; the stage monster waits.
    const boss = bossDef(challenge.bossId);
    out.damage = Math.round(out.damage * bossDamageFactorFor(s));
    const damage = challenge.damage + out.damage;
    const answersLeft = challenge.answersLeft - 1;
    const won = damage >= boss.hp;
    const lost = !won && answersLeft <= 0;
    const inRoster = boss.id < RAID_BOSSES.length;
    const firstClear = won && inRoster && (raidClears[boss.id] ?? 0) === 0;
    const pay = won ? (firstClear ? boss.firstClear : boss.repeatClear) : null;
    // A failed attempt still pays a little, in proportion to the damage dealt (§9).
    const consolation = lost ? (CONSOLATION_SHARE * damage) / boss.hp : 0;
    const reward = {
      gold: Math.round(
        (pay ? pay.goldKills : boss.repeatClear.goldKills * consolation) * normalKillGold(stage)
      ),
      dust: Math.round(pay ? pay.dust : boss.repeatClear.dust * consolation),
      shards: pay ? pay.shards : 0,
      cores: pay ? pay.cores : 0,
    };
    out.raid = {
      bossId: boss.id,
      hpLeft: Math.max(0, boss.hp - damage),
      answersLeft,
      won,
      lost,
      firstClear,
      prevBest: inRoster ? s.raidBest[boss.id] ?? 0 : 0,
      attempt: inRoster ? s.raidAttempts[boss.id] ?? 0 : 0,
      reward,
    };
    out.gold += reward.gold;
    out.dust += reward.dust;
    out.shards += reward.shards;
    out.cores += reward.cores;
    if (won) {
      xp += RAID.xp.bossKill;
      if (firstClear) out.chests[boss.wall ? CHEST.gold : CHEST.silver]++;
      if (inRoster) {
        raidClears = raidClears.slice();
        raidClears[boss.id] = (raidClears[boss.id] ?? 0) + 1;
      } else {
        endless = Math.max(endless, boss.id - RAID_BOSSES.length + 1);
      }
      if (stormLv > 0) storm = STORM_ANSWERS;
    }
    if (won || lost) {
      raidBest = bestOf(s, boss.id, damage);
      challengeClosed = challenge.startedAt;
      challenge = null;
    } else {
      challenge = { ...challenge, answersLeft, damage };
    }
  } else {
    stageDamage += out.damage;
    const goldFactor = goldFactorFor(s);
    for (let hp = monsterHp(stage); stageDamage >= hp; hp = monsterHp(stage)) {
      stageDamage -= hp;
      const m = monsterOf(stage);
      const kill = { stage, speciesId: m.species.id, boss: m.boss, gold: Math.round(killGold(stage) * goldFactor) };
      out.kills.push(kill);
      out.gold += kill.gold;
      xp += m.boss ? RAID.xp.bossKill : RAID.xp.kill;
      if (m.boss) {
        out.chests[CHEST.wood]++;
        out.cores += RAID.coresPerBoss;
        out.dust += stageBossDust(stage);
        if (stormLv > 0) storm = STORM_ANSWERS;
      }
      codex.add(m.species.id);
      speciesKills = speciesKills === s.speciesKills ? speciesKills.slice() : speciesKills;
      speciesKills[m.species.id] = (speciesKills[m.species.id] ?? 0) + 1;
      stage++;
      codex.add(monsterOf(stage).species.id);
    }
  }
  const expedition = countExpedition(s, input, out);
  const daily = countDaily(s, input, out);
  out.xp = Math.round(xp * xpFactorFor(s));
  out.levelsGained = levelOf(s.xp + out.xp) - levelOf(s.xp);
  const pets = petsAfterHit(s, out);
  // 용사의 상자 derive from the level; reported here so the strip can announce them.
  out.chests[CHEST.hero] =
    Math.floor(levelOf(s.xp + out.xp) / HERO_CHEST_LEVELS) - Math.floor(levelOf(s.xp) / HERO_CHEST_LEVELS);

  const bossKills = out.kills.filter((k) => k.boss).length;
  return {
    state: {
      ...s,
      xp: s.xp + out.xp,
      goldEarned: s.goldEarned + out.gold,
      coresEarned: s.coresEarned + out.cores,
      dustEarned: s.dustEarned + out.dust,
      shardsEarned: s.shardsEarned + out.shards,
      stage,
      stageDamage,
      kills: s.kills + out.kills.length,
      bossKills: s.bossKills + bossKills,
      bestCombo: Math.max(s.bestCombo, combo),
      codex: codex.size === s.codex.length ? s.codex : [...codex].sort((a, b) => a - b),
      challenge,
      challengeClosed,
      raidBest,
      raidClears,
      endless,
      expedition,
      hits: s.hits + 1,
      speciesKills,
      daily,
      chestsEarned: out.chests.some((n, t) => n > 0 && t !== CHEST.hero)
        ? s.chestsEarned.map((n, t) => (t === CHEST.hero ? n : n + out.chests[t]))
        : s.chestsEarned,
      ...pets,
    },
    gauges: { combo, charge, sinceGrit: g.sinceGrit + 1, storm },
    outcome: out,
  };
}
