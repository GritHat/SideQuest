import { setTimeout as delay } from 'node:timers/promises';
import {
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  connectNats,
  ensureStream,
  type EventEnvelope,
  jetstream,
  jetstreamManager,
  JetStreamPublisher,
  OutboxRelay,
  type OutboxStore,
  type Producer,
} from '@sidequest/messaging';

/** A row of a service's `outbox` table (same Prisma model in every service). */
export interface OutboxRow {
  eventId: string;
  eventType: string;
  occurredAt: Date;
  aggregateId: string;
  aggregateVersion: number;
  correlationId: string | null;
  payload: unknown;
}

/** The part of a Prisma `outboxEvent` delegate the store uses. */
export interface OutboxTable {
  findMany(args: {
    where: { publishedAt: null };
    orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }];
    take: number;
  }): PromiseLike<OutboxRow[]>;
  updateMany(args: {
    where: { eventId: { in: string[] }; publishedAt: null };
    data: { publishedAt: Date };
  }): PromiseLike<unknown>;
}

/** A service's `outbox` table, read by the relay in the order the events were written. */
export class OutboxTableStore implements OutboxStore {
  constructor(
    private readonly table: OutboxTable,
    private readonly producer: Producer,
  ) {}

  async pending(limit: number): Promise<EventEnvelope[]> {
    const rows = await this.table.findMany({
      where: { publishedAt: null },
      // ids are UUIDv7: they break ties between events written in the same millisecond.
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      eventId: row.eventId,
      type: row.eventType,
      occurredAt: row.occurredAt.toISOString(),
      producer: this.producer,
      aggregateId: row.aggregateId,
      aggregateVersion: row.aggregateVersion,
      ...(row.correlationId !== null && { correlationId: row.correlationId }),
      payload: row.payload,
    }));
  }

  async markPublished(eventIds: readonly string[], at: Date): Promise<void> {
    await this.table.updateMany({
      where: { eventId: { in: [...eventIds] }, publishedAt: null },
      data: { publishedAt: at },
    });
  }
}

type NatsConnection = Awaited<ReturnType<typeof connectNats>>;

const CONNECT_RETRY_MS = 5000;

/**
 * Publishes a service's outbox to JetStream (stream `<PRODUCER>`, subjects `<producer>.>`).
 * Without NATS_URL the relay is off and the events wait in the outbox: tests and
 * a local run without the broker still work, and nothing is lost.
 * Startup never waits for the broker: the first connection is retried in the
 * background, and once connected the client reconnects on its own.
 */
export abstract class NatsOutboxRelayService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger('OutboxRelayService');
  private readonly shutdown = new AbortController();
  private connection?: NatsConnection;
  private stopRelay?: () => Promise<void>;
  private starting?: Promise<void>;

  protected constructor(
    private readonly config: ConfigService,
    private readonly store: OutboxStore,
    private readonly producer: Producer,
  ) {}

  onApplicationBootstrap(): void {
    const servers = this.config.get<string>('NATS_URL');
    if (!servers) {
      this.logger.warn(
        `NATS_URL is not set: ${this.producer} events stay in the outbox until a relay runs`,
      );
      return;
    }
    this.starting = this.start(servers).catch((error: unknown) => {
      if (!this.shutdown.signal.aborted) {
        this.logger.error(
          'Outbox relay could not start',
          error instanceof Error ? error.stack : String(error),
        );
      }
    });
  }

  private async start(servers: string): Promise<void> {
    const { signal } = this.shutdown;
    while (!this.connection) {
      try {
        this.connection = await connectNats({
          servers,
          name: `${this.producer}-outbox-relay`,
          timeout: 5000,
          maxReconnectAttempts: -1,
        });
      } catch (error) {
        this.logger.warn(
          `NATS unreachable at ${servers}, retrying: ${error instanceof Error ? error.message : String(error)}`,
        );
        await delay(CONNECT_RETRY_MS, undefined, { signal });
      }
    }
    if (signal.aborted) return;
    await ensureStream(await jetstreamManager(this.connection), this.producer);
    if (signal.aborted) return;

    const relay = new OutboxRelay(
      this.store,
      new JetStreamPublisher(jetstream(this.connection)),
      { now: () => new Date() },
    );
    this.stopRelay = relay.start(
      this.config.get<number>('OUTBOX_RELAY_INTERVAL_MS') ?? 1000,
      (error) =>
        this.logger.warn(
          `Outbox relay round failed, retrying: ${error instanceof Error ? error.message : String(error)}`,
        ),
    );
    this.logger.log(
      `Outbox relay publishing ${this.producer} events to ${servers}`,
    );
  }

  async onApplicationShutdown(): Promise<void> {
    this.shutdown.abort();
    await this.starting;
    await this.stopRelay?.();
    await this.connection?.drain();
  }
}
