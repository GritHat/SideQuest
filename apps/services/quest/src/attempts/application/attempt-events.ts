import {
  questAttemptAcceptedV1,
  questAttemptFinishedV1,
  questEvidenceReviewedV1,
} from '@sidequest/contracts';

import {
  outboxMessage,
  type OutboxMessage,
} from '../../events/outbox-message.js';
import type { Mission } from '../../missions/domain/mission.js';
import type { Attempt } from '../domain/attempt.js';
import { isFinalAttemptStatus } from '../domain/attempt.types.js';
import type { Evidence, EvidenceReview } from '../domain/evidence.js';

/**
 * quest.attempt.accepted.v1 (UC-04.1 step 6): the author is notified. Ids, the
 * title and times only: the objectives and the exact location stay in quest.
 */
export function attemptAccepted(
  attempt: Attempt,
  mission: Mission,
): OutboxMessage {
  return outboxMessage(
    questAttemptAcceptedV1,
    {
      attemptId: attempt.id,
      missionId: mission.id,
      missionTitle: mission.title,
      explorerId: attempt.explorerId,
      authorId: mission.authorId,
      acceptedAt: attempt.acceptedAt.toISOString(),
      deadline: attempt.deadline?.toISOString() ?? null,
    },
    attempt.acceptedAt,
  );
}

/**
 * quest.attempt.finished.v1 with the attempt's outcome: EXPIRED (UC-04.3) tells
 * the explorer, ABANDONED (A-05) tells the author. Only SUCCEEDED earns XP.
 */
export function attemptFinished(
  attempt: Attempt,
  mission: Mission,
): OutboxMessage {
  const { status, finishedAt } = attempt;
  if (!isFinalAttemptStatus(status) || finishedAt === null) {
    // Only final states reach here: anything else is a bug, not input.
    throw new Error(`Attempt ${attempt.id} is not finished (${status})`);
  }
  return outboxMessage(
    questAttemptFinishedV1,
    {
      attemptId: attempt.id,
      missionId: mission.id,
      missionTitle: mission.title,
      explorerId: attempt.explorerId,
      authorId: mission.authorId,
      outcome: status,
      category: mission.category,
      mode: mission.mode,
      xp: status === 'SUCCEEDED' ? mission.xp : 0,
      durationMs: finishedAt.getTime() - attempt.acceptedAt.getTime(),
      finishedAt: finishedAt.toISOString(),
    },
    finishedAt,
  );
}

/**
 * quest.evidence.reviewed.v1 (UC-05.3 / R06): tells the explorer whether their
 * submitted evidence was approved or rejected (with feedback). Carries no blobs
 * or secret mission details.
 */
export function evidenceReviewed(
  attempt: Attempt,
  mission: Mission,
  evidence: Evidence,
  review: EvidenceReview,
): OutboxMessage {
  return outboxMessage(
    questEvidenceReviewedV1,
    {
      evidenceId: evidence.id,
      attemptId: attempt.id,
      missionId: mission.id,
      missionTitle: mission.title,
      objectiveId: evidence.objectiveId,
      explorerId: attempt.explorerId,
      reviewerId: review.reviewerId,
      decision: review.decision,
      feedback: review.feedback,
      reviewedAt: review.reviewedAt.toISOString(),
    },
    review.reviewedAt,
  );
}
