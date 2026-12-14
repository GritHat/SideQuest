import type { ConfigService } from '@nestjs/config';
import { inject } from 'vitest';

import { createAttempt } from '../src/attempts/domain/attempt.lifecycle.js';
import { EvidenceAlreadyReviewedError } from '../src/attempts/domain/evidence.errors.js';
import {
  completeObjective,
  reviewEvidence,
  submitEvidence,
} from '../src/attempts/domain/evidence.lifecycle.js';
import { PrismaAttemptRepository } from '../src/attempts/infrastructure/prisma-attempt.repository.js';
import {
  PrismaEvidenceRepository,
  PrismaEvidenceStorageAdapter,
} from '../src/attempts/infrastructure/prisma-evidence.repository.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
import type { Mission } from '../src/missions/domain/mission.js';
import {
  createDraftMission,
  publishMission,
} from '../src/missions/domain/mission.lifecycle.js';
import { PrismaMissionRepository } from '../src/missions/infrastructure/prisma-mission.repository.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03,
]);
const VALID_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

describe('PrismaEvidenceRepository & PrismaEvidenceStorageAdapter (R05 / ADR-12)', () => {
  const config = {
    getOrThrow: () => inject('databaseUrl'),
  } as unknown as ConfigService;
  const prisma = new PrismaService(config);
  const missions = new PrismaMissionRepository(prisma);
  const attempts = new PrismaAttemptRepository(prisma);
  const evidences = new PrismaEvidenceRepository(prisma);
  const storage = new PrismaEvidenceStorageAdapter(prisma);
  const ids = new UuidV7Generator();

  const createdMissionIds: string[] = [];

  async function savePublishedMission(): Promise<Mission> {
    const baseTime = new Date('2026-12-10T10:00:00.000Z');
    const draft = createDraftMission(
      {
        id: ids.next(),
        authorId: ids.next(),
        title: 'Napoli photo quest',
        presentation: 'Document two landmarks',
        category: 'urban',
        difficulty: 'MEDIUM',
        mode: 'ORDINARY',
        objectives: [
          {
            id: ids.next(),
            order: 1,
            title: 'Take a photo',
            description: 'Photo of the fountain',
            kind: 'EVIDENCE_REQUIRED',
            evidenceFormat: 'IMAGE',
          },
          {
            id: ids.next(),
            order: 2,
            title: 'Write the inscription',
            description: 'Copy the Latin motto',
            kind: 'EVIDENCE_REQUIRED',
            evidenceFormat: 'TEXT',
          },
          {
            id: ids.next(),
            order: 3,
            title: 'Self check',
            description: 'Confirm arrival',
            kind: 'SELF_REPORTED',
            evidenceFormat: null,
          },
        ],
      },
      baseTime,
    );
    const published = publishMission(draft, draft.authorId, baseTime);
    createdMissionIds.push(published.id);
    await missions.save(published);
    return published;
  }

  beforeAll(() => prisma.$connect());
  afterAll(async () => {
    if (createdMissionIds.length > 0) {
      await prisma.attempt.deleteMany({
        where: { missionId: { in: createdMissionIds } },
      });
      await prisma.mission.deleteMany({
        where: { id: { in: createdMissionIds } },
      });
    }
    await prisma.$disconnect();
  });

  it('persists image evidence and bytea blob atomically, and reads exact bytes back', async () => {
    const mission = await savePublishedMission();
    const explorerId = ids.next();
    const t0 = new Date('2026-12-10T10:05:00.000Z');
    const attempt = createAttempt({ id: ids.next(), mission, explorerId }, t0);
    await attempts.save(attempt);

    const t1 = new Date('2026-12-10T10:10:00.000Z');
    const photoResult = submitEvidence(
      {
        attempt,
        mission,
        objectiveId: mission.objectives[0].id,
        actorId: explorerId,
        evidenceId: ids.next(),
        payload: { format: 'IMAGE', data: VALID_PNG },
      },
      t1,
    );
    await attempts.save(photoResult.attempt, {
      evidence: { record: photoResult.evidence, blob: photoResult.blob },
    });

    const loaded = await evidences.findById(photoResult.evidence.id);
    expect(loaded).toEqual({
      evidence: photoResult.evidence,
      review: null,
    });

    const blob = await storage.readBlob(photoResult.evidence.id);
    expect(blob).toEqual(VALID_PNG);

    // TEXT evidence stores no blob
    const t2 = new Date('2026-12-10T10:12:00.000Z');
    const textResult = submitEvidence(
      {
        attempt: photoResult.attempt,
        mission,
        objectiveId: mission.objectives[1].id,
        actorId: explorerId,
        evidenceId: ids.next(),
        payload: { format: 'TEXT', text: 'SPQR' },
      },
      t2,
    );
    await attempts.save(textResult.attempt, {
      evidence: { record: textResult.evidence, blob: textResult.blob },
    });

    expect(await storage.readBlob(textResult.evidence.id)).toBeNull();
    const byAttempt = await evidences.findByAttempt(attempt.id);
    expect(byAttempt.map((item) => item.evidence.id)).toEqual([
      photoResult.evidence.id,
      textResult.evidence.id,
    ]);
  });

  it('tracks history across rejection + resubmission, filters pendingOnly, and prevents duplicate reviews', async () => {
    const mission = await savePublishedMission();
    const explorerId = ids.next();
    const t0 = new Date('2026-12-10T11:00:00.000Z');
    const attempt = createAttempt({ id: ids.next(), mission, explorerId }, t0);
    await attempts.save(attempt);

    const afterSelf = completeObjective(
      {
        attempt,
        mission,
        objectiveId: mission.objectives[2].id,
        actorId: explorerId,
      },
      new Date('2026-12-10T11:01:00.000Z'),
    );
    await attempts.save(afterSelf);

    const firstSub = submitEvidence(
      {
        attempt: afterSelf,
        mission,
        objectiveId: mission.objectives[0].id,
        actorId: explorerId,
        evidenceId: ids.next(),
        payload: { format: 'IMAGE', data: VALID_PNG },
      },
      new Date('2026-12-10T11:02:00.000Z'),
    );
    await attempts.save(firstSub.attempt, {
      evidence: { record: firstSub.evidence, blob: firstSub.blob },
    });

    const rejected = reviewEvidence(
      {
        attempt: firstSub.attempt,
        mission,
        evidence: firstSub.evidence,
        existingReview: null,
        reviewerId: mission.authorId,
        reviewerRoles: ['user'],
        reviewId: ids.next(),
        decision: 'REJECTED',
        feedback: 'Too dark',
      },
      new Date('2026-12-10T11:05:00.000Z'),
    );
    await attempts.save(rejected.attempt, { review: rejected.review });

    // Duplicate review on the same evidence hits the DB unique constraint
    await expect(
      attempts.save(rejected.attempt, {
        review: { ...rejected.review, id: ids.next() },
      }),
    ).rejects.toThrow(EvidenceAlreadyReviewedError);

    // Resubmit new evidence for the same objective
    const secondSub = submitEvidence(
      {
        attempt: rejected.attempt,
        mission,
        objectiveId: mission.objectives[0].id,
        actorId: explorerId,
        evidenceId: ids.next(),
        payload: { format: 'IMAGE', data: VALID_JPEG },
      },
      new Date('2026-12-10T11:10:00.000Z'),
    );
    await attempts.save(secondSub.attempt, {
      evidence: { record: secondSub.evidence, blob: secondSub.blob },
    });

    const allMissionEvidences = await evidences.findByMission(mission.id);
    expect(allMissionEvidences).toHaveLength(2);
    expect(allMissionEvidences[0].review?.decision).toBe('REJECTED');
    expect(allMissionEvidences[1].review).toBeNull();

    const pendingOnly = await evidences.findByMission(mission.id, {
      pendingOnly: true,
    });
    expect(pendingOnly.map((item) => item.evidence.id)).toEqual([
      secondSub.evidence.id,
    ]);
    expect(await storage.readBlob(secondSub.evidence.id)).toEqual(VALID_JPEG);
  });
});
