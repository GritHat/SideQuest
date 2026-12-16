import type { Mission } from '../../missions/domain/mission.js';
import type {
  ActorRole,
  Objective,
} from '../../missions/domain/mission.types.js';
import * as Errors from './attempt.errors.js';
import type { Attempt } from './attempt.js';
import * as Types from './attempt.types.js';

export interface CreateAttemptInput {
  readonly id: string;
  readonly mission: Mission;
  readonly explorerId: string;
}

export interface ExpirationReconciliation {
  readonly attempt: Attempt;
  readonly changed: boolean;
}

/**
 * Checks whether `explorerId` can accept `mission` at `now` (RD-03, A-03, A-04, UC-04.1 ext. 6b).
 */
export function assertMissionAvailableFor(
  mission: Mission,
  explorerId: string,
  now: Date,
): void {
  if (mission.status !== 'PUBLISHED') {
    throw new Errors.MissionUnavailableError(
      mission.id,
      `mission status is ${mission.status}`,
    );
  }

  if (mission.authorId === explorerId) {
    throw new Errors.MissionUnavailableError(
      mission.id,
      'author cannot accept their own mission',
    );
  }

  const { startsAt, endsAt } = mission.availabilityWindow;
  const nowMs = now.getTime();
  if (startsAt !== null && nowMs < startsAt.getTime()) {
    throw new Errors.MissionUnavailableError(
      mission.id,
      'mission is not yet available',
    );
  }
  // A-03: t = endsAt is already out of time.
  if (endsAt !== null && nowMs >= endsAt.getTime()) {
    throw new Errors.MissionUnavailableError(
      mission.id,
      'mission availability window has ended',
    );
  }

  if (mission.mode === 'SECRET_TIMED' && mission.durationMinutes === null) {
    throw new Errors.MissionUnavailableError(
      mission.id,
      'secret timed mission has no duration configured',
    );
  }
}

/**
 * Computes the attempt deadline (RD-06):
 * - SECRET_TIMED: acceptedAt + durationMinutes
 * - ORDINARY: mission availability window end (or null if open-ended)
 */
export function computeAttemptDeadline(
  mission: Mission,
  acceptedAt: Date,
): Date | null {
  if (mission.mode === 'SECRET_TIMED') {
    if (mission.durationMinutes === null) {
      throw new Errors.MissionUnavailableError(
        mission.id,
        'secret timed mission has no duration configured',
      );
    }
    return new Date(acceptedAt.getTime() + mission.durationMinutes * 60_000);
  }

  return mission.availabilityWindow.endsAt;
}

export function createAttempt(input: CreateAttemptInput, now: Date): Attempt {
  const { id, mission, explorerId } = input;
  assertMissionAvailableFor(mission, explorerId, now);

  const deadline = computeAttemptDeadline(mission, now);
  return {
    id,
    missionId: mission.id,
    explorerId,
    status: 'IN_PROGRESS',
    acceptedAt: now,
    deadline,
    finishedAt: null,
    updatedAt: now,
    objectivesProgress: mission.objectives.map((objective) => ({
      objectiveId: objective.id,
      status: 'PENDING',
      completedAt: null,
    })),
  };
}

/**
 * Exact expiration check (RD-06, A-03): `t = deadline` is already expired.
 */
export function isAttemptExpiredAt(attempt: Attempt, now: Date): boolean {
  return (
    attempt.deadline !== null && now.getTime() >= attempt.deadline.getTime()
  );
}

/**
 * Reconciles expiration on read/write or periodic sweep (A-06, RD-04, RD-06, A-03).
 * Only `IN_PROGRESS` attempts auto-expire at `deadline`; `IN_REVIEW` attempts wait
 * for evidence verification (RD-04).
 */
export function reconcileAttemptExpiration(
  attempt: Attempt,
  now: Date,
): ExpirationReconciliation {
  if (attempt.status !== 'IN_PROGRESS' || !isAttemptExpiredAt(attempt, now)) {
    return { attempt, changed: false };
  }

  return {
    changed: true,
    attempt: {
      ...attempt,
      status: 'EXPIRED',
      finishedAt: attempt.deadline,
      updatedAt: now,
    },
  };
}

/**
 * Remaining time in milliseconds for the server-authoritative countdown (RNF-06).
 */
export function computeRemainingMs(attempt: Attempt, now: Date): number | null {
  if (attempt.deadline === null) {
    return null;
  }
  if (attempt.status !== 'IN_PROGRESS') {
    return 0;
  }
  return Math.max(0, attempt.deadline.getTime() - now.getTime());
}

/** Marks a self-reported objective complete (UC-05.1); evidence objectives use UC-05.2. */
export function completeObjective(
  attempt: Attempt,
  objective: Objective,
  actorId: string,
  now: Date,
): Attempt {
  assertExplorer(attempt, actorId, 'complete objective');

  const reconciled = reconcileAttemptExpiration(attempt, now);
  if (reconciled.attempt.status === 'EXPIRED') {
    throw new Errors.AttemptExpiredError(attempt.id);
  }

  attempt = reconciled.attempt;

  if (attempt.status !== 'IN_PROGRESS') {
    throw new Errors.InvalidAttemptTransitionError(
      attempt.id,
      attempt.status,
      'complete objective',
    );
  }
  if (objective.kind !== 'SELF_REPORTED') {
    throw new Errors.ObjectiveRequiresEvidenceError(objective.id);
  }

  const progress = attempt.objectivesProgress.find(
    (item) => item.objectiveId === objective.id,
  );
  if (progress === undefined) {
    throw new Errors.ObjectiveNotFoundError(objective.id);
  }
  if (progress.status === 'COMPLETED') return attempt;
  if (progress.status !== 'PENDING') {
    throw new Errors.InvalidAttemptTransitionError(
      attempt.id,
      attempt.status,
      'complete objective',
    );
  }

  return {
    ...attempt,
    updatedAt: now,
    objectivesProgress: attempt.objectivesProgress.map((item) =>
      item.objectiveId === objective.id
        ? { ...item, status: 'COMPLETED', completedAt: now }
        : item,
    ),
  };
}

/**
 * Permanently abandons an active attempt with 0 XP (UC-05.4, A-05).
 * Checks expiration first (A-06): an already overdue `IN_PROGRESS` attempt cannot be abandoned.
 */
export function abandonAttempt(
  attempt: Attempt,
  actorId: string,
  now: Date,
): Attempt {
  assertExplorer(attempt, actorId, 'abandon');

  const reconciled = reconcileAttemptExpiration(attempt, now);
  if (reconciled.attempt.status === 'EXPIRED') {
    throw new Errors.AttemptExpiredError(attempt.id);
  }

  if (Types.isFinalAttemptStatus(attempt.status)) {
    throw new Errors.InvalidAttemptTransitionError(
      attempt.id,
      attempt.status,
      'abandon',
    );
  }

  return {
    ...attempt,
    status: 'ABANDONED',
    finishedAt: now,
    updatedAt: now,
  };
}

export function assertCanReadAttempt(attempt: Attempt, actorId: string): void {
  assertExplorer(attempt, actorId, 'read');
}

function assertExplorer(
  attempt: Attempt,
  actorId: string,
  action: string,
): void {
  if (attempt.explorerId !== actorId) {
    throw new Errors.ForbiddenAttemptActionError(attempt.id, action);
  }
}

export interface EvidenceVerificationResult {
  readonly attempt: Attempt;
  readonly review: Types.EvidenceReview;
  readonly xpAward: Types.XpAward | null;
}

export const MAX_EVIDENCE_FEEDBACK_LENGTH = 500;

/** UC-05.3: the mission author or an admin approves/rejects submitted evidence. */
export function verifyEvidence(
  attempt: Attempt,
  mission: Mission,
  evidence: Types.EvidenceSubmission,
  reviewerId: string,
  reviewerRoles: readonly ActorRole[],
  decision: Types.EvidenceDecision,
  feedback: string | null,
  reviewId: string,
  xpAwardId: string,
  now: Date,
): EvidenceVerificationResult {
  if (
    mission.authorId !== reviewerId &&
    !reviewerRoles.includes('admin')
  ) {
    throw new Errors.ForbiddenEvidenceVerificationError(evidence.id);
  }

  if (evidence.attemptId !== attempt.id) {
    throw new Errors.EvidenceNotFoundError(evidence.id);
  }
  if (attempt.status !== 'IN_REVIEW') {
    throw new Errors.InvalidAttemptTransitionError(
      attempt.id,
      attempt.status,
      'verify evidence',
    );
  }

  const progress = attempt.objectivesProgress.find(
    (item) => item.objectiveId === evidence.objectiveId,
  );
  if (progress === undefined) {
    throw new Errors.ObjectiveNotFoundError(evidence.objectiveId);
  }
  if (progress.status !== 'SUBMITTED') {
    throw new Errors.InvalidAttemptTransitionError(
      attempt.id,
      attempt.status,
      'verify evidence',
    );
  }

  const cleanFeedback = feedback?.trim() || null;
  if (
    decision === 'REJECTED' &&
    (cleanFeedback === null ||
      cleanFeedback.length > MAX_EVIDENCE_FEEDBACK_LENGTH)
  ) {
    throw new Errors.InvalidEvidenceFeedbackError(evidence.id, feedback ?? '');
  }
  if (
    cleanFeedback !== null &&
    cleanFeedback.length > MAX_EVIDENCE_FEEDBACK_LENGTH
  ) {
    throw new Errors.InvalidEvidenceFeedbackError(evidence.id, cleanFeedback);
  }

  const review: Types.EvidenceReview = {
    id: reviewId,
    evidenceId: evidence.id,
    attemptId: attempt.id,
    objectiveId: evidence.objectiveId,
    reviewerId,
    decision,
    feedback: cleanFeedback,
    reviewedAt: now,
  };

  if (decision === 'REJECTED') {
    const deadlinePassed =
      attempt.deadline !== null && now.getTime() >= attempt.deadline.getTime();
    const objectivesProgress = attempt.objectivesProgress.map((item) =>
      item.objectiveId === evidence.objectiveId
        ? { ...item, status: 'PENDING' as const, completedAt: null }
        : item,
    );

    if (deadlinePassed) {
      return {
        attempt: {
          ...attempt,
          status: 'EXPIRED',
          finishedAt: attempt.deadline,
          updatedAt: now,
          objectivesProgress,
        },
        review,
        xpAward: null,
      };
    }

    return {
      attempt: {
        ...attempt,
        status: 'IN_PROGRESS',
        updatedAt: now,
        objectivesProgress,
      },
      review,
      xpAward: null,
    };
  }

  const objectivesProgress = attempt.objectivesProgress.map((item) =>
    item.objectiveId === evidence.objectiveId
      ? { ...item, status: 'COMPLETED' as const, completedAt: now }
      : item,
  );
  const allCompleted = objectivesProgress.every(
    (item) => item.status === 'COMPLETED',
  );

  if (!allCompleted) {
    return {
      attempt: {
        ...attempt,
        status: 'IN_REVIEW',
        updatedAt: now,
        objectivesProgress,
      },
      review,
      xpAward: null,
    };
  }

  const xpAward: Types.XpAward = {
    id: xpAwardId,
    attemptId: attempt.id,
    missionId: mission.id,
    explorerId: attempt.explorerId,
    xp: mission.xp,
    awardedAt: now,
  };

  return {
    attempt: {
      ...attempt,
      status: 'SUCCEEDED',
      finishedAt: now,
      updatedAt: now,
      objectivesProgress,
    },
    review,
    xpAward,
  };
}
