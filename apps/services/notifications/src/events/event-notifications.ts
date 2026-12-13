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
  attemptAbandoned: 'attempt.abandoned',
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
    const {
      attemptId,
      missionId,
      missionTitle,
      explorerId,
      authorId,
      acceptedAt,
    } = accepted.payload;
    return [
      {
        recipientId: authorId,
        type: NOTIFICATION_TYPES.attemptAccepted,
        payload: { attemptId, missionId, missionTitle, explorerId, acceptedAt },
      },
    ];
  }

  const finished = readEvent(questAttemptFinishedV1, event);
  if (finished) {
    const {
      attemptId,
      missionId,
      missionTitle,
      explorerId,
      authorId,
      outcome,
      xp,
      finishedAt,
    } = finished.payload;
    if (outcome === 'ABANDONED') {
      // A-05: abandoning is final and the author is told. The explorer did it
      // themselves, so they get nothing.
      return [
        {
          recipientId: authorId,
          type: NOTIFICATION_TYPES.attemptAbandoned,
          payload: {
            attemptId,
            missionId,
            missionTitle,
            explorerId,
            finishedAt,
          },
        },
      ];
    }
    // SUCCEEDED (UC-05.3 outcome) or EXPIRED (UC-04.3): the explorer is told.
    return [
      {
        recipientId: explorerId,
        type:
          outcome === 'SUCCEEDED'
            ? NOTIFICATION_TYPES.attemptSucceeded
            : NOTIFICATION_TYPES.attemptExpired,
        payload: { attemptId, missionId, missionTitle, xp, finishedAt },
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
      missionTitle,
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
          missionTitle,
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
