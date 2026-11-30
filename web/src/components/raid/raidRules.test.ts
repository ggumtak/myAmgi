import { describe, expect, it } from 'vitest';
import { RAID_BOSSES, RELICS, RUNES, STATS, isWallBoss, statEffectValue } from './raidBosses';
import {
  AURA_MIN_COMBO,
  RAID,
  SKILL,
  SKILLS,
  abandonChallenge,
  bossDef,
  canChallenge,
  canForge,
  combatPower,
  dailyThreshold,
  forge,
  forgeAction,
  gold,
  heroAttack,
  heroTitle,
  initialRaidState,
  jobTier,
  killGold,
  levelInfo,
  masteryInfo,
  monsterHp,
  monsterOf,
  newGauges,
  nextBossId,
  raiseRelic,
  raiseStat,
  regionOf,
  relicCap,
  relicLevel,
  resetSkills,
  resetStats,
  resolveAnswer,
  stageBossDust,
  startChallenge,
  statPointsEarned,
  statPointsFree,
  upgradeCost,
  weaponAttack,
  xpToNext,
  type AnswerInput,
  type RaidGauges,
  type RaidState,
} from './raidRules';
import { spendSensibly } from './raidSim';

const good: AnswerInput = { rating: 'good', mature: false, ms: 5000 };
const xpForLevel = (level: number) => {
  let xp = 0;
  for (let l = 1; l < level; l++) xp += xpToNext(l);
  return xp;
};
const withSkills = (s: RaidState, skills: Partial<Record<number, number>>, level = 130): RaidState => ({
  ...s,
  xp: xpForLevel(level),
  skills: s.skills.map((_, i) => skills[i] ?? 0),
});
const hit = (s: RaidState, g: RaidGauges, input: Partial<AnswerInput> = {}) =>
  resolveAnswer(s, g, { ...good, ...input });

describe('damage of one answer', () => {
  const base = withSkills(initialRaidState(), {}, 1);

  it('follows attack × rating × combo × crit', () => {
    const attack = heroAttack(base);
    expect(attack).toBe(10 + RAID.attackPerLevel);
    expect(hit(base, newGauges()).outcome.hit).toBe(Math.round(attack));
    expect(hit(base, newGauges(), { rating: 'hard' }).outcome.hit).toBe(Math.round(attack * 0.6));
    expect(hit(base, newGauges(), { rating: 'easy' }).outcome.hit).toBe(Math.round(attack * 1.25));
    expect(hit(base, { ...newGauges(), combo: 10 }).outcome.hit).toBe(Math.round(attack * 1.2));
    expect(hit(base, { ...newGauges(), combo: 99 }).outcome.hit).toBe(Math.round(attack * 1.6));
    const crit = hit(base, newGauges(), { mature: true }).outcome;
    expect(crit.crit).toBe(true);
    expect(crit.hit).toBe(Math.round(attack * 2));
  });

  it('blocks Again without any loss and resets the combo', () => {
    const r = hit(base, { ...newGauges(), combo: 7 }, { rating: 'again' });
    expect(r.outcome.blocked).toBe(true);
    expect(r.state).toBe(base);
    expect(r.gauges.combo).toBe(0);
  });

  it('ignores answers faster than 1.2 s: no reward, combo neither up nor reset', () => {
    const g = { ...newGauges(), combo: 4 };
    for (const rating of ['good', 'again'] as const) {
      const r = hit(base, g, { rating, ms: 1199 });
      expect(r.outcome.ignored).toBe(true);
      expect(r.state).toBe(base);
      expect(r.gauges).toBe(g);
    }
  });

  it('gives XP and gold per hit, and overkill carries into the next monster', () => {
    const s = { ...base, stageDamage: monsterHp(1) - 1 };
    const r = hit(s, newGauges());
    expect(r.outcome.kills).toHaveLength(1);
    expect(r.state.stage).toBe(2);
    expect(r.state.stageDamage).toBe(r.outcome.hit - 1);
    expect(r.outcome.gold).toBe(1 + killGold(1));
    expect(r.outcome.xp).toBe(10 + 15);
    expect(r.state.codex).toContain(monsterOf(2).species.id);
    expect(r.state.speciesKills[monsterOf(1).species.id]).toBe(1);
    expect(r.state.hits).toBe(1);
  });
});

describe('stages, monsters and regions', () => {
  it('ramps the first stages, then follows the curve; bosses ×4 every 5th stage', () => {
    expect(monsterHp(1)).toBe(Math.round(RAID.hpBase * RAID.earlyHpShare));
    expect(monsterHp(RAID.earlyStages + 1)).toBe(Math.round(RAID.hpBase * RAID.hpGrowth ** RAID.earlyStages));
    expect(monsterHp(25)).toBe(4 * Math.round(RAID.hpBase * RAID.hpGrowth ** 24));
    expect(killGold(25)).toBe(8 * killGold(24) * (killGold(25) / (8 * killGold(24))));
    expect(killGold(25)).toBe(RAID.bossGoldFactor * Math.round(RAID.goldBase * RAID.goldGrowth ** 24));
    expect(stageBossDust(15)).toBe(0);
    expect(stageBossDust(20)).toBe(1 + Math.floor(20 / RAID.stageBossDustStep));
    expect(stageBossDust(21)).toBe(0);
  });

  it('cycles 10 species and 5 bosses with a tier mark per full pass', () => {
    expect(monsterOf(1).name).toBe('슬라임');
    expect(monsterOf(5).boss).toBe(true);
    expect(monsterOf(5).name).toBe('대왕 슬라임');
    const second = Array.from({ length: 40 }, (_, i) => monsterOf(i + 1)).find((m) => m.tier === 1 && !m.boss);
    expect(second?.name).toBe('슬라임 Ⅱ');
    expect(regionOf(1).name).toBe('잊힌 숲');
    expect(regionOf(21).name).toBe('메아리 동굴');
    expect(regionOf(101).name).toBe('잊힌 숲 Ⅱ');
  });
});

describe('hero and forge', () => {
  it('levels on a straight XP line without a cap, with titles and job tiers', () => {
    expect(xpToNext(1)).toBe(80);
    expect(xpToNext(10)).toBe(RAID.levelXpBase + 10 * RAID.levelXpStep);
    expect(levelInfo(79).level).toBe(1);
    expect(levelInfo(80).level).toBe(2);
    for (const l of [2, 3, 57, 150, 999]) {
      expect(levelInfo(xpForLevel(l)).level).toBe(l);
      expect(levelInfo(xpForLevel(l) - 1).level).toBe(l - 1);
    }
    expect(heroTitle(150)).toMatch(/단$/);
    const [, a, b, c, d] = RAID.jobLevels;
    expect([1, a - 1, a, b, c, d, 999].map(jobTier)).toEqual([0, 0, 1, 2, 3, 4, 4]);
  });

  it('upgrades for gold and evolves at +10 with cores', () => {
    expect(weaponAttack(1, 5)).toBeCloseTo(26 * 1.6);
    expect(upgradeCost(1, 3)).toBe(Math.round(400 * 1.9 * 1.22 ** 3));
    expect(upgradeCost(0, 0)).toBe(Math.round(400 * RAID.earlyUpgradeShare[0]));
    const at10: RaidState = { ...initialRaidState(), weaponPlus: 10, goldEarned: 1e9 };
    expect(forgeAction(at10)).toEqual({ kind: 'evolve', gold: RAID.evolveGoldFactor * upgradeCost(0, 9), cores: 1 });
    expect(canForge(at10)).toBe(false);
    const evolved = forge({ ...at10, coresEarned: 1 });
    expect([evolved.weaponForm, evolved.weaponPlus, evolved.coresSpent]).toEqual([1, 0, 1]);
    const last: RaidState = { ...initialRaidState(), weaponForm: 5, weaponPlus: 10, goldEarned: 1e12 };
    expect(forge(last).weaponPlus).toBe(11);
    // Past +10 of the last form each plus multiplies attack and cost.
    expect(weaponAttack(5, 12) / weaponAttack(5, 11)).toBeCloseTo(RAID.lastFormPlusGrowth);
    expect(upgradeCost(5, 12) / upgradeCost(5, 11)).toBeCloseTo(RAID.lastFormCostGrowth, 2);
  });

  it('raises 전투력 with every growth step', () => {
    const s: RaidState = { ...initialRaidState(), goldEarned: 1e6 };
    expect(combatPower(forge(s))).toBeGreaterThan(combatPower(s));
    expect(combatPower({ ...s, hits: 10_000 })).toBeGreaterThan(combatPower(s));
  });
});

describe('skills', () => {
  const s0 = initialRaidState();

  it('연속 베기: every 5th combo answer adds 60% + 8%/level', () => {
    const s = withSkills(s0, { [SKILL.doubleSlash]: 3 });
    const r = hit(s, { ...newGauges(), combo: 4 });
    expect(r.outcome.slash).toBe(Math.round(r.outcome.hit * (0.6 + 0.24)));
    expect(hit(s, { ...newGauges(), combo: 5 }).outcome.slash).toBe(0);
    // A new hero knows it from the start.
    expect(s0.skills[SKILL.doubleSlash]).toBe(1);
  });

  it('급소 간파: crit ×(2 + 0.1/level)', () => {
    const s = withSkills(s0, { [SKILL.weakSpot]: 10 });
    const plain = hit(s, newGauges()).outcome.hit;
    expect(hit(s, newGauges(), { mature: true }).outcome.hit).toBe(Math.round(plain * 3));
  });

  it('황금 손: kill gold +4%/level', () => {
    const s = { ...withSkills(s0, { [SKILL.goldenHand]: 5 }), stage: 30, stageDamage: monsterHp(30) - 1 };
    expect(hit(s, newGauges()).outcome.kills[0].gold).toBe(Math.round(killGold(30) * 1.2));
  });

  it('집중의 오라: combo cap +2/level', () => {
    const s = withSkills(s0, { [SKILL.aura]: 5 });
    const plain = withSkills(s0, {});
    expect(hit(s, { ...newGauges(), combo: 40 }).outcome.hit).toBeGreaterThan(hit(plain, { ...newGauges(), combo: 40 }).outcome.hit);
    expect(AURA_MIN_COMBO).toBe(10);
  });

  it('끈기: once per (12 − level/2) answers an Again keeps the combo', () => {
    const s = withSkills(s0, { [SKILL.grit]: 4 });
    let g: RaidGauges = { ...newGauges(), combo: 6 };
    let r = hit(s, g, { rating: 'again' });
    expect(r.outcome.grit).toBe(true);
    expect(r.gauges.combo).toBe(6);
    g = r.gauges;
    for (let i = 0; i < 9; i++) g = hit(s, g).gauges;
    expect(hit(s, g, { rating: 'again' }).outcome.grit).toBe(false);
    g = hit(s, g).gauges;
    r = hit(s, { ...g, combo: 3 }, { rating: 'again' });
    expect(r.outcome.grit).toBe(true);
  });

  it('번개 강타: the gauge fills per hit and the next hit at 20 − level/2 strikes 400% + 30%/level', () => {
    const s = withSkills(s0, { [SKILL.lightning]: 4 });
    let g = newGauges();
    let strikes = 0;
    for (let i = 0; i < 18; i++) {
      const r = hit(s, g);
      if (r.outcome.lightning) strikes++;
      g = r.gauges;
    }
    expect(strikes).toBe(0);
    expect(g.charge).toBe(18);
    const r = hit(s, g);
    expect(r.outcome.lightning).toBe(Math.round(r.outcome.hit * (4 + 1.2)));
    expect(r.gauges.charge).toBe(0);
    // Again neither fills nor releases it.
    expect(hit(s, { ...g }, { rating: 'again' }).gauges.charge).toBe(18);
  });

  it('기억의 폭풍: after a stage boss, the next 10 hits deal +50% + 5%/level', () => {
    const s = { ...withSkills(s0, { [SKILL.storm]: 2 }), stage: 5, stageDamage: monsterHp(5) - 1 };
    const kill = hit(s, newGauges());
    expect(kill.gauges.storm).toBe(10);
    const next = hit(kill.state, kill.gauges);
    expect(next.outcome.storm).toBe(true);
    expect(next.gauges.storm).toBe(9);
  });

  it('only acts once its job tier is reached, and a reset refunds points for gold', () => {
    const low = { ...initialRaidState(), skills: SKILLS.map(() => 0).map((_, i) => (i === SKILL.lightning ? 5 : 0)) };
    expect(hit(low, { ...newGauges(), charge: 99 }).outcome.lightning).toBe(0);
    const s = { ...withSkills(s0, { [SKILL.weakSpot]: 3 }, 20), goldEarned: 1e6 };
    const reset = resetSkills(s);
    expect(reset.skills.every((x) => x === 0)).toBe(true);
    expect(reset.skillResets).toBe(1);
    expect(gold(reset)).toBeLessThan(gold(s));
  });
});

describe('runes, relics, mastery and the codex', () => {
  it('runes and relics feed attack and crit', () => {
    const s = initialRaidState();
    const rune = { ...s, runes: RUNES.map((r) => (r.kind === 'attack' ? 10 : 0)) };
    expect(heroAttack(rune)).toBeCloseTo(heroAttack(s) * 1.3);
    const relicBoss = RAID_BOSSES.find((b) => b.relicId === 0)!;
    const cleared: RaidState = { ...s, raidClears: s.raidClears.map((_, i) => (i === relicBoss.id ? 1 : 0)), shardsEarned: 1e6 };
    expect(relicLevel(cleared, 0)).toBe(1);
    let raised = cleared;
    for (let i = 0; i < 30; i++) raised = raiseRelic(raised, 0);
    expect(relicLevel(raised, 0)).toBe(relicCap(cleared, 0));
    expect(RELICS.length).toBeGreaterThanOrEqual(6);
  });

  it('mastery grows without end from hits; codex milestones give small bonuses', () => {
    expect(masteryInfo(0).level).toBe(0);
    expect(masteryInfo(40).level).toBe(1);
    expect(masteryInfo(1_000_000).level).toBeGreaterThan(400);
    const s = initialRaidState();
    const kills = { ...s, speciesKills: s.speciesKills.map((_, i) => (i === 0 ? 50 : 0)) };
    expect(heroAttack(kills)).toBeCloseTo(heroAttack(s) * 1.02);
  });

  it('pays 일일 누적 보상 at 30 / 60 / 100 / 150 / 200 / 300 and every 100 after, without end', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(dailyThreshold)).toEqual([30, 60, 100, 150, 200, 300, 400, 500]);
    let s = initialRaidState();
    let g = newGauges();
    const paid: number[] = [];
    for (let i = 1; i <= 420; i++) {
      const r = hit(s, g, { day: 3 });
      if (r.outcome.daily) paid.push(i);
      s = r.state;
      g = r.gauges;
    }
    expect(paid).toEqual([30, 60, 100, 150, 200, 300, 400]);
    expect(hit(s, g, { day: 4 }).state.daily).toEqual({ day: 4, hits: 1, claimed: 0 });
  });

  it('counts 원정 보너스 once 10 hits were given in a top-level deck', () => {
    let s = initialRaidState();
    let g = newGauges();
    const gains = [];
    for (const deck of [1, 2, 3]) {
      for (let i = 0; i < 10; i++) {
        const r = hit(s, g, { deckId: deck, day: 9 });
        if (r.outcome.expedition) gains.push(r.outcome.expedition);
        s = r.state;
        g = r.gauges;
      }
    }
    expect(gains.map((e) => [e.decks, e.shards])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
    expect(s.expedition.decks).toEqual([1, 2, 3]);
  });
});

describe('raid boss challenges', () => {
  it('opens bosses in order, pays a first clear once and the repeat share after', () => {
    const s = { ...initialRaidState(), xp: xpForLevel(60), goldEarned: 1e6 };
    expect(canChallenge(s, 1)).toBe(false);
    let armed = startChallenge(s, 0, 100);
    expect(canChallenge(armed, 0)).toBe(false);
    armed = { ...armed, challenge: { ...armed.challenge!, damage: RAID_BOSSES[0].hp - 1 } };
    const win = hit(armed, newGauges());
    expect(win.outcome.raid?.won).toBe(true);
    expect(win.outcome.raid?.firstClear).toBe(true);
    expect(win.state.raidClears[0]).toBe(1);
    expect(win.state.raidBest[0]).toBe(1000);
    expect(win.state.challenge).toBeNull();
    expect(win.state.stage).toBe(s.stage); // the stage waited
    expect(win.outcome.dust).toBe(RAID_BOSSES[0].firstClear.dust);
    expect(nextBossId(win.state)).toBe(1);
    const again = startChallenge(win.state, 0, 200);
    const second = hit({ ...again, challenge: { ...again.challenge!, damage: RAID_BOSSES[0].hp } }, newGauges());
    expect(second.outcome.raid?.firstClear).toBe(false);
    expect(second.outcome.dust).toBe(RAID_BOSSES[0].repeatClear.dust);
  });

  it('records the best result of a lost attempt and pays a small consolation', () => {
    const s = startChallenge(initialRaidState(), 0, 5);
    const last = { ...s, challenge: { ...s.challenge!, answersLeft: 1, damage: Math.floor(RAID_BOSSES[0].hp / 2) } };
    const lost = hit(last, newGauges());
    expect(lost.outcome.raid?.lost).toBe(true);
    expect(lost.state.raidBest[0]).toBeGreaterThanOrEqual(500);
    expect(lost.outcome.raid?.reward.dust).toBeGreaterThanOrEqual(0);
    expect(lost.state.challengeClosed).toBe(5);
    const quit = abandonChallenge(startChallenge(lost.state, 0, 9));
    expect(quit.challenge).toBeNull();
    expect(quit.challengeClosed).toBe(9);
  });

  it('marks every 5th boss a 관문 보스 with a bigger haul, and goes on as 무한 레이드', () => {
    expect(RAID_BOSSES.length).toBeGreaterThanOrEqual(40);
    expect(RAID_BOSSES.filter((b) => b.wall).map((b) => b.id + 1)).toEqual(
      RAID_BOSSES.filter((b) => isWallBoss(b.id)).map((b) => b.id + 1)
    );
    const wall = RAID_BOSSES[4];
    expect(wall.wall).toBe(true);
    expect(wall.relicId).toBeDefined();
    expect(wall.firstClear.goldKills).toBe(3 * RAID_BOSSES[3].firstClear.goldKills);
    for (let i = 1; i < RAID_BOSSES.length; i++) expect(RAID_BOSSES[i].hp).toBeGreaterThanOrEqual(RAID_BOSSES[i - 1].hp);
    const endless = bossDef(RAID_BOSSES.length + 1);
    expect(endless.name).toBe('무한 레이드 2단계');
    expect(endless.hp).toBe(Math.round(RAID_BOSSES[RAID_BOSSES.length - 1].hp * 1.4 ** 2));
  });
});

describe('pacing (spec §2)', () => {
  /** Answers per normal monster over 2,000 Good answers, in windows of ten monsters. */
  const run = (buy: boolean) => {
    let s = initialRaidState();
    let g = newGauges();
    const per: number[] = [];
    let since = 0;
    for (let i = 0; i < 2000; i++) {
      const r = hit(s, g);
      s = r.state;
      g = r.gauges;
      since++;
      for (const k of r.outcome.kills) {
        if (!k.boss) per.push(since);
        since = 0;
      }
      if (buy) s = spendSensibly(s);
    }
    const windows: number[] = [];
    for (let i = 0; i + 10 <= per.length; i += 10) windows.push(per.slice(i, i + 10).reduce((a, b) => a + b, 0) / 10);
    return { windows, mean: per.reduce((a, b) => a + b, 0) / per.length };
  };

  it('2,000 Good answers, buying whenever affordable and learning skills as points arrive, keep 6–14 answers per monster', () => {
    const { windows, mean } = run(true);
    expect(windows.length).toBeGreaterThan(5);
    expect(Math.min(...windows)).toBeGreaterThanOrEqual(6);
    expect(Math.max(...windows)).toBeLessThanOrEqual(14);
    expect(mean).toBeGreaterThanOrEqual(6);
    expect(mean).toBeLessThanOrEqual(14);
  });

  it('a neglected weapon makes monsters noticeably slower', () => {
    const kept = run(true).windows;
    const neglected = run(false).windows;
    expect(neglected[neglected.length - 1]).toBeGreaterThan(1.2 * kept[kept.length - 1]);
  });
});

describe('stats (§11)', () => {
  it('earns 3 points per level gained and spends them one stat at a time', () => {
    const s: RaidState = { ...initialRaidState(), xp: xpForLevel(11) };
    expect(statPointsEarned(s)).toBe(30);
    const strong = raiseStat(s, 0, 10);
    expect(statPointsFree(strong)).toBe(20);
    expect(raiseStat(strong, 1, 99).stats).toEqual([10, 20, 0, 0]);
    expect(raiseStat({ ...s, stats: [30, 0, 0, 0] }, 2)).toEqual({ ...s, stats: [30, 0, 0, 0] });
  });

  it('feeds each stat into its effects', () => {
    const s: RaidState = { ...initialRaidState(), xp: xpForLevel(101) };
    const base = { ...s };
    expect(heroAttack({ ...s, stats: [100, 0, 0, 0] })).toBeCloseTo(heroAttack(base) * (1 + statEffectValue(STATS[0].effects[0], 100)));
    const lucky = { ...s, stats: [0, 0, 0, 100] };
    expect(hit(lucky, newGauges(), { mature: true }).outcome.hit).toBeGreaterThan(hit(base, newGauges(), { mature: true }).outcome.hit);
    const smart = withSkills({ ...s, stats: [0, 0, 100, 0] }, { [SKILL.doubleSlash]: 5 });
    const plain = withSkills(s, { [SKILL.doubleSlash]: 5 });
    const g = { ...newGauges(), combo: 4 };
    expect(hit(smart, g).outcome.slash).toBeGreaterThan(hit(plain, g).outcome.slash);
    expect(hit(smart, g).outcome.hit).toBe(hit(plain, g).outcome.hit);
    expect(combatPower({ ...s, stats: [100, 0, 0, 0] })).toBeGreaterThan(combatPower(base));
  });

  it('makes the first points felt, flattens later, and keeps the middle months where 0.2%/point was', () => {
    const atk = STATS[0].effects[0];
    const gain = (from: number, n: number) => statEffectValue(atk, from + n) - statEffectValue(atk, from);
    expect(gain(0, 5)).toBeGreaterThanOrEqual(0.03);
    expect(statEffectValue(atk, 20)).toBeGreaterThanOrEqual(0.08);
    for (const from of [0, 20, 100, 300]) expect(gain(from + 5, 5)).toBeLessThan(gain(from, 5));
    expect(gain(1000, 5)).toBeGreaterThan(0);
    // About two months of evenly spread points: where the old straight line was.
    expect(Math.abs(statEffectValue(atk, 93) - 93 * 0.002)).toBeLessThan(0.01);
  });

  it('resets for gold and refunds every point', () => {
    const s: RaidState = { ...initialRaidState(), xp: xpForLevel(11), goldEarned: 1e6, stats: [5, 5, 5, 5] };
    const r = resetStats(s);
    expect(r.stats).toEqual([0, 0, 0, 0]);
    expect(r.statResets).toBe(1);
    expect(statPointsFree(r)).toBe(30);
    expect(gold(r)).toBeLessThan(gold(s));
  });
});
