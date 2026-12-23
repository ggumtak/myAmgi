/** Only count completed seconds. Even 3999.99 ms is still 3 seconds. */
export function recallDisplay(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return { text: `${seconds}초`, overThreshold: seconds >= 4 };
}

/** Active question time. Timer callbacks only paint the clock, never count seconds. */
export class CardTimer {
  private accumulated = 0;
  private startedAt: number | null = null;
  private revealed = false;
  private readonly now: () => number;

  constructor(now = () => performance.now()) {
    this.now = now;
  }

  reset() {
    this.accumulated = 0;
    this.startedAt = null;
    this.revealed = false;
  }

  get frozen() {
    return this.revealed;
  }

  freezeOnReveal() {
    this.setRunning(false);
    // Anki stores integer milliseconds. Never round a sub-4s answer up to 4s.
    this.accumulated = Math.floor(this.accumulated);
    this.revealed = true;
  }

  /** Back at an answer that was already open: the time it took to recall it stays as it was. */
  restore(ms: number) {
    this.accumulated = ms;
    this.startedAt = null;
    this.revealed = true;
  }

  setRunning(running: boolean) {
    if (this.revealed) return;
    if (running && this.startedAt === null) {
      this.startedAt = this.now();
    } else if (!running && this.startedAt !== null) {
      this.accumulated = this.elapsed();
      this.startedAt = null;
    }
  }

  elapsed() {
    return this.accumulated + (this.startedAt === null ? 0 : Math.max(0, this.now() - this.startedAt));
  }
}
