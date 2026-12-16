import type { ConfigService } from '@nestjs/config';
import {
  questAttemptAcceptedV1,
  questAttemptFinishedV1,
} from '@sidequest/contracts';
import { inject } from 'vitest';

import { AttemptsService } from '../src/attempts/application/attempts.service.js';
import { createAttempt } from '../src/attempts/domain/attempt.lifecycle.js';
import { PrismaAcceptIdempotencyStore } from '../src/attempts/infrastructure/prisma-accept-idempotency.store.js';
import { PrismaReviewIdempotencyStore } from '../src/attempts/infrastructure/prisma-review-idempotency.store.js';
import { PrismaAttemptRepository } from '../src/attempts/infrastructure/prisma-attempt.repository.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
import { outboxMessage } from '../src/events/outbox-message.js';
import type { Mission } from '../src/missions/domain/mission.js';
import {
  createDraftMission,
  publishMission,
} from '../src/missions/domain/mission.lifecycle.js';
import { PrismaMissionRepository } from '../src/missions/infrastructure/prisma-mission.repository.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

// quest.attempt.* events (manifesto §3): written in the same transaction as the
// attempt and its Idempotency-Key (RNF-07), with only public fields.
describe('attempt events through the outbox', () => {
  const config = {
    getOrThrow: () => inject('databaseUrl'),
  } as unknown as ConfigService;
  const prisma = new PrismaService(config);
  const missions = new PrismaMissionRepository(prisma);
  const attempts = new PrismaAttemptRepository(prisma);
  const idempotency = new PrismaAcceptIdempotencyStore(prisma);
  const ids = new UuidV7Generator();
  let now = new Date('2026-12-10T10:00:00.000Z');
  const service = new AttemptsService(
    attempts,
    missions,
    idempotency,
    new PrismaReviewIdempotencyStore(prisma),
    { now: () => now },
    ids,
  );
  const missionIds: string[] = [];

  async function publishedMission(): Promise<Mission> {
    const at = new Date('2026-12-09T10:00:00.000Z');
    const draft = createDraftMission(
      {
        id: ids.next(),
        authorId: ids.next(),
        title: 'Torino secret trail',
        presentation: 'SECRET_PRESENTATION',
        category: 'urban',
        difficulty: 'MEDIUM',
        mode: 'SECRET_TIMED',
        durationMinutes: 60,
        location: { lat: 45.0703, lng: 7.6869 },
        objectives: [
          {
            id: ids.next(),
            order: 1,
            title: 'SECRET_OBJECTIVE',
            description: 'Take a photo of the fountain',
            kind: 'SELF_REPORTED',
            evidenceFormat: null,
          },
        ],
      },
      at,
      () => ({ bearingRad: 0, distanceMeters: 100 }),
    );
    const mission = publishMission(draft, draft.authorId, at);
    missionIds.push(mission.id);
    await missions.save(mission);
    return mission;
  }

  const outboxOf = (attemptId: string) =>
    prisma.outboxEvent.findMany({
      where: { aggregateId: attemptId },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });

  beforeAll(() => prisma.$connect());
  afterAll(async () => {
    const attemptIds = (
      await prisma.attempt.findMany({
        where: { missionId: { in: missionIds } },
        select: { id: true },
      })
    ).map((row) => row.id);
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: [...attemptIds, ...missionIds] } },
    });
    await prisma.attempt.deleteMany({
      where: { missionId: { in: missionIds } },
    });
    await prisma.mission.deleteMany({ where: { id: { in: missionIds } } });
    await prisma.$disconnect();
  });

  it('writes accepted with the attempt and finished ABANDONED with the next version', async () => {
    now = new Date('2026-12-10T10:00:00.000Z');
    const mission = await publishedMission();
    const explorerId = ids.next();

    const accepted = await service.acceptMission({
      missionId: mission.id,
      explorerId,
      idempotencyKey: 'events-key-1',
    });
    now = new Date('2026-12-10T10:05:00.000Z');
    await service.abandon(accepted.attemptId, explorerId);

    const rows = await outboxOf(accepted.attemptId);
    expect(rows.map((row) => [row.eventType, row.aggregateVersion])).toEqual([
      ['quest.attempt.accepted.v1', 0],
      ['quest.attempt.finished.v1', 1],
    ]);
    expect(questAttemptAcceptedV1.payload.parse(rows[0].payload)).toMatchObject(
      {
        attemptId: accepted.attemptId,
        authorId: mission.authorId,
        missionTitle: 'Torino secret trail',
        deadline: '2026-12-10T11:00:00.000Z',
      },
    );
    expect(questAttemptFinishedV1.payload.parse(rows[1].payload)).toMatchObject(
      { outcome: 'ABANDONED', xp: 0, durationMs: 5 * 60_000 },
    );
    const json = JSON.stringify(rows.map((row) => row.payload));
    // The mode is SECRET_TIMED: look for the secret texts themselves.
    expect(json).not.toContain('SECRET_PRESENTATION');
    expect(json).not.toContain('SECRET_OBJECTIVE');
    expect(json).not.toContain('45.0703');
  });

  it('answers concurrent retries with the same key as one acceptance (RNF-07, ext. 6c)', async () => {
    now = new Date('2026-12-10T10:00:00.000Z');
    const mission = await publishedMission();
    const explorerId = ids.next();
    const command = {
      missionId: mission.id,
      explorerId,
      idempotencyKey: 'concurrent-key',
    };

    const [first, second] = await Promise.all([
      service.acceptMission(command),
      service.acceptMission(command),
    ]);

    expect(second.attemptId).toBe(first.attemptId);
    expect(second.deadline).toBe(first.deadline);
    await expect(
      prisma.outboxEvent.count({
        where: {
          aggregateId: first.attemptId,
          eventType: 'quest.attempt.accepted.v1',
        },
      }),
    ).resolves.toBe(1);
    await expect(missions.findById(mission.id)).resolves.toMatchObject({
      attemptsCount: 1,
    });
  });

  it('rolls back the attempt, its key and the counter when an event breaks its contract', async () => {
    const mission = await publishedMission();
    const explorerId = ids.next();
    const attempt = createAttempt(
      { id: ids.next(), mission, explorerId },
      new Date('2026-12-10T10:00:00.000Z'),
    );
    const scope = { explorerId, missionId: mission.id, key: 'leaky-key' };
    const leaky = outboxMessage(
      questAttemptAcceptedV1,
      {
        attemptId: attempt.id,
        missionId: mission.id,
        missionTitle: mission.title,
        explorerId,
        authorId: mission.authorId,
        acceptedAt: attempt.acceptedAt.toISOString(),
        deadline: null,
        // Not in the contract: .strict() rejects it.
        objectives: [{ title: 'SECRET_OBJECTIVE' }],
      } as never,
      attempt.acceptedAt,
    );

    await expect(
      attempts.save(attempt, { events: [leaky], idempotency: scope }),
    ).rejects.toThrow();

    await expect(attempts.findById(attempt.id)).resolves.toBeNull();
    await expect(idempotency.findAttemptId(scope)).resolves.toBeNull();
    await expect(missions.findById(mission.id)).resolves.toMatchObject({
      attemptsCount: 0,
    });
  });
});
