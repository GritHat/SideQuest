import { z } from 'zod';

import { EVIDENCE_FORMATS } from '../../missions/domain/mission.types.js';
import type { EvidenceWithReview } from '../application/evidence.repository.js';
import {
  ALLOWED_EVIDENCE_MIMES,
  EVIDENCE_DECISIONS,
  MAX_EVIDENCE_FEEDBACK_LENGTH,
  MAX_EVIDENCE_TEXT_LENGTH,
} from '../domain/evidence.js';
import { missionParticipantViewSchema } from './attempt.schemas.js';

export const submitTextEvidenceInputSchema = z
  .object({
    text: z.string().trim().min(1).max(MAX_EVIDENCE_TEXT_LENGTH),
  })
  .strict();

export type SubmitTextEvidenceInputDto = z.infer<
  typeof submitTextEvidenceInputSchema
>;

export const reviewEvidenceInputSchema = z
  .object({
    decision: z.enum(EVIDENCE_DECISIONS),
    feedback: z
      .string()
      .trim()
      .max(MAX_EVIDENCE_FEEDBACK_LENGTH)
      .nullable()
      .optional(),
  })
  .strict();

export type ReviewEvidenceInputDto = z.infer<typeof reviewEvidenceInputSchema>;

export const evidenceReviewViewSchema = z.object({
  id: z.string(),
  evidenceId: z.string(),
  reviewerId: z.string(),
  decision: z.enum(EVIDENCE_DECISIONS),
  feedback: z.string().nullable(),
  reviewedAt: z.iso.datetime(),
});

export type EvidenceReviewView = z.infer<typeof evidenceReviewViewSchema>;

export const evidenceViewSchema = z.object({
  id: z.string(),
  attemptId: z.string(),
  objectiveId: z.string(),
  format: z.enum(EVIDENCE_FORMATS),
  textContent: z.string().nullable(),
  mimeType: z.enum(ALLOWED_EVIDENCE_MIMES).nullable(),
  sizeBytes: z.number().int().positive().nullable(),
  submittedAt: z.iso.datetime(),
  review: evidenceReviewViewSchema.nullable(),
});

export type EvidenceView = z.infer<typeof evidenceViewSchema>;

export const evidenceMutationResponseSchema = z.object({
  attempt: missionParticipantViewSchema,
  evidence: evidenceViewSchema,
});

export const evidenceListResponseSchema = z.array(evidenceViewSchema);

export const listMissionEvidencesQuerySchema = z.object({
  pendingOnly: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

export type ListMissionEvidencesQueryDto = z.infer<
  typeof listMissionEvidencesQuerySchema
>;

export function toEvidenceView({
  evidence,
  review,
}: EvidenceWithReview): EvidenceView {
  return evidenceViewSchema.parse({
    id: evidence.id,
    attemptId: evidence.attemptId,
    objectiveId: evidence.objectiveId,
    format: evidence.format,
    textContent: evidence.textContent,
    mimeType: evidence.mimeType,
    sizeBytes: evidence.sizeBytes,
    submittedAt: evidence.submittedAt.toISOString(),
    review: review
      ? {
          id: review.id,
          evidenceId: review.evidenceId,
          reviewerId: review.reviewerId,
          decision: review.decision,
          feedback: review.feedback,
          reviewedAt: review.reviewedAt.toISOString(),
        }
      : null,
  });
}
