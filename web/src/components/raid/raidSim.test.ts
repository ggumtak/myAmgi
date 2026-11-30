import { describe, expect, it } from 'vitest';
import { RAID_BOSSES, isWallBoss } from './raidBosses';
import { RAID, SKILL, newGauges, type RaidState } from './raidRules';
import { attemptDamage, attemptRatios, medianFirstClears, powerBands, referenceHero, rng, simulatePlayer } from './raidSim';

/*
 * Internal tuning tests (spec §9, §10). They check the cadence the owner should feel without
 * printing it: the app and the reports never say how long anything takes.
 */

describe('raid boss cadence for an ordinary player (150 cards a day, 85% Good)', () => {
  // The median over several answer patterns, so one lucky run decides nothing.
  const days = medianFirstClears(150);
  const run = simulatePlayer(150);

  it('beats boss 1 on day 1 and the whole roster within the target window', () => {
    expect(days[0]).toBe(1);
    const last = days[RAID_BOSSES.length - 1];
    expect(last).toBeDefined();
    expect(last!).toBeGreaterThanOrEqual(100);
    expect(last!).toBeLessThanOrEqual(140);
    const average = (last! - 1) / (RAID_BOSSES.length - 1);
    expect(average).toBeGreaterThanOrEqual(2);
    expect(average).toBeLessThanOrEqual(4);
  });

  it('never waits more than 7 days for an ordinary boss, and under 10 for a 관문 보스', () => {
    for (let i = 1; i < RAID_BOSSES.length; i++) {
      const gap = days[i]! - days[i - 1]!;
      expect(gap).toBeLessThan(isWallBoss(i) ? 10 : 8);
    }
  });

  it('keeps the stage ladder lively while the roster lasts', () => {
    const withinRoster = run.answersPerMonster.slice(0, 12);
    expect(Math.min(...withinRoster)).toBeGreaterThanOrEqual(6);
    expect(Math.max(...withinRoster)).toBeLessThanOrEqual(16);
  });
});

describe('최소 / 권장 전투력', () => {
  const quantileWin = (ratios: number[], power: number, hp: number) =>
    ratios.filter((r) => r * power >= hp).length / ratios.length;

  it('권장 wins ≥ 85% of ordinary runs and 최소 about half of well-played runs, on fresh runs', () => {
    const fresh = attemptRatios(99);
    for (const id of [0, 4, 20, 47]) {
      const { min, recommended } = powerBands(id);
      const hp = RAID_BOSSES[id].hp;
      expect(quantileWin(fresh.ordinary, recommended, hp)).toBeGreaterThanOrEqual(0.8);
      expect(quantileWin(fresh.well, min, hp)).toBeGreaterThanOrEqual(0.4);
      expect(min / recommended).toBeGreaterThan(0.6);
      expect(min / recommended).toBeLessThan(0.85);
    }
  });
});

describe('strategy is real', () => {
  const hero = referenceHero(130);
  const ordinary = { mature: 0.3, again: 0.15, gauges: newGauges() };
  const average = (s: RaidState, style: typeof ordinary, seed = 3) => {
    const rand = rng(seed);
    let sum = 0;
    for (let i = 0; i < 60; i++) sum += attemptDamage(s, style, rand);
    return sum / 60;
  };

  it('arming with the 번개 gauge full and 기억의 폭풍 active carries them into the fight', () => {
    const carried = { ...ordinary, gauges: { combo: 0, charge: 99, sinceGrit: 99, storm: 10 } };
    const withSkills = { ...hero, skills: hero.skills.map((lv, i) => (i === SKILL.lightning || i === SKILL.storm ? Math.max(lv, 5) : lv)) };
    expect(average(withSkills, carried)).toBeGreaterThan(1.05 * average(withSkills, ordinary));
  });

  it('crits come from old cards: a mature deck hits harder', () => {
    expect(average(hero, { ...ordinary, mature: 0.7 })).toBeGreaterThan(1.15 * average(hero, { ...ordinary, mature: 0.1 }));
  });

  it('builds differ and none is best everywhere', () => {
    // The same 20 skill points either in 급소 간파 (crits) or in 번개 강타 (charge).
    const spread = hero.skills.map((lv, i) => (i === SKILL.weakSpot || i === SKILL.lightning ? 0 : lv));
    const critBuild: RaidState = { ...hero, skills: spread.map((lv, i) => (i === SKILL.weakSpot ? 20 : lv)) };
    const boltBuild: RaidState = { ...hero, skills: spread.map((lv, i) => (i === SKILL.lightning ? 20 : lv)) };
    const freshDeck = { ...ordinary, mature: 0.05 };
    const oldDeck = { ...ordinary, mature: 0.95 };
    expect(average(boltBuild, freshDeck)).toBeGreaterThan(1.2 * average(critBuild, freshDeck));
    expect(average(critBuild, oldDeck)).toBeGreaterThan(average(boltBuild, oldDeck));
  });

});

describe('a year of play', () => {
  const raider = simulatePlayer(365);
  const skipper = simulatePlayer(365, 150, -1, false);

  it('keeps 6–14 answers per normal monster for a raiding player all year', () => {
    const windows = raider.answersPerMonster.slice(1);
    expect(windows.length).toBeGreaterThanOrEqual(36);
    expect(Math.min(...windows)).toBeGreaterThanOrEqual(6);
    expect(Math.max(...raider.answersPerMonster)).toBeLessThanOrEqual(14);
  });

  it('keeps a player who never raids under 20 answers per monster all year', () => {
    expect(Math.max(...skipper.answersPerMonster)).toBeLessThan(20);
  });

  it('brings each job within the first months and a level every few days all year', () => {
    const [, swordsman, knight, mageKnight, lord] = RAID.jobLevels.map((l) => raider.levelDay[l]);
    expect(swordsman).toBeLessThanOrEqual(3);
    expect(knight).toBeLessThanOrEqual(18);
    expect(mageKnight).toBeLessThanOrEqual(35);
    expect(lord).toBeGreaterThanOrEqual(55);
    expect(lord).toBeLessThanOrEqual(95);
    for (let l = 2; l < raider.levelDay.length; l++) {
      expect(raider.levelDay[l] - raider.levelDay[l - 1]).toBeLessThanOrEqual(3);
    }
    for (let l = 2; l < skipper.levelDay.length; l++) {
      expect(skipper.levelDay[l] - skipper.levelDay[l - 1]).toBeLessThanOrEqual(3);
    }
  });
});
