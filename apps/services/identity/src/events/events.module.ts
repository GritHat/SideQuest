import { Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module.js';
import { OutboxRelayService } from './outbox-relay.service.js';
import { PrismaOutboxStore } from './prisma-outbox.store.js';

/** identity.user.* events: written to the outbox by UsersRepository, published by the relay. */
@Module({
  imports: [PrismaModule],
  providers: [PrismaOutboxStore, OutboxRelayService],
})
export class EventsModule {}
