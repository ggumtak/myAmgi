import { describe, expect, it } from 'vitest';
import { RAID_BOSSES } from './raidBosses';
import {
  RAID,
  SKILL,
  initialRaidState,
  monsterHp,
  startChallenge,
  statPointsFree,
  xpToNext,
  type RaidState,
} from './raidRules';
import { RaidSession, getRaidGauges } from './raidSession';
import { StepLedger, mergeRaidStates, normalizeRaidState, reapplyDelta, revertDelta, answerDelta, trimSkills } from './raidState';

const xpForLevel = (level: number) => {
  let xp = 0;
  for (let l = 1; l < level; l++) xp += xpToNext(l);
  return xp;
};

describe('stored record', () => {
  it('reads garbage safely and rejects other records', () => {
    expect(normalizeRaidState(null)).toBeNull();
    expect(normalizeRaidState({ v: 2 })).toBeNull();
    const s = normalizeRaidState({ v: 1, xp: -5, stage: 'x', skills: [3, 'a'], codex: [1, -1, 2.5], tally: 7 })!;
    expect(s.xp).toBe(0);
    expect(s.stage).toBe(1);
    expect(s.codex).toContain(1);
    expect(s.codex).not.toContain(-1);
    // 3 points in 연속 베기 at level 1 is more than the starter point: trimmed.
    expect(s.skills[SKILL.doubleSlash]).toBe(1);
    expect(normalizeRaidState(JSON.parse(JSON.stringify(initialRaidState())))).toEqual(initialRaidState());
  });
});

describe('merge of two devices', () => {
  const a: RaidState = {
    ...initialRaidState(),
    xp: 500,
    goldEarned: 300,
    goldSpent: 100,
    weaponForm: 1,
    weaponPlus: 2,
    stage: 12,
    stageDamage: 5,
    codex: [0, 1],
    raidBest: RAID_BOSSES.map((_, i) => (i === 0 ? 400 : 0)),
  };
  const b: RaidState = {
    ...initialRaidState(),
    xp: 400,
    goldEarned: 350,
    goldSpent: 50,
    weaponForm: 0,
    weaponPlus: 9,
    stage: 12,
    stageDamage: 40,
    codex: [2],
    raidBest: RAID_BOSSES.map((_, i) => (i === 0 ? 700 : 0)),
  };

  it('takes counters by max, weapon and stage as ordered pairs, codex as a union', () => {
    const m = mergeRaidStates(a, b);
    expect([m.xp, m.goldEarned, m.goldSpent]).toEqual([500, 350, 100]);
    expect([m.weaponForm, m.weaponPlus]).toEqual([1, 2]);
    expect([m.stage, m.stageDamage]).toEqual([12, 40]);
    expect(m.codex).toEqual([0, 1, 2]);
    expect(m.raidBest[0]).toBe(700);
    expect(mergeRaidStates(b, a)).toEqual(m);
  });

  it('keeps a skill reset and trims points spent beyond those earned', () => {
    const lv = xpForLevel(3);
    const old: RaidState = { ...initialRaidState(), xp: lv, skills: [3, 0, 0, 0, 0, 0, 0] };
    const reset: RaidState = { ...initialRaidState(), xp: lv, skillResets: 1, skills: [0, 0, 0, 0, 0, 0, 0] };
    expect(mergeRaidStates(old, reset).skills).toEqual(reset.skills);
    // Same reset count: element-wise max, then the highest ids give way. Level 7 earns 7
    // points; a skill at level n holds 1 + 2 + … + n.
    const lv7 = xpForLevel(7);
    const x: RaidState = { ...initialRaidState(), xp: lv7, skills: [3, 0, 0, 0, 0, 0, 0] };
    const y: RaidState = { ...initialRaidState(), xp: lv7, skills: [1, 0, 0, 0, 0, 0, 2] };
    expect(mergeRaidStates(x, y).skills).toEqual([3, 0, 0, 0, 0, 0, 1]);
    expect(trimSkills({ ...x, skills: [3, 1, 0, 0, 0, 0, 1] }).skills).toEqual([3, 1, 0, 0, 0, 0, 0]);
  });

  it('merges stats like skills, honouring a reset, and trims points beyond those earned', () => {
    const lv = xpForLevel(5); // 12 stat points
    const a: RaidState = { ...initialRaidState(), xp: lv, stats: [8, 0, 0, 4] };
    const b: RaidState = { ...initialRaidState(), xp: lv, stats: [2, 6, 0, 0] };
    expect(mergeRaidStates(a, b).stats).toEqual([8, 4, 0, 0]);
    const reset: RaidState = { ...b, statResets: 1, stats: [0, 0, 3, 0] };
    expect(mergeRaidStates(a, reset).stats).toEqual([0, 0, 3, 0]);
  });

  it('upgrades a phase-1 record without losing anything', () => {
    const phase1 = {
      v: 1, xp: xpForLevel(12), goldEarned: 500, goldSpent: 100, coresEarned: 3, coresSpent: 1,
      weaponForm: 1, weaponPlus: 4, stage: 40, stageDamage: 7, kills: 33, bossKills: 7, bestCombo: 20,
      codex: [0, 1, 2], skills: [2, 0, 0, 0, 0, 0, 0], skillResets: 0, runes: [1, 0, 0],
      relics: [0], dustEarned: 30, dustSpent: 0, shardsEarned: 4, shardsSpent: 0,
      raidBest: [1000], raidClears: [1], raidAttempts: [1], endless: 0, challenge: null, challengeClosed: 9,
      expedition: { day: 3, decks: [1], claimed: 1, tally: {} }, hits: 300, speciesKills: [5, 4, 3],
      daily: { day: 3, hits: 40, claimed: 1 },
    };
    const s = normalizeRaidState(JSON.parse(JSON.stringify(phase1)))!;
    expect(s.xp).toBe(phase1.xp);
    expect([s.weaponForm, s.weaponPlus, s.stage, s.goldEarned, s.kills]).toEqual([1, 4, 40, 500, 33]);
    expect(s.skills[0]).toBe(2);
    expect(s.stats).toEqual([0, 0, 0, 0]);
    expect(statPointsFree(s)).toBe(33);
  });

  it('lets the later challenge win and never revives one that ended', () => {
    const base = initialRaidState();
    const early = startChallenge(base, 0, 100);
    const late = startChallenge(base, 0, 200);
    expect(mergeRaidStates(early, late).challenge?.startedAt).toBe(200);
    const ended: RaidState = { ...base, challenge: null, challengeClosed: 200 };
    expect(mergeRaidStates(late, ended).challenge).toBeNull();
  });

  it('merges the expedition and the daily record by day', () => {
    const base = initialRaidState();
    const d1: RaidState = { ...base, expedition: { day: 5, decks: [1], claimed: 1, tally: { 2: 4 } }, daily: { day: 5, hits: 40, claimed: 1 } };
    const d2: RaidState = { ...base, expedition: { day: 5, decks: [3], claimed: 1, tally: { 2: 7 } }, daily: { day: 5, hits: 70, claimed: 2 } };
    const m = mergeRaidStates(d1, d2);
    expect(m.expedition).toEqual({ day: 5, decks: [1, 3], claimed: 1, tally: { 2: 7 } });
    expect(m.daily).toEqual({ day: 5, hits: 70, claimed: 2 });
    const newer: RaidState = { ...base, expedition: { day: 6, decks: [], claimed: 0, tally: {} }, daily: { day: 6, hits: 1, claimed: 0 } };
    expect(mergeRaidStates(m, newer).daily.day).toBe(6);
    expect(mergeRaidStates(m, newer).expedition.day).toBe(6);
  });
});

describe('undo and redo of an answer', () => {
  it('takes a kill, its gold, XP and stage back exactly, and gives them again', () => {
    const s: RaidState = { ...initialRaidState(), stageDamage: monsterHp(1) - 1 };
    const session = new RaidSession();
    const before = getRaidGauges();
    const res = session.answer(s, { rating: 'good', mature: false, ms: 5000, day: 1, deckId: 4 }, 11);
    expect(res.outcome.kills).toHaveLength(1);
    const undone = session.undo(res.state, 11, 12)!;
    expect(undone).toEqual(s);
    expect(getRaidGauges()).toEqual(before);
    expect(session.loot.answers).toBe(0);
    const redone = session.redo(undone, 12, 13)!;
    expect(redone).toEqual(res.state);
    expect(session.loot.kills).toBe(1);
  });

  it('ignores an undo of another step (a flag) and keeps a purchase made in between', () => {
    const s = initialRaidState();
    const session = new RaidSession();
    const res = session.answer(s, { rating: 'good', mature: false, ms: 5000 }, 21);
    expect(session.undo(res.state, 99, 100)).toBeNull();
    const bought: RaidState = { ...res.state, goldSpent: res.state.goldSpent + 1 };
    const undone = session.undo(bought, 21, 22)!;
    expect(undone.goldSpent).toBe(1);
    expect(undone.goldEarned).toBe(0);
  });

  it('takes raid boss damage, the 번개 charge and a 끈기 use back', () => {
    const lv = xpForLevel(RAID.jobLevels[3]);
    let s: RaidState = { ...initialRaidState(), xp: lv, skills: [1, 0, 0, 0, 10, 10, 0] };
    s = startChallenge(s, 0, 50);
    const session = new RaidSession();
    const r1 = session.answer(s, { rating: 'good', mature: false, ms: 5000 }, 31);
    const charge = getRaidGauges().charge;
    expect(charge).toBeGreaterThan(0);
    expect(r1.state.challenge?.damage).toBeGreaterThan(0);
    const r2 = session.answer(r1.state, { rating: 'again', mature: false, ms: 5000 }, 32);
    expect(r2.outcome.grit).toBe(true);
    expect(session.undo(r2.state, 32, 33)).toEqual(r1.state);
    expect(getRaidGauges().sinceGrit).toBeGreaterThan(0);
    const back = session.undo(r1.state, 31, 34)!;
    expect(back.challenge?.damage).toBe(0);
    expect(back.challenge?.answersLeft).toBe(RAID_BOSSES[0].answers);
    expect(getRaidGauges().charge).toBe(0);
  });

  it('takes an expedition tier and a daily threshold back', () => {
    let s: RaidState = {
      ...initialRaidState(),
      expedition: { day: 2, decks: [], claimed: 0, tally: { 1: 9 } },
      daily: { day: 2, hits: 29, claimed: 0 },
    };
    const after = { ...s };
    const session = new RaidSession();
    const r = session.answer(s, { rating: 'good', mature: false, ms: 5000, day: 2, deckId: 1 }, 41);
    expect(r.outcome.expedition?.shards).toBe(1);
    expect(r.outcome.daily?.claimed).toBe(1);
    s = session.undo(r.state, 41, 42)!;
    expect(s).toEqual(after);
    expect(reapplyDelta(s, answerDelta(after, r.state))).toEqual(r.state);
    expect(revertDelta(r.state, answerDelta(after, r.state))).toEqual(after);
  });

  it('links entries to undo steps like SessionProgress', () => {
    const ledger = new StepLedger<string>();
    ledger.record('a', 1);
    ledger.record('b', 2);
    expect(ledger.undo(1, 9)).toBeNull();
    expect(ledger.undo(2, 3)).toBe('b');
    expect(ledger.redo(9, 4)).toBeNull();
    expect(ledger.redo(3, 4)).toBe('b');
    expect(ledger.undo(4, 5)).toBe('b');
    ledger.record('c', 6);
    expect(ledger.redo(5, 7)).toBeNull();
  });
});
