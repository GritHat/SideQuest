import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { inject } from 'vitest';

import { APP_OPTIONS, configureApp } from '../src/app.setup.js';
import { CLOCK, FakeClock } from '../src/common/clock.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AUDIENCE, FakeIdentity, ISSUER } from './auth.js';

describe('Leaderboards API (/api/notifications/leaderboards, R16)', () => {
  let app: NestExpressApplication;
  let identity: FakeIdentity;
  let prisma: PrismaService;
  const ids = new UuidV7Generator();
  // Wed 2026-12-16 13:00 CET:
  // - week start:  Mon 2026-12-14 00:00 CET = 2026-12-13T23:00:00.000Z
  // - month start: Tue 2026-12-01 00:00 CET = 2026-11-30T23:00:00.000Z
  const now = new Date('2026-12-16T12:00:00.000Z');

  beforeAll(async () => {
    identity = await FakeIdentity.start();
    Object.assign(process.env, {
      DATABASE_URL: inject('databaseUrl'),
      JWKS_URL: identity.jwksUrl,
      JWT_ISSUER: ISSUER,
      JWT_AUDIENCE: AUDIENCE,
    });
    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(CLOCK)
      .useValue(new FakeClock(now))
      .compile();
    app = configureApp(
      moduleRef.createNestApplication<NestExpressApplication>(APP_OPTIONS),
    );
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await prisma.xpLedgerEntry.deleteMany();
    await prisma.userProfile.deleteMany();
  });

  afterAll(async () => {
    await app?.close();
    await identity?.stop();
  });

  const http = () => request(app.getHttpServer());
  const bearer = (userId: string) => ({
    Authorization: `Bearer ${identity.token(userId)}`,
  });

  async function createUser(
    username: string,
    status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED' = 'ACTIVE',
  ): Promise<string> {
    const userId = ids.next();
    await prisma.userProfile.create({
      data: {
        userId,
        username,
        usernameVersion: 1,
        status,
        statusVersion: 1,
        updatedAt: now,
      },
    });
    return userId;
  }

  async function addLedgerRow(entry: {
    userId: string;
    xpDelta: number;
    missionsDelta: number;
    occurredAt: string;
    attemptId?: string;
  }): Promise<void> {
    await prisma.xpLedgerEntry.create({
      data: {
        eventId: ids.next(),
        userId: entry.userId,
        attemptId: entry.attemptId ?? ids.next(),
        missionId: ids.next(),
        xpDelta: entry.xpDelta,
        missionsDelta: entry.missionsDelta,
        occurredAt: new Date(entry.occurredAt),
        recordedAt: now,
      },
    });
  }

  it('ranks ties as 1, 2, 2, 4 publicly without authentication (UC-16.1, A-16)', async () => {
    const alice = await createUser('alice');
    const bob = await createUser('bob');
    const carol = await createUser('carol');
    const dave = await createUser('dave');

    const thisWeek = '2026-12-15T10:00:00.000Z';
    await addLedgerRow({
      userId: alice,
      xpDelta: 300,
      missionsDelta: 1,
      occurredAt: thisWeek,
    });
    await addLedgerRow({
      userId: bob,
      xpDelta: 200,
      missionsDelta: 1,
      occurredAt: thisWeek,
    });
    await addLedgerRow({
      userId: carol,
      xpDelta: 200,
      missionsDelta: 1,
      occurredAt: thisWeek,
    });
    await addLedgerRow({
      userId: dave,
      xpDelta: 100,
      missionsDelta: 1,
      occurredAt: thisWeek,
    });

    const res = await http().get('/api/notifications/leaderboards').expect(200);

    expect(res.body).toEqual({
      criterion: 'xp',
      period: 'week',
      windowStart: '2026-12-13T23:00:00.000Z',
      items: [
        { rank: 1, username: 'alice', score: 300 },
        { rank: 2, username: 'bob', score: 200 },
        { rank: 2, username: 'carol', score: 200 },
        { rank: 4, username: 'dave', score: 100 },
      ],
    });
    // A-07: internal userIds must never leak in public leaderboard responses.
    expect(JSON.stringify(res.body)).not.toContain(alice);
    expect(JSON.stringify(res.body)).not.toContain('userId');
  });

  it('supports missions criterion and Europe/Rome week/month/all_time windows (RD-10)', async () => {
    const alice = await createUser('alice');
    const bob = await createUser('bob');

    // Alice: 2 missions this week (50 XP each = 100 XP)
    await addLedgerRow({
      userId: alice,
      xpDelta: 50,
      missionsDelta: 1,
      occurredAt: '2026-12-14T09:00:00.000Z',
    });
    await addLedgerRow({
      userId: alice,
      xpDelta: 50,
      missionsDelta: 1,
      occurredAt: '2026-12-15T09:00:00.000Z',
    });
    // Bob: 1 mission this week (150 XP), 1 earlier in December, 1 in November
    await addLedgerRow({
      userId: bob,
      xpDelta: 150,
      missionsDelta: 1,
      occurredAt: '2026-12-15T09:00:00.000Z',
    });
    await addLedgerRow({
      userId: bob,
      xpDelta: 100,
      missionsDelta: 1,
      occurredAt: '2026-12-05T09:00:00.000Z',
    });
    await addLedgerRow({
      userId: bob,
      xpDelta: 400,
      missionsDelta: 1,
      occurredAt: '2026-11-20T09:00:00.000Z',
    });

    const weekMissions = await http()
      .get('/api/notifications/leaderboards?criterion=missions&period=week')
      .expect(200);
    expect(weekMissions.body.items).toEqual([
      { rank: 1, username: 'alice', score: 2 },
      { rank: 2, username: 'bob', score: 1 },
    ]);

    const monthXp = await http()
      .get('/api/notifications/leaderboards?criterion=xp&period=month')
      .expect(200);
    expect(monthXp.body).toMatchObject({
      windowStart: '2026-11-30T23:00:00.000Z',
      items: [
        { rank: 1, username: 'bob', score: 250 },
        { rank: 2, username: 'alice', score: 100 },
      ],
    });

    const allTimeXp = await http()
      .get('/api/notifications/leaderboards?criterion=xp&period=all_time')
      .expect(200);
    expect(allTimeXp.body).toMatchObject({
      windowStart: null,
      items: [
        { rank: 1, username: 'bob', score: 650 },
        { rank: 2, username: 'alice', score: 100 },
      ],
    });
  });

  it('excludes deleted accounts (RD-12) and fully compensated attempts (RD-09)', async () => {
    const active = await createUser('active_explorer');
    const deleted = await createUser('gone_explorer', 'DISABLED');
    const invalidated = await createUser('compensated_explorer');

    const thisWeek = '2026-12-15T10:00:00.000Z';
    await addLedgerRow({
      userId: active,
      xpDelta: 100,
      missionsDelta: 1,
      occurredAt: thisWeek,
    });
    await addLedgerRow({
      userId: deleted,
      xpDelta: 500,
      missionsDelta: 1,
      occurredAt: thisWeek,
    });

    const attemptId = ids.next();
    await addLedgerRow({
      userId: invalidated,
      attemptId,
      xpDelta: 200,
      missionsDelta: 1,
      occurredAt: thisWeek,
    });
    await addLedgerRow({
      userId: invalidated,
      attemptId,
      xpDelta: -200,
      missionsDelta: -1,
      occurredAt: thisWeek,
    });

    const res = await http().get('/api/notifications/leaderboards').expect(200);
    expect(res.body.items).toEqual([
      { rank: 1, username: 'active_explorer', score: 100 },
    ]);
  });

  it('caps public list at 50 and returns the signed-in user rank even beyond 50 (UC-16.2)', async () => {
    const thisWeek = '2026-12-15T10:00:00.000Z';
    for (let i = 1; i <= 50; i++) {
      const uid = await createUser(`top_${String(i).padStart(2, '0')}`);
      await addLedgerRow({
        userId: uid,
        xpDelta: 1000 - i,
        missionsDelta: 1,
        occurredAt: thisWeek,
      });
    }
    const explorer51 = await createUser('explorer_51');
    await addLedgerRow({
      userId: explorer51,
      xpDelta: 10,
      missionsDelta: 1,
      occurredAt: thisWeek,
    });
    const unranked = await createUser('newcomer');

    const topRes = await http()
      .get('/api/notifications/leaderboards')
      .expect(200);
    expect(topRes.body.items).toHaveLength(50);

    const meRes = await http()
      .get('/api/notifications/leaderboards/me')
      .set(bearer(explorer51))
      .expect(200);
    expect(meRes.body).toEqual({
      criterion: 'xp',
      period: 'week',
      windowStart: '2026-12-13T23:00:00.000Z',
      entry: {
        rank: 51,
        username: 'explorer_51',
        score: 10,
      },
    });

    const unrankedRes = await http()
      .get('/api/notifications/leaderboards/me')
      .set(bearer(unranked))
      .expect(200);
    expect(unrankedRes.body.entry).toBeNull();
  });

  it('returns 401 on /me without token and 400 problem+json on invalid query params', async () => {
    const unauth = await http()
      .get('/api/notifications/leaderboards/me')
      .expect(401);
    expect(unauth.headers['content-type']).toContain(
      'application/problem+json',
    );

    const badQuery = await http()
      .get('/api/notifications/leaderboards?criterion=invalid&period=decade')
      .expect(400);
    expect(badQuery.headers['content-type']).toContain(
      'application/problem+json',
    );

    // Strict query schema: misspelled/unknown parameters must be rejected with 400.
    const unknownParam = await http()
      .get('/api/notifications/leaderboards?periodo=month')
      .expect(400);
    expect(unknownParam.headers['content-type']).toContain(
      'application/problem+json',
    );
  });
});
