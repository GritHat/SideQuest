import { z } from 'zod';

import {
  LEADERBOARD_CRITERIA,
  LEADERBOARD_PERIODS,
} from './leaderboard-period.js';

export const leaderboardCriterionSchema = z.enum(LEADERBOARD_CRITERIA);
export const leaderboardPeriodSchema = z.enum(LEADERBOARD_PERIODS);

export const leaderboardQuerySchema = z
  .object({
    criterion: leaderboardCriterionSchema.default('xp'),
    period: leaderboardPeriodSchema.default('week'),
  })
  .strict();
export type LeaderboardQueryDto = z.infer<typeof leaderboardQuerySchema>;

/** Public leaderboard entry (A-07, RNF-05: nickname only, never userId, email or personal data). */
export const leaderboardEntrySchema = z.object({
  rank: z.number().int().min(1),
  username: z.string(),
  score: z.number().int().min(1),
});

export const leaderboardViewSchema = z.object({
  criterion: leaderboardCriterionSchema,
  period: leaderboardPeriodSchema,
  /** Inclusive UTC start of the Europe/Rome calendar window, or null for all_time. */
  windowStart: z.iso.datetime().nullable(),
  items: z.array(leaderboardEntrySchema),
});

export const myLeaderboardPositionSchema = z.object({
  criterion: leaderboardCriterionSchema,
  period: leaderboardPeriodSchema,
  windowStart: z.iso.datetime().nullable(),
  /** Null when the caller has no valid completions in the selected period. */
  entry: leaderboardEntrySchema.nullable(),
});
