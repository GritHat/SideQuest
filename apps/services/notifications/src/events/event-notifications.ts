import {
  questAttemptAcceptedV1,
  questAttemptFinishedV1,
  questAttemptInvalidatedV1,
  questEvidenceReviewedV1,
} from '@sidequest/contracts';
import { type EventEnvelope, readEvent } from '@sidequest/messaging';

import type { NotificationPayload } from '../notifications/notification.js';

/** The notification types the SPA renders (UC-06.2). */
export const NOTIFICATION_TYPES = {
  attemptAccepted: 'attempt.accepted',
  attemptSucceeded: 'attempt.succeeded',
  attemptExpired: 'attempt.expired',
  attemptInvalidated: 'attempt.invalidated',
  evidenceReviewed: 'evidence.reviewed',
} as const;

/** The quest events that produce notifications: the consumer subscribes to these only. */
export const NOTIFYING_EVENT_TYPES = [
  questAttemptAcceptedV1.type,
  questAttemptFinishedV1.type,
  questAttemptInvalidatedV1.type,
  questEvidenceReviewedV1.type,
] as const;

export interface NotificationDraft {
  recipientId: string;
  type: string;
  /** Rendering data only: ids and public facts, never secret objectives or personal data (§0.4). */
  payload: NotificationPayload;
}

/**
 * Who is told what about an event (UC-06.2: acceptances, outcomes, reviews).
 * Pure: the same event always gives the same drafts. Throws `InvalidEventError`
 * when the payload breaks its contract.
 */
export function notificationsFor(event: EventEnvelope): NotificationDraft[] {
  const accepted = readEvent(questAttemptAcceptedV1, event);
  if (accepted) {
    // UC-04.1 step 6: the author learns that someone accepted the mission.
    const { attemptId, missionId, explorerId, authorId, acceptedAt } =
      accepted.payload;
    return [
      {
        recipientId: authorId,
        type: NOTIFICATION_TYPES.attemptAccepted,
        payload: { attemptId, missionId, explorerId, acceptedAt },
      },
    ];
  }

  const finished = readEvent(questAttemptFinishedV1, event);
  if (finished) {
    const { attemptId, missionId, explorerId, outcome, xp, finishedAt } =
      finished.payload;
    // The explorer abandoned it themselves: nothing to tell them. The author's
    // notification (A-05) needs `authorId` in the event, which the contract lacks.
    if (outcome === 'ABANDONED') return [];
    return [
      {
        recipientId: explorerId,
        type:
          outcome === 'SUCCEEDED'
            ? NOTIFICATION_TYPES.attemptSucceeded
            : NOTIFICATION_TYPES.attemptExpired,
        payload: { attemptId, missionId, xp, finishedAt },
      },
    ];
  }

  const invalidated = readEvent(questAttemptInvalidatedV1, event);
  if (invalidated) {
    // RD-09: the users involved are told, with the recorded reason.
    const {
      attemptId,
      missionId,
      explorerId,
      revokedXp,
      reason,
      invalidatedAt,
    } = invalidated.payload;
    return [
      {
        recipientId: explorerId,
        type: NOTIFICATION_TYPES.attemptInvalidated,
        payload: { attemptId, missionId, revokedXp, reason, invalidatedAt },
      },
    ];
  }

  const reviewed = readEvent(questEvidenceReviewedV1, event);
  if (reviewed) {
    const {
      evidenceId,
      attemptId,
      missionId,
      objectiveId,
      explorerId,
      decision,
      feedback,
      reviewedAt,
    } = reviewed.payload;
    return [
      {
        recipientId: explorerId,
        type: NOTIFICATION_TYPES.evidenceReviewed,
        payload: {
          evidenceId,
          attemptId,
          missionId,
          objectiveId,
          decision,
          feedback,
          reviewedAt,
        },
      },
    ];
  }

  return [];
}
