import type { ConfigService } from '@nestjs/config';
import {
  questMissionPublishedV1,
  questMissionWithdrawnV1,
} from '@sidequest/contracts';
import {
  type EventEnvelope,
  OutboxRelay,
  parseEnvelope,
  readEvent,
} from '@sidequest/messaging';
import { inject } from 'vitest';

import { FakeClock } from '../src/common/clock.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
import { outboxMessage } from '../src/events/outbox-message.js';
import { PrismaOutboxStore } from '../src/events/prisma-outbox.store.js';
import { MissionsService } from '../src/missions/application/missions.service.js';
import { PrismaMissionRepository } from '../src/missions/infrastructure/prisma-mission.repository.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

// quest.mission.* events (manifesto §3): written to the outbox in the same
// transaction as the mission, with only public fields, published in order.
describe('mission events through the outbox', () => {
  const config = {
    getOrThrow: () => inject('databaseUrl'),
  } as unknown as ConfigService;
  const prisma = new PrismaService(config);
  const repository = new PrismaMissionRepository(prisma);
  const store = new PrismaOutboxStore(prisma);
  const ids = new UuidV7Generator();
  const clock = new FakeClock('2026-12-13T10:00:00.000Z');
  const service = new MissionsService(repository, clock, ids, () => ({
    bearingRad: 0,
    distanceMeters: 100,
  }));
  const createdIds: string[] = [];

  async function draft(authorId = ids.next()) {
    const created = await service.createDraft(authorId, {
      title: 'Torino by night',
      presentation: 'SECRET_PRESENTATION',
      category: 'URBAN',
      difficulty: 'MEDIUM',
      mode: 'SECRET_TIMED',
      durationMinutes: 60,
      location: { lat: 45.0703, lng: 7.6869 },
      objectives: [
        {
          order: 1,
          title: 'SECRET_OBJECTIVE',
          description: 'Photograph the gate',
          kind: 'SELF_REPORTED',
          evidenceFormat: null,
        },
      ],
    });
    createdIds.push(created.id);
    return created;
  }

  const rowsOf = (missionId: string) =>
    prisma.outboxEvent.findMany({
      where: { aggregateId: missionId },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });

  beforeAll(() => prisma.$connect());
  afterAll(async () => {
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: createdIds } },
    });
    await prisma.mission.deleteMany({ where: { id: { in: createdIds } } });
    await prisma.$disconnect();
  });

  it('writes published and withdrawn with the mission version, public fields only', async () => {
    const mission = await draft();
    clock.advanceBy(60_000);
    await service.publish(mission.id, mission.authorId);
    clock.advanceBy(60_000);
    await service.withdraw(mission.id, mission.authorId);

    const rows = await rowsOf(mission.id);
    // Saves: create (0), publish (1), withdraw (2). The draft wrote no event.
    expect(rows.map((row) => [row.eventType, row.aggregateVersion])).toEqual([
      ['quest.mission.published.v1', 1],
      ['quest.mission.withdrawn.v1', 2],
    ]);
    expect(
      questMissionPublishedV1.payload.parse(rows[0].payload),
    ).toMatchObject({
      missionId: mission.id,
      authorId: mission.authorId,
      mode: 'SECRET_TIMED',
    });
    expect(questMissionWithdrawnV1.payload.parse(rows[1].payload)).toEqual({
      missionId: mission.id,
      authorId: mission.authorId,
      withdrawnAt: clock.now().toISOString(),
    });
    const json = JSON.stringify(rows.map((row) => row.payload));
    expect(json).not.toContain('SECRET_PRESENTATION');
    expect(json).not.toContain('SECRET_OBJECTIVE');
    expect(json).not.toContain('45.0703');
  });

  it('rolls the save back when an event breaks its contract', async () => {
    const mission = await draft();
    const stored = await repository.findById(mission.id);
    if (stored === null) throw new Error('draft not stored');

    const leaky = outboxMessage(
      questMissionWithdrawnV1,
      {
        missionId: mission.id,
        authorId: mission.authorId,
        withdrawnAt: clock.now().toISOString(),
        // Not in the contract: .strict() rejects it.
        location: { lat: 45.0703, lng: 7.6869 },
      } as never,
      clock.now(),
    );
    await expect(
      repository.save({ ...stored, title: 'Changed' }, [leaky]),
    ).rejects.toThrow();

    await expect(repository.findById(mission.id)).resolves.toMatchObject({
      title: 'Torino by night',
    });
    await expect(rowsOf(mission.id)).resolves.toEqual([]);
  });

  it('the relay publishes valid quest envelopes in order and marks them published', async () => {
    const mission = await draft();
    clock.advanceBy(60_000);
    await service.publish(mission.id, mission.authorId);
    clock.advanceBy(60_000);
    await service.withdraw(mission.id, mission.authorId);

    const published: EventEnvelope[] = [];
    const relay = new OutboxRelay(
      store,
      { publish: async (event) => void published.push(event) },
      { now: () => new Date() },
    );
    while ((await relay.relayOnce()) > 0) {
      // drain everything pending, including other tests' events
    }

    const mine = published.filter((event) => event.aggregateId === mission.id);
    expect(mine.map((event) => event.type)).toEqual([
      'quest.mission.published.v1',
      'quest.mission.withdrawn.v1',
    ]);
    for (const event of mine) {
      expect(parseEnvelope(JSON.parse(JSON.stringify(event))).producer).toBe(
        'quest',
      );
    }
    expect(readEvent(questMissionPublishedV1, mine[0])?.payload.title).toBe(
      'Torino by night',
    );
    const rows = await rowsOf(mission.id);
    expect(rows.every((row) => row.publishedAt !== null)).toBe(true);
  });
});
