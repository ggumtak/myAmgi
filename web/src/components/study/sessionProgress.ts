export type SessionRating = 'again' | 'hard' | 'good' | 'easy';

export interface RecordAnswerOptions {
  newCardId?: string;
  rating?: SessionRating;
  msTaken?: number;
}

export interface SessionStats {
  combo: number;
  maxCombo: number;
  answered: number;
  passedCount: number;
  accuracy: number;
  totalMs: number;
  avgMs: number;
  rollingAvgMs: number;
  missedCardIds: Set<number>;
}

export interface FocusRoundStats {
  answered: number;
  passed: number;
  accuracy: number;
}

interface Answer {
  introduction?: { ids: Set<string>; id: string };
  cardId: number;
  passed: boolean;
  rating: SessionRating;
  msTaken: number;
  step?: number;
  previous?: boolean;
}

const ROLLING_WINDOW = 12;

function clampAnswerMs(msTaken: number | undefined): number {
  if (typeof msTaken !== 'number' || !Number.isFinite(msTaken) || msTaken < 0) return 0;
  return Math.round(msTaken);
}

/** Session-only feedback. Anki's scheduler and daily queue counts stay authoritative. */
export class SessionProgress {
  private allowance?: { cap: number; cutoff: number; version: number; ids: Set<string> };

  // The live plan already subtracts earlier answers. Start a fresh delta
  // without clearing the session or its inverse history.
  startNew(cap: number, cutoff: number, version: number) {
    this.allowance = Number.isSafeInteger(cap) && cap >= 0 && Number.isFinite(cutoff)
      ? { cap, cutoff, version, ids: new Set() } : undefined;
  }

  remainingNew(version: number, now = Date.now()) {
    const a = this.allowance;
    if (!a || a.version !== version || now >= a.cutoff) return 0;
    return Math.max(0, a.cap - a.ids.size);
  }

  stopNew() { this.allowance = undefined; }

  get newCutoff() { return this.allowance?.cutoff; }

  get capReached() {
    return !!this.allowance && this.allowance.ids.size >= this.allowance.cap;
  }

  private readonly latest = new Map<number, boolean>();
  private readonly answers: Answer[] = [];
  private readonly undone: Answer[] = [];
  private goal = 0;
  private passed = 0;
  private focusRoundStartIdx = 0;
  private cachedStats: SessionStats | null = null;

  start(count: number) {
    if (!this.goal) this.goal = Math.max(0, Math.floor(count));
  }

  /** Raises the goal after Custom Study adds more cards to the current deck. */
  updateGoal(remainingCount: number) {
    const safeRemaining = Math.max(0, Math.floor(remainingCount));
    const candidate = this.passed + safeRemaining;
    if (candidate > this.goal) {
      this.goal = candidate;
    }
  }

  reset() {
    this.stopNew();
    this.latest.clear();
    this.answers.length = 0;
    this.undone.length = 0;
    this.goal = 0;
    this.passed = 0;
    this.focusRoundStartIdx = 0;
    this.cachedStats = null;
  }

  record(cardId: number, passed: boolean, step?: number, opts?: RecordAnswerOptions) {
    this.undone.length = 0;
    const rating: SessionRating = opts?.rating ?? (passed ? 'good' : 'again');
    const msTaken = clampAnswerMs(opts?.msTaken);
    const id = opts?.newCardId;
    const ids = this.allowance?.ids;
    if (id && !Number.isSafeInteger(step)) this.stopNew();
    this.apply(cardId, passed, rating, msTaken, step, id && ids && !ids.has(id) ? { id, ids } : undefined);
  }

  private apply(
    cardId: number,
    passed: boolean,
    rating: SessionRating,
    msTaken: number,
    step?: number,
    introduction?: Answer['introduction']
  ) {
    const previous = this.latest.get(cardId);
    introduction?.ids.add(introduction.id);
    this.answers.push({ cardId, passed, rating, msTaken, step, previous, introduction });
    this.latest.set(cardId, passed);
    this.passed += Number(passed) - Number(previous === true);
    this.cachedStats = null;
  }

  undo(step: number, inverseStep?: number): number | undefined {
    const answer = this.answers[this.answers.length - 1];
    if (!answer || answer.step !== step) return undefined;
    this.answers.pop();
    if (answer.introduction) {
      if (inverseStep === undefined) this.stopNew();
      answer.introduction.ids.delete(answer.introduction.id);
    }
    this.undone.push({ ...answer, step: inverseStep });
    if (answer.previous === undefined) this.latest.delete(answer.cardId);
    else this.latest.set(answer.cardId, answer.previous);
    this.passed += Number(answer.previous === true) - Number(answer.passed);
    if (this.focusRoundStartIdx > this.answers.length) {
      this.focusRoundStartIdx = this.answers.length;
    }
    this.cachedStats = null;
    return answer.cardId;
  }

  redo(step: number, inverseStep?: number) {
    const answer = this.undone[this.undone.length - 1];
    if (!answer || answer.step !== step) return;
    this.undone.pop();
    if (answer.introduction && (inverseStep === undefined || answer.introduction.ids !== this.allowance?.ids)) this.stopNew();
    this.apply(answer.cardId, answer.passed, answer.rating, answer.msTaken, inverseStep, answer.introduction);
  }

  snapshot() {
    return { passed: this.passed, goal: Math.max(this.goal, this.latest.size) };
  }

  stats(): SessionStats {
    if (this.cachedStats) return this.cachedStats;

    let combo = 0;
    let maxCombo = 0;
    let passedCount = 0;
    let totalMs = 0;
    const missedCardIds = new Set<number>();

    for (const a of this.answers) {
      totalMs += a.msTaken;
      if (a.passed) {
        passedCount += 1;
      } else {
        missedCardIds.add(a.cardId);
      }

      if (a.rating === 'good' || a.rating === 'easy') {
        combo += 1;
        if (combo > maxCombo) maxCombo = combo;
      } else if (a.rating === 'again') {
        combo = 0;
      }
      // 'hard' preserves the current combo without incrementing or resetting.
    }

    const answered = this.answers.length;
    const avgMs = answered > 0 ? totalMs / answered : 0;

    let rollingAvgMs = 0;
    if (answered >= 3) {
      const start = Math.max(0, answered - ROLLING_WINDOW);
      let sum = 0;
      let count = 0;
      for (let i = start; i < answered; i++) {
        if (this.answers[i].msTaken > 0) {
          sum += this.answers[i].msTaken;
          count += 1;
        }
      }
      if (count > 0) {
        rollingAvgMs = Math.min(60_000, Math.max(2000, Math.round(sum / count)));
      }
    }

    this.cachedStats = {
      combo,
      maxCombo,
      answered,
      passedCount,
      accuracy: answered > 0 ? Math.round((passedCount / answered) * 100) : 0,
      totalMs,
      avgMs,
      rollingAvgMs,
      missedCardIds,
    };
    return this.cachedStats;
  }

  lastAnswerFailed(cardId: number): boolean {
    return this.latest.get(cardId) === false;
  }

  markFocusRoundStart() {
    this.focusRoundStartIdx = this.answers.length;
  }

  focusRoundStats(): FocusRoundStats {
    const start = Math.min(this.focusRoundStartIdx, this.answers.length);
    const slice = this.answers.slice(start);
    const answered = slice.length;
    const passed = slice.filter((a) => a.passed).length;
    return {
      answered,
      passed,
      accuracy: answered > 0 ? Math.round((passed / answered) * 100) : 0,
    };
  }
}

// Module-level cache keyed by deckId so session progress survives Note Edit / Deck Options trips.
const sessionByDeck = new Map<number, SessionProgress>();

export function getSessionProgress(deckId: number): SessionProgress {
  let entry = sessionByDeck.get(deckId);
  if (!entry) {
    entry = new SessionProgress();
    sessionByDeck.set(deckId, entry);
  }
  return entry;
}

export function resetSessionProgress(deckId: number): SessionProgress {
  const fresh = new SessionProgress();
  sessionByDeck.set(deckId, fresh);
  return fresh;
}

export function clearSessionProgressCache(): void {
  sessionByDeck.clear();
}
