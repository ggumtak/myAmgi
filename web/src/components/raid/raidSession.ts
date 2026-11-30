import {
  levelOf,
  newGauges,
  resolveAnswer,
  type AnswerInput,
  type AnswerResult,
  type RaidGauges,
  type RaidState,
} from './raidRules';
import { StepLedger, answerDelta, reapplyDelta, revertDelta, type RaidDelta } from './raidState';

/** What one reviewer session brought in, for "오늘의 전리품". */
export interface RaidLoot {
  answers: number;
  damage: number;
  kills: number;
  bosses: number;
  gold: number;
  cores: number;
  xp: number;
  bestCombo: number;
}

const emptyLoot = (): RaidLoot => ({
  answers: 0,
  damage: 0,
  kills: 0,
  bosses: 0,
  gold: 0,
  cores: 0,
  xp: 0,
  bestCombo: 0,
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
 * back. Gauges and loot belong to the session that recorded the entry and are only restored
 * there.
 */
const ledger = new StepLedger<LedgerEntry>();
let nextSessionId = 1;

export class RaidSession {
  readonly id = nextSessionId++;
  gauges: RaidGauges = newGauges();
  loot: RaidLoot = emptyLoot();
  /** Hero level when the session began, for the job advancement line at the end. */
  readonly startLevel: number;

  constructor(start: RaidState) {
    this.startLevel = levelOf(start.xp);
  }

  /** Applies a saved answer; `step` is Anki's undo step of that answer. */
  answer(state: RaidState, input: AnswerInput, step?: number): AnswerResult {
    const res = resolveAnswer(state, this.gauges, input);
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
      xp: lootBefore.xp + o.xp,
      bestCombo: Math.max(lootBefore.bestCombo, res.gauges.combo),
    };
    ledger.record(
      {
        sessionId: this.id,
        delta: answerDelta(state, res.state),
        gaugesBefore: this.gauges,
        gaugesAfter: res.gauges,
        lootBefore,
        lootAfter: this.loot,
      },
      step
    );
    this.gauges = res.gauges;
    return res;
  }

  /** After Anki undid `step`: the state without that answer's reward, or null if it had none. */
  undo(state: RaidState, step: number, inverseStep?: number): RaidState | null {
    const entry = ledger.undo(step, inverseStep);
    if (!entry) return null;
    if (entry.sessionId === this.id) {
      this.gauges = entry.gaugesBefore;
      this.loot = entry.lootBefore;
    }
    return revertDelta(state, entry.delta);
  }

  redo(state: RaidState, step: number, inverseStep?: number): RaidState | null {
    const entry = ledger.redo(step, inverseStep);
    if (!entry) return null;
    if (entry.sessionId === this.id) {
      this.gauges = entry.gaugesAfter;
      this.loot = entry.lootAfter;
    }
    return reapplyDelta(state, entry.delta);
  }
}
