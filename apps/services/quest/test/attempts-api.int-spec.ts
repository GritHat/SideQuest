import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { inject } from 'vitest';

import { APP_OPTIONS, configureApp } from '../src/app.setup.js';
import { CLOCK, FakeClock } from '../src/common/clock.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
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
      await prisma.attempt.deleteMany({
        where: { missionId: { in: missionIds } },
      });
      await prisma.mission.deleteMany({ where: { id: { in: missionIds } } });
    }
    await app?.close();
    await identity?.stop();
  });

  const http = () => request(app.getHttpServer());
  const as = (userId: string) => ({
    Authorization: `Bearer ${identity.token(userId)}`,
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
    await prisma.evidenceSubmission.create({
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

    const ledger = await prisma.xpLedgerEntry.findUnique({
      where: { attemptId },
    });
    expect(ledger?.xp).toBe(120);

    await http()
      .post(route)
      .set(as(author))
      .send({ decision: 'APPROVED' })
      .expect(409);
  });
});
