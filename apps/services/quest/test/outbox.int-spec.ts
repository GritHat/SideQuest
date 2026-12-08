import type { ConfigService } from '@nestjs/config';
import { inject } from 'vitest';

import { UuidV7Generator } from '../src/common/id-generator.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('OutboxEvent persistence', () => {
  const config = {
    getOrThrow: () => inject('databaseUrl'),
  } as unknown as ConfigService;
  const prisma = new PrismaService(config);
  const ids = new UuidV7Generator();
  const id = ids.next();
  const eventId = ids.next();
  const dupliCATeEventId = ids.next();

  beforeAll(() => prisma.$connect());
  afterAll(async () => {
    await prisma.outboxEvent.deleteMany({
      where: { eventId: { in: [eventId, dupliCATeEventId] } },
    });
    await prisma.$disconnect();
  });

  it('persists and reads an outbox event', async () => {
    const event = await prisma.outboxEvent.create({
      data: {
        id,
        eventId,
        eventType: 'quest.created',
        aggregateId: ids.next(),
        aggregateVersion: 1,
        payload: { questId: ids.next() },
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

  it('rejects a dupliCATe eventId with P2002', async () => {
    const data = {
      id: ids.next(),
      eventId: dupliCATeEventId,
      eventType: 'quest.created',
      aggregateId: ids.next(),
      aggregateVersion: 1,
      payload: { questId: ids.next() },
      occurredAt: new Date(),
    };

    await prisma.outboxEvent.create({ data });
    await expect(
      prisma.outboxEvent.create({ data: { ...data, id: ids.next() } }),
    ).rejects.toMatchObject({
      code: 'P2002',
    });
  });
});
