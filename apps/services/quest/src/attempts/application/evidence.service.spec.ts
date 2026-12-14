import { FakeClock } from '../../common/clock.js';
import { UuidV7Generator } from '../../common/id-generator.js';
import {
  createDraftMission,
  publishMission,
  type CreateDraftMissionInput,
} from '../../missions/domain/mission.lifecycle.js';
import {
  AttemptExpiredError,
  ForbiddenAttemptActionError,
} from '../domain/attempt.errors.js';
import { EvidenceNotFoundError } from '../domain/evidence.errors.js';
import {
  InMemoryAcceptIdempotencyStore,
  InMemoryAttemptMissionReader,
  InMemoryAttemptRepository,
  InMemoryEvidenceStore,
} from '../test/in-memory-attempt.repository.js';
import { AttemptsService } from './attempts.service.js';
import { EvidenceService } from './evidence.service.js';

const AUTHOR_ID = '0193a7c0-0000-7000-8000-000000000001';
const EXPLORER_ID = '0193a7c0-0000-7000-8000-000000000002';
const ADMIN_ID = '0193a7c0-0000-7000-8000-000000000003';
const OTHER_USER_ID = '0193a7c0-0000-7000-8000-000000000004';
const BASE_TIME = '2026-12-10T10:00:00.000Z';

const VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02,
]);
const VALID_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

function setup() {
  const clock = new FakeClock(BASE_TIME);
  const ids = new UuidV7Generator();
  const idempotency = new InMemoryAcceptIdempotencyStore();
  const evidenceStore = new InMemoryEvidenceStore();
  const attempts = new InMemoryAttemptRepository(idempotency, evidenceStore);
  const missions = new InMemoryAttemptMissionReader();
  const attemptsService = new AttemptsService(
    attempts,
    missions,
    idempotency,
    clock,
    ids,
  );
  const service = new EvidenceService(
    attempts,
    missions,
    evidenceStore,
    evidenceStore,
    clock,
    ids,
  );

  function seedMission(overrides: Partial<CreateDraftMissionInput> = {}) {
    const createdAt = new Date('2026-12-10T09:00:00.000Z');
    const draft = createDraftMission(
      {
        id: ids.next(),
        authorId: AUTHOR_ID,
        title: 'Secret Photo Run',
        presentation: 'Complete and prove it',
        category: 'URBAN',
        difficulty: 'MEDIUM',
        mode: 'SECRET_TIMED',
        durationMinutes: 20,
        objectives: [
          {
            id: ids.next(),
            order: 1,
            title: 'Self step',
            description: 'Arrive at the gate',
            kind: 'SELF_REPORTED',
            evidenceFormat: null,
          },
          {
            id: ids.next(),
            order: 2,
            title: 'Photo step',
            description: 'Photograph the gate',
            kind: 'EVIDENCE_REQUIRED',
            evidenceFormat: 'IMAGE',
          },
        ],
        ...overrides,
      },
      createdAt,
      () => ({ bearingRad: 0, distanceMeters: 100 }),
    );
    const published = publishMission(draft, AUTHOR_ID, createdAt);
    missions.seed(published);
    return published;
  }

  return { clock, attempts, attemptsService, service, seedMission };
}

describe('EvidenceService (R05)', () => {
  it('completes a self-reported-only mission and emits quest.attempt.finished.v1 (SUCCEEDED with XP)', async () => {
    const { clock, attempts, attemptsService, service, seedMission } = setup();
    const mission = seedMission({
      difficulty: 'EASY',
      objectives: [
        {
          id: '0193a7c0-0000-7000-8000-000000000010',
          order: 1,
          title: 'Only step',
          description: 'Check in',
          kind: 'SELF_REPORTED',
          evidenceFormat: null,
        },
      ],
    });
    const accepted = await attemptsService.acceptMission({
      missionId: mission.id,
      explorerId: EXPLORER_ID,
    });

    clock.advanceBy(4 * 60_000);
    const view = await service.completeObjective({
      attemptId: accepted.attemptId,
      objectiveId: mission.objectives[0].id,
      actorId: EXPLORER_ID,
    });

    expect(view.status).toBe('SUCCEEDED');
    expect(view.finishedAt).toBe(clock.now().toISOString());
    const finished = attempts.events.find(
      (e) => e.definition.type === 'quest.attempt.finished.v1',
    );
    expect(finished?.payload).toMatchObject({
      attemptId: accepted.attemptId,
      outcome: 'SUCCEEDED',
      xp: 60,
    });
  });

  it('reconciles and persists EXPIRED when completing an objective after deadline (A-06)', async () => {
    const { clock, attempts, attemptsService, service, seedMission } = setup();
    const mission = seedMission();
    const accepted = await attemptsService.acceptMission({
      missionId: mission.id,
      explorerId: EXPLORER_ID,
    });

    clock.advanceBy(20 * 60_000); // exact t = deadline
    await expect(
      service.completeObjective({
        attemptId: accepted.attemptId,
        objectiveId: mission.objectives[0].id,
        actorId: EXPLORER_ID,
      }),
    ).rejects.toThrow(AttemptExpiredError);

    const saved = await attempts.findById(accepted.attemptId);
    expect(saved?.status).toBe('EXPIRED');
    expect(
      attempts.events.some(
        (e) =>
          e.definition.type === 'quest.attempt.finished.v1' &&
          (e.payload as { outcome: string }).outcome === 'EXPIRED',
      ),
    ).toBe(true);
  });

  it('submits image evidence, enforces blob access (ADR-12), and emits reviewed + finished events on approval', async () => {
    const { clock, attempts, attemptsService, service, seedMission } = setup();
    const mission = seedMission();
    const accepted = await attemptsService.acceptMission({
      missionId: mission.id,
      explorerId: EXPLORER_ID,
    });

    clock.advanceBy(3 * 60_000);
    await service.completeObjective({
      attemptId: accepted.attemptId,
      objectiveId: mission.objectives[0].id,
      actorId: EXPLORER_ID,
    });

    clock.advanceBy(2 * 60_000);
    const submitted = await service.submitEvidence({
      attemptId: accepted.attemptId,
      objectiveId: mission.objectives[1].id,
      actorId: EXPLORER_ID,
      payload: { format: 'IMAGE', data: VALID_PNG },
    });
    expect(submitted.attempt.status).toBe('IN_REVIEW');
    expect(submitted.evidence.mimeType).toBe('image/png');

    // Blob readable by explorer, author, admin; forbidden for unrelated user
    const blobForAuthor = await service.getEvidenceBlob({
      evidenceId: submitted.evidence.id,
      actorId: AUTHOR_ID,
      actorRoles: ['user'],
    });
    expect(blobForAuthor.data).toEqual(VALID_PNG);
    expect(blobForAuthor.mimeType).toBe('image/png');

    await expect(
      service.getEvidenceBlob({
        evidenceId: submitted.evidence.id,
        actorId: OTHER_USER_ID,
        actorRoles: ['user'],
      }),
    ).rejects.toThrow(ForbiddenAttemptActionError);

    // Author lists pending evidences
    const pending = await service.listMissionEvidences({
      missionId: mission.id,
      actorId: AUTHOR_ID,
      actorRoles: ['user'],
      pendingOnly: true,
    });
    expect(pending.map((item) => item.id)).toEqual([submitted.evidence.id]);

    // Review approves -> emits both quest.evidence.reviewed.v1 and quest.attempt.finished.v1
    clock.advanceBy(30 * 60_000); // even after deadline (A-03)
    const reviewed = await service.reviewEvidence({
      evidenceId: submitted.evidence.id,
      reviewerId: AUTHOR_ID,
      reviewerRoles: ['user'],
      decision: 'APPROVED',
      feedback: 'Great shot',
    });
    expect(reviewed.attempt.status).toBe('SUCCEEDED');
    expect(reviewed.evidence.review?.decision).toBe('APPROVED');

    const eventTypes = attempts.events.map((e) => e.definition.type);
    expect(eventTypes).toEqual([
      'quest.attempt.accepted.v1',
      'quest.evidence.reviewed.v1',
      'quest.attempt.finished.v1',
    ]);
    expect(attempts.events[2].payload).toMatchObject({
      outcome: 'SUCCEEDED',
      xp: 120,
    });
  });

  it('handles rejection before deadline (resubmission allowed) and rejection after deadline (immediate EXPIRED per RD-04)', async () => {
    const { clock, attempts, attemptsService, service, seedMission } = setup();
    const mission = seedMission();
    const accepted = await attemptsService.acceptMission({
      missionId: mission.id,
      explorerId: EXPLORER_ID,
    });

    await service.completeObjective({
      attemptId: accepted.attemptId,
      objectiveId: mission.objectives[0].id,
      actorId: EXPLORER_ID,
    });

    const first = await service.submitEvidence({
      attemptId: accepted.attemptId,
      objectiveId: mission.objectives[1].id,
      actorId: EXPLORER_ID,
      payload: { format: 'IMAGE', data: VALID_PNG },
    });

    // Reject before deadline -> IN_PROGRESS, only evidence.reviewed emitted
    clock.advanceBy(5 * 60_000);
    const firstReview = await service.reviewEvidence({
      evidenceId: first.evidence.id,
      reviewerId: AUTHOR_ID,
      reviewerRoles: ['user'],
      decision: 'REJECTED',
      feedback: 'Blurry',
    });
    expect(firstReview.attempt.status).toBe('IN_PROGRESS');
    expect(attempts.events.map((e) => e.definition.type)).toEqual([
      'quest.attempt.accepted.v1',
      'quest.evidence.reviewed.v1',
    ]);

    // Explorer resubmits before deadline
    clock.advanceBy(5 * 60_000);
    const second = await service.submitEvidence({
      attemptId: accepted.attemptId,
      objectiveId: mission.objectives[1].id,
      actorId: EXPLORER_ID,
      payload: { format: 'IMAGE', data: VALID_JPEG },
    });
    expect(second.attempt.status).toBe('IN_REVIEW');

    // Admin rejects after deadline -> EXPIRED + emits reviewed + finished (EXPIRED, 0 XP)
    clock.advanceBy(15 * 60_000);
    const secondReview = await service.reviewEvidence({
      evidenceId: second.evidence.id,
      reviewerId: ADMIN_ID,
      reviewerRoles: ['admin'],
      decision: 'REJECTED',
      feedback: 'Still wrong subject',
    });
    expect(secondReview.attempt.status).toBe('EXPIRED');
    expect(attempts.events.map((e) => e.definition.type)).toEqual([
      'quest.attempt.accepted.v1',
      'quest.evidence.reviewed.v1',
      'quest.evidence.reviewed.v1',
      'quest.attempt.finished.v1',
    ]);
    expect(attempts.events[3].payload).toMatchObject({
      outcome: 'EXPIRED',
      xp: 0,
    });

    const attemptEvidences = await service.listAttemptEvidences({
      attemptId: accepted.attemptId,
      actorId: EXPLORER_ID,
      actorRoles: ['user'],
    });
    expect(attemptEvidences).toHaveLength(2);
  });

  it('throws EvidenceNotFoundError when requesting blob of a TEXT evidence or unknown id', async () => {
    const { attemptsService, service, seedMission } = setup();
    const mission = seedMission({
      objectives: [
        {
          id: '0193a7c0-0000-7000-8000-000000000011',
          order: 1,
          title: 'Text step',
          description: 'Write the code',
          kind: 'EVIDENCE_REQUIRED',
          evidenceFormat: 'TEXT',
        },
      ],
    });
    const accepted = await attemptsService.acceptMission({
      missionId: mission.id,
      explorerId: EXPLORER_ID,
    });
    const submitted = await service.submitEvidence({
      attemptId: accepted.attemptId,
      objectiveId: mission.objectives[0].id,
      actorId: EXPLORER_ID,
      payload: { format: 'TEXT', text: '42' },
    });

    await expect(
      service.getEvidenceBlob({
        evidenceId: submitted.evidence.id,
        actorId: EXPLORER_ID,
        actorRoles: ['user'],
      }),
    ).rejects.toThrow(EvidenceNotFoundError);

    await expect(
      service.getEvidenceBlob({
        evidenceId: '0193a7c0-0000-7000-8000-000000000099',
        actorId: EXPLORER_ID,
        actorRoles: ['user'],
      }),
    ).rejects.toThrow(EvidenceNotFoundError);
  });
});
