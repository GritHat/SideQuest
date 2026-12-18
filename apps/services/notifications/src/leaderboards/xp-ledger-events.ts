import {
  questAttemptFinishedV1,
  questAttemptInvalidatedV1,
} from '@sidequest/contracts';
import { type EventEnvelope, readEvent } from '@sidequest/messaging';

/** Quest events that affect the append-only XP ledger (RD-09, RD-10). */
export const XP_LEDGER_EVENT_TYPES = [
  questAttemptFinishedV1.type,
  questAttemptInvalidatedV1.type,
] as const;

export interface XpLedgerDraft {
  kind: 'CREDIT' | 'COMPENSATION';
  eventId: string;
  userId: string;
  attemptId: string;
  missionId: string;
  xpDelta: number;
  missionsDelta: number;
  /** `finishedAt` for CREDIT; `invalidatedAt` as fallback for COMPENSATION. */
  occurredAt: Date;
}

/**
 * Turns one quest event into an append-only ledger entry, or `null` when the
 * event does not change XP/completed-missions totals (A-05, RD-09).
 * Throws `InvalidEventError` when the payload breaks its contract.
 */
export function ledgerEntryFor(event: EventEnvelope): XpLedgerDraft | null {
  const finished = readEvent(questAttemptFinishedV1, event);
  if (finished) {
    const { attemptId, missionId, explorerId, outcome, xp, finishedAt } =
      finished.payload;
    if (outcome !== 'SUCCEEDED') return null;

    return {
      kind: 'CREDIT',
      eventId: event.eventId,
      userId: explorerId,
      attemptId,
      missionId,
      xpDelta: xp,
      missionsDelta: 1,
      occurredAt: new Date(finishedAt),
    };
  }

  const invalidated = readEvent(questAttemptInvalidatedV1, event);
  if (invalidated) {
    const { attemptId, missionId, explorerId, revokedXp, invalidatedAt } =
      invalidated.payload;
    if (revokedXp === 0) return null;

    return {
      kind: 'COMPENSATION',
      eventId: event.eventId,
      userId: explorerId,
      attemptId,
      missionId,
      xpDelta: -revokedXp,
      missionsDelta: -1,
      occurredAt: new Date(invalidatedAt),
    };
  }

  return null;
}
