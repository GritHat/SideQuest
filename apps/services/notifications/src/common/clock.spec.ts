import { FakeClock } from './clock.js';

describe('FakeClock', () => {
  it('advances time with advanceBy, advanceTo, and jumps with set', () => {
    const clock = new FakeClock('2026-12-05T10:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2026-12-05T10:00:00.000Z');

    clock.advanceBy(60_000);
    expect(clock.now().toISOString()).toBe('2026-12-05T10:01:00.000Z');

    clock.advanceTo('2026-12-05T11:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2026-12-05T11:00:00.000Z');

    clock.set('2027-01-01T00:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('isolates internal state from external Date mutations', () => {
    const input = new Date('2026-12-05T10:00:00.000Z');
    const clock = new FakeClock(input);
    input.setUTCFullYear(1999);

    const returned = clock.now();
    returned.setUTCFullYear(2000);

    expect(clock.now().toISOString()).toBe('2026-12-05T10:00:00.000Z');
  });

  it('rejects invalid dates, non-finite or negative offsets, and backwards advanceTo', () => {
    expect(() => new FakeClock('not-a-date')).toThrow(RangeError);

    const clock = new FakeClock('2026-12-05T10:00:00.000Z');
    expect(() => clock.set('not-a-date')).toThrow(RangeError);
    expect(() => clock.advanceBy(Number.NaN)).toThrow(RangeError);
    expect(() => clock.advanceBy(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => clock.advanceBy(-1)).toThrow(RangeError);
    expect(() => clock.advanceTo('2026-12-05T09:59:59.000Z')).toThrow(
      RangeError,
    );
    expect(clock.now().toISOString()).toBe('2026-12-05T10:00:00.000Z');
  });
});
