import { FakeClock, FakeIdGenerator } from '@sidequest/service-kit';
import {
  createDraftMission,
  publishMission,
  withdrawMission,
} from '../../missions/domain/mission.lifecycle.js';
import {
  AttemptAlreadyExistsError,
  AttemptExpiredError,
  AttemptNotFoundError,
  ForbiddenAttemptActionError,
  InvalidAttemptTransitionError,
  MissionUnavailableError,
  ObjectiveNotFoundError,
  EvidenceAlreadyReviewedError,
  EvidenceNotFoundError,
  ForbiddenEvidenceVerificationError,
  InvalidEvidenceFeedbackError,
} from '../domain/attempt.errors.js';
import {
  idempotencyKeySchema,
  listMyAttemptsQuerySchema,
  MAX_IDEMPOTENCY_KEY_LENGTH,
} from '../schemas/attempt.schemas.js';
import {
  InMemoryAcceptIdempotencyStore,
  InMemoryReviewIdempotencyStore,
  InMemoryAttemptMissionReader,
  InMemoryAttemptRepository,
} from '../test/in-memory-attempt.repository.js';
import { AttemptsService } from './attempts.service.js';

const AUTHOR_ID = 'author-1';
const EXPLORER_1 = 'explorer-1';
const EXPLORER_2 = 'explorer-2';
const BOLOGNA = { lat: 44.4949, lng: 11.3426 };
const FIXED_OFFSET = () => ({ bearingRad: Math.PI / 3, distanceMeters: 120 });

function createFixture() {
  const idempotency = new InMemoryAcceptIdempotencyStore();
  const reviewIdempotency = new InMemoryReviewIdempotencyStore();
  const attempts = new InMemoryAttemptRepository(
    idempotency,
    reviewIdempotency,
  );
  const missions = new InMemoryAttemptMissionReader();
  const clock = new FakeClock('2026-12-07T10:00:00.000Z');
  const ids = new FakeIdGenerator([
    'attempt-1',
    'attempt-2',
    'attempt-3',
    'attempt-4',
    'review-1',
    'xp-1',
    'review-2',
    'xp-2',
    'review-3',
    'xp-3',
  ]);
  const service = new AttemptsService(
    attempts,
    missions,
    idempotency,
    reviewIdempotency,
    clock,
    ids,
  );

  const createdAt = new Date('2026-12-07T09:00:00.000Z');
  const secretMission = publishMission(
    createDraftMission(
      {
        id: 'mission-secret-1',
        authorId: AUTHOR_ID,
        title: 'Hidden Courtyard',
        presentation: 'Find the courtyard before the timer expires.',
        category: 'MYSTERY',
        difficulty: 'HARD',
        mode: 'SECRET_TIMED',
        durationMinutes: 10,
        location: BOLOGNA,
        objectives: [
          {
            id: 'obj-1',
            order: 1,
            title: 'SECRET_OBJECTIVE_1',
            description: 'Enter via Via Zamboni 33',
            kind: 'SELF_REPORTED',
            evidenceFormat: null,
          },
          {
            id: 'obj-2',
            order: 2,
            title: 'Evidence objective',
            description: 'Attach a photo',
            kind: 'EVIDENCE_REQUIRED',
            evidenceFormat: 'IMAGE',
          },
        ],
      },
      createdAt,
      FIXED_OFFSET,
    ),
    AUTHOR_ID,
    createdAt,
    FIXED_OFFSET,
  );
  missions.seed(secretMission);

  return { attempts, missions, clock, service, secretMission };
}

describe('AttemptsService (R04, UC-04.1 – UC-04.3, RNF-07)', () => {
  it('accepts a published secret mission and reveals objectives, exact location and countdown', async () => {
    const { service } = createFixture();

    const view = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
      idempotencyKey: 'key-1',
    });

    expect(view.attemptId).toBe('attempt-1');
    expect(view.status).toBe('IN_PROGRESS');
    expect(view.acceptedAt).toBe('2026-12-07T10:00:00.000Z');
    expect(view.deadline).toBe('2026-12-07T10:10:00.000Z');
    expect(view.serverNow).toBe('2026-12-07T10:00:00.000Z');
    expect(view.remainingMs).toBe(10 * 60_000);
    expect(view.mission.location).toEqual(BOLOGNA);
    expect(view.mission.objectives).toEqual([
      expect.objectContaining({
        id: 'obj-1',
        title: 'SECRET_OBJECTIVE_1',
        progressStatus: 'PENDING',
        completedAt: null,
      }),
      expect.objectContaining({
        id: 'obj-2',
        progressStatus: 'PENDING',
        completedAt: null,
      }),
    ]);
  });

  it('UC-04.1 ext. 6c (RNF-07): retry with same Idempotency-Key returns the same attempt without restarting the timer', async () => {
    const { attempts, clock, service } = createFixture();

    const first = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
      idempotencyKey: 'retry-key-1',
    });

    clock.advanceBy(15_000);
    const retry = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
      idempotencyKey: 'retry-key-1',
    });

    expect(attempts.count()).toBe(1);
    expect(retry.attemptId).toBe(first.attemptId);
    expect(retry.deadline).toBe(first.deadline);
    expect(retry.serverNow).toBe('2026-12-07T10:00:15.000Z');
    expect(retry.remainingMs).toBe(10 * 60_000 - 15_000);
  });

  it('UC-04.1 ext. 6a (A-02): second accept with a different key (or no key) throws AttemptAlreadyExistsError keeping original deadline', async () => {
    const { attempts, clock, service } = createFixture();

    const first = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
      idempotencyKey: 'key-a',
    });

    clock.advanceBy(30_000);
    await expect(
      service.acceptMission({
        missionId: 'mission-secret-1',
        explorerId: EXPLORER_1,
        idempotencyKey: 'key-b',
      }),
    ).rejects.toThrow(AttemptAlreadyExistsError);

    try {
      await service.acceptMission({
        missionId: 'mission-secret-1',
        explorerId: EXPLORER_1,
      });
    } catch (error) {
      expect(error).toBeInstanceOf(AttemptAlreadyExistsError);
      const err = error as AttemptAlreadyExistsError;
      expect(err.attemptId).toBe(first.attemptId);
      expect(err.acceptedAt).toEqual(new Date(first.acceptedAt));
    }
    expect(attempts.count()).toBe(1);
  });

  it('UC-04.1 ext. 6b (RD-03): rejects missing, non-PUBLISHED or own missions without creating an attempt', async () => {
    const { attempts, missions, clock, service, secretMission } =
      createFixture();

    await expect(
      service.acceptMission({ missionId: 'missing', explorerId: EXPLORER_1 }),
    ).rejects.toThrow(MissionUnavailableError);

    await expect(
      service.acceptMission({
        missionId: secretMission.id,
        explorerId: AUTHOR_ID,
      }),
    ).rejects.toThrow(MissionUnavailableError);

    const withdrawn = withdrawMission(secretMission, AUTHOR_ID, clock.now());
    missions.seed(withdrawn);
    await expect(
      service.acceptMission({
        missionId: withdrawn.id,
        explorerId: EXPLORER_1,
      }),
    ).rejects.toThrow(MissionUnavailableError);

    expect(attempts.count()).toBe(0);
  });

  it('UC-04.1 ext. 7a & 7b (UC-04.2, A-06, RNF-06): getAttempt updates remainingMs and persists EXPIRED at deadline', async () => {
    const { attempts, clock, service } = createFixture();

    const accepted = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
    });

    // ext. 7a: reading mid-attempt recalculates remainingMs from server clock
    clock.advanceBy(4 * 60_000);
    const mid = await service.getAttempt(accepted.attemptId, EXPLORER_1);
    expect(mid.status).toBe('IN_PROGRESS');
    expect(mid.remainingMs).toBe(6 * 60_000);

    // ext. 7b: reading at exact deadline transitions and persists EXPIRED (A-03, A-06)
    clock.advanceBy(6 * 60_000);
    const expiredView = await service.getAttempt(
      accepted.attemptId,
      EXPLORER_1,
    );
    expect(expiredView.status).toBe('EXPIRED');
    expect(expiredView.remainingMs).toBe(0);
    expect(expiredView.finishedAt).toBe(accepted.deadline);

    const stored = await attempts.findById(accepted.attemptId);
    expect(stored?.status).toBe('EXPIRED');
  });

  it('UC-05.1: completes a self-reported objective and returns persisted progress', async () => {
    const { attempts, clock, service } = createFixture();
    const accepted = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
    });

    clock.advanceBy(5_000);
    const completed = await service.completeObjective(
      accepted.attemptId,
      'obj-1',
      EXPLORER_1,
    );

    expect(completed.mission.objectives[0]).toMatchObject({
      id: 'obj-1',
      progressStatus: 'COMPLETED',
      completedAt: '2026-12-07T10:00:05.000Z',
    });
    expect(
      (await attempts.findById(accepted.attemptId))?.objectivesProgress[0],
    ).toMatchObject({
      status: 'COMPLETED',
      completedAt: new Date('2026-12-07T10:00:05.000Z'),
    });

    clock.advanceBy(1_000);
    const repeated = await service.completeObjective(
      accepted.attemptId,
      'obj-1',
      EXPLORER_1,
    );
    expect(repeated.mission.objectives[0].completedAt).toBe(
      '2026-12-07T10:00:05.000Z',
    );
  });

  it('UC-05.1: restricts completion to the owner and evidence-free objectives', async () => {
    const { service } = createFixture();
    const accepted = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
    });

    await expect(
      service.completeObjective(accepted.attemptId, 'obj-1', EXPLORER_2),
    ).rejects.toThrow(ForbiddenAttemptActionError);
    await expect(
      service.completeObjective(accepted.attemptId, 'obj-2', EXPLORER_1),
    ).rejects.toThrow('requires evidence');
    await expect(
      service.completeObjective(
        accepted.attemptId,
        'missing-objective',
        EXPLORER_1,
      ),
    ).rejects.toThrow(ObjectiveNotFoundError);
  });

  it('UC-05.1 (A-03, RD-06): persists expiration instead of completing at the deadline', async () => {
    const { attempts, clock, service } = createFixture();
    const accepted = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
    });

    clock.advanceBy(10 * 60_000);
    await expect(
      service.completeObjective(accepted.attemptId, 'obj-1', EXPLORER_1),
    ).rejects.toThrow(AttemptExpiredError);
    expect((await attempts.findById(accepted.attemptId))?.status).toBe(
      'EXPIRED',
    );
  });

  it('enforces explorer ownership on getAttempt and abandon (RNF-02)', async () => {
    const { service } = createFixture();

    const accepted = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
    });

    await expect(
      service.getAttempt(accepted.attemptId, EXPLORER_2),
    ).rejects.toThrow(ForbiddenAttemptActionError);
    await expect(
      service.abandon(accepted.attemptId, EXPLORER_2),
    ).rejects.toThrow(ForbiddenAttemptActionError);
    await expect(service.getAttempt('missing', EXPLORER_1)).rejects.toThrow(
      AttemptNotFoundError,
    );
  });

  it('UC-05.4 (A-05, A-06): abandons an active attempt definitively, and persists EXPIRED if already overdue', async () => {
    const { attempts, clock, service } = createFixture();

    const a1 = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
    });
    const a2 = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_2,
    });

    clock.advanceBy(60_000);
    const abandoned = await service.abandon(a1.attemptId, EXPLORER_1);
    expect(abandoned.status).toBe('ABANDONED');
    expect(abandoned.remainingMs).toBe(0);
    await expect(service.abandon(a1.attemptId, EXPLORER_1)).rejects.toThrow(
      InvalidAttemptTransitionError,
    );

    // Advance to exact deadline of a2: abandon must persist EXPIRED and throw AttemptExpiredError
    clock.advanceBy(9 * 60_000);
    await expect(service.abandon(a2.attemptId, EXPLORER_2)).rejects.toThrow(
      AttemptExpiredError,
    );
    expect((await attempts.findById(a2.attemptId))?.status).toBe('EXPIRED');
  });

  it('UC-04.3 (A-06): expireOverdueAttempts sweeps only overdue IN_PROGRESS attempts', async () => {
    const { attempts, clock, service } = createFixture();

    const a1 = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
    });
    clock.advanceBy(5 * 60_000);
    const a2 = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_2,
    });

    // At T+10m: a1 is at deadline (EXPIRED), a2 still has 5m left (IN_PROGRESS)
    clock.advanceBy(5 * 60_000);
    const sweep = await service.expireOverdueAttempts();
    expect(sweep.expiredAttemptIds).toEqual([a1.attemptId]);
    expect((await attempts.findById(a1.attemptId))?.status).toBe('EXPIRED');
    expect((await attempts.findById(a2.attemptId))?.status).toBe('IN_PROGRESS');

    // Second sweep at same instant is a no-op
    expect((await service.expireOverdueAttempts()).expiredAttemptIds).toEqual(
      [],
    );
  });

  it('validates Idempotency-Key bounds', () => {
    expect(idempotencyKeySchema.safeParse('   ').success).toBe(false);
    expect(
      idempotencyKeySchema.safeParse('k'.repeat(MAX_IDEMPOTENCY_KEY_LENGTH + 1))
        .success,
    ).toBe(false);
    expect(idempotencyKeySchema.safeParse('valid-key-123').success).toBe(true);
  });

  it('emits accepted and finished events with the saves, once each (manifesto §3)', async () => {
    const { attempts, clock, service } = createFixture();
    const summary = () =>
      attempts.events.map((event) => {
        const payload = event.payload as Record<string, unknown>;
        return [
          event.definition.type,
          payload.attemptId,
          payload.outcome ?? null,
        ];
      });

    const a1 = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
      idempotencyKey: 'key-1',
    });
    // A replay returns the attempt and emits nothing new.
    await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
      idempotencyKey: 'key-1',
    });
    const a2 = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_2,
    });

    clock.advanceBy(60_000);
    await service.abandon(a1.attemptId, EXPLORER_1);

    // a2 expires at its deadline: the first read persists EXPIRED with its event,
    // the following reads and the sweep find nothing to change.
    clock.advanceBy(9 * 60_000);
    await service.getAttempt(a2.attemptId, EXPLORER_2);
    await service.getAttempt(a2.attemptId, EXPLORER_2);
    await service.expireOverdueAttempts();

    expect(summary()).toEqual([
      ['quest.attempt.accepted.v1', a1.attemptId, null],
      ['quest.attempt.accepted.v1', a2.attemptId, null],
      ['quest.attempt.finished.v1', a1.attemptId, 'ABANDONED'],
      ['quest.attempt.finished.v1', a2.attemptId, 'EXPIRED'],
    ]);
    expect(attempts.events[2].payload).toMatchObject({
      authorId: AUTHOR_ID,
      missionTitle: 'Hidden Courtyard',
      xp: 0,
      durationMs: 60_000,
    });
  });

  it('emits EXPIRED from the sweep (UC-04.3)', async () => {
    const { attempts, clock, service } = createFixture();
    const accepted = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
    });

    clock.advanceBy(10 * 60_000);
    await service.expireOverdueAttempts();

    expect(attempts.events.at(-1)).toMatchObject({
      definition: { type: 'quest.attempt.finished.v1' },
      payload: {
        attemptId: accepted.attemptId,
        outcome: 'EXPIRED',
        finishedAt: '2026-12-07T10:10:00.000Z',
        durationMs: 10 * 60_000,
      },
    });
  });

  it('lists only the caller attempts newest first, reconciles overdue ones on read (A-06), filters by status and paginates', async () => {
    const { attempts, missions, clock, service } = createFixture();
    const createdAt = new Date('2026-12-07T09:00:00.000Z');
    const ordinaryMission = publishMission(
      createDraftMission(
        {
          id: 'mission-ordinary-2',
          authorId: AUTHOR_ID,
          title: 'Afternoon Walk',
          presentation: 'No timer.',
          category: 'URBAN',
          difficulty: 'EASY',
          mode: 'ORDINARY',
          objectives: [
            {
              id: 'obj-ord-1',
              order: 1,
              title: 'Reach the park',
              description: 'Walk to the park',
              kind: 'SELF_REPORTED',
              evidenceFormat: null,
            },
          ],
        },
        createdAt,
      ),
      AUTHOR_ID,
      createdAt,
    );
    missions.seed(ordinaryMission);

    // EXPLORER_1 accepts the 10-minute secret mission, then 2m later the ordinary mission.
    const a1 = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
    });
    // Another explorer's attempt must never appear in EXPLORER_1's list or be expired by it.
    const other = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_2,
    });
    clock.advanceBy(2 * 60_000);
    const a2 = await service.acceptMission({
      missionId: 'mission-ordinary-2',
      explorerId: EXPLORER_1,
    });

    // Advance to T+10m: a1 (deadline 10:10) is now overdue; a2 has no deadline.
    clock.advanceBy(8 * 60_000);

    const all = await service.listForExplorer(EXPLORER_1, {
      limit: 20,
      offset: 0,
    });
    expect(all.total).toBe(2);
    expect(all.items.map((item) => [item.attemptId, item.status])).toEqual([
      [a2.attemptId, 'IN_PROGRESS'],
      [a1.attemptId, 'EXPIRED'],
    ]);
    expect(all.items[1].remainingMs).toBe(0);
    // Other explorer's attempt was not touched by EXPLORER_1's read.
    expect((await attempts.findById(other.attemptId))?.status).toBe(
      'IN_PROGRESS',
    );
    // Outbox recorded the expiration event for a1 once.
    expect(
      attempts.events.filter(
        (event) =>
          event.definition.type === 'quest.attempt.finished.v1' &&
          (event.payload as { attemptId?: string }).attemptId === a1.attemptId,
      ),
    ).toHaveLength(1);

    // Status filter sees reconciled statuses accurately.
    const onlyExpired = await service.listForExplorer(EXPLORER_1, {
      status: 'EXPIRED',
      limit: 20,
      offset: 0,
    });
    expect(onlyExpired.total).toBe(1);
    expect(onlyExpired.items.map((item) => item.attemptId)).toEqual([
      a1.attemptId,
    ]);

    const onlyActive = await service.listForExplorer(EXPLORER_1, {
      status: 'IN_PROGRESS',
      limit: 20,
      offset: 0,
    });
    expect(onlyActive.total).toBe(1);
    expect(onlyActive.items.map((item) => item.attemptId)).toEqual([
      a2.attemptId,
    ]);

    // Pagination preserves total and newest-first order.
    const page1 = await service.listForExplorer(EXPLORER_1, {
      limit: 1,
      offset: 0,
    });
    expect(page1.total).toBe(2);
    expect(page1.items.map((item) => item.attemptId)).toEqual([a2.attemptId]);

    const page2 = await service.listForExplorer(EXPLORER_1, {
      limit: 1,
      offset: 1,
    });
    expect(page2.total).toBe(2);
    expect(page2.items.map((item) => item.attemptId)).toEqual([a1.attemptId]);
  });

  it('validates listMyAttemptsQuerySchema bounds and strict mode', () => {
    expect(listMyAttemptsQuerySchema.parse({})).toEqual({
      limit: 20,
      offset: 0,
    });
    expect(listMyAttemptsQuerySchema.safeParse({ limit: 51 }).success).toBe(
      false,
    );
    expect(listMyAttemptsQuerySchema.safeParse({ offset: -1 }).success).toBe(
      false,
    );
    expect(
      listMyAttemptsQuerySchema.safeParse({ status: 'UNKNOWN' }).success,
    ).toBe(false);
    expect(listMyAttemptsQuerySchema.safeParse({ extra: 'nope' }).success).toBe(
      false,
    );
  });

  /** Puts the accepted attempt of EXPLORER_1 into IN_REVIEW with obj-2 submitted. */
  async function acceptInReview(
    attempts: InMemoryAttemptRepository,
    service: AttemptsService,
    clock: FakeClock,
  ) {
    const accepted = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_1,
    });
    const current = await attempts.findById(accepted.attemptId);
    if (current === null) throw new Error('attempt missing');

    const inReview = {
      ...current,
      status: 'IN_REVIEW' as const,
      objectivesProgress: current.objectivesProgress.map((progress, index) =>
        index === 0
          ? {
              ...progress,
              status: 'COMPLETED' as const,
              completedAt: clock.now(),
            }
          : { ...progress, status: 'SUBMITTED' as const, completedAt: null },
      ),
    };
    await attempts.save(inReview);
    return accepted;
  }

  it('UC-05.3: approves evidence, succeeds the attempt and awards XP once', async () => {
    const { attempts, clock, service } = createFixture();
    const accepted = await acceptInReview(attempts, service, clock);
    attempts.seedEvidence({
      id: 'evidence-1',
      attemptId: accepted.attemptId,
      objectiveId: 'obj-2',
      submittedAt: clock.now(),
    });

    const approved = await service.reviewEvidence(
      accepted.attemptId,
      'evidence-1',
      AUTHOR_ID,
      ['user'],
      'APPROVED',
      null,
    );

    expect(approved.status).toBe('SUCCEEDED');
    expect(approved.finishedAt).not.toBeNull();
    expect(attempts.xpAwards.size).toBe(1);
    expect([...attempts.xpAwards.values()][0]?.xp).toBe(200);
    // quest.evidence.reviewed.v1 + quest.attempt.finished.v1 in one save,
    // after the acceptance event of UC-04.1.
    expect(attempts.events.map((event) => event.definition.type)).toEqual([
      'quest.attempt.accepted.v1',
      'quest.evidence.reviewed.v1',
      'quest.attempt.finished.v1',
    ]);

    await expect(
      service.reviewEvidence(
        accepted.attemptId,
        'evidence-1',
        AUTHOR_ID,
        ['user'],
        'APPROVED',
        null,
      ),
    ).rejects.toThrow(EvidenceAlreadyReviewedError);
  });

  it('UC-05.3 + RNF-07: a retry with the same Idempotency-Key replays the review instead of conflicting', async () => {
    const { attempts, clock, service } = createFixture();
    const accepted = await acceptInReview(attempts, service, clock);
    attempts.seedEvidence({
      id: 'evidence-1',
      attemptId: accepted.attemptId,
      objectiveId: 'obj-2',
      submittedAt: clock.now(),
    });

    const first = await service.reviewEvidence(
      accepted.attemptId,
      'evidence-1',
      AUTHOR_ID,
      ['user'],
      'APPROVED',
      null,
      'review-key-1',
    );
    const replay = await service.reviewEvidence(
      accepted.attemptId,
      'evidence-1',
      AUTHOR_ID,
      ['user'],
      'APPROVED',
      null,
      'review-key-1',
    );

    expect(replay.status).toBe('SUCCEEDED');
    expect(replay.attemptId).toBe(first.attemptId);
    // One review, one XP award, one pair of events: no duplicate side effects.
    expect(
      attempts.events.filter(
        (event) => event.definition.type === 'quest.evidence.reviewed.v1',
      ),
    ).toHaveLength(1);
    expect(attempts.xpAwards.size).toBe(1);
  });

  it('UC-05.3: rejects evidence only with feedback and allows admin review', async () => {
    const { attempts, clock, service } = createFixture();
    const accepted = await acceptInReview(attempts, service, clock);
    attempts.seedEvidence({
      id: 'evidence-2',
      attemptId: accepted.attemptId,
      objectiveId: 'obj-2',
      submittedAt: clock.now(),
    });

    await expect(
      service.reviewEvidence(
        accepted.attemptId,
        'evidence-2',
        AUTHOR_ID,
        ['user'],
        'REJECTED',
        null,
      ),
    ).rejects.toThrow(InvalidEvidenceFeedbackError);

    await expect(
      service.reviewEvidence(
        accepted.attemptId,
        'evidence-2',
        EXPLORER_2,
        ['user'],
        'REJECTED',
        'Not legible',
      ),
    ).rejects.toThrow(ForbiddenEvidenceVerificationError);

    const rejected = await service.reviewEvidence(
      accepted.attemptId,
      'evidence-2',
      'admin-1',
      ['admin'],
      'REJECTED',
      'Not legible',
    );
    expect(rejected.status).toBe('IN_PROGRESS');
    expect(rejected.mission.objectives[1]?.progressStatus).toBe('PENDING');
    expect(attempts.xpAwards.size).toBe(0);
  });

  it('UC-05.3 + RD-07: an admin who accepted the mission cannot verify their own evidence', async () => {
    const { attempts, clock, service } = createFixture();
    const accepted = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: 'admin-1',
    });
    const current = await attempts.findById(accepted.attemptId);
    if (current === null) throw new Error('attempt missing');
    await attempts.save({
      ...current,
      status: 'IN_REVIEW',
      objectivesProgress: current.objectivesProgress.map((progress) => ({
        ...progress,
        status: 'SUBMITTED' as const,
        completedAt: null,
      })),
    });
    attempts.seedEvidence({
      id: 'evidence-3',
      attemptId: accepted.attemptId,
      objectiveId: 'obj-1',
      submittedAt: clock.now(),
    });

    await expect(
      service.reviewEvidence(
        accepted.attemptId,
        'evidence-3',
        'admin-1',
        ['admin'],
        'APPROVED',
        null,
      ),
    ).rejects.toThrow(ForbiddenEvidenceVerificationError);
    expect(
      attempts.events.filter(
        (event) => event.definition.type === 'quest.evidence.reviewed.v1',
      ),
    ).toHaveLength(0);
  });

  it('UC-05.1 + A-08: completing the last self-reported objective succeeds the attempt and awards XP once', async () => {
    const { attempts, missions, service } = createFixture();
    const createdAt = new Date('2026-12-07T09:00:00.000Z');
    const selfReported = publishMission(
      createDraftMission(
        {
          id: 'mission-self-1',
          authorId: AUTHOR_ID,
          title: 'Checkpoints only',
          presentation: 'Every objective is self-reported.',
          category: 'URBAN',
          difficulty: 'EASY',
          mode: 'ORDINARY',
          objectives: [
            {
              id: 'obj-self-1',
              order: 1,
              title: 'Reach the square',
              description: 'Stand on the square',
              kind: 'SELF_REPORTED',
              evidenceFormat: null,
            },
            {
              id: 'obj-self-2',
              order: 2,
              title: 'Find the plaque',
              description: 'Read the plaque',
              kind: 'SELF_REPORTED',
              evidenceFormat: null,
            },
          ],
        },
        createdAt,
      ),
      AUTHOR_ID,
      createdAt,
    );
    missions.seed(selfReported);

    const accepted = await service.acceptMission({
      missionId: 'mission-self-1',
      explorerId: EXPLORER_1,
    });

    const first = await service.completeObjective(
      accepted.attemptId,
      'obj-self-1',
      EXPLORER_1,
    );
    expect(first.status).toBe('IN_PROGRESS');
    expect(attempts.xpAwards.size).toBe(0);

    const last = await service.completeObjective(
      accepted.attemptId,
      'obj-self-2',
      EXPLORER_1,
    );
    expect(last.status).toBe('SUCCEEDED');
    expect(attempts.xpAwards.size).toBe(1);
    expect([...attempts.xpAwards.values()][0]?.xp).toBe(last.mission.xp);
    expect(
      attempts.events.filter(
        (event) => event.definition.type === 'quest.attempt.finished.v1',
      ),
    ).toHaveLength(1);
  });

  it('UC-05.3 + RNF-02: rejects cross-attempt evidence with 404 before checking review state and answers 403 to outsiders', async () => {
    const { attempts, clock, service } = createFixture();
    const first = await acceptInReview(attempts, service, clock);
    attempts.seedEvidence({
      id: 'evidence-1',
      attemptId: first.attemptId,
      objectiveId: 'obj-2',
      submittedAt: clock.now(),
    });
    await service.reviewEvidence(
      first.attemptId,
      'evidence-1',
      AUTHOR_ID,
      ['user'],
      'APPROVED',
      null,
    );

    const second = await service.acceptMission({
      missionId: 'mission-secret-1',
      explorerId: EXPLORER_2,
    });

    // Outsider probing an already-reviewed or missing evidence gets 403, not 409/404.
    await expect(
      service.reviewEvidence(
        first.attemptId,
        'evidence-1',
        EXPLORER_2,
        ['user'],
        'APPROVED',
        null,
      ),
    ).rejects.toThrow(ForbiddenEvidenceVerificationError);

    // Authorized author passing an already-reviewed evidence of another attempt gets 404, not 409.
    await expect(
      service.reviewEvidence(
        second.attemptId,
        'evidence-1',
        AUTHOR_ID,
        ['user'],
        'APPROVED',
        null,
      ),
    ).rejects.toThrow(EvidenceNotFoundError);
  });
});
