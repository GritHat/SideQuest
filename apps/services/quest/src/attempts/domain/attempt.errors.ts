import type { AttemptStatus } from './attempt.types.js';

export type AttemptErrorCode =
  | 'ATTEMPT_NOT_FOUND'
  | 'FORBIDDEN_ATTEMPT_ACTION'
  | 'MISSION_UNAVAILABLE'
  | 'ATTEMPT_ALREADY_EXISTS'
  | 'ATTEMPT_CONCURRENT_MODIFICATION'
  | 'ATTEMPT_EXPIRED'
  | 'INVALID_ATTEMPT_TRANSITION'
  | 'OBJECTIVE_NOT_FOUND'
  | 'OBJECTIVE_REQUIRES_EVIDENCE'
  | 'EVIDENCE_NOT_FOUND'
  | 'FORBIDDEN_EVIDENCE_VERIFICATION'
  | 'INVALID_EVIDENCE_FEEDBACK'
  | 'EVIDENCE_ALREADY_REVIEWED';

export abstract class AttemptError extends Error {
  abstract readonly code: AttemptErrorCode;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class AttemptNotFoundError extends AttemptError {
  readonly code = 'ATTEMPT_NOT_FOUND' as const;

  constructor(attemptId: string) {
    super(`Attempt "${attemptId}" not found`);
  }
}

export class ForbiddenAttemptActionError extends AttemptError {
  readonly code = 'FORBIDDEN_ATTEMPT_ACTION' as const;

  constructor(attemptId: string, action: string) {
    super(`Forbidden to perform "${action}" on attempt "${attemptId}"`);
  }
}

export class MissionUnavailableError extends AttemptError {
  readonly code = 'MISSION_UNAVAILABLE' as const;

  constructor(missionId: string, reason: string) {
    super(`Mission "${missionId}" is unavailable: ${reason}`);
  }
}

/**
 * Raised when an explorer already has an attempt for the same mission (A-02, UC-04.1 ext. 6a).
 * Carries `attemptId` and `acceptedAt` so the client can redirect to the existing attempt.
 */
export class AttemptAlreadyExistsError extends AttemptError {
  readonly code = 'ATTEMPT_ALREADY_EXISTS' as const;

  constructor(
    readonly missionId: string,
    readonly attemptId: string,
    readonly acceptedAt: Date,
  ) {
    super(
      `Attempt "${attemptId}" already exists for mission "${missionId}" (started at ${acceptedAt.toISOString()})`,
    );
  }
}

/**
 * Raised when the persisted aggregate changed since it was loaded (ADR-06):
 * the save is rejected and the client retries from a fresh read (RNF-07).
 */
export class AttemptConcurrentModificationError extends AttemptError {
  readonly code = 'ATTEMPT_CONCURRENT_MODIFICATION' as const;

  constructor(attemptId: string) {
    super(`Attempt "${attemptId}" was modified concurrently; reload and retry`);
  }
}

export class AttemptExpiredError extends AttemptError {
  readonly code = 'ATTEMPT_EXPIRED' as const;

  constructor(attemptId: string) {
    super(`Attempt "${attemptId}" has already expired`);
  }
}

export class InvalidAttemptTransitionError extends AttemptError {
  readonly code = 'INVALID_ATTEMPT_TRANSITION' as const;

  constructor(attemptId: string, fromStatus: AttemptStatus, action: string) {
    super(
      `Attempt "${attemptId}" cannot perform "${action}" from status ${fromStatus}`,
    );
  }
}

export class ObjectiveNotFoundError extends AttemptError {
  readonly code = 'OBJECTIVE_NOT_FOUND' as const;

  constructor(objectiveId: string) {
    super(`Objective "${objectiveId}" not found in attempt`);
  }
}

export class ObjectiveRequiresEvidenceError extends AttemptError {
  readonly code = 'OBJECTIVE_REQUIRES_EVIDENCE' as const;

  constructor(objectiveId: string) {
    super(`Objective "${objectiveId}" requires evidence`);
  }
}

export class EvidenceNotFoundError extends AttemptError {
  readonly code = 'EVIDENCE_NOT_FOUND' as const;

  constructor(evidenceId: string) {
    super(`Evidence "${evidenceId}" not found`);
  }
}

export class ForbiddenEvidenceVerificationError extends AttemptError {
  readonly code = 'FORBIDDEN_EVIDENCE_VERIFICATION' as const;

  /** The id stays out when the check runs before any existence probing. */
  constructor(evidenceId?: string) {
    super(
      evidenceId === undefined
        ? 'Forbidden to verify this evidence'
        : `Forbidden to verify evidence "${evidenceId}"`,
    );
  }
}

export class InvalidEvidenceFeedbackError extends AttemptError {
  readonly code = 'INVALID_EVIDENCE_FEEDBACK' as const;

  constructor(evidenceId: string, feedback: string) {
    super(`Invalid feedback "${feedback}" for evidence "${evidenceId}"`);
  }
}

export class EvidenceAlreadyReviewedError extends AttemptError {
  readonly code = 'EVIDENCE_ALREADY_REVIEWED' as const;

  constructor(evidenceId: string) {
    super(`Evidence "${evidenceId}" has already been reviewed`);
  }
}
