import {
  LAST_FORM,
  SKILLS,
  monsterOf,
  skillPointsEarned,
  type RaidState,
} from './raidRules';

/**
 * The raid record as stored (collection config `myamgi.raid`, host pref `raid.state`): reading,
 * merging two copies, and taking one answer back. Pure, so the tests cover it without a host.
 */

const count = (v: unknown, min = 0) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.floor(v)) : min;

/** A stored value made safe to use; `null` when it is not a raid record at all. */
export function normalizeRaidState(raw: unknown): RaidState | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1) return null;
  const ids = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x) && x >= 0) : [];
  const skillsRaw = Array.isArray(r.skills) ? r.skills : [];
  const state: RaidState = {
    v: 1,
    xp: count(r.xp),
    goldEarned: count(r.goldEarned),
    goldSpent: count(r.goldSpent),
    coresEarned: count(r.coresEarned),
    coresSpent: count(r.coresSpent),
    weaponForm: Math.min(count(r.weaponForm), LAST_FORM),
    weaponPlus: count(r.weaponPlus),
    stage: count(r.stage, 1),
    stageDamage: count(r.stageDamage),
    kills: count(r.kills),
    bossKills: count(r.bossKills),
    bestCombo: count(r.bestCombo),
    codex: [...new Set([...ids(r.codex), monsterOf(count(r.stage, 1)).species.id])].sort((a, b) => a - b),
    skills: SKILLS.map((_, i) => count(skillsRaw[i])),
    skillResets: count(r.skillResets),
  };
  return trimSkills(state);
}

const pairMax = (a: [number, number], b: [number, number]) =>
  a[0] !== b[0] ? (a[0] > b[0] ? a : b) : a[1] >= b[1] ? a : b;

/**
 * Two copies of the record (this device and the synced one) become one without losing
 * progress: counters take the larger value, the weapon and the stage compare as ordered pairs,
 * the codex is the union.
 *
 * Skills: the copy with more resets wins as a whole, because element-wise max would bring back
 * the levels a reset on the other device paid to clear. With the same reset count the levels
 * merge element-wise (spec §7). Either way, points spent beyond those earned are trimmed.
 */
export function mergeRaidStates(a: RaidState, b: RaidState): RaidState {
  const [weaponForm, weaponPlus] = pairMax([a.weaponForm, a.weaponPlus], [b.weaponForm, b.weaponPlus]);
  const [stage, stageDamage] = pairMax([a.stage, a.stageDamage], [b.stage, b.stageDamage]);
  const skills =
    a.skillResets !== b.skillResets
      ? (a.skillResets > b.skillResets ? a : b).skills.slice()
      : a.skills.map((lv, i) => Math.max(lv, b.skills[i] ?? 0));
  return trimSkills({
    v: 1,
    xp: Math.max(a.xp, b.xp),
    goldEarned: Math.max(a.goldEarned, b.goldEarned),
    goldSpent: Math.max(a.goldSpent, b.goldSpent),
    coresEarned: Math.max(a.coresEarned, b.coresEarned),
    coresSpent: Math.max(a.coresSpent, b.coresSpent),
    weaponForm,
    weaponPlus,
    stage,
    stageDamage,
    kills: Math.max(a.kills, b.kills),
    bossKills: Math.max(a.bossKills, b.bossKills),
    bestCombo: Math.max(a.bestCombo, b.bestCombo),
    codex: [...new Set([...a.codex, ...b.codex])].sort((x, y) => x - y),
    skills,
    skillResets: Math.max(a.skillResets, b.skillResets),
  });
}

/** Spent points above the earned ones come off the highest skill ids first (spec §7). */
export function trimSkills(s: RaidState): RaidState {
  let excess = s.skills.reduce((x, y) => x + y, 0) - skillPointsEarned(s);
  if (excess <= 0) return s;
  const skills = s.skills.slice();
  for (let i = skills.length - 1; i >= 0 && excess > 0; i--) {
    const cut = Math.min(skills[i], excess);
    skills[i] -= cut;
    excess -= cut;
  }
  return { ...s, skills };
}

export const raidStatesEqual = (a: RaidState, b: RaidState) => JSON.stringify(a) === JSON.stringify(b);

// --- Taking one answer back -----------------------------------------------------------------

/**
 * What one answer added. Undo subtracts it and redo adds it again, rather than restoring a
 * snapshot, so a forge purchase made between the answer and its undo stays.
 */
export interface RaidDelta {
  xp: number;
  goldEarned: number;
  coresEarned: number;
  kills: number;
  bossKills: number;
  stageFrom: [number, number];
  stageTo: [number, number];
  codexAdded: number[];
  bestComboFrom: number;
  bestComboTo: number;
}

export function answerDelta(before: RaidState, after: RaidState): RaidDelta {
  return {
    xp: after.xp - before.xp,
    goldEarned: after.goldEarned - before.goldEarned,
    coresEarned: after.coresEarned - before.coresEarned,
    kills: after.kills - before.kills,
    bossKills: after.bossKills - before.bossKills,
    stageFrom: [before.stage, before.stageDamage],
    stageTo: [after.stage, after.stageDamage],
    codexAdded: after.codex.filter((id) => !before.codex.includes(id)),
    bestComboFrom: before.bestCombo,
    bestComboTo: after.bestCombo,
  };
}

const samePair = (s: RaidState, p: [number, number]) => s.stage === p[0] && s.stageDamage === p[1];

export function revertDelta(s: RaidState, d: RaidDelta): RaidState {
  return {
    ...s,
    xp: Math.max(0, s.xp - d.xp),
    goldEarned: Math.max(0, s.goldEarned - d.goldEarned),
    coresEarned: Math.max(0, s.coresEarned - d.coresEarned),
    kills: Math.max(0, s.kills - d.kills),
    bossKills: Math.max(0, s.bossKills - d.bossKills),
    // A stage another device reached meanwhile is not this answer's to take back.
    ...(samePair(s, d.stageTo) ? { stage: d.stageFrom[0], stageDamage: d.stageFrom[1] } : {}),
    codex: s.codex.filter((id) => !d.codexAdded.includes(id)),
    bestCombo: s.bestCombo === d.bestComboTo ? d.bestComboFrom : s.bestCombo,
  };
}

export function reapplyDelta(s: RaidState, d: RaidDelta): RaidState {
  return {
    ...s,
    xp: s.xp + d.xp,
    goldEarned: s.goldEarned + d.goldEarned,
    coresEarned: s.coresEarned + d.coresEarned,
    kills: s.kills + d.kills,
    bossKills: s.bossKills + d.bossKills,
    ...(samePair(s, d.stageFrom) ? { stage: d.stageTo[0], stageDamage: d.stageTo[1] } : {}),
    codex: [...new Set([...s.codex, ...d.codexAdded])].sort((a, b) => a - b),
    bestCombo: Math.max(s.bestCombo, d.bestComboTo),
  };
}

/**
 * Entries linked to Anki's undo steps, the way `SessionProgress` links grades: undoing a flag
 * or an edit never takes back an answer's reward, and a redo only reapplies the entry whose
 * undo it reverses.
 */
export class StepLedger<T> {
  private readonly done: Array<{ step?: number; item: T }> = [];
  private readonly undone: Array<{ step?: number; item: T }> = [];

  constructor(private readonly limit = 100) {}

  record(item: T, step?: number) {
    this.undone.length = 0;
    this.push(item, step);
  }

  private push(item: T, step?: number) {
    this.done.push({ step, item });
    if (this.done.length > this.limit) this.done.shift();
  }

  /** The entry Anki's undo of `step` took back, or null when that step was not an answer here. */
  undo(step: number, inverseStep?: number): T | null {
    const top = this.done[this.done.length - 1];
    if (!top || top.step !== step) return null;
    this.done.pop();
    this.undone.push({ step: inverseStep, item: top.item });
    return top.item;
  }

  redo(step: number, inverseStep?: number): T | null {
    const top = this.undone[this.undone.length - 1];
    if (!top || top.step !== step) return null;
    this.undone.pop();
    this.push(top.item, inverseStep);
    return top.item;
  }
}
