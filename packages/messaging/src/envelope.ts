import { z } from 'zod';

/** The services that publish events (manifesto §2). */
export const PRODUCERS = ['identity', 'quest', 'notifications'] as const;
export type Producer = (typeof PRODUCERS)[number];

/** `<service>.<aggregate>.<fact>.v<N>`, e.g. `quest.attempt.accepted.v1` (manifesto §3). */
export const EVENT_TYPE_PATTERN =
  /^(identity|quest|notifications)\.[a-z]+(-[a-z]+)*\.[a-z]+(-[a-z]+)*\.v[1-9]\d*$/;

/**
 * The envelope of every event (manifesto §3, document §12.2). The payload is checked
 * separately, against the schema of its event type (see {@link defineEvent}).
 */
export const eventEnvelopeSchema = z.object({
  eventId: z.uuid(),
  type: z.string().regex(EVENT_TYPE_PATTERN),
  occurredAt: z.iso.datetime({ offset: true }),
  producer: z.enum(PRODUCERS),
  aggregateId: z.string().min(1),
  aggregateVersion: z.int().nonnegative(),
  correlationId: z.string().min(1).optional(),
  payload: z.unknown(),
});

export type EventEnvelope<P = unknown> = Omit<
  z.infer<typeof eventEnvelopeSchema>,
  'payload'
> & {
  payload: P;
};

/** The data an event or a message cannot be read as. */
export class InvalidEventError extends Error {
  constructor(
    message: string,
    readonly issues: readonly z.core.$ZodIssue[] = [],
  ) {
    super(message);
    this.name = 'InvalidEventError';
  }
}

/** One event type and the schema of its payload: the versioned contract of §0.8. */
export interface EventDefinition<T extends string, S extends z.ZodType> {
  readonly type: T;
  readonly payload: S;
}

export function defineEvent<const T extends string, S extends z.ZodType>(
  type: T,
  payload: S,
): EventDefinition<T, S> {
  if (!EVENT_TYPE_PATTERN.test(type)) {
    throw new Error(`"${type}" is not <service>.<aggregate>.<fact>.v<N>`);
  }
  return { type, payload };
}

/** Reads an envelope from unknown data (e.g. a parsed message body). */
export function parseEnvelope(data: unknown): EventEnvelope {
  const result = eventEnvelopeSchema.safeParse(data);
  if (!result.success) {
    throw new InvalidEventError('Invalid event envelope', result.error.issues);
  }
  return result.data;
}

/**
 * Narrows an envelope to one event type, checking its payload.
 * Returns `undefined` when the envelope is of another type.
 */
export function readEvent<T extends string, S extends z.ZodType>(
  definition: EventDefinition<T, S>,
  envelope: EventEnvelope,
): (EventEnvelope<z.infer<S>> & { type: T }) | undefined {
  if (envelope.type !== definition.type) {
    return undefined;
  }
  const result = definition.payload.safeParse(envelope.payload);
  if (!result.success) {
    throw new InvalidEventError(
      `Invalid payload for ${definition.type}`,
      result.error.issues,
    );
  }
  return { ...envelope, type: definition.type, payload: result.data };
}
