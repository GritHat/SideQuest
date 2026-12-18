import { Injectable } from '@nestjs/common';
import { OutboxTableStore } from '@sidequest/service-kit';

import { PrismaService } from '../prisma/prisma.service.js';

/** quest's `outbox` table, read by the relay in the order the events were written. */
@Injectable()
export class PrismaOutboxStore extends OutboxTableStore {
  constructor(prisma: PrismaService) {
    super(prisma.outboxEvent, 'quest');
  }
}
