import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { inject } from 'vitest';

import { APP_OPTIONS, configureApp } from '../src/app.setup.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AUDIENCE, FakeIdentity, ISSUER } from './auth.js';

// R02 over HTTP: status codes, problem+json, and what each view reveals.
describe('Missions API (/api/quests/missions)', () => {
  let app: NestExpressApplication;
  let identity: FakeIdentity;
  const ids = new UuidV7Generator();
  const author = ids.next();
  const other = ids.next();
  const admin = ids.next();
  const createdIds: string[] = [];

  beforeAll(async () => {
    identity = await FakeIdentity.start();
    Object.assign(process.env, {
      DATABASE_URL: inject('databaseUrl'),
      JWKS_URL: identity.jwksUrl,
      JWT_ISSUER: ISSUER,
      JWT_AUDIENCE: AUDIENCE,
    });
    // ConfigModule validates the environment when app.module is evaluated: import it after setting it.
    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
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
  const as = (userId: string, roles = ['user']) => ({
    Authorization: `Bearer ${identity.token(userId, {}, { roles })}`,
  });
  const secretDraft = {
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
  };

  async function createDraft(body: object = secretDraft): Promise<string> {
    const res = await http()
      .post('/api/quests/missions')
      .set(as(author))
      .send(body)
      .expect(201);
    createdIds.push(res.body.id);
    return res.body.id as string;
  }

  it('requires a signed-in user to create', async () => {
    const res = await http()
      .post('/api/quests/missions')
      .send(secretDraft)
      .expect(401);
    expect(res.type).toBe('application/problem+json');
  });

  it('runs the author flow: draft, publish, public preview without secrets, withdraw', async () => {
    const id = await createDraft();

    // A draft is invisible to the public: 404, as for a missing id.
    await http().get(`/api/quests/missions/${id}`).expect(404);

    const published = await http()
      .post(`/api/quests/missions/${id}/publish`)
      .set(as(author))
      .expect(200);
    expect(published.body).toMatchObject({
      id,
      authorId: author,
      status: 'PUBLISHED',
      location: { lat: 45.0703, lng: 7.6869 },
      objectives: [expect.objectContaining({ title: 'SECRET_OBJECTIVE' })],
    });

    // No token needed for the preview; objectives and exact location stay hidden.
    const preview = await http().get(`/api/quests/missions/${id}`).expect(200);
    expect(preview.body).toMatchObject({
      id,
      mode: 'SECRET_TIMED',
      objectivesCount: 1,
    });
    expect(preview.body).not.toHaveProperty('authorId');
    expect(preview.body).not.toHaveProperty('objectives');
    expect(preview.body).not.toHaveProperty('location');
    expect(JSON.stringify(preview.body)).not.toContain(author);
    expect(JSON.stringify(preview.body)).not.toContain('SECRET_OBJECTIVE');

    await http()
      .post(`/api/quests/missions/${id}/withdraw`)
      .set(as(author))
      .expect(200)
      .expect(({ body }) => expect(body.status).toBe('WITHDRAWN'));
    await http().get(`/api/quests/missions/${id}`).expect(404);
  });

  it('keeps other users out of the author view and the author actions (403)', async () => {
    const id = await createDraft();

    await http()
      .get(`/api/quests/missions/${id}/manage`)
      .set(as(other))
      .expect(403);
    await http()
      .patch(`/api/quests/missions/${id}`)
      .set(as(other))
      .send({ title: 'Hijacked' })
      .expect(403);
    await http()
      .post(`/api/quests/missions/${id}/publish`)
      .set(as(other))
      .expect(403);
    await http()
      .delete(`/api/quests/missions/${id}`)
      .set(as(other))
      .expect(403);

    // An admin may read it.
    await http()
      .get(`/api/quests/missions/${id}/manage`)
      .set(as(admin, ['user', 'admin']))
      .expect(200);
  });

  it('rejects malformed input with 400 and the failing fields', async () => {
    const res = await http()
      .post('/api/quests/missions')
      .set(as(author))
      .send({ ...secretDraft, title: '', unknownField: true })
      .expect(400);
    expect(res.type).toBe('application/problem+json');
    expect(res.body.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'title' })]),
    );

    await http()
      .get('/api/quests/missions/not-a-uuid/manage')
      .set(as(author))
      .expect(400);
  });

  it('answers 409 for a transition the state does not allow and 422 for a broken rule', async () => {
    const id = await createDraft();
    await http()
      .post(`/api/quests/missions/${id}/withdraw`)
      .set(as(author))
      .expect(409);

    const empty = await createDraft({ ...secretDraft, objectives: [] });
    const res = await http()
      .post(`/api/quests/missions/${empty}/publish`)
      .set(as(author))
      .expect(422);
    expect(res.type).toBe('application/problem+json');
    expect(res.body.errors?.length).toBeGreaterThan(0);
  });

  it('deletes drafts only (A-09)', async () => {
    const draft = await createDraft();
    await http()
      .delete(`/api/quests/missions/${draft}`)
      .set(as(author))
      .expect(204);
    await http()
      .get(`/api/quests/missions/${draft}/manage`)
      .set(as(author))
      .expect(404);

    const published = await createDraft();
    await http()
      .post(`/api/quests/missions/${published}/publish`)
      .set(as(author))
      .expect(200);
    await http()
      .delete(`/api/quests/missions/${published}`)
      .set(as(author))
      .expect(409);
  });

  it('lets only admins invalidate, with a reason (RD-09)', async () => {
    const id = await createDraft();
    await http()
      .post(`/api/quests/missions/${id}/publish`)
      .set(as(author))
      .expect(200);

    await http()
      .post(`/api/quests/missions/${id}/invalidate`)
      .set(as(author))
      .send({ reason: 'I changed my mind' })
      .expect(403);
    await http()
      .post(`/api/quests/missions/${id}/invalidate`)
      .set(as(admin, ['user', 'admin']))
      .send({})
      .expect(400);

    const res = await http()
      .post(`/api/quests/missions/${id}/invalidate`)
      .set(as(admin, ['user', 'admin']))
      .send({ reason: 'Closed trail' })
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'INVALIDATED',
      invalidationReason: 'Closed trail',
    });
  });
});
