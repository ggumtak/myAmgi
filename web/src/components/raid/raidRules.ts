/**
 * 기억 레이드 rules (docs/RAID_SPEC.md §2 and §7). Pure functions over a plain record, so the
 * reviewer, the raid screen and the tests share one source of truth. Every number lives in
 * `RAID`; tune there.
 *
 * The raid sits on top of Anki: nothing here reads or changes scheduling. An answer only turns
 * into damage, gold and XP after the backend has saved it.
 */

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
  hpBase: 400,
  hpGrowth: 1.003,
  bossEvery: 5,
  bossHpFactor: 4,

  goldBase: 10,
  goldGrowth: 1.003,
  bossGoldFactor: 6,
  goldPerHit: 1,
  coresPerBoss: 1,

  xp: { hard: 6, good: 10, easy: 12, crit: 10, kill: 15, bossKill: 80 },
  levelXpBase: 80,
  levelXpExp: 1.6,
  attackPerLevel: 2,

  weaponBase: [10, 26, 62, 140, 310, 680],
  plusStep: 0.12,
  maxPlus: 10,
  upgradeBase: 400,
  upgradeFormGrowth: 1.9,
  upgradePlusGrowth: 1.22,
  evolveCores: [1, 2, 3, 5, 8],
  evolveGoldFactor: 3,

  regionStages: 20,
  jobLevels: [1, 10, 30, 60, 100],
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
    skills: SKILLS.map(() => 0),
    skillResets: 0,
  };
}

export const gold = (s: RaidState) => Math.max(0, s.goldEarned - s.goldSpent);
export const cores = (s: RaidState) => Math.max(0, s.coresEarned - s.coresSpent);

// --- Hero ---------------------------------------------------------------------------------

/** XP needed to go from level `level` to `level + 1`. */
export const xpToNext = (level: number) => Math.round(RAID.levelXpBase * level ** RAID.levelXpExp);

export interface LevelInfo {
  level: number;
  /** XP gathered inside the current level. */
  into: number;
  /** XP the current level needs in total. */
  need: number;
}

export function levelInfo(xp: number): LevelInfo {
  let level = 1;
  let rest = Math.max(0, xp);
  for (let need = xpToNext(level); rest >= need; need = xpToNext(level)) {
    rest -= need;
    level++;
  }
  return { level, into: rest, need: xpToNext(level) };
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

export const weaponAttack = (form: number, plus: number) =>
  RAID.weaponBase[form] * (1 + RAID.plusStep * plus);

/** Attack before rating, combo and crit: weapon + level. Shown rounded on the raid screen. */
export const heroAttack = (s: RaidState) =>
  weaponAttack(s.weaponForm, s.weaponPlus) + levelOf(s.xp) * RAID.attackPerLevel;

export const weaponLabel = (s: Pick<RaidState, 'weaponForm' | 'weaponPlus'>) =>
  `${WEAPON_NAMES[s.weaponForm]} +${s.weaponPlus}`;

export const upgradeCost = (form: number, plus: number) =>
  Math.round(RAID.upgradeBase * RAID.upgradeFormGrowth ** form * RAID.upgradePlusGrowth ** plus);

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
  const hp = Math.round(RAID.hpBase * RAID.hpGrowth ** (stage - 1));
  return isBossStage(stage) ? hp * RAID.bossHpFactor : hp;
}

export function killGold(stage: number): number {
  const g = Math.round(RAID.goldBase * RAID.goldGrowth ** (stage - 1));
  return isBossStage(stage) ? g * RAID.bossGoldFactor : g;
}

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

/** Skill points earned: one per level gained. */
export const skillPointsEarned = (s: RaidState) => levelOf(s.xp) - 1;
export const skillPointsSpent = (s: RaidState) => s.skills.reduce((a, b) => a + b, 0);
export const skillPointsFree = (s: RaidState) => Math.max(0, skillPointsEarned(s) - skillPointsSpent(s));

/** A skill's level as it acts in battle: 0 while its job tier is not reached. */
export function skillLevel(s: RaidState, id: number): number {
  return jobTier(levelOf(s.xp)) >= SKILLS[id].tier ? s.skills[id] ?? 0 : 0;
}

export function canLearn(s: RaidState, id: number): boolean {
  return (
    skillPointsFree(s) > 0 &&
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

// --- One answer -----------------------------------------------------------------------------

/** Per-session gauges (not persisted, spec §7). */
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
}

export interface Kill {
  stage: number;
  speciesId: number;
  boss: boolean;
  gold: number;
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
  gold: number;
  cores: number;
  xp: number;
  levelsGained: number;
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
  gold: 0,
  cores: 0,
  xp: 0,
  levelsGained: 0,
});

export interface AnswerResult {
  state: RaidState;
  gauges: RaidGauges;
  outcome: AnswerOutcome;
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

  const comboFactor = 1 + Math.min(g.combo, comboCapOf(lv(SKILL.aura))) * RAID.comboStep;
  out.crit = input.mature;
  const critFactor = out.crit ? critFactorOf(lv(SKILL.weakSpot)) : 1;
  const stormLv = lv(SKILL.storm);
  out.storm = stormLv > 0 && g.storm > 0;
  const stormFactor = out.storm ? 1 + stormBonus(stormLv) : 1;
  out.hit = Math.max(
    1,
    Math.round(heroAttack(s) * RAID.rating[input.rating] * comboFactor * critFactor * stormFactor)
  );

  const combo = g.combo + 1;
  const slashLv = lv(SKILL.doubleSlash);
  if (slashLv > 0 && combo % SLASH_EVERY === 0) out.slash = Math.round(out.hit * slashPower(slashLv));

  let charge = g.charge;
  const boltLv = lv(SKILL.lightning);
  if (boltLv > 0) {
    if (charge >= lightningCharge(boltLv)) {
      out.lightning = Math.round(out.hit * lightningPower(boltLv));
      charge = 0;
    } else {
      charge++;
    }
  }
  out.damage = out.hit + out.slash + out.lightning;

  let storm = out.storm ? g.storm - 1 : g.storm;
  let stage = s.stage;
  let stageDamage = s.stageDamage + out.damage;
  const codex = new Set(s.codex);
  const goldFactor = 1 + goldBonus(lv(SKILL.goldenHand));
  out.gold = RAID.goldPerHit;
  out.xp = RAID.xp[input.rating] + (out.crit ? RAID.xp.crit : 0);
  for (let hp = monsterHp(stage); stageDamage >= hp; hp = monsterHp(stage)) {
    stageDamage -= hp;
    const m = monsterOf(stage);
    const kill = { stage, speciesId: m.species.id, boss: m.boss, gold: Math.round(killGold(stage) * goldFactor) };
    out.kills.push(kill);
    out.gold += kill.gold;
    out.xp += m.boss ? RAID.xp.bossKill : RAID.xp.kill;
    if (m.boss) {
      out.cores += RAID.coresPerBoss;
      if (stormLv > 0) storm = STORM_ANSWERS;
    }
    codex.add(m.species.id);
    stage++;
    codex.add(monsterOf(stage).species.id);
  }
  out.levelsGained = levelOf(s.xp + out.xp) - levelOf(s.xp);

  const bossKills = out.kills.filter((k) => k.boss).length;
  return {
    state: {
      ...s,
      xp: s.xp + out.xp,
      goldEarned: s.goldEarned + out.gold,
      coresEarned: s.coresEarned + out.cores,
      stage,
      stageDamage,
      kills: s.kills + out.kills.length,
      bossKills: s.bossKills + bossKills,
      bestCombo: Math.max(s.bestCombo, combo),
      codex: codex.size === s.codex.length ? s.codex : [...codex].sort((a, b) => a - b),
    },
    gauges: { combo, charge, sinceGrit: g.sinceGrit + 1, storm },
    outcome: out,
  };
}
