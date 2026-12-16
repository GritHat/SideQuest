import { describe, expect, it } from 'vitest';

import { leaderboardWindowStart } from './leaderboard-period.js';

describe('leaderboardWindowStart (Europe/Rome, RD-10)', () => {
  it('returns null for all_time', () => {
    expect(
      leaderboardWindowStart('all_time', new Date('2026-12-15T12:00:00Z')),
    ).toBeNull();
  });

  describe('week (starts Monday 00:00:00 Europe/Rome)', () => {
    it('returns Monday 00:00 CET for a mid-week winter date', () => {
      // Tue 2026-12-15 13:00 CET -> Mon 2026-12-14 00:00 CET (2026-12-13T23:00:00Z)
      const start = leaderboardWindowStart(
        'week',
        new Date('2026-12-15T12:00:00Z'),
      );
      expect(start?.toISOString()).toBe('2026-12-13T23:00:00.000Z');
    });

    it('keeps Sunday 23:59:59 Rome in the ending week and switches at Monday 00:00:00 Rome', () => {
      // Sun 2026-12-20 23:59:59 CET = 2026-12-20T22:59:59Z -> Mon 2026-12-14 00:00 CET
      const sundayLastSecond = leaderboardWindowStart(
        'week',
        new Date('2026-12-20T22:59:59Z'),
      );
      expect(sundayLastSecond?.toISOString()).toBe('2026-12-13T23:00:00.000Z');

      // Mon 2026-12-21 00:00:00 CET = 2026-12-20T23:00:00Z -> Mon 2026-12-21 00:00 CET
      const mondayMidnight = leaderboardWindowStart(
        'week',
        new Date('2026-12-20T23:00:00Z'),
      );
      expect(mondayMidnight?.toISOString()).toBe('2026-12-20T23:00:00.000Z');
    });

    it('rolls back across year boundaries (Thu Jan 1 -> Mon Dec 29)', () => {
      // Thu 2026-01-01 10:00 CET -> Mon 2025-12-29 00:00 CET (2025-12-28T23:00:00Z)
      const start = leaderboardWindowStart(
        'week',
        new Date('2026-01-01T09:00:00Z'),
      );
      expect(start?.toISOString()).toBe('2025-12-28T23:00:00.000Z');
    });

    it('uses the Monday offset across the spring DST transition (CET -> CEST)', () => {
      // Sun 2026-03-29 22:00 CEST (after spring DST) -> Mon 2026-03-23 was still CET (+01:00)
      const start = leaderboardWindowStart(
        'week',
        new Date('2026-03-29T20:00:00Z'),
      );
      expect(start?.toISOString()).toBe('2026-03-22T23:00:00.000Z');
    });

    it('uses the Monday offset across the autumn DST transition (CEST -> CET)', () => {
      // Sun 2026-10-25 22:00 CET (after autumn DST) -> Mon 2026-10-19 was still CEST (+02:00)
      const start = leaderboardWindowStart(
        'week',
        new Date('2026-10-25T21:00:00Z'),
      );
      expect(start?.toISOString()).toBe('2026-10-18T22:00:00.000Z');
    });
  });

  describe('month (starts 1st 00:00:00 Europe/Rome)', () => {
    it('returns 1st of the month at 00:00 CET in winter', () => {
      // 2026-12-15 13:00 CET -> 2026-12-01 00:00 CET (2026-11-30T23:00:00Z)
      const start = leaderboardWindowStart(
        'month',
        new Date('2026-12-15T12:00:00Z'),
      );
      expect(start?.toISOString()).toBe('2026-11-30T23:00:00.000Z');
    });

    it('returns 1st of the month at 00:00 CEST in summer', () => {
      // 2026-07-15 10:00 CEST -> 2026-07-01 00:00 CEST (2026-06-30T22:00:00Z)
      const start = leaderboardWindowStart(
        'month',
        new Date('2026-07-15T08:00:00Z'),
      );
      expect(start?.toISOString()).toBe('2026-06-30T22:00:00.000Z');
    });

    it('switches month exactly at 00:00:00 Europe/Rome, not UTC midnight', () => {
      // 2026-07-01 00:30 CEST = 2026-06-30T22:30:00Z -> already July in Rome!
      const start = leaderboardWindowStart(
        'month',
        new Date('2026-06-30T22:30:00Z'),
      );
      expect(start?.toISOString()).toBe('2026-06-30T22:00:00.000Z');
    });
  });
});
