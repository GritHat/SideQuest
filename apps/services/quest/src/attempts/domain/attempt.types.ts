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
