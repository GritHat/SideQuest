import type { ConfigService } from '@nestjs/config';
import { inject } from 'vitest';

import { UuidV7Generator } from '../src/common/id-generator.js';
import { PrismaMissionRepository } from '../src/missions/infrastructure/prisma-mission.repository.js';
import type { Mission } from '../src/missions/domain/mission.js';
import {
  createDraftMission,
  publishMission,
  updateMission,
  withdrawMission,
} from '../src/missions/domain/mission.lifecycle.js';
import type { Objective } from '../src/missions/domain/mission.types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('PrismaMissionRepository persistence', () => {
  const config = {
    getOrThrow: () => inject('databaseUrl'),
  } as unknown as ConfigService;
  const prisma = new PrismaService(config);
  const repository = new PrismaMissionRepository(prisma);
  const ids = new UuidV7Generator();

  const createdIds: string[] = [];
  const window = {
    startsAt: new Date('2026-12-10T08:00:00.000Z'),
    endsAt: new Date('2026-12-10T12:00:00.000Z'),
  };

  function buildDraft(now: Date): Mission {
    return createDraftMission(
      {
        id: ids.next(),
        authorId: ids.next(),
        title: 'Torino by night',
        presentation: 'A walk through the city center',
        category: 'urban',
        difficulty: 'MEDIUM',
        mode: 'SECRET_TIMED',
        durationMinutes: 60,
        location: { lat: 45.0703, lng: 7.6869 },
        availabilityWindow: window,
        equipmentNotes: 'Comfortable shoes',
        objectives: [
          {
            id: ids.next(),
            order: 1,
            title: 'Reach the gate',
            description: 'Photograph the main gate',
            kind: 'EVIDENCE_REQUIRED',
            evidenceFormat: 'IMAGE',
          },
          {
            id: ids.next(),
            order: 2,
            title: 'Answer the riddle',
            description: 'Write the answer in the field',
            kind: 'SELF_REPORTED',
            evidenceFormat: null,
          },
        ],
      },
      now,
      // Deterministic offset: the approximate zone is fully reproducible.
      () => ({ bearingRad: 0, distanceMeters: 100 }),
    );
  }

  // Stands in for attempt_objective_progress (R04): a row that references an
  // objective with ON DELETE RESTRICT, so deleting that objective fails.
  const REFS = 'test_objective_refs';
  beforeAll(async () => {
    await prisma.$connect();
    await prisma.$executeRawUnsafe(
      `CREATE TABLE ${REFS} (objective_id UUID NOT NULL REFERENCES mission_objectives(id) ON DELETE RESTRICT)`,
    );
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS ${REFS}`);
    // mission_objectives rows go away through the cascade.
    await prisma.mission.deleteMany({ where: { id: { in: createdIds } } });
    await prisma.$disconnect();
  });

  it('saves a published mission and reads it back unchanged', async () => {
    const draft = buildDraft(new Date('2026-12-09T10:00:00.000Z'));
    const mission = publishMission(draft, draft.authorId, new Date());
    createdIds.push(mission.id);

    await repository.save(mission);
    await expect(repository.findById(mission.id)).resolves.toEqual(mission);
  });

  it('returns null for an unknown mission', async () => {
    await expect(repository.findById(ids.next())).resolves.toBeNull();
  });

  it('persists a mission without location and approximate zone', async () => {
    const draft = createDraftMission(
      {
        id: ids.next(),
        authorId: ids.next(),
        title: 'Park cleanup',
        presentation: 'Collect litter in the park',
        category: 'environment',
        difficulty: 'EASY',
        mode: 'ORDINARY',
        objectives: [
          {
            id: ids.next(),
            order: 1,
            title: 'Fill one bag',
            description: 'One full bag of litter',
            kind: 'SELF_REPORTED',
            evidenceFormat: null,
          },
        ],
      },
      new Date('2026-12-09T10:00:00.000Z'),
    );
    createdIds.push(draft.id);

    await repository.save(draft);
    await expect(repository.findById(draft.id)).resolves.toEqual(draft);
  });

  it('replaces objectives and fields on a subsequent save', async () => {
    const draft = buildDraft(new Date('2026-12-09T10:00:00.000Z'));
    createdIds.push(draft.id);
    await repository.save(draft);

    const replacement: Objective = {
      id: ids.next(),
      order: 1,
      title: 'New first objective',
      description: 'Replaces the previous list',
      kind: 'SELF_REPORTED',
      evidenceFormat: null,
    };
    const updated = updateMission(
      draft,
      { title: 'Torino at dawn', objectives: [replacement] },
      draft.authorId,
      new Date('2026-12-09T11:00:00.000Z'),
    );
    await repository.save(updated);

    const reloaded = await repository.findById(draft.id);
    expect(reloaded).toEqual(updated);
    expect(reloaded?.objectives).toEqual([replacement]);
  });

  it('deletes a mission and cascades its objectives', async () => {
    const draft = buildDraft(new Date('2026-12-09T10:00:00.000Z'));
    createdIds.push(draft.id);
    await repository.save(draft);

    await repository.delete(draft.id);

    await expect(repository.findById(draft.id)).resolves.toBeNull();
    await expect(
      prisma.missionObjective.count({ where: { missionId: draft.id } }),
    ).resolves.toBe(0);
  });

  it('keeps referenced objective rows through publish and withdraw (A-09)', async () => {
    const draft = buildDraft(new Date('2026-12-09T10:00:00.000Z'));
    createdIds.push(draft.id);
    await repository.save(draft);
    const [first, second] = draft.objectives;
    await prisma.$executeRawUnsafe(
      `INSERT INTO ${REFS} (objective_id) VALUES ($1::uuid), ($2::uuid)`,
      first.id,
      second.id,
    );

    const published = publishMission(draft, draft.authorId, new Date());
    await repository.save(published);
    const withdrawn = withdrawMission(published, draft.authorId, new Date());
    await repository.save(withdrawn);

    await expect(repository.findById(draft.id)).resolves.toEqual(withdrawn);
    await prisma.$executeRawUnsafe(
      `DELETE FROM ${REFS} WHERE objective_id IN ($1::uuid, $2::uuid)`,
      first.id,
      second.id,
    );
  });

  it('updates kept objectives in place, adds new ones and removes dropped ones', async () => {
    const draft = buildDraft(new Date('2026-12-09T10:00:00.000Z'));
    createdIds.push(draft.id);
    await repository.save(draft);
    const [first, second] = draft.objectives;
    await prisma.$executeRawUnsafe(
      `INSERT INTO ${REFS} (objective_id) VALUES ($1::uuid)`,
      second.id,
    );

    const added: Objective = {
      id: ids.next(),
      order: 2,
      title: 'Find the plaque',
      description: 'Read the date on the plaque',
      kind: 'SELF_REPORTED',
      evidenceFormat: null,
    };
    const updated = updateMission(
      draft,
      {
        objectives: [{ ...second, order: 1, title: 'Answer it first' }, added],
      },
      draft.authorId,
      new Date('2026-12-09T11:00:00.000Z'),
    );
    await repository.save(updated);

    const reloaded = await repository.findById(draft.id);
    expect(reloaded).toEqual(updated);
    await expect(
      prisma.missionObjective.count({ where: { id: first.id } }),
    ).resolves.toBe(0);
    await prisma.$executeRawUnsafe(
      `DELETE FROM ${REFS} WHERE objective_id = $1::uuid`,
      second.id,
    );
  });

  it('does not overwrite attempts_count, which attempts increment atomically (A-01)', async () => {
    const draft = buildDraft(new Date('2026-12-09T10:00:00.000Z'));
    createdIds.push(draft.id);
    await repository.save(draft);
    const published = publishMission(draft, draft.authorId, new Date());
    await repository.save(published);

    // An acceptance lands after `published` was read.
    await prisma.mission.update({
      where: { id: draft.id },
      data: { attemptsCount: { increment: 1 } },
    });
    await repository.save(
      withdrawMission(published, draft.authorId, new Date()),
    );

    const reloaded = await repository.findById(draft.id);
    expect(reloaded?.status).toBe('WITHDRAWN');
    expect(reloaded?.attemptsCount).toBe(1);
  });
});
