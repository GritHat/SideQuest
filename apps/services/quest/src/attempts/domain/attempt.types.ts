export const EVIDENCE_DECISIONS = ['APPROVED', 'REJECTED'] as const;
export type EvidenceDecision = (typeof EVIDENCE_DECISIONS)[number];

export interface EvidenceSubmission {
  readonly id: string;
  readonly attemptId: string;
  readonly objectiveId: string;
  readonly submittedAt: Date;
}

export interface EvidenceReview {
  readonly id: string;
  readonly evidenceId: string;
  readonly attemptId: string;
  readonly objectiveId: string;
  readonly reviewerId: string;
  readonly decision: EvidenceDecision;
  readonly feedback: string | null;
  readonly reviewedAt: Date;
}

export interface XpAward {
  readonly id: string;
  readonly attemptId: string;
  readonly missionId: string;
  readonly explorerId: string;
  readonly xp: number;
  readonly awardedAt: Date;
}

export const ATTEMPT_STATUSES = [
  'IN_PROGRESS',
  'IN_REVIEW',
  'SUCCEEDED',
  'ABANDONED',
  'EXPIRED',
] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export const FINAL_ATTEMPT_STATUSES = [
  'SUCCEEDED',
  'ABANDONED',
  'EXPIRED',
] as const;
export type FinalAttemptStatus = (typeof FINAL_ATTEMPT_STATUSES)[number];

export function isFinalAttemptStatus(
  status: AttemptStatus,
): status is FinalAttemptStatus {
  return (
    status === 'SUCCEEDED' || status === 'ABANDONED' || status === 'EXPIRED'
  );
}

export const OBJECTIVE_PROGRESS_STATUSES = [
  'PENDING',
  'SUBMITTED',
  'COMPLETED',
  'REJECTED',
] as const;
export type ObjectiveProgressStatus =
  (typeof OBJECTIVE_PROGRESS_STATUSES)[number];

export interface ObjectiveProgress {
  readonly objectiveId: string;
  readonly status: ObjectiveProgressStatus;
  readonly completedAt: Date | null;
}
