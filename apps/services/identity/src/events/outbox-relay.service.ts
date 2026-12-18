import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NatsOutboxRelayService } from '@sidequest/service-kit';

import { PrismaOutboxStore } from './prisma-outbox.store.js';

/** Publishes identity's outbox to JetStream (stream `IDENTITY`, subjects `identity.>`). */
@Injectable()
export class OutboxRelayService extends NatsOutboxRelayService {
  constructor(config: ConfigService, store: PrismaOutboxStore) {
    super(config, store, 'identity');
  }
}
