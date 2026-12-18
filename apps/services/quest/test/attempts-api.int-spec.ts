import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { inject } from 'vitest';

import { APP_OPTIONS, configureApp } from '../src/app.setup.js';
import { CLOCK, FakeClock, UuidV7Generator } from '@sidequest/service-kit';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AUDIENCE, FakeIdentity, ISSUER } from './auth.js';

// R04 over HTTP: acceptance with Idempotency-Key, server-side countdown, abandon.
describe('Attempts API (/api/quests)', () => {
  let app: NestExpressApplication;
  let identity: FakeIdentity;
  // The server clock drives the countdown (RNF-06): the tests move it.
  const clock = new FakeClock('2026-12-13T10:00:00.000Z');
  const ids = new UuidV7Generator();
  const author = ids.next();
  const missionIds: string[] = [];

  beforeAll(async () => {
    identity = await FakeIdentity.start();
    Object.assign(process.env, {
      DATABASE_URL: inject('databaseUrl'),
      JWKS_URL: identity.jwksUrl,
      JWT_ISSUER: ISSUER,
      JWT_AUDIENCE: AUDIENCE,
    });
    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    app = configureApp(
      moduleRef.createNestApplication<NestExpressApplication>(APP_OPTIONS),
    );
    await app.init();
  });

  afterAll(async () => {
    const prisma = app?.get(PrismaService);
    if (prisma) {
      const attemptIds = (
        await prisma.attempt.findMany({
          where: { missionId: { in: missionIds } },
          select: { id: true },
        })
      ).map((row) => row.id);
      await prisma.outboxEvent.deleteMany({
        where: { aggregateId: { in: [...attemptIds, ...missionIds] } },
      });
      // xp_awards is ON DELETE RESTRICT: the award goes before the attempt.
      await prisma.xpAward.deleteMany({
        where: { attemptId: { in: attemptIds } },
      });
      await prisma.attempt.deleteMany({
        where: { missionId: { in: missionIds } },
      });
      await prisma.mission.deleteMany({ where: { id: { in: missionIds } } });
    }
    await app?.close();
    await identity?.stop();
  });

  const http = () => request(app.getHttpServer());
  const as = (userId: string, claims: Record<string, unknown> = {}) => ({
    Authorization: `Bearer ${identity.token(userId, {}, claims)}`,
  });

  /** A published secret mission with a 30-minute timer, through the missions API. */
  async function publishedMission(): Promise<string> {
    const created = await http()
      .post('/api/quests/missions')
      .set(as(author))
      .send({
        title: 'Torino by night',
        presentation: 'A walk through the old town',
        category: 'URBAN',
        difficulty: 'MEDIUM',
        mode: 'SECRET_TIMED',
        durationMinutes: 30,
        location: { lat: 45.0703, lng: 7.6869 },
        objectives: [
          {
            order: 1,
            title: 'SECRET_OBJECTIVE',
            description: 'Photograph the gate',
            kind: 'SELF_REPORTED',
          },
        ],
      })
      .expect(201);
    const id = created.body.id as string;
    missionIds.push(id);
    await http()
      .post(`/api/quests/missions/${id}/publish`)
      .set(as(author))
      .expect(200);
    return id;
  }

  it('accepts a mission, reveals the objectives and replays a retry with the same key', async () => {
    clock.set('2026-12-13T10:00:00.000Z');
    const missionId = await publishedMission();
    const explorer = ids.next();

    const accepted = await http()
      .post(`/api/quests/missions/${missionId}/accept`)
      .set(as(explorer))
      .set('Idempotency-Key', 'retry-1')
      .expect(201);
    expect(accepted.body).toMatchObject({
      missionId,
      explorerId: explorer,
      status: 'IN_PROGRESS',
      deadline: '2026-12-13T10:30:00.000Z',
      remainingMs: 30 * 60_000,
      mission: {
        location: { lat: 45.0703, lng: 7.6869 },
        objectives: [expect.objectContaining({ title: 'SECRET_OBJECTIVE' })],
      },
    });

    clock.advanceBy(60_000);
    const retry = await http()
      .post(`/api/quests/missions/${missionId}/accept`)
      .set(as(explorer))
      .set('Idempotency-Key', 'retry-1')
      .expect(201);
    expect(retry.body.attemptId).toBe(accepted.body.attemptId);
    expect(retry.body.remainingMs).toBe(29 * 60_000);

    // Another key: the explorer already has an attempt, and the 409 points to it.
    const duplicate = await http()
      .post(`/api/quests/missions/${missionId}/accept`)
      .set(as(explorer))
      .set('Idempotency-Key', 'other-key')
      .expect(409);
    expect(duplicate.type).toBe('application/problem+json');
    expect(duplicate.body).toMatchObject({
      attemptId: accepted.body.attemptId,
      acceptedAt: '2026-12-13T10:00:00.000Z',
    });
  });

  it('refuses what cannot be accepted, and bad keys, with problem+json', async () => {
    clock.set('2026-12-13T10:00:00.000Z');
    const missionId = await publishedMission();

    // The author cannot accept their own mission (RD-03).
    await http()
      .post(`/api/quests/missions/${missionId}/accept`)
      .set(as(author))
      .expect(409);
    await http()
      .post(`/api/quests/missions/${ids.next()}/accept`)
      .set(as(ids.next()))
      .expect(409);
    await http()
      .post(`/api/quests/missions/${missionId}/accept`)
      .set(as(ids.next()))
      .set('Idempotency-Key', 'x'.repeat(129))
      .expect(400)
      .expect(({ body }) =>
        expect(body.errors).toEqual([
          expect.objectContaining({ path: 'Idempotency-Key' }),
        ]),
      );
    await http().post(`/api/quests/missions/${missionId}/accept`).expect(401);
  });

  it('serves the countdown to its explorer only and records the expiry at the deadline', async () => {
    clock.set('2026-12-13T10:00:00.000Z');
    const missionId = await publishedMission();
    const explorer = ids.next();
    const { body } = await http()
      .post(`/api/quests/missions/${missionId}/accept`)
      .set(as(explorer))
      .expect(201);

    clock.advanceBy(10 * 60_000);
    await http()
      .get(`/api/quests/attempts/${body.attemptId}`)
      .set(as(explorer))
      .expect(200)
      .expect(({ body: view }) => {
        expect(view.serverNow).toBe('2026-12-13T10:10:00.000Z');
        expect(view.remainingMs).toBe(20 * 60_000);
      });
    await http()
      .get(`/api/quests/attempts/${body.attemptId}`)
      .set(as(ids.next()))
      .expect(403);
    await http()
      .get(`/api/quests/attempts/${ids.next()}`)
      .set(as(explorer))
      .expect(404);

    // At the deadline the attempt is over: abandoning answers 410, reading shows EXPIRED.
    clock.set('2026-12-13T10:30:00.000Z');
    await http()
      .post(`/api/quests/attempts/${body.attemptId}/abandon`)
      .set(as(explorer))
      .expect(410);
    await http()
      .get(`/api/quests/attempts/${body.attemptId}`)
      .set(as(explorer))
      .expect(200)
      .expect(({ body: view }) => {
        expect(view.status).toBe('EXPIRED');
        expect(view.remainingMs).toBe(0);
      });
  });

  it('abandons for good (A-05): a second abandon is a 409', async () => {
    clock.set('2026-12-13T10:00:00.000Z');
    const missionId = await publishedMission();
    const explorer = ids.next();
    const { body } = await http()
      .post(`/api/quests/missions/${missionId}/accept`)
      .set(as(explorer))
      .expect(201);

    clock.advanceBy(60_000);
    await http()
      .post(`/api/quests/attempts/${body.attemptId}/abandon`)
      .set(as(explorer))
      .expect(200)
      .expect(({ body: view }) => expect(view.status).toBe('ABANDONED'));
    await http()
      .post(`/api/quests/attempts/${body.attemptId}/abandon`)
      .set(as(explorer))
      .expect(409);
  });

  it('lists the signed-in explorer attempts on GET /attempts/me with status filter, pagination and A-06 expiry', async () => {
    clock.set('2026-12-13T12:00:00.000Z');
    await http().get('/api/quests/attempts/me').expect(401);

    const explorer = ids.next();
    const otherExplorer = ids.next();
    const mission1 = await publishedMission();
    const mission2 = await publishedMission();

    const first = await http()
      .post(`/api/quests/missions/${mission1}/accept`)
      .set(as(explorer))
      .expect(201);
    await http()
      .post(`/api/quests/missions/${mission1}/accept`)
      .set(as(otherExplorer))
      .expect(201);

    clock.advanceBy(10 * 60_000);
    const second = await http()
      .post(`/api/quests/missions/${mission2}/accept`)
      .set(as(explorer))
      .expect(201);

    // At T+30m: first (deadline 12:30) is overdue, second (deadline 12:40) still has 10m.
    clock.advanceBy(20 * 60_000);

    const all = await http()
      .get('/api/quests/attempts/me')
      .set(as(explorer))
      .expect(200);
    expect(all.body.total).toBe(2);
    expect(
      all.body.items.map((item: { attemptId: string; status: string }) => [
        item.attemptId,
        item.status,
      ]),
    ).toEqual([
      [second.body.attemptId, 'IN_PROGRESS'],
      [first.body.attemptId, 'EXPIRED'],
    ]);
    expect(all.body.items[0].remainingMs).toBe(10 * 60_000);
    expect(all.body.items[1].remainingMs).toBe(0);

    const activeOnly = await http()
      .get('/api/quests/attempts/me')
      .set(as(explorer))
      .query({ status: 'IN_PROGRESS' })
      .expect(200);
    expect(activeOnly.body.total).toBe(1);
    expect(activeOnly.body.items[0].attemptId).toBe(second.body.attemptId);

    const paged = await http()
      .get('/api/quests/attempts/me')
      .set(as(explorer))
      .query({ limit: 1, offset: 1 })
      .expect(200);
    expect(paged.body.total).toBe(2);
    expect(paged.body.items).toHaveLength(1);
    expect(paged.body.items[0].attemptId).toBe(first.body.attemptId);

    const invalid = await http()
      .get('/api/quests/attempts/me')
      .set(as(explorer))
      .query({ limit: '51', status: 'INVALID', extra: '1' })
      .expect(400);
    expect(invalid.type).toBe('application/problem+json');
  });

  it('verifies evidence over HTTP and awards XP once', async () => {
    clock.set('2026-12-13T10:00:00.000Z');
    const created = await http()
      .post('/api/quests/missions')
      .set(as(author))
      .send({
        title: 'Photo gate mission',
        presentation: 'Photograph the historic gate',
        category: 'URBAN',
        difficulty: 'MEDIUM',
        mode: 'SECRET_TIMED',
        durationMinutes: 30,
        location: { lat: 45.0703, lng: 7.6869 },
        objectives: [
          {
            order: 1,
            title: 'Photograph gate',
            description: 'Submit a clear photo',
            kind: 'EVIDENCE_REQUIRED',
            evidenceFormat: 'IMAGE',
          },
        ],
      })
      .expect(201);
    const missionId = created.body.id as string;
    missionIds.push(missionId);
    const objectiveId = created.body.objectives[0].id as string;

    await http()
      .post(`/api/quests/missions/${missionId}/publish`)
      .set(as(author))
      .expect(200);

    const explorer = ids.next();
    const accepted = await http()
      .post(`/api/quests/missions/${missionId}/accept`)
      .set(as(explorer))
      .expect(201);
    const attemptId = accepted.body.attemptId as string;

    const prisma = app.get(PrismaService);
    await prisma.attempt.update({
      where: { id: attemptId },
      data: { status: 'IN_REVIEW' },
    });
    await prisma.attemptObjectiveProgress.update({
      where: {
        attemptId_objectiveId: { attemptId, objectiveId },
      },
      data: { status: 'SUBMITTED', completedAt: null },
    });
    const evidenceId = ids.next();
    await prisma.evidence.create({
      data: {
        id: evidenceId,
        attemptId,
        objectiveId,
        submittedAt: clock.now(),
      },
    });

    const route = `/api/quests/attempts/${attemptId}/evidence/${evidenceId}/review`;

    await http().post(route).send({ decision: 'APPROVED' }).expect(401);
    await http()
      .post(route)
      .set(as(explorer))
      .send({ decision: 'APPROVED' })
      .expect(403);
    await http()
      .post(`/api/quests/attempts/${attemptId}/evidence/${ids.next()}/review`)
      .set(as(author))
      .send({ decision: 'APPROVED' })
      .expect(404);
    await http()
      .post(route)
      .set(as(author))
      .send({ decision: 'REJECTED' })
      .expect(400);

    const approved = await http()
      .post(route)
      .set(as(author))
      .send({ decision: 'APPROVED' })
      .expect(200);
    expect(approved.body.status).toBe('SUCCEEDED');

    const ledger = await prisma.xpAward.findUnique({
      where: { attemptId },
    });
    expect(ledger?.xp).toBe(120);

    await http()
      .post(route)
      .set(as(author))
      .send({ decision: 'APPROVED' })
      .expect(409);
  });

  /**
   * A published secret mission with two EVIDENCE_REQUIRED objectives, an
   * IN_REVIEW attempt and one submitted evidence per objective (UC-05.2).
   */
  async function reviewScenario(): Promise<{
    attemptId: string;
    evidence1: string;
    evidence2: string;
    explorer: string;
  }> {
    const created = await http()
      .post('/api/quests/missions')
      .set(as(author))
      .send({
        title: 'Review scenario',
        presentation: 'Two photographic objectives',
        category: 'URBAN',
        difficulty: 'MEDIUM',
        mode: 'SECRET_TIMED',
        durationMinutes: 30,
        location: { lat: 45.0703, lng: 7.6869 },
        objectives: [
          {
            order: 1,
            title: 'Photo one',
            description: 'First photo',
            kind: 'EVIDENCE_REQUIRED',
            evidenceFormat: 'IMAGE',
          },
          {
            order: 2,
            title: 'Photo two',
            description: 'Second photo',
            kind: 'EVIDENCE_REQUIRED',
            evidenceFormat: 'IMAGE',
          },
        ],
      })
      .expect(201);
    const missionId = created.body.id as string;
    missionIds.push(missionId);
    const [objective1, objective2] = (
      created.body.objectives as { id: string }[]
    ).map((objective) => objective.id);

    await http()
      .post(`/api/quests/missions/${missionId}/publish`)
      .set(as(author))
      .expect(200);

    const explorer = ids.next();
    const accepted = await http()
      .post(`/api/quests/missions/${missionId}/accept`)
      .set(as(explorer))
      .expect(201);
    const attemptId = accepted.body.attemptId as string;

    const prisma = app.get(PrismaService);
    await prisma.attempt.update({
      where: { id: attemptId },
      data: { status: 'IN_REVIEW' },
    });
    for (const objectiveId of [objective1, objective2]) {
      await prisma.attemptObjectiveProgress.update({
        where: { attemptId_objectiveId: { attemptId, objectiveId } },
        data: { status: 'SUBMITTED', completedAt: null },
      });
    }
    const evidence1 = ids.next();
    const evidence2 = ids.next();
    for (const [evidenceId, objectiveId] of [
      [evidence1, objective1],
      [evidence2, objective2],
    ] as const) {
      await prisma.evidence.create({
        data: {
          id: evidenceId,
          attemptId,
          objectiveId,
          submittedAt: clock.now(),
        },
      });
    }
    return { attemptId, evidence1, evidence2, explorer };
  }

  const reviewRoute = (attemptId: string, evidenceId: string) =>
    `/api/quests/attempts/${attemptId}/evidence/${evidenceId}/review`;

  it('answers reviews with problem+json, keeps admins out of self-review and validates the input strictly', async () => {
    clock.set('2026-12-13T10:00:00.000Z');
    const { attemptId, evidence1, explorer } = await reviewScenario();

    await http()
      .post(reviewRoute(attemptId, evidence1))
      .send({ decision: 'APPROVED' })
      .expect(401);

    // The explorer cannot review their own evidence: 403 as problem+json (RFC 9457).
    const forbidden = await http()
      .post(reviewRoute(attemptId, evidence1))
      .set(as(explorer))
      .send({ decision: 'APPROVED' })
      .expect(403);
    expect(forbidden.type).toBe('application/problem+json');

    // An admin who took the mission still cannot verify their own evidence (RD-07).
    await http()
      .post(reviewRoute(attemptId, evidence1))
      .set(as(explorer, { roles: ['admin'] }))
      .send({ decision: 'APPROVED' })
      .expect(403);

    // REJECTED without feedback breaks the discriminated union (B6): the error points at feedback.
    const noFeedback = await http()
      .post(reviewRoute(attemptId, evidence1))
      .set(as(author))
      .send({ decision: 'REJECTED' })
      .expect(400);
    expect(noFeedback.type).toBe('application/problem+json');
    expect(noFeedback.body.errors).toEqual([
      expect.objectContaining({ path: 'feedback' }),
    ]);

    // Feedback over 500 chars, a malformed UUID in the route and extra fields are 400s.
    const longFeedback = await http()
      .post(reviewRoute(attemptId, evidence1))
      .set(as(author))
      .send({ decision: 'APPROVED', feedback: 'x'.repeat(501) })
      .expect(400);
    expect(longFeedback.body.errors).toEqual([
      expect.objectContaining({ path: 'feedback' }),
    ]);
    await http()
      .post(reviewRoute(attemptId, 'not-a-uuid'))
      .set(as(author))
      .send({ decision: 'APPROVED' })
      .expect(400);
    await http()
      .post(reviewRoute(attemptId, evidence1))
      .set(as(author))
      .send({ decision: 'APPROVED', extra: 'field' })
      .expect(400);
  });

  it('rejects evidence with feedback: back to IN_PROGRESS, EXPIRED once the deadline has passed (A-03)', async () => {
    clock.set('2026-12-13T10:00:00.000Z');
    const { attemptId, evidence1, evidence2 } = await reviewScenario();

    const rejected = await http()
      .post(reviewRoute(attemptId, evidence1))
      .set(as(author))
      .send({ decision: 'REJECTED', feedback: 'The photo is unreadable' })
      .expect(200);
    expect(rejected.body.status).toBe('IN_PROGRESS');

    const prisma = app.get(PrismaService);
    const reviews = await prisma.review.findMany({ where: { attemptId } });
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({ decision: 'REJECTED' });

    // Resubmit the rejected objective, then reject again after the deadline: A-03 expires the attempt.
    await prisma.attempt.update({
      where: { id: attemptId },
      data: { status: 'IN_REVIEW' },
    });
    await prisma.attemptObjectiveProgress.update({
      where: {
        attemptId_objectiveId: {
          attemptId,
          objectiveId: reviews[0].objectiveId,
        },
      },
      data: { status: 'SUBMITTED', completedAt: null },
    });
    clock.set('2026-12-13T10:30:00.000Z');
    const expired = await http()
      .post(reviewRoute(attemptId, evidence2))
      .set(as(author))
      .send({ decision: 'REJECTED', feedback: 'Too late' })
      .expect(200);
    expect(expired.body.status).toBe('EXPIRED');
    expect(expired.body.remainingMs).toBe(0);
  });

  it('replays a review with the same Idempotency-Key and writes the outbox events with the attempt', async () => {
    clock.set('2026-12-13T10:00:00.000Z');
    const { attemptId, evidence1, evidence2 } = await reviewScenario();
    const prisma = app.get(PrismaService);

    // First approval on the first objective: the attempt stays IN_REVIEW.
    const first = await http()
      .post(reviewRoute(attemptId, evidence1))
      .set(as(author))
      .set('Idempotency-Key', 'review-key-1')
      .send({ decision: 'APPROVED' })
      .expect(200);
    expect(first.body.status).toBe('IN_REVIEW');

    // A network retry with the same key replays the same outcome (RNF-07).
    clock.advanceBy(60_000);
    const replay = await http()
      .post(reviewRoute(attemptId, evidence1))
      .set(as(author))
      .set('Idempotency-Key', 'review-key-1')
      .send({ decision: 'APPROVED' })
      .expect(200);
    expect(replay.body.status).toBe('IN_REVIEW');
    expect(await prisma.review.count({ where: { attemptId } })).toBe(1);

    // The second objective completes the attempt: XP once, both outbox events.
    const second = await http()
      .post(reviewRoute(attemptId, evidence2))
      .set(as(author))
      .send({ decision: 'APPROVED' })
      .expect(200);
    expect(second.body.status).toBe('SUCCEEDED');
    expect(await prisma.xpAward.count({ where: { attemptId } })).toBe(1);

    const outbox = await prisma.outboxEvent.findMany({
      where: { aggregateId: attemptId },
    });
    // The reviewed events and the finished event share the same `occurredAt`
    // (one transaction), so only the multiset of types is stable.
    expect(outbox.map((row) => row.eventType).sort()).toEqual([
      'quest.attempt.accepted.v1',
      'quest.attempt.finished.v1',
      'quest.evidence.reviewed.v1',
      'quest.evidence.reviewed.v1',
    ]);
    // Every event is still pending: the relay has not run in the test.
    for (const row of outbox) {
      expect(row.publishedAt).toBeNull();
    }
  });

  it('loses the race on two concurrent reviews of the same attempt instead of losing an update (ADR-06)', async () => {
    clock.set('2026-12-13T10:00:00.000Z');
    const { attemptId, evidence1, evidence2 } = await reviewScenario();

    // Both reviewers read the same attempt version: only one save may win.
    const responses = await Promise.all([
      http()
        .post(reviewRoute(attemptId, evidence1))
        .set(as(author))
        .send({ decision: 'APPROVED' }),
      http()
        .post(reviewRoute(attemptId, evidence2))
        .set(as(author))
        .send({ decision: 'APPROVED' }),
    ]);
    const outcomes = responses.map((response) => response.status);
    outcomes.sort((a, b) => a - b);
    expect(outcomes).toEqual([200, 409]);
    const loser = responses.find((response) => response.status !== 200);
    expect(loser?.type).toBe('application/problem+json');

    // The attempt is consistent: one review applied, one pending objective left.
    const prisma = app.get(PrismaService);
    expect(await prisma.review.count({ where: { attemptId } })).toBe(1);
    expect(await prisma.xpAward.count({ where: { attemptId } })).toBe(0);
    const attempt = await prisma.attempt.findUniqueOrThrow({
      where: { id: attemptId },
    });
    expect(attempt.status).toBe('IN_REVIEW');
  });
});
