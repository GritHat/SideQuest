import type { Mission } from '../../missions/domain/mission.js';
import type {
  ActorRole,
  Objective,
} from '../../missions/domain/mission.types.js';
import * as AttemptErrors from './attempt.errors.js';
import type { Attempt } from './attempt.js';
import {
  isAttemptExpiredAt,
  reconcileAttemptExpiration,
} from './attempt.lifecycle.js';
import {
  isFinalAttemptStatus,
  type ObjectiveProgress,
} from './attempt.types.js';
import * as Errors from './evidence.errors.js';
import {
  MAX_EVIDENCE_FEEDBACK_LENGTH,
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_TEXT_LENGTH,
  type Evidence,
  type EvidenceDecision,
  type EvidenceImageMimeType,
  type EvidenceReview,
  type SubmitEvidencePayload,
} from './evidence.js';

// Magic byte signatures for allowed image formats (ADR-12).
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const WEBP_RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP_HEADER = [0x57, 0x45, 0x42, 0x50];

//Helper function to check if a byte array starts with a given prefix, suggested by agy
function hasPrefix(
  bytes: Uint8Array,
  expected: readonly number[],
  offset = 0,
): boolean {
  if (bytes.length < offset + expected.length) {
    return false;
  }
  for (let i = 0; i < expected.length; i++) {
    if (bytes[offset + i] !== expected[i]) {
      return false;
    }
  }
  return true;
}

export function detectImageMimeType(
  bytedata: Uint8Array,
): EvidenceImageMimeType | null {
  if (hasPrefix(bytedata, PNG_SIGNATURE)) {
    return 'image/png';
  }
  if (hasPrefix(bytedata, JPEG_SIGNATURE)) {
    return 'image/jpeg';
  }
  if (hasPrefix(bytedata, WEBP_RIFF) && hasPrefix(bytedata, WEBP_HEADER, 8)) {
    return 'image/webp';
  }
  return null;
}

export function validateEvidenceImage(data: Uint8Array): {
  readonly mimeType: EvidenceImageMimeType;
  readonly sizeBytes: number;
} {
  if (data.byteLength === 0) {
    throw new Errors.InvalidEvidenceContentError('image file is empty');
  }
  if (data.byteLength > MAX_EVIDENCE_FILE_BYTES) {
    throw new Errors.EvidenceFileTooLargeError(
      data.byteLength,
      MAX_EVIDENCE_FILE_BYTES,
    );
  }
  const mimeType = detectImageMimeType(data);
  if (mimeType === null) {
    throw new Errors.UnsupportedEvidenceMediaTypeError(
      'file magic bytes do not match JPEG, PNG, or WebP',
    );
  }
  return { mimeType, sizeBytes: data.byteLength };
}

export function validateEvidenceText(rawText: string): string {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    throw new Errors.InvalidEvidenceContentError(
      'text evidence cannot be empty',
    );
  }
  if (trimmed.length > MAX_EVIDENCE_TEXT_LENGTH) {
    throw new Errors.InvalidEvidenceContentError(
      `text evidence exceeds ${MAX_EVIDENCE_TEXT_LENGTH} characters`,
    );
  }
  return trimmed;
}

export interface CompleteObjectiveInput {
  readonly attempt: Attempt;
  readonly mission: Mission;
  readonly objectiveId: string;
  readonly actorId: string;
}

export function completeObjective(
  input: CompleteObjectiveInput,
  now: Date,
): Attempt {
  const { attempt, mission, objectiveId, actorId } = input;
  assertExplorer(attempt, actorId, 'complete objective');
  assertActiveInProgress(attempt, now, 'complete objective');

  const { objective, progress } = requireObjectiveAndProgress(
    attempt,
    mission,
    objectiveId,
  );
  if (objective.kind !== 'SELF_REPORTED') {
    throw new Errors.EvidenceRequiredError(attempt.id, objectiveId);
  }
  if (progress.status !== 'PENDING') {
    throw new Errors.InvalidObjectiveProgressTransitionError(
      attempt.id,
      objectiveId,
      progress.status,
      'complete',
    );
  }

  const updatedProgress = replaceObjectiveProgress(
    attempt.objectivesProgress,
    objectiveId,
    { objectiveId, status: 'COMPLETED', completedAt: now },
  );
  return applyProgressStatus(attempt, updatedProgress, now);
}

export interface SubmitEvidenceInput {
  readonly attempt: Attempt;
  readonly mission: Mission;
  readonly objectiveId: string;
  readonly actorId: string;
  readonly evidenceId: string;
  readonly payload: SubmitEvidencePayload;
}

export interface SubmitEvidenceResult {
  readonly attempt: Attempt;
  readonly evidence: Evidence;
  readonly blob: Uint8Array | null;
}

/**
 * Attaches text or image evidence to an `EVIDENCE_REQUIRED` objective (UC-05.2, ADR-12).
 * Allowed when the objective is `PENDING` or `REJECTED` (resubmission before deadline).
 */
export function submitEvidence(
  input: SubmitEvidenceInput,
  now: Date,
): SubmitEvidenceResult {
  const { attempt, mission, objectiveId, actorId, evidenceId, payload } = input;
  assertExplorer(attempt, actorId, 'submit evidence');
  assertActiveInProgress(attempt, now, 'submit evidence');

  const { objective, progress } = requireObjectiveAndProgress(
    attempt,
    mission,
    objectiveId,
  );
  if (objective.kind !== 'EVIDENCE_REQUIRED') {
    throw new Errors.EvidenceNotRequiredError(attempt.id, objectiveId);
  }
  if (progress.status !== 'PENDING' && progress.status !== 'REJECTED') {
    throw new Errors.InvalidObjectiveProgressTransitionError(
      attempt.id,
      objectiveId,
      progress.status,
      'submit evidence',
    );
  }
  if (objective.evidenceFormat !== payload.format) {
    throw new Errors.InvalidEvidenceContentError(
      `objective expects ${objective.evidenceFormat ?? 'none'} evidence, got ${payload.format}`,
    );
  }

  let evidence: Evidence;
  let blob: Uint8Array | null = null;

  if (payload.format === 'TEXT') {
    const textContent = validateEvidenceText(payload.text);
    evidence = {
      id: evidenceId,
      attemptId: attempt.id,
      objectiveId,
      format: 'TEXT',
      textContent,
      mimeType: null,
      sizeBytes: null,
      submittedAt: now,
    };
  } else {
    const { mimeType, sizeBytes } = validateEvidenceImage(payload.data);
    evidence = {
      id: evidenceId,
      attemptId: attempt.id,
      objectiveId,
      format: 'IMAGE',
      textContent: null,
      mimeType,
      sizeBytes,
      submittedAt: now,
    };
    blob = payload.data;
  }

  const updatedProgress = replaceObjectiveProgress(
    attempt.objectivesProgress,
    objectiveId,
    { objectiveId, status: 'SUBMITTED', completedAt: null },
  );
  return {
    attempt: applyProgressStatus(attempt, updatedProgress, now),
    evidence,
    blob,
  };
}

export interface ReviewEvidenceInput {
  readonly attempt: Attempt;
  readonly mission: Mission;
  readonly evidence: Evidence;
  readonly existingReview: EvidenceReview | null;
  readonly reviewerId: string;
  readonly reviewerRoles: readonly ActorRole[];
  readonly reviewId: string;
  readonly decision: EvidenceDecision;
  readonly feedback?: string | null;
}

export interface ReviewEvidenceResult {
  readonly attempt: Attempt;
  readonly review: EvidenceReview;
}

export function reviewEvidence(
  input: ReviewEvidenceInput,
  now: Date,
): ReviewEvidenceResult {
  const {
    attempt,
    mission,
    evidence,
    existingReview,
    reviewerId,
    reviewerRoles,
    reviewId,
    decision,
  } = input;

  assertCanReviewMissionEvidence(
    mission,
    reviewerId,
    reviewerRoles,
    attempt.id,
  );

  if (existingReview !== null) {
    throw new Errors.EvidenceAlreadyReviewedError(evidence.id);
  }
  if (evidence.attemptId !== attempt.id) {
    throw new Errors.EvidenceNotFoundError(evidence.id);
  }

  if (attempt.status === 'IN_PROGRESS') {
    const reconciled = reconcileAttemptExpiration(attempt, now);
    if (reconciled.attempt.status === 'EXPIRED') {
      throw new AttemptErrors.AttemptExpiredError(attempt.id);
    }
  } else if (isFinalAttemptStatus(attempt.status)) {
    throw new AttemptErrors.InvalidAttemptTransitionError(
      attempt.id,
      attempt.status,
      'review evidence',
    );
  }

  const { progress } = requireObjectiveAndProgress(
    attempt,
    mission,
    evidence.objectiveId,
  );
  if (progress.status !== 'SUBMITTED') {
    throw new Errors.InvalidObjectiveProgressTransitionError(
      attempt.id,
      evidence.objectiveId,
      progress.status,
      'review evidence',
    );
  }

  const review: EvidenceReview = {
    id: reviewId,
    evidenceId: evidence.id,
    reviewerId,
    decision,
    feedback: normalizeReviewFeedback(evidence.id, decision, input.feedback),
    reviewedAt: now,
  };

  let nextObjectiveProgress: ObjectiveProgress;
  if (decision === 'APPROVED') {
    nextObjectiveProgress = {
      objectiveId: evidence.objectiveId,
      status: 'COMPLETED',
      completedAt: now,
    };
  } else {
    nextObjectiveProgress = {
      objectiveId: evidence.objectiveId,
      status: 'REJECTED',
      completedAt: null,
    };
  }

  const updatedProgress = replaceObjectiveProgress(
    attempt.objectivesProgress,
    evidence.objectiveId,
    nextObjectiveProgress,
  );

  if (decision === 'REJECTED') {
    if (isAttemptExpiredAt(attempt, now)) {
      return {
        review,
        attempt: {
          ...attempt,
          status: 'EXPIRED',
          finishedAt: attempt.deadline,
          updatedAt: now,
          objectivesProgress: updatedProgress,
        },
      };
    }

    return {
      review,
      attempt: {
        ...attempt,
        status: 'IN_PROGRESS',
        updatedAt: now,
        objectivesProgress: updatedProgress,
      },
    };
  }

  return {
    review,
    attempt: applyProgressStatus(attempt, updatedProgress, now),
  };
}

export function assertCanReviewMissionEvidence(
  mission: Mission,
  actorId: string,
  actorRoles: readonly ActorRole[],
  attemptId = mission.id,
): void {
  const allowed = mission.authorId === actorId || actorRoles.includes('admin');
  if (!allowed) {
    throw new AttemptErrors.ForbiddenAttemptActionError(
      attemptId,
      'review evidence',
    );
  }
}
export function assertCanReadEvidenceBlob(
  attempt: Attempt,
  mission: Mission,
  actorId: string,
  actorRoles: readonly ActorRole[],
): void {
  const allowed =
    attempt.explorerId === actorId ||
    mission.authorId === actorId ||
    actorRoles.includes('admin');
  if (!allowed) {
    throw new AttemptErrors.ForbiddenAttemptActionError(
      attempt.id,
      'read evidence blob',
    );
  }
}

function assertExplorer(
  attempt: Attempt,
  actorId: string,
  action: string,
): void {
  if (attempt.explorerId !== actorId) {
    throw new AttemptErrors.ForbiddenAttemptActionError(attempt.id, action);
  }
}

function assertActiveInProgress(
  attempt: Attempt,
  now: Date,
  action: string,
): void {
  const reconciled = reconcileAttemptExpiration(attempt, now);
  if (reconciled.attempt.status === 'EXPIRED') {
    throw new AttemptErrors.AttemptExpiredError(attempt.id);
  }
  if (attempt.status !== 'IN_PROGRESS') {
    throw new AttemptErrors.InvalidAttemptTransitionError(
      attempt.id,
      attempt.status,
      action,
    );
  }
}

function requireObjectiveAndProgress(
  attempt: Attempt,
  mission: Mission,
  objectiveId: string,
): { objective: Objective; progress: ObjectiveProgress } {
  const objective = mission.objectives.find((item) => item.id === objectiveId);
  const progress = attempt.objectivesProgress.find(
    (item) => item.objectiveId === objectiveId,
  );
  if (objective === undefined || progress === undefined) {
    throw new Errors.ObjectiveNotFoundError(attempt.id, objectiveId);
  }
  return { objective, progress };
}

function replaceObjectiveProgress(
  list: readonly ObjectiveProgress[],
  objectiveId: string,
  next: ObjectiveProgress,
): ObjectiveProgress[] {
  return list.map((item) => (item.objectiveId === objectiveId ? next : item));
}

function applyProgressStatus(
  attempt: Attempt,
  objectivesProgress: readonly ObjectiveProgress[],
  now: Date,
): Attempt {
  const allCompleted = objectivesProgress.every(
    (item) => item.status === 'COMPLETED',
  );
  if (allCompleted) {
    return {
      ...attempt,
      status: 'SUCCEEDED',
      finishedAt: now,
      updatedAt: now,
      objectivesProgress,
    };
  }

  const allMarked = objectivesProgress.every(
    (item) => item.status === 'COMPLETED' || item.status === 'SUBMITTED',
  );
  if (allMarked) {
    return {
      ...attempt,
      status: 'IN_REVIEW',
      updatedAt: now,
      objectivesProgress,
    };
  }

  return {
    ...attempt,
    status: 'IN_PROGRESS',
    updatedAt: now,
    objectivesProgress,
  };
}

function normalizeReviewFeedback(
  evidenceId: string,
  decision: EvidenceDecision,
  rawFeedback: string | null | undefined,
): string | null {
  const trimmed = rawFeedback?.trim() ?? '';
  if (decision === 'REJECTED' && trimmed.length === 0) {
    throw new Errors.ReviewFeedbackRequiredError(evidenceId);
  }
  if (trimmed.length > MAX_EVIDENCE_FEEDBACK_LENGTH) {
    throw new Errors.InvalidEvidenceContentError(
      `review feedback exceeds ${MAX_EVIDENCE_FEEDBACK_LENGTH} characters`,
    );
  }
  return trimmed.length === 0 ? null : trimmed;
}
