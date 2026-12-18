export const CLOCK = Symbol('CLOCK');

export interface Clock {
  now(): Date;
}

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}

export class FakeClock implements Clock {
  private currentMs: number;

  constructor(initial: Date | string) {
    this.currentMs = FakeClock.toTimestamp(initial);
  }

  now(): Date {
    return new Date(this.currentMs);
  }

  set(date: Date | string): void {
    this.currentMs = FakeClock.toTimestamp(date);
  }

  advanceBy(ms: number): void {
    if (!Number.isFinite(ms)) {
      throw new RangeError('Clock offset must be a finite number');
    }
    if (ms < 0) {
      throw new RangeError('Clock offset must be non-negative');
    }

    const next = new Date(this.currentMs + ms);
    if (!Number.isFinite(next.getTime())) {
      throw new RangeError('Clock timestamp is out of range');
    }

    this.currentMs = next.getTime();
  }

  advanceTo(date: Date | string): void {
    const nextMs = FakeClock.toTimestamp(date);
    if (nextMs < this.currentMs) {
      throw new RangeError('Cannot advance clock to an earlier instant');
    }

    this.currentMs = nextMs;
  }

  private static toTimestamp(date: Date | string): number {
    const timestamp =
      date instanceof Date ? date.getTime() : new Date(date).getTime();

    if (!Number.isFinite(timestamp)) {
      throw new RangeError('Invalid date provided to FakeClock');
    }

    return timestamp;
  }
}
