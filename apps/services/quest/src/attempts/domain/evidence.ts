import type { EvidenceFormat } from '../../missions/domain/mission.types.js';

export const MAX_EVIDENCE_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_EVIDENCE_TEXT_LENGTH = 2_000;
export const MAX_EVIDENCE_FEEDBACK_LENGTH = 500;
export const ALLOWED_EVIDENCE_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export type EvidenceImageMimeType = (typeof ALLOWED_EVIDENCE_MIMES)[number];

export const EVIDENCE_DECISIONS = ['APPROVED', 'REJECTED'] as const;
export type EvidenceDecision = (typeof EVIDENCE_DECISIONS)[number];

export interface Evidence {
  readonly id: string;
  readonly attemptId: string;
  readonly objectiveId: string;
  readonly format: EvidenceFormat;
  readonly textContent: string | null;
  readonly mimeType: EvidenceImageMimeType | null;
  readonly sizeBytes: number | null;
  readonly submittedAt: Date;
}

export interface EvidenceReview {
  readonly id: string;
  readonly evidenceId: string;
  readonly reviewerId: string;
  readonly decision: EvidenceDecision;
  readonly feedback: string | null;
  readonly reviewedAt: Date;
}

export type SubmitEvidencePayload =
  | {
      readonly format: 'TEXT';
      readonly text: string;
    }
  | {
      readonly format: 'IMAGE';
      readonly data: Uint8Array;
    };
