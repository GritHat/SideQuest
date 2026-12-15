import type {
  LeaderboardCriterion,
  LeaderboardPeriod,
} from './leaderboard-period.js';

/** RD-10: leaderboards show the top 50 explorers. */
export const LEADERBOARD_TOP_LIMIT = 50;

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  username: string;
  score: number;
}

export interface LeaderboardQuery {
  criterion: LeaderboardCriterion;
  period: LeaderboardPeriod;
}

export interface LeaderboardView {
  criterion: LeaderboardCriterion;
  period: LeaderboardPeriod;
  windowStart: string | null;
  items: LeaderboardEntry[];
}

export interface MyLeaderboardPosition {
  criterion: LeaderboardCriterion;
  period: LeaderboardPeriod;
  windowStart: string | null;
  entry: LeaderboardEntry | null;
}

export interface LeaderboardReader {
  top(
    criterion: LeaderboardCriterion,
    windowStart: Date | null,
    limit: number,
  ): Promise<LeaderboardEntry[]>;
  positionOf(
    userId: string,
    criterion: LeaderboardCriterion,
    windowStart: Date | null,
  ): Promise<LeaderboardEntry | null>;
}
