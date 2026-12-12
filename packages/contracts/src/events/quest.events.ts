import { defineEvent } from '@sidequest/messaging/envelope';
import { z } from 'zod';

/**
 * Keep in sync with `apps/services/quest/src/missions/schemas/mission.schemas.ts`
 * (`MAX_TITLE_LENGTH`, `MAX_CATEGORY_LENGTH`, `MAX_INVALIDATION_REASON_LENGTH`).
 */
export const MAX_MISSION_TITLE_LENGTH = 120;
export const MAX_MISSION_CATEGORY_LENGTH = 60;
export const MAX_INVALIDATION_REASON_LENGTH = 500;
export const MAX_EVIDENCE_FEEDBACK_LENGTH = 500;

const isoTimestampSchema = z.iso.datetime({ offset: true });
const missionTitleSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_MISSION_TITLE_LENGTH);
const missionCategorySchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_MISSION_CATEGORY_LENGTH);
const missionDifficultySchema = z.enum(['EASY', 'MEDIUM', 'HARD']);
const missionModeSchema = z.enum(['ORDINARY', 'SECRET_TIMED']);
const attemptOutcomeSchema = z.enum(['SUCCEEDED', 'ABANDONED', 'EXPIRED']);
const evidenceDecisionSchema = z.enum(['APPROVED', 'REJECTED']);

/**
 * Quest v1 event payloads (manifesto §3, §0.4, RNF-03).
 * Never include secret objectives, exact secret coordinates, raw evidence blobs
 * or personal data in any event payload.
 */
export const questMissionPublishedPayloadSchema = z
  .object({
    missionId: z.uuid(),
    authorId: z.uuid(),
    title: missionTitleSchema,
    category: missionCategorySchema,
    difficulty: missionDifficultySchema,
    mode: missionModeSchema,
    xp: z.number().int().positive(),
    publishedAt: isoTimestampSchema,
  })
  .strict();
export type QuestMissionPublishedPayload = z.infer<
  typeof questMissionPublishedPayloadSchema
>;

export const questMissionPublishedV1 = defineEvent(
  'quest.mission.published.v1',
  questMissionPublishedPayloadSchema,
);

export const questMissionWithdrawnPayloadSchema = z
  .object({
    missionId: z.uuid(),
    authorId: z.uuid(),
    withdrawnAt: isoTimestampSchema,
  })
  .strict();
export type QuestMissionWithdrawnPayload = z.infer<
  typeof questMissionWithdrawnPayloadSchema
>;

export const questMissionWithdrawnV1 = defineEvent(
  'quest.mission.withdrawn.v1',
  questMissionWithdrawnPayloadSchema,
);

export const questAttemptAcceptedPayloadSchema = z
  .object({
    attemptId: z.uuid(),
    missionId: z.uuid(),
    missionTitle: missionTitleSchema,
    explorerId: z.uuid(),
    authorId: z.uuid(),
    acceptedAt: isoTimestampSchema,
    deadline: isoTimestampSchema.nullable(),
  })
  .strict();
export type QuestAttemptAcceptedPayload = z.infer<
  typeof questAttemptAcceptedPayloadSchema
>;

export const questAttemptAcceptedV1 = defineEvent(
  'quest.attempt.accepted.v1',
  questAttemptAcceptedPayloadSchema,
);

export const questAttemptFinishedPayloadSchema = z
  .object({
    attemptId: z.uuid(),
    missionId: z.uuid(),
    missionTitle: missionTitleSchema,
    explorerId: z.uuid(),
    authorId: z.uuid(),
    outcome: attemptOutcomeSchema,
    category: missionCategorySchema,
    mode: missionModeSchema,
    xp: z.number().int().min(0),
    durationMs: z.number().int().min(0),
    finishedAt: isoTimestampSchema,
  })
  .strict()
  .refine(
    (data) => (data.outcome === 'SUCCEEDED' ? data.xp > 0 : data.xp === 0),
    {
      message: 'xp must be positive for SUCCEEDED and 0 for ABANDONED/EXPIRED',
      path: ['xp'],
    },
  );
export type QuestAttemptFinishedPayload = z.infer<
  typeof questAttemptFinishedPayloadSchema
>;

export const questAttemptFinishedV1 = defineEvent(
  'quest.attempt.finished.v1',
  questAttemptFinishedPayloadSchema,
);

export const questAttemptInvalidatedPayloadSchema = z
  .object({
    attemptId: z.uuid(),
    missionId: z.uuid(),
    explorerId: z.uuid(),
    revokedXp: z.number().int().min(0),
    reason: z.string().trim().min(1).max(MAX_INVALIDATION_REASON_LENGTH),
    invalidatedAt: isoTimestampSchema,
  })
  .strict();
export type QuestAttemptInvalidatedPayload = z.infer<
  typeof questAttemptInvalidatedPayloadSchema
>;

export const questAttemptInvalidatedV1 = defineEvent(
  'quest.attempt.invalidated.v1',
  questAttemptInvalidatedPayloadSchema,
);

export const questEvidenceReviewedPayloadSchema = z
  .object({
    evidenceId: z.uuid(),
    attemptId: z.uuid(),
    missionId: z.uuid(),
    missionTitle: missionTitleSchema,
    objectiveId: z.uuid(),
    explorerId: z.uuid(),
    reviewerId: z.uuid(),
    decision: evidenceDecisionSchema,
    feedback: z.string().trim().max(MAX_EVIDENCE_FEEDBACK_LENGTH).nullable(),
    reviewedAt: isoTimestampSchema,
  })
  .strict();
export type QuestEvidenceReviewedPayload = z.infer<
  typeof questEvidenceReviewedPayloadSchema
>;

export const questEvidenceReviewedV1 = defineEvent(
  'quest.evidence.reviewed.v1',
  questEvidenceReviewedPayloadSchema,
);

export const QUEST_EVENTS_V1 = [
  questMissionPublishedV1,
  questMissionWithdrawnV1,
  questAttemptAcceptedV1,
  questAttemptFinishedV1,
  questAttemptInvalidatedV1,
  questEvidenceReviewedV1,
] as const;
