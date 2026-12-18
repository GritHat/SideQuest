import {
  questMissionPublishedV1,
  questMissionWithdrawnV1,
} from '@sidequest/contracts';

import {
  outboxMessage,
  type OutboxMessage,
} from '../../events/outbox-message.js';
import type { Mission } from '../domain/mission.js';

/**
 * quest.mission.published.v1: public facts only. Objectives, presentation and
 * location stay out (§0.4): the catalog's payload is `.strict()`.
 */
export function missionPublished(mission: Mission): OutboxMessage {
  const publishedAt = requireDate(
    mission.publishedAt,
    mission.id,
    'publishedAt',
  );
  return outboxMessage(
    questMissionPublishedV1,
    {
      missionId: mission.id,
      authorId: mission.authorId,
      title: mission.title,
      category: mission.category,
      difficulty: mission.difficulty,
      mode: mission.mode,
      xp: mission.xp,
      publishedAt: publishedAt.toISOString(),
    },
    publishedAt,
  );
}

/** quest.mission.withdrawn.v1 (RD-08): attempts in progress go on. */
export function missionWithdrawn(mission: Mission): OutboxMessage {
  const withdrawnAt = requireDate(
    mission.withdrawnAt,
    mission.id,
    'withdrawnAt',
  );
  return outboxMessage(
    questMissionWithdrawnV1,
    {
      missionId: mission.id,
      authorId: mission.authorId,
      withdrawnAt: withdrawnAt.toISOString(),
    },
    withdrawnAt,
  );
}

function requireDate(
  value: Date | null,
  missionId: string,
  field: string,
): Date {
  if (value === null) {
    // The lifecycle sets it on the transition: reaching this is a bug, not input.
    throw new Error(`Mission ${missionId} has no ${field}`);
  }
  return value;
}
