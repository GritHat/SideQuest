import type { EventEnvelope } from './envelope.js';

/**
 * The producer's outbox table (manifesto §3): events are written in the same
 * transaction as the change they describe, and published afterwards.
 */
export interface OutboxStore {
  /** The oldest unpublished events, in the order they were written. */
  pending(limit: number): Promise<EventEnvelope[]>;
  markPublished(eventIds: readonly string[], at: Date): Promise<void>;
}

export interface EventPublisher {
  /** Resolves once the broker has stored the event. Publishing the same `eventId` twice stores it once. */
  publish(event: EventEnvelope): Promise<void>;
}

export interface OutboxRelayOptions {
  /** Events read per round (default 100). */
  batchSize?: number;
  now: () => Date;
}

/**
 * Moves events from the outbox to the broker, at least once and in order.
 * An event is marked as published only after the broker has acknowledged it;
 * if the process stops in between, the next round sends it again and the broker
 * drops the dupliCATe by `eventId`.
 */
export class OutboxRelay {
  private readonly batchSize: number;

  constructor(
    private readonly store: OutboxStore,
    private readonly publisher: EventPublisher,
    private readonly options: OutboxRelayOptions,
  ) {
    this.batchSize = options.batchSize ?? 100;
  }

  /**
   * Publishes one batch and returns how many events were published. Stops at the
   * first failure, so a later event never overtakes an earlier one, then rethrows.
   */
  async relayOnce(): Promise<number> {
    const events = await this.store.pending(this.batchSize);
    const published: string[] = [];
    try {
      for (const event of events) {
        await this.publisher.publish(event);
        published.push(event.eventId);
      }
    } finally {
      if (published.length > 0) {
        await this.store.markPublished(published, this.options.now());
      }
    }
    return published.length;
  }

  /**
   * Runs {@link relayOnce} every `intervalMs`, and again at once while full batches
   * keep coming. Errors go to `onError` and the next round retries.
   * Returns a function that stops the loop and waits for the current round.
   */
  start(
    intervalMs: number,
    onError: (error: unknown) => void,
  ): () => Promise<void> {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: Promise<void> = Promise.resolve();

    const round = async (): Promise<void> => {
      let count = 0;
      try {
        count = await this.relayOnce();
      } catch (error) {
        onError(error);
      }
      if (!stopped) {
        timer = setTimeout(tick, count === this.batchSize ? 0 : intervalMs);
      }
    };
    const tick = () => {
      current = round();
    };

    tick();
    return async () => {
      stopped = true;
      clearTimeout(timer);
      await current;
    };
  }
}
