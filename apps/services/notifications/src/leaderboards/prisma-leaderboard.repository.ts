import { Injectable } from '@nestjs/common';

import { Prisma, PrismaService } from '../prisma/prisma.service.js';
import type { LeaderboardEntry, LeaderboardReader } from './leaderboard.js';
import type { LeaderboardCriterion } from './leaderboard-period.js';

interface RankedRow {
  userId: string;
  username: string;
  score: number;
  rank: number;
}

/**
 * Computes leaderboards directly on PostgreSQL with a `RANK()` window query
 * over `xp_ledger` joined with `user_profiles` (manifesto §4, ADR-06, RD-10).
 *
 * - Ties share the same rank with gaps: 1, 2, 2, 4 (A-16).
 * - Deleted accounts (`status = 'DISABLED'`) are excluded (RD-12).
 * - Zero or fully compensated totals are excluded (`HAVING SUM(...) > 0`).
 */
@Injectable()
export class PrismaLeaderboardRepository implements LeaderboardReader {
  constructor(private readonly prisma: PrismaService) {}

  async top(
    criterion: LeaderboardCriterion,
    windowStart: Date | null,
    limit: number,
  ): Promise<LeaderboardEntry[]> {
    const rows = await this.prisma.$queryRaw<RankedRow[]>(Prisma.sql`
      ${rankedCte(criterion, windowStart)}
      SELECT "userId", "username", score, rank
      FROM ranked
      ORDER BY rank ASC, "username" ASC
      LIMIT ${limit}
    `);
    return rows.map(toEntry);
  }

  async positionOf(
    userId: string,
    criterion: LeaderboardCriterion,
    windowStart: Date | null,
  ): Promise<LeaderboardEntry | null> {
    const rows = await this.prisma.$queryRaw<RankedRow[]>(Prisma.sql`
      ${rankedCte(criterion, windowStart)}
      SELECT "userId", "username", score, rank
      FROM ranked
      WHERE "userId" = ${userId}::uuid
    `);
    const row = rows[0];
    return row ? toEntry(row) : null;
  }
}

function rankedCte(
  criterion: LeaderboardCriterion,
  windowStart: Date | null,
): Prisma.Sql {
  const column =
    criterion === 'xp'
      ? Prisma.sql`l."xpDelta"`
      : Prisma.sql`l."missionsDelta"`;
  const timeFilter = windowStart
    ? Prisma.sql`WHERE l."occurredAt" >= ${windowStart}`
    : Prisma.empty;

  return Prisma.sql`
    WITH totals AS (
      SELECT
        l."userId" AS "userId",
        SUM(${column})::int AS score
      FROM "xp_ledger" l
      ${timeFilter}
      GROUP BY l."userId"
      HAVING SUM(${column}) > 0
    ),
    ranked AS (
      SELECT
        t."userId",
        u."username",
        t.score,
        RANK() OVER (ORDER BY t.score DESC)::int AS rank
      FROM totals t
      JOIN "user_profiles" u ON u."userId" = t."userId"
      WHERE u."status" <> 'DISABLED'
        AND u."username" IS NOT NULL
    )
  `;
}

function toEntry(row: RankedRow): LeaderboardEntry {
  return {
    rank: row.rank,
    userId: row.userId,
    username: row.username,
    score: row.score,
  };
}
