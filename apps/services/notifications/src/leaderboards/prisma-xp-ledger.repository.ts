import { Injectable } from '@nestjs/common';

import type { Prisma } from '../prisma/prisma.service.js';
import type { XpLedgerDraft } from './xp-ledger-events.js';

/**
 * Append-only XP ledger persistence (manifesto §4, RD-09, RD-10).
 * Never updates or deletes rows; duplicate `eventId` deliveries are ignored.
 */
@Injectable()
export class PrismaXpLedgerRepository {
  /** Inserts inside the inbox transaction; returns true when a new row was written. */
  async append(
    tx: Prisma.TransactionClient,
    draft: XpLedgerDraft,
    recordedAt: Date,
  ): Promise<boolean> {
    let occurredAt = draft.occurredAt;

    if (draft.kind === 'COMPENSATION') {
      const original = await tx.xpLedgerEntry.findFirst({
        where: { attemptId: draft.attemptId, xpDelta: { gt: 0 } },
        select: { occurredAt: true },
      });
      if (!original) {
        throw new Error(
          `Original XP credit for attempt ${draft.attemptId} not found yet; retry compensation after credit arrives`,
        );
      }
      occurredAt = original.occurredAt;
    }

    const { count } = await tx.xpLedgerEntry.createMany({
      data: [
        {
          eventId: draft.eventId,
          userId: draft.userId,
          attemptId: draft.attemptId,
          missionId: draft.missionId,
          xpDelta: draft.xpDelta,
          missionsDelta: draft.missionsDelta,
          occurredAt,
          recordedAt,
        },
      ],
      skipDuplicates: true,
    });
    return count > 0;
  }
}
