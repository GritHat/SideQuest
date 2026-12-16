import type { ConfigService } from '@nestjs/config';
import { inject } from 'vitest';

import { AttemptsService } from '../src/attempts/application/attempts.service.js';
import { AttemptAlreadyExistsError } from '../src/attempts/domain/attempt.errors.js';
import {
  abandonAttempt,
  createAttempt,
} from '../src/attempts/domain/attempt.lifecycle.js';
import { PrismaAcceptIdempotencyStore } from '../src/attempts/infrastructure/prisma-accept-idempotency.store.js';
import { PrismaReviewIdempotencyStore } from '../src/attempts/infrastructure/prisma-review-idempotency.store.js';
import { PrismaAttemptRepository } from '../src/attempts/infrastructure/prisma-attempt.repository.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
import { MissionsService } from '../src/missions/application/missions.service.js';
import type { Mission } from '../src/missions/domain/mission.js';
import {
  createDraftMission,
  publishMission,
} from '../src/missions/domain/mission.lifecycle.js';
import { PrismaMissionRepository } from '../src/missions/infrastructure/prisma-mission.repository.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('PrismaAttemptRepository & PrismaAcceptIdempotencyStore persistence', () => {
  const config = {
    getOrThrow: () => inject('databaseUrl'),
  } as unknown as ConfigService;
  const prisma = new PrismaService(config);
  const missions = new PrismaMissionRepository(prisma);
  const attempts = new PrismaAttemptRepository(prisma);
  const idempotency = new PrismaAcceptIdempotencyStore(prisma);
  const ids = new UuidV7Generator();

  const createdMissionIds: string[] = [];

  async function savePublishedMission(
    mode: 'SECRET_TIMED' | 'ORDINARY' = 'SECRET_TIMED',
  ): Promise<Mission> {
    const baseTime = new Date('2026-12-09T10:00:00.000Z');
    const draft = createDraftMission(
      {
        id: ids.next(),
        authorId: ids.next(),
        title: 'Torino secret trail',
        presentation: 'Explore the historic center',
        category: 'urban',
        difficulty: 'MEDIUM',
        mode,
        durationMinutes: mode === 'SECRET_TIMED' ? 60 : null,
        location:
          mode === 'SECRET_TIMED' ? { lat: 45.0703, lng: 7.6869 } : null,
        objectives: [
          {
            id: ids.next(),
            order: 1,
            title: 'Reach the square',
            description: 'Take a photo of the fountain',
            kind: 'EVIDENCE_REQUIRED',
            evidenceFormat: 'IMAGE',
          },
          {
            id: ids.next(),
            order: 2,
            title: 'Solve the clue',
            description: 'Write the name of the statue',
            kind: 'SELF_REPORTED',
            evidenceFormat: null,
          },
        ],
      },
      baseTime,
      () => ({ bearingRad: 0, distanceMeters: 100 }),
    );
    const published = publishMission(draft, draft.authorId, baseTime);
    createdMissionIds.push(published.id);
    await missions.save(published);
    return published;
  }

  beforeAll(() => prisma.$connect());
  afterAll(async () => {
    // Delete attempts first because attempts.mission_id uses ON DELETE RESTRICT.
    await prisma.attempt.deleteMany({
      where: { missionId: { in: createdMissionIds } },
    });
    await prisma.mission.deleteMany({
      where: { id: { in: createdMissionIds } },
    });
    await prisma.$disconnect();
  });

  it('returns null for unknown attempt or mission/explorer pairs', async () => {
    await expect(attempts.findById(ids.next())).resolves.toBeNull();
    await expect(
      attempts.findByMissionAndExplorer(ids.next(), ids.next()),
    ).resolves.toBeNull();
  });

  it('persists an attempt, preserves objective order, and increments missions.attempts_count (A-01)', async () => {
    const mission = await savePublishedMission('SECRET_TIMED');
    const explorerId = ids.next();
    const attempt = createAttempt(
      { id: ids.next(), mission, explorerId },
      new Date('2026-12-10T10:00:00.000Z'),
    );

    await attempts.save(attempt);

    await expect(attempts.findById(attempt.id)).resolves.toEqual(attempt);
    await expect(
      attempts.findByMissionAndExplorer(mission.id, explorerId),
    ).resolves.toEqual(attempt);

    const reloadedMission = await missions.findById(mission.id);
    expect(reloadedMission?.attemptsCount).toBe(1);
  });

  it('updates status and finishedAt without incrementing attempts_count a second time', async () => {
    const mission = await savePublishedMission('SECRET_TIMED');
    const explorerId = ids.next();
    const attempt = createAttempt(
      { id: ids.next(), mission, explorerId },
      new Date('2026-12-10T10:00:00.000Z'),
    );
    await attempts.save(attempt);

    const abandoned = abandonAttempt(
      attempt,
      explorerId,
      new Date('2026-12-10T10:15:00.000Z'),
    );
    await attempts.save(abandoned);

    // ADR-06: each save bumps the optimistic-concurrency version.
    await expect(attempts.findById(attempt.id)).resolves.toEqual({
      ...abandoned,
      version: 1,
    });
    const reloadedMission = await missions.findById(mission.id);
    expect(reloadedMission?.attemptsCount).toBe(1);
  });

  it('persists objective progress updates on an existing attempt', async () => {
    const mission = await savePublishedMission('SECRET_TIMED');
    const explorerId = ids.next();
    const attempt = createAttempt(
      { id: ids.next(), mission, explorerId },
      new Date('2026-12-10T10:00:00.000Z'),
    );
    await attempts.save(attempt);

    const completedAt = new Date('2026-12-10T10:20:00.000Z');
    const updated = {
      ...attempt,
      updatedAt: completedAt,
      objectivesProgress: attempt.objectivesProgress.map((progress, index) =>
        index === 0
          ? { ...progress, status: 'COMPLETED' as const, completedAt }
          : progress,
      ),
    };
    await attempts.save(updated);

    await expect(attempts.findById(attempt.id)).resolves.toEqual({
      ...updated,
      version: 1,
    });
  });

  it('findOverdueInProgress respects t = deadline (RD-06, A-03) and excludes final or open-ended attempts', async () => {
    const timedMission = await savePublishedMission('SECRET_TIMED');
    const ordinaryMission = await savePublishedMission('ORDINARY');
    const acceptedAt = new Date('2026-12-10T10:00:00.000Z');
    const deadline = new Date('2026-12-10T11:00:00.000Z');

    const active = createAttempt(
      { id: ids.next(), mission: timedMission, explorerId: ids.next() },
      acceptedAt,
    );
    const abandonedExplorerId = ids.next();
    const abandoned = abandonAttempt(
      createAttempt(
        {
          id: ids.next(),
          mission: timedMission,
          explorerId: abandonedExplorerId,
        },
        acceptedAt,
      ),
      abandonedExplorerId,
      new Date('2026-12-10T10:10:00.000Z'),
    );
    const openEnded = createAttempt(
      { id: ids.next(), mission: ordinaryMission, explorerId: ids.next() },
      acceptedAt,
    );

    await attempts.save(active);
    await attempts.save(abandoned);
    await attempts.save(openEnded);

    const beforeDeadline = await attempts.findOverdueInProgress(
      new Date(deadline.getTime() - 1),
    );
    expect(beforeDeadline.map((a) => a.id)).not.toContain(active.id);

    const atDeadline = await attempts.findOverdueInProgress(deadline);
    const overdueIds = atDeadline.map((a) => a.id);
    expect(overdueIds).toContain(active.id);
    expect(overdueIds).not.toContain(abandoned.id);
    expect(overdueIds).not.toContain(openEnded.id);
  });

  it('handles concurrent acceptMission calls atomically (RNF-07, A-02)', async () => {
    const mission = await savePublishedMission('SECRET_TIMED');
    const explorerId = ids.next();
    const fixedClock = { now: () => new Date('2026-12-10T10:00:00.000Z') };
    const service = new AttemptsService(
      attempts,
      missions,
      idempotency,
      new PrismaReviewIdempotencyStore(prisma),
      fixedClock,
      ids,
    );

    const results = await Promise.allSettled([
      service.acceptMission({ missionId: mission.id, explorerId }),
      service.acceptMission({ missionId: mission.id, explorerId }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(AttemptAlreadyExistsError);
    expect((rejected[0].reason as AttemptAlreadyExistsError).attemptId).toBe(
      fulfilled[0].value.attemptId,
    );

    await expect(
      prisma.attempt.count({ where: { missionId: mission.id, explorerId } }),
    ).resolves.toBe(1);
    const reloadedMission = await missions.findById(mission.id);
    expect(reloadedMission?.attemptsCount).toBe(1);
  });

  it('stores, scopes, and preserves idempotency keys (UC-04.1 ext. 6c)', async () => {
    const mission = await savePublishedMission('SECRET_TIMED');
    const explorerA = ids.next();
    const explorerB = ids.next();
    const attemptA = createAttempt(
      { id: ids.next(), mission, explorerId: explorerA },
      new Date('2026-12-10T10:00:00.000Z'),
    );
    const attemptB = createAttempt(
      { id: ids.next(), mission, explorerId: explorerB },
      new Date('2026-12-10T10:00:00.000Z'),
    );
    const scopeA = {
      explorerId: explorerA,
      missionId: mission.id,
      key: 'idem-key-1',
    };
    const scopeB = {
      explorerId: explorerB,
      missionId: mission.id,
      key: 'idem-key-1',
    };

    await expect(idempotency.findAttemptId(scopeA)).resolves.toBeNull();

    // The key is recorded in the same transaction as the attempt it belongs to.
    await attempts.save(attemptA, { idempotency: scopeA });
    await expect(idempotency.findAttemptId(scopeA)).resolves.toBe(attemptA.id);
    await expect(idempotency.findAttemptId(scopeB)).resolves.toBeNull();

    // A key already recorded must not fail the save and keeps its first attemptId.
    await attempts.save(attemptB, { idempotency: scopeA });
    await expect(idempotency.findAttemptId(scopeA)).resolves.toBe(attemptA.id);
  });

  it('replays acceptMission idempotently with the same idempotencyKey without resetting deadline', async () => {
    const mission = await savePublishedMission('SECRET_TIMED');
    const explorerId = ids.next();
    let now = new Date('2026-12-10T10:00:00.000Z');
    const service = new AttemptsService(
      attempts,
      missions,
      idempotency,
      new PrismaReviewIdempotencyStore(prisma),
      { now: () => now },
      ids,
    );

    const first = await service.acceptMission({
      missionId: mission.id,
      explorerId,
      idempotencyKey: 'retry-key-1',
    });

    // Advance the clock by 5 minutes and replay with the same key.
    now = new Date('2026-12-10T10:05:00.000Z');
    const replay = await service.acceptMission({
      missionId: mission.id,
      explorerId,
      idempotencyKey: 'retry-key-1',
    });

    expect(replay.attemptId).toBe(first.attemptId);
    expect(replay.acceptedAt).toBe(first.acceptedAt);
    expect(replay.deadline).toBe(first.deadline);

    const reloadedMission = await missions.findById(mission.id);
    expect(reloadedMission?.attemptsCount).toBe(1);
  });

  it('allows withdrawing a mission that already has an active attempt without breaking ON DELETE RESTRICT (RD-08, A-09)', async () => {
    const mission = await savePublishedMission('SECRET_TIMED');
    const explorerId = ids.next();
    const fixedClock = { now: () => new Date('2026-12-10T10:00:00.000Z') };
    const attemptsService = new AttemptsService(
      attempts,
      missions,
      idempotency,
      new PrismaReviewIdempotencyStore(prisma),
      fixedClock,
      ids,
    );
    const missionsService = new MissionsService(missions, fixedClock, ids);

    const accepted = await attemptsService.acceptMission({
      missionId: mission.id,
      explorerId,
    });
    const withdrawn = await missionsService.withdraw(
      mission.id,
      mission.authorId,
    );

    expect(withdrawn.status).toBe('WITHDRAWN');
    const reloadedMission = await missions.findById(mission.id);
    expect(reloadedMission?.status).toBe('WITHDRAWN');
    expect(reloadedMission?.attemptsCount).toBe(1);

    const reloadedAttempt = await attempts.findById(accepted.attemptId);
    expect(reloadedAttempt?.status).toBe('IN_PROGRESS');
    expect(reloadedAttempt?.objectivesProgress).toHaveLength(
      mission.objectives.length,
    );
  });
});
