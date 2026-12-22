/** Counts what happened in the last minute. In memory, so a restart just forgives the last minute. */
export class PerMinute {
  private times: number[] = [];
  constructor(private readonly limit: number) {}

  /** Whether one more fits. If so, it's counted. */
  allow(now = Date.now()): boolean {
    this.times = this.times.filter((t) => now - t < 60_000);
    if (this.times.length >= this.limit) return false;
    this.times.push(now);
    return true;
  }
}
