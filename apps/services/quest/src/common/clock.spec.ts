import { FakeClock } from './clock.js';

describe('FakeClock', () => {
  it('advances time with advanceBy and jumps with set', () => {
    const clock = new FakeClock('2026-12-05T10:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2026-12-05T10:00:00.000Z');

    clock.advanceBy(60_000);
    expect(clock.now().toISOString()).toBe('2026-12-05T10:01:00.000Z');

    clock.set('2027-01-01T00:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('returns a defensive copy from now() so mutations do not affect internal state', () => {
    const clock = new FakeClock('2026-12-05T10:00:00.000Z');
    const returned = clock.now();
    returned.setUTCFullYear(1999);

    expect(clock.now().toISOString()).toBe('2026-12-05T10:00:00.000Z');
  });
});
