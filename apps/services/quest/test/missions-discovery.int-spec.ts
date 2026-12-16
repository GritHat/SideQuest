import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { inject } from 'vitest';

import { APP_OPTIONS, configureApp } from '../src/app.setup.js';
import { CLOCK, FakeClock } from '../src/common/clock.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AUDIENCE, FakeIdentity, ISSUER } from './auth.js';

// R03 over HTTP (UC-03.1 – UC-03.3): public catalog, search, filters, map zones and pagination.
describe('Missions Discovery API (GET /api/quests/missions)', () => {
  let app: NestExpressApplication;
  let identity: FakeIdentity;
  const clock = new FakeClock('2026-12-14T10:00:00.000Z');
  const ids = new UuidV7Generator();
  const author = ids.next();
  const createdIds: string[] = [];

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
      .useValue(clock)
      .compile();
    app = configureApp(
      moduleRef.createNestApplication<NestExpressApplication>(APP_OPTIONS),
    );
    await app.init();
  });

  afterAll(async () => {
    const prisma = app?.get(PrismaService);
    await prisma?.outboxEvent.deleteMany({
      where: { aggregateId: { in: createdIds } },
    });
    await prisma?.mission.deleteMany({ where: { id: { in: createdIds } } });
    await app?.close();
    await identity?.stop();
  });

  const http = () => request(app.getHttpServer());
  const asAuthor = () => ({
    Authorization: `Bearer ${identity.token(author, {}, { roles: ['user'] })}`,
  });

  const baseObjective = {
    order: 1,
    title: 'SECRET_CLUE_XYZ',
    description: 'Find the hidden engraving',
    kind: 'SELF_REPORTED',
  };

  async function publishMission(
    body: Record<string, unknown>,
  ): Promise<string> {
    const created = await http()
      .post('/api/quests/missions')
      .set(asAuthor())
      .send({ objectives: [baseObjective], ...body })
      .expect(201);
    const id = created.body.id as string;
    createdIds.push(id);
    clock.advanceBy(1_000);
    await http()
      .post(`/api/quests/missions/${id}/publish`)
      .set(asAuthor())
      .expect(200);
    return id;
  }

  it('lists published missions publicly without leaking secret objectives or exact location, and supports search & filters', async () => {
    // Draft and withdrawn missions must never appear in the public catalog.
    const draftRes = await http()
      .post('/api/quests/missions')
      .set(asAuthor())
      .send({
        title: 'Invisible Draft R03',
        presentation: 'Not published',
        category: 'R03_URBAN',
        difficulty: 'EASY',
        mode: 'ORDINARY',
        objectives: [baseObjective],
      })
      .expect(201);
    createdIds.push(draftRes.body.id as string);

    const withdrawnId = await publishMission({
      title: 'Withdrawn R03',
      presentation: 'Was published then withdrawn',
      category: 'R03_URBAN',
      difficulty: 'EASY',
      mode: 'ORDINARY',
    });
    await http()
      .post(`/api/quests/missions/${withdrawnId}/withdraw`)
      .set(asAuthor())
      .expect(200);

    const secretId = await publishMission({
      title: 'Torino Secret Trail',
      presentation: 'Discover hidden courtyards',
      category: 'R03_MYSTERY',
      difficulty: 'HARD',
      mode: 'SECRET_TIMED',
      durationMinutes: 45,
      location: { lat: 45.0703, lng: 7.6869 },
    });

    const ordinaryNoLocId = await publishMission({
      title: 'Desk Riddle',
      presentation: 'No walking required',
      category: 'R03_LOGIC',
      difficulty: 'EASY',
      mode: 'ORDINARY',
    });

    // Public catalog (no auth header) with category filter.
    const secretRes = await http()
      .get('/api/quests/missions')
      .query({ category: 'r03_mystery' })
      .expect(200);
    expect(secretRes.body.total).toBe(1);
    expect(secretRes.body.items).toHaveLength(1);
    expect(secretRes.body.items[0]).toMatchObject({
      id: secretId,
      mode: 'SECRET_TIMED',
      objectivesCount: 1,
      approximateZone: {
        radiusMeters: 300,
      },
    });
    expect(secretRes.body.items[0]).not.toHaveProperty('authorId');
    expect(secretRes.body.items[0]).not.toHaveProperty('objectives');
    expect(secretRes.body.items[0]).not.toHaveProperty('location');
    expect(JSON.stringify(secretRes.body)).not.toContain(author);
    expect(JSON.stringify(secretRes.body)).not.toContain('SECRET_CLUE_XYZ');
    expect(JSON.stringify(secretRes.body)).not.toContain('45.0703');

    // Keyword search matches title/presentation, never secret objectives (RNF-03).
    const byKeyword = await http()
      .get('/api/quests/missions')
      .query({ q: 'courtyards' })
      .expect(200);
    expect(byKeyword.body.items.map((m: { id: string }) => m.id)).toEqual([
      secretId,
    ]);

    const bySecretObjective = await http()
      .get('/api/quests/missions')
      .query({ q: 'SECRET_CLUE_XYZ' })
      .expect(200);
    expect(bySecretObjective.body).toEqual({ items: [], total: 0 });

    // Map filter hasLocation=true / false (UC-03.2).
    const located = await http()
      .get('/api/quests/missions')
      .query({ hasLocation: 'true', mode: 'SECRET_TIMED', difficulty: 'HARD' })
      .expect(200);
    expect(located.body.items.map((m: { id: string }) => m.id)).toContain(
      secretId,
    );

    const notLocated = await http()
      .get('/api/quests/missions')
      .query({ hasLocation: 'false', category: 'R03_LOGIC' })
      .expect(200);
    expect(notLocated.body.items.map((m: { id: string }) => m.id)).toEqual([
      ordinaryNoLocId,
    ]);
    expect(notLocated.body.items[0]).not.toHaveProperty('authorId');

    // Draft and withdrawn never appear.
    const allUrban = await http()
      .get('/api/quests/missions')
      .query({ category: 'R03_URBAN' })
      .expect(200);
    expect(allUrban.body).toEqual({ items: [], total: 0 });
  });

  it('filters by availability window (A-03 boundary) and paginates with limit/offset', async () => {
    const category = `R03_WIN_${ids.next().slice(0, 8)}`;
    const nowIso = clock.now().toISOString();

    const availableId = await publishMission({
      title: 'Window Open',
      presentation: 'Available now',
      category,
      difficulty: 'EASY',
      mode: 'ORDINARY',
      availabilityWindow: {
        startsAt: nowIso,
        endsAt: '2026-12-14T15:00:00.000Z',
      },
    });
    const endedId = await publishMission({
      title: 'Window Closed',
      presentation: 'Ended at or before now',
      category,
      difficulty: 'EASY',
      mode: 'ORDINARY',
      availabilityWindow: {
        startsAt: '2026-12-14T08:00:00.000Z',
        endsAt: clock.now().toISOString(),
      },
    });
    const upcomingId = await publishMission({
      title: 'Window Future',
      presentation: 'Starts tomorrow',
      category,
      difficulty: 'EASY',
      mode: 'ORDINARY',
      availabilityWindow: {
        startsAt: '2026-12-15T10:00:00.000Z',
        endsAt: null,
      },
    });

    const avail = await http()
      .get('/api/quests/missions')
      .query({ category, availability: 'AVAILABLE' })
      .expect(200);
    expect(avail.body.items.map((m: { id: string }) => m.id)).toEqual([
      availableId,
    ]);

    const ended = await http()
      .get('/api/quests/missions')
      .query({ category, availability: 'ENDED' })
      .expect(200);
    expect(ended.body.items.map((m: { id: string }) => m.id)).toEqual([
      endedId,
    ]);

    const upcoming = await http()
      .get('/api/quests/missions')
      .query({ category, availability: 'UPCOMING' })
      .expect(200);
    expect(upcoming.body.items.map((m: { id: string }) => m.id)).toEqual([
      upcomingId,
    ]);

    // Pagination newest-published first.
    const page1 = await http()
      .get('/api/quests/missions')
      .query({ category, limit: 2, offset: 0 })
      .expect(200);
    expect(page1.body.total).toBe(3);
    expect(page1.body.items.map((m: { id: string }) => m.id)).toEqual([
      upcomingId,
      endedId,
    ]);

    const page2 = await http()
      .get('/api/quests/missions')
      .query({ category, limit: 2, offset: 2 })
      .expect(200);
    expect(page2.body.total).toBe(3);
    expect(page2.body.items.map((m: { id: string }) => m.id)).toEqual([
      availableId,
    ]);
  });

  it('rejects malformed query parameters with 400 problem+json', async () => {
    const res = await http()
      .get('/api/quests/missions')
      .query({ limit: '51', hasLocation: 'maybe', unknown: '1' })
      .expect(400);
    expect(res.type).toBe('application/problem+json');
  });
});
