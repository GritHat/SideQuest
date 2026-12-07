import {
  AckPolicy,
  DeliverPolicy,
  JetStreamApiCodes,
  JetStreamApiError,
  type JetStreamClient,
  type JetStreamManager,
} from '@nats-io/jetstream';
import {
  parseEnvelope,
  type EventEnvelope,
  type Producer,
} from './envelope.js';
import type { EventPublisher } from './outbox-relay.js';

/** One stream per producer, holding all its event types: `quest.>` is stored in `QUEST`. */
export const streamName = (producer: Producer): string =>
  producer.toUpperCase();

/** Creates the producer's stream if missing. Producers and consumers both call it at startup. */
export async function ensureStream(
  jsm: JetStreamManager,
  producer: Producer,
): Promise<void> {
  const name = streamName(producer);
  try {
    await jsm.streams.info(name);
  } catch (error) {
    if (!isApiError(error, JetStreamApiCodes.StreamNotFound)) {
      throw error;
    }
    await jsm.streams.add({ name, subjects: [`${producer}.>`] });
  }
}

/**
 * Publishes an envelope on the subject named by its type, with `eventId` as the
 * message id: JetStream drops a second copy within its duplicate window (2 minutes),
 * which covers a relay that stopped before marking the event as published.
 */
export class JetStreamPublisher implements EventPublisher {
  constructor(private readonly js: JetStreamClient) {}

  async publish(event: EventEnvelope): Promise<void> {
    await this.js.publish(event.type, JSON.stringify(event), {
      msgID: event.eventId,
    });
  }
}

export type EventHandler = (event: EventEnvelope) => Promise<void>;

export interface ConsumeEventsOptions {
  /** Whose events to read. */
  producer: Producer;
  /** Durable consumer name, e.g. `notifications`: it remembers what was acknowledged across restarts. */
  durable: string;
  /** Event types to receive (default: all of the producer's). */
  types?: readonly string[];
  /**
   * Must be idempotent (manifesto §3: inbox keyed by `eventId`): an event can arrive
   * more than once. Throwing means "try again later".
   */
  handler: EventHandler;
  /** Wait before a failed event is delivered again (default 5 s). */
  retryDelayMs?: number;
  /** Deliveries before JetStream gives up on an event (default 20). */
  maxDeliver?: number;
  onError?: (error: unknown, event?: EventEnvelope) => void;
}

export type HandleResult = 'handled' | 'retry' | 'rejected';

/** The part of a JetStream message {@link handleMessage} needs. */
export interface AckableMessage {
  json(): unknown;
  ack(): void;
  nak(millis?: number): void;
  term(reason?: string): void;
}

/**
 * Handles one message: acknowledged after the handler succeeds, delivered again
 * after `retryDelayMs` if it throws, and dropped for good (`term`) if it is not a
 * valid envelope, since retrying cannot fix it.
 */
export async function handleMessage(
  message: AckableMessage,
  options: Pick<ConsumeEventsOptions, 'handler' | 'retryDelayMs' | 'onError'>,
): Promise<HandleResult> {
  let event: EventEnvelope;
  try {
    event = parseEnvelope(message.json());
  } catch (error) {
    options.onError?.(error);
    message.term('invalid event envelope');
    return 'rejected';
  }
  try {
    await options.handler(event);
    message.ack();
    return 'handled';
  } catch (error) {
    options.onError?.(error, event);
    message.nak(options.retryDelayMs ?? 5_000);
    return 'retry';
  }
}

/**
 * Reads the producer's events with a durable pull consumer, handling one event at a
 * time in the order they were stored. A failed event is delivered again after
 * `retryDelayMs` while the following ones go on: a handler that needs strict order
 * checks `aggregateVersion`. Returns a function that stops reading and waits for the
 * current event.
 */
export async function consumeEvents(
  js: JetStreamClient,
  jsm: JetStreamManager,
  options: ConsumeEventsOptions,
): Promise<() => Promise<void>> {
  const stream = streamName(options.producer);
  await ensureStream(jsm, options.producer);

  const config = {
    filter_subjects: options.types?.length
      ? [...options.types]
      : [`${options.producer}.>`],
    max_deliver: options.maxDeliver ?? 20,
  };
  try {
    await jsm.consumers.info(stream, options.durable);
    await jsm.consumers.update(stream, options.durable, config);
  } catch (error) {
    if (!isApiError(error, JetStreamApiCodes.ConsumerNotFound)) {
      throw error;
    }
    await jsm.consumers.add(stream, {
      ...config,
      durable_name: options.durable,
      ack_policy: AckPolicy.Explicit,
      deliver_policy: DeliverPolicy.All,
    });
  }

  const consumer = await js.consumers.get(stream, options.durable);
  const messages = await consumer.consume({ max_messages: 50 });
  const loop = (async () => {
    for await (const message of messages) {
      await handleMessage(message, options);
    }
  })();

  return async () => {
    await messages.close();
    await loop;
  };
}

function isApiError(error: unknown, code: number): boolean {
  return error instanceof JetStreamApiError && error.code === code;
}
