import { RAID_BOSSES, RELICS, RUNES, STATS } from './raidBosses';
import { CHESTS, GEAR, GEAR_SLOTS, PETS } from './raidItems';
import {
  LAST_FORM,
  SKILLS,
  SPECIES,
  bossDef,
  monsterOf,
  skillPointsEarned,
  skillPointsSpent,
  statPointsEarned,
  statPointsSpent,
  type Daily,
  type Expedition,
  type PetTrip,
  type RaidChallenge,
  type RaidState,
} from './raidRules';

/**
 * The raid record as stored (collection config `myamgi.raid`, host pref `raid.state`): reading,
 * merging two copies, and taking one answer back. Pure, so the tests cover it without a host.
 */

const count = (v: unknown, min = 0) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.floor(v)) : min;
const counts = (v: unknown, length: number) => {
  const arr = Array.isArray(v) ? v : [];
  return Array.from({ length }, (_, i) => count(arr[i]));
};
const ids = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x) && x >= 0) : [];

function normalizeChallenge(v: unknown): RaidChallenge | null {
  if (!v || typeof v !== 'object') return null;
  const c = v as Record<string, unknown>;
  const bossId = count(c.bossId);
  return {
    bossId,
    answersLeft: Math.min(count(c.answersLeft, 1), bossDef(bossId).answers),
    damage: count(c.damage),
    startedAt: count(c.startedAt),
  };
}

function normalizeExpedition(v: unknown): Expedition {
  const e = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const tally: Record<string, number> = {};
  if (e.tally && typeof e.tally === 'object') {
    for (const [k, n] of Object.entries(e.tally as Record<string, unknown>)) {
      if (/^\d+$/.test(k)) tally[k] = count(n);
    }
  }
  return { day: count(e.day), decks: [...new Set(ids(e.decks))], claimed: count(e.claimed), tally };
}

function normalizeDaily(v: unknown): Daily {
  const d = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  return { day: count(d.day), hits: count(d.hits), claimed: count(d.claimed) };
}

/** The newer day wins; the same day keeps the larger counts. */
function mergeDaily(a: Daily, b: Daily): Daily {
  if (a.day !== b.day) return a.day > b.day ? a : b;
  return { day: a.day, hits: Math.max(a.hits, b.hits), claimed: Math.max(a.claimed, b.claimed) };
}

function normalizeTrips(v: unknown): PetTrip[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((t): t is Record<string, unknown> => Boolean(t) && typeof t === 'object')
    .map((t) => ({ species: count(t.species), startHits: count(t.startHits), need: count(t.need, 1), n: count(t.n, 1) }))
    .filter((t) => t.species < PETS.length);
}

/**
 * One trip per pet: the later start wins; trips already claimed (n ≤ tripsDone) and pets not
 * hatched or at the hero's side drop out.
 */
function cleanTrips(trips: PetTrip[], s: Pick<RaidState, 'tripsDone' | 'petHatched' | 'activePet'>): PetTrip[] {
  const by = new Map<number, PetTrip>();
  for (const t of trips) {
    if (t.n <= (s.tripsDone[t.species] ?? 0) || (s.petHatched[t.species] ?? 0) === 0 || t.species === s.activePet) continue;
    const had = by.get(t.species);
    if (!had || t.startHits > had.startHits || (t.startHits === had.startHits && t.n > had.n)) by.set(t.species, t);
  }
  return [...by.values()].sort((a, b) => a.species - b.species);
}

/** Per slot: a piece of that slot that is owned, else −1. */
function normalizeEquipped(v: unknown, gear: number[]): number[] {
  const arr = Array.isArray(v) ? v : [];
  return GEAR_SLOTS.map((_, slot) => {
    const id = arr[slot];
    return Number.isInteger(id) && GEAR[id]?.slot === slot && (gear[id] ?? 0) > 0 ? (id as number) : -1;
  });
}

/** A stored value made safe to use; `null` when it is not a raid record at all. */
export function normalizeRaidState(raw: unknown): RaidState | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1) return null;
  const stage = count(r.stage, 1);
  const state: RaidState = {
    v: 1,
    xp: count(r.xp),
    goldEarned: count(r.goldEarned),
    goldSpent: count(r.goldSpent),
    coresEarned: count(r.coresEarned),
    coresSpent: count(r.coresSpent),
    weaponForm: Math.min(count(r.weaponForm), LAST_FORM),
    weaponPlus: count(r.weaponPlus),
    stage,
    stageDamage: count(r.stageDamage),
    kills: count(r.kills),
    bossKills: count(r.bossKills),
    bestCombo: count(r.bestCombo),
    codex: [...new Set([...ids(r.codex), monsterOf(stage).species.id])].sort((a, b) => a - b),
    skills: counts(r.skills, SKILLS.length),
    skillResets: count(r.skillResets),
    stats: counts(r.stats, STATS.length),
    statResets: count(r.statResets),
    runes: counts(r.runes, RUNES.length),
    relics: counts(r.relics, RELICS.length),
    dustEarned: count(r.dustEarned),
    dustSpent: count(r.dustSpent),
    shardsEarned: count(r.shardsEarned),
    shardsSpent: count(r.shardsSpent),
    raidBest: counts(r.raidBest, RAID_BOSSES.length).map((x) => Math.min(1000, x)),
    raidClears: counts(r.raidClears, RAID_BOSSES.length),
    raidAttempts: counts(r.raidAttempts, RAID_BOSSES.length),
    endless: count(r.endless),
    challenge: normalizeChallenge(r.challenge),
    challengeClosed: count(r.challengeClosed),
    expedition: normalizeExpedition(r.expedition),
    hits: count(r.hits),
    speciesKills: counts(r.speciesKills, SPECIES.length),
    daily: normalizeDaily(r.daily),
    chestsEarned: counts(r.chestsEarned, CHESTS.length),
    chestsOpened: counts(r.chestsOpened, CHESTS.length),
    gear: counts(r.gear, GEAR.length),
    equipped: [],
    equippedAt: count(r.equippedAt),
    eggs: count(r.eggs),
    eggsHatched: count(r.eggsHatched),
    eggStart: count(r.eggStart),
    petHatched: counts(r.petHatched, PETS.length),
    petXp: counts(r.petXp, PETS.length),
    activePet: Number.isInteger(r.activePet) && (r.activePet as number) < PETS.length ? Math.max(-1, r.activePet as number) : -1,
    activePetAt: count(r.activePetAt),
    foodEarned: count(r.foodEarned),
    foodSpent: count(r.foodSpent),
    petTrips: [],
    tripsDone: counts(r.tripsDone, PETS.length),
  };
  state.eggsHatched = Math.min(state.eggsHatched, state.eggs);
  state.petTrips = cleanTrips(normalizeTrips(r.petTrips), state);
  state.equipped = normalizeEquipped(r.equipped, state.gear);
  return trimSkills(state);
}

const pairMax = (a: [number, number], b: [number, number]) =>
  a[0] !== b[0] ? (a[0] > b[0] ? a : b) : a[1] >= b[1] ? a : b;
const maxEach = (a: number[], b: number[]) => a.map((x, i) => Math.max(x, b[i] ?? 0));

/** The later challenge wins (same one: the further one); one that ended anywhere stays ended. */
function mergeChallenge(a: RaidState, b: RaidState): RaidChallenge | null {
  const closed = Math.max(a.challengeClosed, b.challengeClosed);
  const live = [a.challenge, b.challenge].filter((c): c is RaidChallenge => c !== null && c.startedAt > closed);
  if (live.length === 0) return null;
  return live.reduce((x, y) =>
    y.startedAt > x.startedAt || (y.startedAt === x.startedAt && y.answersLeft < x.answersLeft) ? y : x
  );
}

/** The newer day wins; on the same day decks are united and the larger counts kept. */
function mergeExpedition(a: Expedition, b: Expedition): Expedition {
  if (a.day !== b.day) return a.day > b.day ? a : b;
  const decks = [...new Set([...a.decks, ...b.decks])];
  const tally: Record<string, number> = {};
  for (const [k, n] of [...Object.entries(a.tally), ...Object.entries(b.tally)]) {
    if (!decks.includes(Number(k))) tally[k] = Math.max(tally[k] ?? 0, n);
  }
  return { day: a.day, decks, claimed: Math.max(a.claimed, b.claimed), tally };
}

/**
 * Two copies of the record (this device and the synced one) become one without losing
 * progress: counters take the larger value, the weapon and the stage compare as ordered pairs,
 * the codex is the union (spec §3, §7, §8).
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
      : maxEach(a.skills, b.skills);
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
    // Stats merge like skills: a reset on either device stands.
    stats: a.statResets !== b.statResets ? (a.statResets > b.statResets ? a : b).stats.slice() : maxEach(a.stats, b.stats),
    statResets: Math.max(a.statResets, b.statResets),
    runes: maxEach(a.runes, b.runes),
    relics: maxEach(a.relics, b.relics),
    dustEarned: Math.max(a.dustEarned, b.dustEarned),
    dustSpent: Math.max(a.dustSpent, b.dustSpent),
    shardsEarned: Math.max(a.shardsEarned, b.shardsEarned),
    shardsSpent: Math.max(a.shardsSpent, b.shardsSpent),
    raidBest: maxEach(a.raidBest, b.raidBest),
    raidClears: maxEach(a.raidClears, b.raidClears),
    raidAttempts: maxEach(a.raidAttempts, b.raidAttempts),
    endless: Math.max(a.endless, b.endless),
    challenge: mergeChallenge(a, b),
    challengeClosed: Math.max(a.challengeClosed, b.challengeClosed),
    expedition: mergeExpedition(a.expedition, b.expedition),
    hits: Math.max(a.hits, b.hits),
    speciesKills: maxEach(a.speciesKills, b.speciesKills),
    daily: mergeDaily(a.daily, b.daily),
    chestsEarned: maxEach(a.chestsEarned, b.chestsEarned),
    chestsOpened: maxEach(a.chestsOpened, b.chestsOpened),
    gear: maxEach(a.gear, b.gear),
    // The later choice of loadout wins as a whole (spec §11).
    equipped: (b.equippedAt !== a.equippedAt
      ? b.equippedAt > a.equippedAt
      : JSON.stringify(b.equipped) > JSON.stringify(a.equipped)
    )
      ? b.equipped.slice()
      : a.equipped.slice(),
    equippedAt: Math.max(a.equippedAt, b.equippedAt),
    ...mergePets(a, b),
  });
}

/** Pets: counters by max, the egg as an ordered pair, the later choice of companion, trips united. */
function mergePets(a: RaidState, b: RaidState) {
  const [eggsHatched, eggStart] = pairMax([a.eggsHatched, a.eggStart], [b.eggsHatched, b.eggStart]);
  const companion = b.activePetAt !== a.activePetAt ? (b.activePetAt > a.activePetAt ? b : a) : b.activePet > a.activePet ? b : a;
  const merged = {
    eggs: Math.max(a.eggs, b.eggs),
    eggsHatched,
    eggStart,
    petHatched: maxEach(a.petHatched, b.petHatched),
    petXp: maxEach(a.petXp, b.petXp),
    activePet: companion.activePet,
    activePetAt: Math.max(a.activePetAt, b.activePetAt),
    foodEarned: Math.max(a.foodEarned, b.foodEarned),
    foodSpent: Math.max(a.foodSpent, b.foodSpent),
    tripsDone: maxEach(a.tripsDone, b.tripsDone),
  };
  return { ...merged, petTrips: cleanTrips([...a.petTrips, ...b.petTrips], merged) };
}

/** Spent points above the earned ones come off the highest skill ids first (spec §7). */
export function trimSkills(s: RaidState): RaidState {
  const earned = skillPointsEarned(s);
  let out = s;
  if (skillPointsSpent(s) > earned) {
    const skills = s.skills.slice();
    for (let i = skills.length - 1; i >= 0; i--) {
      while (skills[i] > 0 && skillPointsSpent({ ...s, skills }) > earned) skills[i]--;
    }
    out = { ...out, skills };
  }
  // Stat points follow the same rule (spec §11).
  let excess = statPointsSpent(out) - statPointsEarned(out);
  if (excess > 0) {
    const stats = out.stats.slice();
    for (let i = stats.length - 1; i >= 0 && excess > 0; i--) {
      const cut = Math.min(stats[i], excess);
      stats[i] -= cut;
      excess -= cut;
    }
    out = { ...out, stats };
  }
  return out;
}

export const raidStatesEqual = (a: RaidState, b: RaidState) => JSON.stringify(a) === JSON.stringify(b);

// --- Taking one answer back -----------------------------------------------------------------

/** Counters an answer only adds to: undo subtracts, redo adds again. */
const ADDED = [
  'xp',
  'goldEarned',
  'coresEarned',
  'dustEarned',
  'shardsEarned',
  'kills',
  'bossKills',
  'hits',
  'eggsHatched',
] as const;
/** Arrays an answer only adds to, element by element (a chest opened meanwhile stays opened). */
const ADDED_EACH = ['chestsEarned', 'petXp', 'petHatched'] as const;
/** Fields an answer replaces: undo puts the old value back if nothing else changed them since. */
const REPLACED = [
  'bestCombo',
  'raidBest',
  'raidClears',
  'endless',
  'challenge',
  'challengeClosed',
  'expedition',
  'speciesKills',
  'daily',
  'eggStart',
  'activePet',
  'activePetAt',
] as const;
type Replaced = (typeof REPLACED)[number];

/**
 * What one answer changed. Undo takes it back and redo gives it again, rather than restoring a
 * snapshot, so a forge purchase made between the answer and its undo stays.
 */
export interface RaidDelta {
  added: Record<(typeof ADDED)[number], number>;
  addedEach: Record<(typeof ADDED_EACH)[number], number[]>;
  replaced: Array<{ key: Replaced; from: string; to: string }>;
  stageFrom: [number, number];
  stageTo: [number, number];
  codexAdded: number[];
}

const json = (v: unknown) => JSON.stringify(v);

export function answerDelta(before: RaidState, after: RaidState): RaidDelta {
  const added = {} as RaidDelta['added'];
  for (const k of ADDED) added[k] = after[k] - before[k];
  const addedEach = {} as RaidDelta['addedEach'];
  for (const k of ADDED_EACH) addedEach[k] = after[k].map((x, i) => x - (before[k][i] ?? 0));
  return {
    added,
    addedEach,
    replaced: REPLACED.filter((k) => json(before[k]) !== json(after[k])).map((key) => ({
      key,
      from: json(before[key]),
      to: json(after[key]),
    })),
    stageFrom: [before.stage, before.stageDamage],
    stageTo: [after.stage, after.stageDamage],
    codexAdded: after.codex.filter((id) => !before.codex.includes(id)),
  };
}

const samePair = (s: RaidState, p: [number, number]) => s.stage === p[0] && s.stageDamage === p[1];

function swap(s: RaidState, d: RaidDelta, sign: 1 | -1): RaidState {
  const next: RaidState = { ...s };
  for (const k of ADDED) next[k] = Math.max(0, s[k] + sign * d.added[k]);
  for (const k of ADDED_EACH) next[k] = s[k].map((x, i) => Math.max(0, x + sign * (d.addedEach[k][i] ?? 0)));
  for (const r of d.replaced) {
    const [expect, put] = sign < 0 ? [r.to, r.from] : [r.from, r.to];
    // A value another device or action set meanwhile is not this answer's to change.
    if (json(s[r.key]) === expect) (next as unknown as Record<Replaced, unknown>)[r.key] = JSON.parse(put);
  }
  const [expect, put] = sign < 0 ? [d.stageTo, d.stageFrom] : [d.stageFrom, d.stageTo];
  if (samePair(s, expect)) {
    next.stage = put[0];
    next.stageDamage = put[1];
  }
  next.codex =
    sign < 0
      ? s.codex.filter((id) => !d.codexAdded.includes(id))
      : [...new Set([...s.codex, ...d.codexAdded])].sort((a, b) => a - b);
  return next;
}

export const revertDelta = (s: RaidState, d: RaidDelta) => swap(s, d, -1);
export const reapplyDelta = (s: RaidState, d: RaidDelta) => swap(s, d, 1);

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
