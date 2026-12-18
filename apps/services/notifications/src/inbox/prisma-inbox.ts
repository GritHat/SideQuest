import { Injectable } from '@nestjs/common';

import { type Prisma, PrismaService } from '../prisma/prisma.service.js';

export interface IncomingEvent {
  eventId: string;
  type: string;
}

/**
 * Idempotent consumer inbox (manifesto §3). JetStream delivers at least once:
 * the event id is recorded in the same transaction as its effects, so a
 * redelivered event changes nothing, and a failed handler can be retried.
 */
@Injectable()
export class PrismaInbox {
  constructor(private readonly prisma: PrismaService) {}

  /** Runs `handle` unless the event was already processed; returns whether it ran. */
  processOnce(
    event: IncomingEvent,
    processedAt: Date,
    handle: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      // A concurrent delivery of the same event waits on the primary key here,
      // then sees the conflict and skips.
      const { count } = await tx.inboxEvent.createMany({
        data: [{ eventId: event.eventId, type: event.type, processedAt }],
        skipDuplicates: true,
      });
      if (count === 0) {
        return false;
      }
      await handle(tx);
      return true;
    });
  }
}
