import { RAID_BOSSES, RELICS, RUNES } from './raidBosses';
import { openAllChests } from './raidChest';
import { PETS } from './raidItems';
import { canSendTrip, claimTrip, feedPet, sendTrip } from './raidPet';
import {
  SKILLS,
  bossDef,
  canLearn,
  canRaiseRelic,
  canRaiseRune,
  chestsWaitingAll,
  activePetOf,
  combatPower,
  equipBest,
  food,
  forge,
  initialRaidState,
  learn,
  levelOf,
  newGauges,
  nextBossId,
  raiseRelic,
  raiseRune,
  raiseStat,
  relicLevel,
  resolveAnswer,
  runeLevel,
  startChallenge,
  statPointsFree,
  tripBack,
  xpToNext,
  type RaidGauges,
  type RaidState,
} from './raidRules';

/**
 * The simulated player behind the raid tuning (spec §9, §10), shared by the tests and by the
 * boss cards' 최소/권장 전투력, so the numbers shown stay true when the tables are retuned.
 */

/** Deterministic pseudo-random numbers (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Skill order a player favours; points go to the lowest level among them first. */
export type SkillPlan = readonly number[];
const ALL_SKILLS: SkillPlan = SKILLS.map((s) => s.id);

/**
 * "Spending sensibly": forge whenever affordable, skill points as they arrive, then the
 * cheapest rune and relic levels with dust and shards.
 */
export function spendSensibly(s: RaidState, plan: SkillPlan = ALL_SKILLS): RaidState {
  if (chestsWaitingAll(s) > 0) {
    const r = openAllChests(s);
    s = r.items.some((i) => i.kind === 'gear') ? equipBest(r.state, 0) : r.state;
  }
  s = tendPets(s);
  for (;;) {
    let n = forge(s);
    if (n === s) {
      const id = plan.filter((i) => canLearn(s, i)).sort((a, b) => s.skills[a] - s.skills[b])[0];
      if (id !== undefined) n = learn(s, id);
    }
    if (n === s && statPointsFree(s) > 0) {
      // Stats evenly: the next point goes to the stat with the fewest.
      n = raiseStat(s, s.stats.indexOf(Math.min(...s.stats)));
    }
    if (n === s) {
      const r = [...RUNES].filter((r) => canRaiseRune(s, r.id)).sort((a, b) => runeLevel(s, a.id) - runeLevel(s, b.id))[0];
      if (r) n = raiseRune(s, r.id);
    }
    if (n === s) {
      const r = [...RELICS]
        .filter((r) => canRaiseRelic(s, r.id))
        .sort((a, b) => relicLevel(s, a.id) - relicLevel(s, b.id))[0];
      if (r) n = raiseRelic(s, r.id);
    }
    if (n === s) return s;
    s = n;
  }
}

/** Pets: greet those back, send the others out, feed all food to the one at the hero's side. */
export function tendPets(s: RaidState): RaidState {
  for (const t of s.petTrips) if (tripBack(s, t)) s = claimTrip(s, t.species).state;
  for (const p of PETS) if (canSendTrip(s, p.id)) s = sendTrip(s, p.id);
  const active = activePetOf(s);
  if (active >= 0 && food(s) > 0) s = feedPet(s, active, food(s));
  if (chestsWaitingAll(s) > 0) s = openAllChests(s).state;
  return s;
}

export interface PlayerRun {
  /** Day (1-based) of each boss's first clear; undefined if not within the run. */
  firstClear: (number | undefined)[];
  /** Combat power at the end of each day. */
  power: number[];
  /** Average answers per normal stage monster, per 10 days. */
  answersPerMonster: number[];
  /** Day each level was reached (index = level). */
  levelDay: number[];
  state: RaidState;
}

/**
 * An ordinary player: `perDay` cards a day in three decks, 85% Good, 30% mature reviews. Each
 * day he tries the next boss once (again at once after a win) and, after a loss, farms the
 * highest boss he has beaten once. With `raids` false he never visits the raid. `shift` moves
 * the pattern of Again and mature answers, for a second opinion on luck.
 */
export function simulatePlayer(
  days: number,
  perDay = 150,
  stopAfterBoss = -1,
  raids = true,
  shift = 0
): PlayerRun {
  let s = initialRaidState();
  let g = newGauges();
  const firstClear: (number | undefined)[] = [];
  const power: number[] = [];
  const perMonster: number[][] = [];
  let sinceKill = 0;
  let triedNew = 0;
  let farmed = 0;
  const levelDay: number[] = [0, 1];
  for (let i = 0; i < days * perDay; i++) {
    const day = Math.floor(i / perDay) + 1;
    const j = i % perDay;
    if (raids && !s.challenge) {
      const next = nextBossId(s);
      if (triedNew !== day) {
        s = startChallenge(s, next, i + 1);
        triedNew = day;
      } else if (farmed !== day && next > 0) {
        s = startChallenge(s, Math.min(next - 1, RAID_BOSSES.length - 1), i + 1);
        farmed = day;
      }
    }
    const again = ((i + shift) * 7) % 20 < 3;
    const res = resolveAnswer(s, g, {
      rating: again ? 'again' : 'good',
      mature: (i + shift) % 10 < 3,
      ms: 5000,
      deckId: Math.floor(j / (perDay / 3)),
      day,
    });
    s = res.state;
    g = res.gauges;
    const o = res.outcome;
    if (!o.raid && !o.blocked) {
      sinceKill++;
      for (const k of o.kills) {
        if (k.boss) continue;
        (perMonster[Math.floor((day - 1) / 10)] ??= []).push(sinceKill);
        sinceKill = 0;
      }
    }
    if (o.raid?.won && o.raid.firstClear) {
      firstClear[o.raid.bossId] = day;
      triedNew = 0;
      if (o.raid.bossId === stopAfterBoss) break;
    }
    s = spendSensibly(s);
    for (let l = levelDay.length; l <= levelOf(s.xp); l++) levelDay[l] = day;
    if (j === perDay - 1) power.push(combatPower(s));
  }
  return {
    firstClear,
    power,
    answersPerMonster: perMonster.map((a) => a.reduce((x, y) => x + y, 0) / a.length),
    levelDay,
    state: s,
  };
}

/** Answer patterns the cadence is judged over, so one lucky or unlucky run decides nothing. */
export const CADENCE_SHIFTS: readonly number[] = [0, 7, 13];

/** Median first-clear day of each boss over `CADENCE_SHIFTS`. */
export function medianFirstClears(days: number, stopAfterBoss = -1): (number | undefined)[] {
  const runs = CADENCE_SHIFTS.map((shift) => simulatePlayer(days, 150, stopAfterBoss, true, shift).firstClear);
  return RAID_BOSSES.map((_, i) => {
    const d = runs.map((r) => r[i] ?? Infinity).sort((a, b) => a - b)[Math.floor(runs.length / 2)];
    return Number.isFinite(d) ? d : undefined;
  });
}

// --- One challenge ------------------------------------------------------------------------------

export interface AttemptStyle {
  /** Share of answers that are mature reviews (the deck chosen). */
  mature: number;
  again: number;
  /** Gauges carried in (timing). */
  gauges: RaidGauges;
}

/** A challenge target that never falls, so an attempt's whole damage can be measured. */
const MEASURE_ID = RAID_BOSSES.length + 2000;

/** Damage of one full challenge (`answers` damaging answers) with the real rules. */
export function attemptDamage(s: RaidState, style: AttemptStyle, rand: () => number, answers = 30): number {
  let state: RaidState = {
    ...s,
    challenge: { bossId: MEASURE_ID, answersLeft: answers + 1, damage: 0, startedAt: 1 },
  };
  let g = style.gauges;
  let total = 0;
  for (let hits = 0; hits < answers; ) {
    const again = rand() < style.again;
    const res = resolveAnswer(state, g, { rating: again ? 'again' : 'good', mature: rand() < style.mature, ms: 5000 });
    state = res.state;
    g = res.gauges;
    if (!res.outcome.blocked) {
      total += res.outcome.damage;
      hits++;
    }
  }
  return total;
}

/** A mid-game hero with every learnable skill spread evenly: the reference for the bands. */
export function referenceHero(level = 40): RaidState {
  let s = initialRaidState();
  let xp = 0;
  for (let l = 1; l < level; l++) xp += xpToNext(l);
  s = { ...s, xp, weaponForm: 2, weaponPlus: 5, runes: RUNES.map(() => 6) };
  return spendSensibly({ ...s, goldEarned: 0 });
}

const ORDINARY: Omit<AttemptStyle, 'gauges'> = { mature: 0.3, again: 0.15 };
/** Well played: an old deck (more crits) and armed with the gauges up. */
const WELL_PLAYED: Omit<AttemptStyle, 'gauges'> = { mature: 0.4, again: 0.12 };
const RUNS = 300;

function quantile(sorted: number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * sorted.length)))];
}

let ratioCache: { ordinary: number[]; well: number[] } | null = null;

/** Damage of a challenge divided by the hero's 전투력, over many runs, sorted. */
export function attemptRatios(seed = 7): { ordinary: number[]; well: number[] } {
  if (ratioCache && seed === 7) return ratioCache;
  const hero = referenceHero();
  const cp = combatPower(hero);
  const rand = rng(seed);
  const carried: RaidGauges = { combo: 8, charge: 99, sinceGrit: 99, storm: 10 };
  const ordinary: number[] = [];
  const well: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    ordinary.push(attemptDamage(hero, { ...ORDINARY, gauges: newGauges() }, rand) / cp);
    well.push(attemptDamage(hero, { ...WELL_PLAYED, gauges: carried }, rand) / cp);
  }
  const out = { ordinary: ordinary.sort((a, b) => a - b), well: well.sort((a, b) => a - b) };
  if (seed === 7) ratioCache = out;
  return out;
}

export interface PowerBands {
  /** A well-built, well-timed attempt wins about half the time from here. */
  min: number;
  /** An ordinary attempt wins at least 85% of the time from here. */
  recommended: number;
}

export function powerBands(bossId: number): PowerBands {
  const { ordinary, well } = attemptRatios();
  const hp = bossDef(bossId).hp;
  return {
    min: Math.ceil(hp / quantile(well, 0.5)),
    recommended: Math.ceil(hp / quantile(ordinary, 0.15)),
  };
}
