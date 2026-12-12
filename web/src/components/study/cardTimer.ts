/** Active viewing time. Timer callbacks only paint the clock, never count seconds. */
export class CardTimer {
  private accumulated = 0;
  private startedAt: number | null = null;
  private readonly now: () => number;

  constructor(now = () => performance.now()) {
    this.now = now;
  }

  reset() {
    this.accumulated = 0;
    this.startedAt = null;
  }

  setRunning(running: boolean) {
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
