import type { EventDefinition } from '@sidequest/messaging';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';

import type { Prisma } from '../generated/prisma/client.js';

/**
 * An event a use case wants published (manifesto §3). The application layer
 * builds it; the repository writes it to the outbox in the same transaction as
 * the change, with the aggregate's new version.
 */
export interface OutboxMessage {
  readonly definition: EventDefinition<string, z.ZodType>;
  readonly payload: unknown;
  readonly occurredAt: Date;
}

export function outboxMessage<T extends string, S extends z.ZodType>(
  definition: EventDefinition<T, S>,
  payload: z.input<S>,
  occurredAt: Date,
): OutboxMessage {
  return { definition, payload, occurredAt };
}

/**
 * The outbox row of a message. The payload is parsed with the event's contract
 * (`.strict()`), so a secret field (objectives, exact location) fails here,
 * inside the transaction, and never leaves the service (§0.4, RNF-03).
 */
export function toOutboxRow(
  message: OutboxMessage,
  aggregateId: string,
  aggregateVersion: number,
): Prisma.OutboxEventCreateManyInput {
  return {
    id: uuidv7(),
    eventId: uuidv7(),
    eventType: message.definition.type,
    aggregateId,
    aggregateVersion,
    payload: message.definition.payload.parse(
      message.payload,
    ) as Prisma.InputJsonValue,
    occurredAt: message.occurredAt,
  };
}
