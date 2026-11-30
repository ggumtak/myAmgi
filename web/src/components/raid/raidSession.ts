import {
  newGauges,
  resolveAnswer,
  type AnswerInput,
  type AnswerResult,
  type RaidGauges,
  type RaidHit,
  type RaidState,
} from './raidRules';
import { CHESTS } from './raidItems';
import { StepLedger, answerDelta, reapplyDelta, revertDelta, type RaidDelta } from './raidState';

/** What one reviewer session brought in, for "오늘의 전리품". */
export interface RaidLoot {
  answers: number;
  damage: number;
  kills: number;
  bosses: number;
  gold: number;
  cores: number;
  dust: number;
  shards: number;
  xp: number;
  bestCombo: number;
  /** Raid boss attempts that ended in this session, in order. */
  raids: RaidHit[];
  /** Expedition decks reached today and daily thresholds passed, as of the last answer. */
  expeditionDecks: number;
  dailyClaimed: number;
  /** Chests earned per type. */
  chests: number[];
}

const emptyLoot = (): RaidLoot => ({
  answers: 0,
  damage: 0,
  kills: 0,
  bosses: 0,
  gold: 0,
  cores: 0,
  dust: 0,
  shards: 0,
  xp: 0,
  bestCombo: 0,
  raids: [],
  expeditionDecks: 0,
  dailyClaimed: 0,
  chests: CHESTS.map(() => 0),
});

interface LedgerEntry {
  sessionId: number;
  delta: RaidDelta;
  gaugesBefore: RaidGauges;
  gaugesAfter: RaidGauges;
  lootBefore: RaidLoot;
  lootAfter: RaidLoot;
}

/**
 * One ledger for the app run, not per reviewer: Anki's undo history outlives the reviewer, so
 * an answer given in one session and undone after reopening the deck still gives its reward
 * back. Loot belongs to the reviewer session that recorded the entry and is only restored there.
 */
const ledger = new StepLedger<LedgerEntry>();
let nextSessionId = 1;

/**
 * The gauges (combo, 번개 charge, 끈기, 폭풍) live for the app run, not per reviewer, so a
 * challenge armed on `#/raid` with a full charge or an active storm takes them into the fight
 * (spec §10 timing). Not persisted (§7).
 */
let gauges: RaidGauges = newGauges();
export const getRaidGauges = (): RaidGauges => gauges;

export class RaidSession {
  readonly id = nextSessionId++;
  loot: RaidLoot = emptyLoot();

  /** Applies a saved answer; `step` is Anki's undo step of that answer. */
  answer(state: RaidState, input: AnswerInput, step?: number): AnswerResult {
    const res = resolveAnswer(state, gauges, input);
    if (res.outcome.ignored) return res;
    const lootBefore = this.loot;
    const o = res.outcome;
    const bosses = o.kills.filter((k) => k.boss).length;
    this.loot = {
      answers: lootBefore.answers + 1,
      damage: lootBefore.damage + o.damage,
      kills: lootBefore.kills + o.kills.length,
      bosses: lootBefore.bosses + bosses,
      gold: lootBefore.gold + o.gold,
      cores: lootBefore.cores + o.cores,
      dust: lootBefore.dust + o.dust,
      shards: lootBefore.shards + o.shards,
      xp: lootBefore.xp + o.xp,
      bestCombo: Math.max(lootBefore.bestCombo, res.gauges.combo),
      raids: o.raid && (o.raid.won || o.raid.lost) ? [...lootBefore.raids, o.raid] : lootBefore.raids,
      expeditionDecks: o.expedition ? o.expedition.decks : lootBefore.expeditionDecks,
      dailyClaimed: o.daily ? o.daily.claimed : lootBefore.dailyClaimed,
      chests: lootBefore.chests.map((n, t) => n + (o.chests[t] ?? 0)),
    };
    ledger.record(
      {
        sessionId: this.id,
        delta: answerDelta(state, res.state),
        gaugesBefore: gauges,
        gaugesAfter: res.gauges,
        lootBefore,
        lootAfter: this.loot,
      },
      step
    );
    gauges = res.gauges;
    return res;
  }

  /** After Anki undid `step`: the state without that answer's reward, or null if it had none. */
  undo(state: RaidState, step: number, inverseStep?: number): RaidState | null {
    const entry = ledger.undo(step, inverseStep);
    if (!entry) return null;
    gauges = entry.gaugesBefore;
    if (entry.sessionId === this.id) this.loot = entry.lootBefore;
    return revertDelta(state, entry.delta);
  }

  redo(state: RaidState, step: number, inverseStep?: number): RaidState | null {
    const entry = ledger.redo(step, inverseStep);
    if (!entry) return null;
    gauges = entry.gaugesAfter;
    if (entry.sessionId === this.id) this.loot = entry.lootAfter;
    return reapplyDelta(state, entry.delta);
  }
}
