import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NatsOutboxRelayService } from '@sidequest/service-kit';

import { PrismaOutboxStore } from './prisma-outbox.store.js';

/** Publishes quest's outbox to JetStream (stream `QUEST`, subjects `quest.>`). */
@Injectable()
export class OutboxRelayService extends NatsOutboxRelayService {
  constructor(config: ConfigService, store: PrismaOutboxStore) {
    super(config, store, 'quest');
  }
}
