/** Where a room gets its time from. Times are in ms and never go backwards. */
export interface Clock {
  now(): number;
  /** Calls `run` once at `time`, or as soon as possible if that has passed. Returns a cancel. */
  runAt(time: number, run: () => void): () => void;
}

export const realClock: Clock = {
  now: () => performance.now(),
  runAt(time, run) {
    const timer = setTimeout(run, time - performance.now());
    return () => clearTimeout(timer);
  },
};

/** A clock that stands still until `advance` moves it, running what falls due on the way. */
export class ManualClock implements Clock {
  private time = 0;
  private pending: Array<{ time: number; run: () => void }> = [];

  now(): number {
    return this.time;
  }

  runAt(time: number, run: () => void): () => void {
    const entry = { time: Math.max(time, this.time), run };
    this.pending.push(entry);
    return () => {
      this.pending = this.pending.filter((p) => p !== entry);
    };
  }

  advance(ms: number): void {
    const end = this.time + ms;
    for (;;) {
      const [next] = this.pending
        .filter((p) => p.time <= end)
        .sort((a, b) => a.time - b.time);
      if (!next) break;
      this.pending = this.pending.filter((p) => p !== next);
      this.time = next.time;
      next.run();
    }
    this.time = end;
  }
}
