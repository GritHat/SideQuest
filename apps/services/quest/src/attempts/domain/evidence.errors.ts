import type { ObjectiveProgressStatus } from './attempt.types.js';

export type EvidenceErrorCode =
  | 'INVALID_EVIDENCE_CONTENT'
  | 'EVIDENCE_FILE_TOO_LARGE'
  | 'UNSUPPORTED_EVIDENCE_MEDIA_TYPE'
  | 'OBJECTIVE_NOT_FOUND'
  | 'INVALID_OBJECTIVE_PROGRESS_TRANSITION'
  | 'EVIDENCE_REQUIRED'
  | 'EVIDENCE_NOT_REQUIRED'
  | 'EVIDENCE_NOT_FOUND'
  | 'EVIDENCE_ALREADY_REVIEWED'
  | 'REVIEW_FEEDBACK_REQUIRED';

export abstract class EvidenceError extends Error {
  abstract readonly code: EvidenceErrorCode;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class InvalidEvidenceContentError extends EvidenceError {
  readonly code = 'INVALID_EVIDENCE_CONTENT' as const;

  constructor(reason: string) {
    super(`Invalid evidence content: ${reason}`);
  }
}

export class EvidenceFileTooLargeError extends EvidenceError {
  readonly code = 'EVIDENCE_FILE_TOO_LARGE' as const;

  constructor(
    readonly sizeBytes: number,
    readonly maxBytes: number,
  ) {
    super(
      `Evidence file size (${sizeBytes} bytes) exceeds maximum (${maxBytes} bytes)`,
    );
  }
}

export class UnsupportedEvidenceMediaTypeError extends EvidenceError {
  readonly code = 'UNSUPPORTED_EVIDENCE_MEDIA_TYPE' as const;

  constructor(reason: string) {
    super(`Unsupported evidence media type: ${reason}`);
  }
}

export class ObjectiveNotFoundError extends EvidenceError {
  readonly code = 'OBJECTIVE_NOT_FOUND' as const;

  constructor(attemptId: string, objectiveId: string) {
    super(`Objective "${objectiveId}" not found in attempt "${attemptId}"`);
  }
}

export class InvalidObjectiveProgressTransitionError extends EvidenceError {
  readonly code = 'INVALID_OBJECTIVE_PROGRESS_TRANSITION' as const;

  constructor(
    attemptId: string,
    objectiveId: string,
    fromStatus: ObjectiveProgressStatus,
    action: string,
  ) {
    super(
      `Objective "${objectiveId}" in attempt "${attemptId}" cannot perform "${action}" from status ${fromStatus}`,
    );
  }
}

export class EvidenceRequiredError extends EvidenceError {
  readonly code = 'EVIDENCE_REQUIRED' as const;

  constructor(attemptId: string, objectiveId: string) {
    super(
      `Objective "${objectiveId}" in attempt "${attemptId}" requires evidence and cannot be self-reported`,
    );
  }
}

export class EvidenceNotRequiredError extends EvidenceError {
  readonly code = 'EVIDENCE_NOT_REQUIRED' as const;

  constructor(attemptId: string, objectiveId: string) {
    super(
      `Objective "${objectiveId}" in attempt "${attemptId}" is self-reported and does not accept evidence`,
    );
  }
}

export class EvidenceNotFoundError extends EvidenceError {
  readonly code = 'EVIDENCE_NOT_FOUND' as const;

  constructor(evidenceId: string) {
    super(`Evidence "${evidenceId}" not found`);
  }
}

export class EvidenceAlreadyReviewedError extends EvidenceError {
  readonly code = 'EVIDENCE_ALREADY_REVIEWED' as const;

  constructor(evidenceId: string) {
    super(`Evidence "${evidenceId}" has already been reviewed`);
  }
}

export class ReviewFeedbackRequiredError extends EvidenceError {
  readonly code = 'REVIEW_FEEDBACK_REQUIRED' as const;

  constructor(evidenceId: string) {
    super(`Rejecting evidence "${evidenceId}" requires a non-empty feedback`);
  }
}
