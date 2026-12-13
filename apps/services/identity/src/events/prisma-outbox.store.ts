import { Injectable } from '@nestjs/common';
import type { EventEnvelope, OutboxStore } from '@sidequest/messaging';

import { PrismaService } from '../prisma/prisma.service.js';

/** identity's `outbox` table, read by the relay in the order the events were written. */
@Injectable()
export class PrismaOutboxStore implements OutboxStore {
  constructor(private readonly prisma: PrismaService) {}

  async pending(limit: number): Promise<EventEnvelope[]> {
    const rows = await this.prisma.outboxEvent.findMany({
      where: { publishedAt: null },
      // ids are UUIDv7: they break ties between events written in the same millisecond.
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      eventId: row.eventId,
      type: row.eventType,
      occurredAt: row.occurredAt.toISOString(),
      producer: 'identity',
      aggregateId: row.aggregateId,
      aggregateVersion: row.aggregateVersion,
      ...(row.correlationId !== null && { correlationId: row.correlationId }),
      payload: row.payload,
    }));
  }

  async markPublished(eventIds: readonly string[], at: Date): Promise<void> {
    await this.prisma.outboxEvent.updateMany({
      where: { eventId: { in: [...eventIds] }, publishedAt: null },
      data: { publishedAt: at },
    });
  }
}
