import { setTimeout as delay } from 'node:timers/promises';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  connectNats,
  ensureStream,
  jetstream,
  jetstreamManager,
  JetStreamPublisher,
  OutboxRelay,
} from '@sidequest/messaging';

import { PrismaOutboxStore } from './prisma-outbox.store.js';

type NatsConnection = Awaited<ReturnType<typeof connectNats>>;

const CONNECT_RETRY_MS = 5000;

/**
 * Publishes the outbox to JetStream (stream `IDENTITY`, subjects `identity.>`).
 * Without NATS_URL the relay is off and the events wait in the outbox: tests and
 * a local run without the broker still work, and nothing is lost.
 * Startup never waits for the broker: the first connection is retried in the
 * background, and once connected the client reconnects on its own.
 */
@Injectable()
export class OutboxRelayService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(OutboxRelayService.name);
  private readonly shutdown = new AbortController();
  private connection?: NatsConnection;
  private stopRelay?: () => Promise<void>;
  private starting?: Promise<void>;

  constructor(
    private readonly config: ConfigService,
    private readonly store: PrismaOutboxStore,
  ) {}

  onApplicationBootstrap(): void {
    const servers = this.config.get<string>('NATS_URL');
    if (!servers) {
      this.logger.warn(
        'NATS_URL is not set: identity events stay in the outbox until a relay runs',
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
          name: 'identity-outbox-relay',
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
    await ensureStream(await jetstreamManager(this.connection), 'identity');
    if (signal.aborted) return;

    const relay = new OutboxRelay(
      this.store,
      new JetStreamPublisher(jetstream(this.connection)),
      {
        now: () => new Date(),
      },
    );
    this.stopRelay = relay.start(
      this.config.get<number>('OUTBOX_RELAY_INTERVAL_MS') ?? 1000,
      (error) =>
        this.logger.warn(
          `Outbox relay round failed, retrying: ${error instanceof Error ? error.message : String(error)}`,
        ),
    );
    this.logger.log(`Outbox relay publishing identity events to ${servers}`);
  }

  async onApplicationShutdown(): Promise<void> {
    this.shutdown.abort();
    await this.starting;
    await this.stopRelay?.();
    await this.connection?.drain();
  }
}
