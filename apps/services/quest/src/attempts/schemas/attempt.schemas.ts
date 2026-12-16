import { z } from 'zod';
import { MAX_EVIDENCE_FEEDBACK_LENGTH } from '@sidequest/contracts';
import type { Mission } from '../../missions/domain/mission.js';
import {
  EVIDENCE_FORMATS,
  MISSION_DIFFICULTIES,
  MISSION_MODES,
  OBJECTIVE_KINDS,
} from '../../missions/domain/mission.types.js';
import { computeRemainingMs } from '../domain/attempt.lifecycle.js';
import type { Attempt } from '../domain/attempt.js';
import {
  ATTEMPT_STATUSES,
  OBJECTIVE_PROGRESS_STATUSES,
} from '../domain/attempt.types.js';

export const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_IDEMPOTENCY_KEY_LENGTH);

export const participantGeoPointSchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  })
  .strict();

export const participantObjectiveViewSchema = z.object({
  id: z.string(),
  order: z.number().int().min(1),
  title: z.string(),
  description: z.string(),
  kind: z.enum(OBJECTIVE_KINDS),
  evidenceFormat: z.enum(EVIDENCE_FORMATS).nullable(),
  progressStatus: z.enum(OBJECTIVE_PROGRESS_STATUSES),
  completedAt: z.iso.datetime().nullable(),
});

/**
 * Participant view returned after accepting a mission and on subsequent reads (UC-04.1, UC-04.2).
 * Reveals the full objectives and exact location, along with server-authoritative timing (RNF-06).
 */
export const missionParticipantViewSchema = z.object({
  attemptId: z.string(),
  missionId: z.string(),
  explorerId: z.string(),
  status: z.enum(ATTEMPT_STATUSES),
  acceptedAt: z.iso.datetime(),
  deadline: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  serverNow: z.iso.datetime(),
  remainingMs: z.number().int().min(0).nullable(),
  mission: z.object({
    id: z.string(),
    authorId: z.string(),
    title: z.string(),
    presentation: z.string(),
    category: z.string(),
    difficulty: z.enum(MISSION_DIFFICULTIES),
    xp: z.number().int().positive(),
    mode: z.enum(MISSION_MODES),
    durationMinutes: z.number().int().nullable(),
    location: participantGeoPointSchema.nullable(),
    equipmentNotes: z.string().nullable(),
    objectives: z.array(participantObjectiveViewSchema),
  }),
});

export type MissionParticipantView = z.infer<
  typeof missionParticipantViewSchema
>;

export function toMissionParticipantView(
  attempt: Attempt,
  mission: Mission,
  serverNow: Date,
): MissionParticipantView {
  const progressByObjectiveId = new Map(
    attempt.objectivesProgress.map((p) => [p.objectiveId, p]),
  );

  return missionParticipantViewSchema.parse({
    attemptId: attempt.id,
    missionId: attempt.missionId,
    explorerId: attempt.explorerId,
    status: attempt.status,
    acceptedAt: attempt.acceptedAt.toISOString(),
    deadline: attempt.deadline?.toISOString() ?? null,
    finishedAt: attempt.finishedAt?.toISOString() ?? null,
    serverNow: serverNow.toISOString(),
    remainingMs: computeRemainingMs(attempt, serverNow),
    mission: {
      id: mission.id,
      authorId: mission.authorId,
      title: mission.title,
      presentation: mission.presentation,
      category: mission.category,
      difficulty: mission.difficulty,
      xp: mission.xp,
      mode: mission.mode,
      durationMinutes: mission.durationMinutes,
      location: mission.location,
      equipmentNotes: mission.equipmentNotes,
      objectives: mission.objectives.map((objective) => {
        const progress = progressByObjectiveId.get(objective.id);
        return {
          id: objective.id,
          order: objective.order,
          title: objective.title,
          description: objective.description,
          kind: objective.kind,
          evidenceFormat: objective.evidenceFormat,
          progressStatus: progress?.status ?? 'PENDING',
          completedAt: progress?.completedAt?.toISOString() ?? null,
        };
      }),
    },
  });
}

/** GET /attempts/me (R04, UC-06.1): paginated list of the caller's attempts. */
export const listMyAttemptsQuerySchema = z
  .object({
    status: z.enum(ATTEMPT_STATUSES).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();

export type ListMyAttemptsQueryDto = z.infer<typeof listMyAttemptsQuerySchema>;

export const missionParticipantPageSchema = z.object({
  items: z.array(missionParticipantViewSchema),
  total: z.number().int().min(0),
});

export type MissionParticipantPage = z.infer<
  typeof missionParticipantPageSchema
>;

/**
 * UC-05.3 input (RNF-03): the discriminated union encodes the RD-07 rule
 * "a rejection requires feedback" so it lands in OpenAPI and in the
 * `errors` array of the StandardSchemaValidationPipe response.
 */
export const evidenceReviewInputSchema = z
  .discriminatedUnion('decision', [
    z
      .object({
        decision: z.literal('APPROVED'),
        feedback: z
          .string()
          .trim()
          .max(MAX_EVIDENCE_FEEDBACK_LENGTH)
          .nullable()
          .optional(),
      })
      .strict(),
    z
      .object({
        decision: z.literal('REJECTED'),
        feedback: z.string().trim().min(1).max(MAX_EVIDENCE_FEEDBACK_LENGTH),
      })
      .strict(),
  ]);

export type EvidenceReviewInputDto = z.infer<typeof evidenceReviewInputSchema>;
