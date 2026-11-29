interface Answer {
  cardId: number;
  passed: boolean;
  step?: number;
  previous?: boolean;
  previousCombo: number;
}

/** Session-only feedback. Anki's scheduler and daily queue counts stay authoritative. */
export class SessionProgress {
  private readonly latest = new Map<number, boolean>();
  private readonly answers: Answer[] = [];
  private readonly undone: Answer[] = [];
  private goal = 0;
  private passed = 0;
  private combo = 0;

  start(count: number) {
    if (!this.goal) this.goal = count;
  }

  record(cardId: number, passed: boolean, step?: number) {
    this.undone.length = 0;
    this.apply(cardId, passed, step);
  }

  private apply(cardId: number, passed: boolean, step?: number) {
    const previous = this.latest.get(cardId);
    this.answers.push({ cardId, passed, step, previous, previousCombo: this.combo });
    this.latest.set(cardId, passed);
    this.passed += Number(passed) - Number(previous === true);
    this.combo = passed ? this.combo + 1 : 0;
  }

  undo(step: number, inverseStep?: number) {
    const answer = this.answers[this.answers.length - 1];
    if (!answer || answer.step !== step) return;
    this.answers.pop();
    this.undone.push({ ...answer, step: inverseStep });
    if (answer.previous === undefined) this.latest.delete(answer.cardId);
    else this.latest.set(answer.cardId, answer.previous);
    this.passed += Number(answer.previous === true) - Number(answer.passed);
    this.combo = answer.previousCombo;
  }

  redo(step: number, inverseStep?: number) {
    const answer = this.undone[this.undone.length - 1];
    if (!answer || answer.step !== step) return;
    this.undone.pop();
    this.apply(answer.cardId, answer.passed, inverseStep);
  }

  snapshot() {
    return { passed: this.passed, goal: Math.max(this.goal, this.latest.size), combo: this.combo };
  }
}
