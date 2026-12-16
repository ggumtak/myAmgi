export type SessionRating = 'again' | 'hard' | 'good' | 'easy';

export interface RecordAnswerOptions {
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
  pendingRedemptionIds: Set<number>;
}

export interface FocusRoundStats {
  answered: number;
  passed: number;
  accuracy: number;
}

interface Answer {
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
  earnings = { beans: 0 }; // Pending saves keep the original session's counter across a reset.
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
    this.earnings = { beans: 0 };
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
    this.apply(cardId, passed, rating, msTaken, step);
  }

  private apply(
    cardId: number,
    passed: boolean,
    rating: SessionRating,
    msTaken: number,
    step?: number
  ) {
    const previous = this.latest.get(cardId);
    this.answers.push({ cardId, passed, rating, msTaken, step, previous });
    this.latest.set(cardId, passed);
    this.passed += Number(passed) - Number(previous === true);
    this.cachedStats = null;
  }

  undo(step: number, inverseStep?: number): number | undefined {
    const answer = this.answers[this.answers.length - 1];
    if (!answer || answer.step !== step) return undefined;
    this.answers.pop();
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
    this.apply(answer.cardId, answer.passed, answer.rating, answer.msTaken, inverseStep);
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
    const pendingRedemptionIds = new Set<number>();

    for (const a of this.answers) {
      totalMs += a.msTaken;
      if (a.passed) {
        passedCount += 1;
        pendingRedemptionIds.delete(a.cardId);
      } else {
        missedCardIds.add(a.cardId);
        pendingRedemptionIds.add(a.cardId);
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
      pendingRedemptionIds,
    };
    return this.cachedStats;
  }

  isPendingRedemption(cardId: number): boolean {
    return this.stats().pendingRedemptionIds.has(cardId);
  }

  predictNextCombo(rating: SessionRating): number {
    const current = this.stats().combo;
    if (rating === 'good' || rating === 'easy') return current + 1;
    if (rating === 'hard') return current;
    return 0;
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
