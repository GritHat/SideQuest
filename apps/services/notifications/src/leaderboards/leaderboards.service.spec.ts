import { FakeClock } from '../common/clock.js';
import {
  LEADERBOARD_TOP_LIMIT,
  type LeaderboardEntry,
  type LeaderboardReader,
} from './leaderboard.js';
import { LeaderboardsService } from './leaderboards.service.js';

describe('LeaderboardsService', () => {
  // Tue 2026-12-15 13:00 CET -> week start Mon 2026-12-14 00:00 CET (2026-12-13T23:00:00Z)
  const clock = new FakeClock(new Date('2026-12-15T12:00:00.000Z'));

  const alice: LeaderboardEntry = {
    rank: 1,
    userId: '0193a7c0-0000-7000-8000-000000000001',
    username: 'alice',
    score: 250,
  };

  it('queries the top 50 for the Europe/Rome window derived from the injected clock', async () => {
    const calls: unknown[] = [];
    const reader: LeaderboardReader = {
      top: (criterion, windowStart, limit) => {
        calls.push({ criterion, windowStart, limit });
        return Promise.resolve([alice]);
      },
      positionOf: () => Promise.resolve(null),
    };
    const service = new LeaderboardsService(reader, clock);

    const view = await service.getLeaderboard({
      criterion: 'xp',
      period: 'week',
    });

    expect(view).toEqual({
      criterion: 'xp',
      period: 'week',
      windowStart: '2026-12-13T23:00:00.000Z',
      items: [alice],
    });
    expect(calls).toEqual([
      {
        criterion: 'xp',
        windowStart: new Date('2026-12-13T23:00:00.000Z'),
        limit: LEADERBOARD_TOP_LIMIT,
      },
    ]);
  });

  it('passes windowStart = null for all_time and returns the caller position', async () => {
    const reader: LeaderboardReader = {
      top: () => Promise.resolve([]),
      positionOf: (userId, criterion, windowStart) =>
        Promise.resolve(
          userId === alice.userId &&
            criterion === 'missions' &&
            windowStart === null
            ? { ...alice, score: 4 }
            : null,
        ),
    };
    const service = new LeaderboardsService(reader, clock);

    const position = await service.getMyPosition(alice.userId, {
      criterion: 'missions',
      period: 'all_time',
    });

    expect(position).toEqual({
      criterion: 'missions',
      period: 'all_time',
      windowStart: null,
      entry: { ...alice, score: 4 },
    });
  });
});
