import { Module } from '@nestjs/common';

import { OutboxRelayService } from './outbox-relay.service.js';
import { PrismaOutboxStore } from './prisma-outbox.store.js';

/**
 * quest.* events: written to the outbox by the repositories, in the same
 * transaction as the change, and published to JetStream by the relay.
 * PrismaModule is global, so PrismaService needs no import here.
 */
@Module({
  providers: [PrismaOutboxStore, OutboxRelayService],
})
export class EventsModule {}
