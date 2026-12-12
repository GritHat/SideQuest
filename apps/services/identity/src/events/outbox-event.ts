import type { Prisma } from '@prisma/client';
import type { EventDefinition } from '@sidequest/messaging';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';

export interface OutboxEventInput<S extends z.ZodType> {
  /** The user the event is about. */
  aggregateId: string;
  /** The user's `version` after the change. */
  aggregateVersion: number;
  occurredAt: Date;
  payload: z.input<S>;
  correlationId?: string;
}

/**
 * Builds the outbox row of an identity event (manifesto §3). The payload is parsed
 * with the event's contract (`.strict()`), so a private field (email, names, hash)
 * fails here, inside the transaction, and never leaves the service.
 */
export function toOutboxRow<T extends string, S extends z.ZodType>(
  definition: EventDefinition<T, S>,
  input: OutboxEventInput<S>,
): Prisma.OutboxEventCreateInput {
  return {
    id: uuidv7(),
    eventId: uuidv7(),
    eventType: definition.type,
    aggregateId: input.aggregateId,
    aggregateVersion: input.aggregateVersion,
    correlationId: input.correlationId ?? null,
    payload: definition.payload.parse(input.payload) as Prisma.InputJsonValue,
    occurredAt: input.occurredAt,
  };
}
