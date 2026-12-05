import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { inject } from 'vitest';

import { PrismaService } from '../src/prisma/prisma.service.js';

describe('OutboxEvent persistence', () => {
  const config = {
    getOrThrow: () => inject('databaseUrl'),
  } as unknown as ConfigService;
  const prisma = new PrismaService(config);
  const eventId = randomUUID();

  beforeAll(() => prisma.$connect());
  afterAll(async () => {
    await prisma.outboxEvent.deleteMany({ where: { eventId } });
    await prisma.$disconnect();
  });

  it('persists and reads an outbox event', async () => {
    const event = await prisma.outboxEvent.create({
      data: {
        eventId,
        eventType: 'quest.created',
        aggregateId: randomUUID(),
        aggregateVersion: 1,
        payload: { questId: randomUUID() },
        occurredAt: new Date(),
      },
    });

    await expect(
      prisma.outboxEvent.findUnique({ where: { eventId } }),
    ).resolves.toMatchObject({
      id: event.id,
      eventId,
      eventType: 'quest.created',
      aggregateVersion: 1,
    });
  });
});