import { Inject, Injectable } from '@nestjs/common';

import { CLOCK, type Clock } from '@sidequest/service-kit';
import {
  LEADERBOARD_TOP_LIMIT,
  type LeaderboardQuery,
  type LeaderboardReader,
  type LeaderboardView,
  type MyLeaderboardPosition,
} from './leaderboard.js';
import { leaderboardWindowStart } from './leaderboard-period.js';
import { PrismaLeaderboardRepository } from './prisma-leaderboard.repository.js';

@Injectable()
export class LeaderboardsService {
  constructor(
    @Inject(PrismaLeaderboardRepository)
    private readonly reader: LeaderboardReader,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async getLeaderboard(query: LeaderboardQuery): Promise<LeaderboardView> {
    const windowStart = leaderboardWindowStart(query.period, this.clock.now());
    const items = await this.reader.top(
      query.criterion,
      windowStart,
      LEADERBOARD_TOP_LIMIT,
    );
    return {
      criterion: query.criterion,
      period: query.period,
      windowStart: windowStart?.toISOString() ?? null,
      items,
    };
  }

  async getMyPosition(
    userId: string,
    query: LeaderboardQuery,
  ): Promise<MyLeaderboardPosition> {
    const windowStart = leaderboardWindowStart(query.period, this.clock.now());
    const entry = await this.reader.positionOf(
      userId,
      query.criterion,
      windowStart,
    );
    return {
      criterion: query.criterion,
      period: query.period,
      windowStart: windowStart?.toISOString() ?? null,
      entry,
    };
  }
}
