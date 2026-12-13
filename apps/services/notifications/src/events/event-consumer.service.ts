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
  consumeEvents,
  jetstream,
  jetstreamManager,
} from '@sidequest/messaging';

import { EventNotificationHandler } from './event-notification.handler.js';
import { NOTIFYING_EVENT_TYPES } from './event-notifications.js';

type NatsConnection = Awaited<ReturnType<typeof connectNats>>;

const CONNECT_RETRY_MS = 5000;
/** Durable consumer on the QUEST stream: JetStream remembers what was acknowledged. */
export const QUEST_CONSUMER = 'notifications';

/**
 * Reads quest's events from JetStream and stores the notifications they produce.
 * Without NATS_URL nothing is consumed (tests, a local run without the broker): the
 * events wait in the stream. Startup never waits for the broker: the first
 * connection is retried in the background, then the client reconnects on its own.
 */
@Injectable()
export class EventConsumerService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(EventConsumerService.name);
  private readonly shutdown = new AbortController();
  private connection?: NatsConnection;
  private stopConsuming?: () => Promise<void>;
  private starting?: Promise<void>;

  constructor(
    private readonly config: ConfigService,
    private readonly handler: EventNotificationHandler,
  ) {}

  onApplicationBootstrap(): void {
    const servers = this.config.get<string>('NATS_URL');
    if (!servers) {
      this.logger.warn('NATS_URL is not set: quest events are not consumed');
      return;
    }
    this.starting = this.start(servers).catch((error: unknown) => {
      if (!this.shutdown.signal.aborted) {
        this.logger.error(
          'Event consumer could not start',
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
          name: 'notifications-consumer',
          timeout: 5000,
          maxReconnectAttempts: -1,
        });
      } catch (error) {
        this.logger.warn(
          `NATS unreachable at ${servers}, retrying: ${message(error)}`,
        );
        await delay(CONNECT_RETRY_MS, undefined, { signal });
      }
    }
    if (signal.aborted) return;

    this.stopConsuming = await consumeEvents(
      jetstream(this.connection),
      await jetstreamManager(this.connection),
      {
        producer: 'quest',
        durable: QUEST_CONSUMER,
        types: NOTIFYING_EVENT_TYPES,
        handler: (event) => this.handler.handle(event),
        onError: (error, event) =>
          this.logger.warn(
            event
              ? `${event.type} ${event.eventId} failed, will retry: ${message(error)}`
              : `Dropped a message that is not an event envelope: ${message(error)}`,
          ),
      },
    );
    this.logger.log(`Consuming quest events from ${servers}`);
  }

  async onApplicationShutdown(): Promise<void> {
    this.shutdown.abort();
    await this.starting;
    await this.stopConsuming?.();
    await this.connection?.drain();
  }
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
