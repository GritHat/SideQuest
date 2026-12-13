import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { inject } from 'vitest';

import { APP_OPTIONS, configureApp } from '../src/app.setup.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
import { PrismaInbox } from '../src/inbox/prisma-inbox.js';
import type { NewNotification } from '../src/notifications/notification.js';
import { PrismaNotificationRepository } from '../src/notifications/prisma-notification.repository.js';
import { PrismaUserProfileRepository } from '../src/user-profiles/prisma-user-profile.repository.js';
import { AUDIENCE, FakeIdentity, forgedToken, ISSUER } from './auth.js';

describe('Inbox API (/api/notifications/inbox)', () => {
  let app: NestExpressApplication;
  let identity: FakeIdentity;
  let repository: PrismaNotificationRepository;
  let inbox: PrismaInbox;
  const ids = new UuidV7Generator();
  const createdAt = new Date('2026-12-06T10:00:00.000Z');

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
    repository = app.get(PrismaNotificationRepository);
    inbox = app.get(PrismaInbox);
  });

  afterAll(async () => {
    await app?.close();
    await identity?.stop();
  });

  const http = () => request(app.getHttpServer());
  const bearer = (userId: string) => ({
    Authorization: `Bearer ${identity.token(userId)}`,
  });

  async function seed(recipientId: string, count: number): Promise<string[]> {
    const items: NewNotification[] = Array.from({ length: count }, () => ({
      id: ids.next(),
      recipientId,
      type: 'quest.attempt.finished',
      payload: { missionTitle: 'Maschio Angioino', xp: 50 },
      sourceEventId: ids.next(),
      createdAt,
    }));
    await inbox.processOnce(
      { eventId: ids.next(), type: 'test.seed.v1' },
      createdAt,
      async (tx) => {
        await repository.add(tx, items);
      },
    );
    return items.map((n) => n.id);
  }

  describe('authentication', () => {
    it('keeps the health check public', async () => {
      await http().get('/api/notifications/health').expect(200);
    });

    it('rejects a request without a token with 401 problem+json', async () => {
      const res = await http().get('/api/notifications/inbox').expect(401);
      expect(res.headers['content-type']).toContain('application/problem+json');
    });

    it('rejects a token signed with an unknown key', async () => {
      await http()
        .get('/api/notifications/inbox')
        .set('Authorization', `Bearer ${forgedToken(ids.next())}`)
        .expect(401);
    });

    it('rejects a token for another audience or issuer, or an expired one', async () => {
      const user = ids.next();
      for (const options of [
        { audience: 'someone-else' },
        { issuer: 'someone-else' },
        // Issued 20 minutes ago with the real 10-minute lifetime.
        { now: () => Date.now() - 20 * 60_000 },
      ]) {
        await http()
          .get('/api/notifications/inbox')
          .set('Authorization', `Bearer ${identity.token(user, options)}`)
          .expect(401);
      }
    });

    it('accepts the sq_access cookie the SPA sends', async () => {
      const user = ids.next();
      await seed(user, 1);
      const res = await http()
        .get('/api/notifications/inbox/unread-count')
        .set('Cookie', `sq_access=${identity.token(user)}`)
        .expect(200);
      expect(res.body).toEqual({ count: 1 });
    });
  });

  describe('GET /inbox', () => {
    it('names the users a notification mentions, from the user_profiles projection', async () => {
      const user = ids.next();
      const explorer = ids.next();
      const deleted = ids.next();
      const profiles = app.get(PrismaUserProfileRepository);
      await profiles.setUsername(explorer, 'esploratrice', 0, createdAt);
      await profiles.setUsername(deleted, 'andato_via', 0, createdAt);
      await profiles.setStatus(deleted, 'DISABLED', 1, createdAt);
      await inbox.processOnce(
        { eventId: ids.next(), type: 'test.seed.v1' },
        createdAt,
        async (tx) => {
          await repository.add(tx, [
            {
              id: ids.next(),
              recipientId: user,
              type: 'attempt.accepted',
              payload: { explorerId: explorer, authorId: deleted },
              sourceEventId: ids.next(),
              createdAt,
            },
          ]);
        },
      );

      const res = await http()
        .get('/api/notifications/inbox')
        .set(bearer(user))
        .expect(200);
      expect(res.body.items[0].users).toEqual({
        [explorer]: 'esploratrice',
        [deleted]: null,
      });
    });

    it('lists only the caller’s notifications, newest first, with a cursor', async () => {
      const user = ids.next();
      const mine = await seed(user, 3);
      await seed(ids.next(), 2);

      const first = await http()
        .get('/api/notifications/inbox?limit=2')
        .set(bearer(user))
        .expect(200);
      expect(first.body.items.map((n: { id: string }) => n.id)).toEqual([
        mine[2],
        mine[1],
      ]);
      expect(first.body.items[0]).toEqual({
        id: mine[2],
        type: 'quest.attempt.finished',
        payload: { missionTitle: 'Maschio Angioino', xp: 50 },
        users: {},
        createdAt: createdAt.toISOString(),
        readAt: null,
      });

      const second = await http()
        .get(`/api/notifications/inbox?limit=2&cursor=${first.body.nextCursor}`)
        .set(bearer(user))
        .expect(200);
      expect(second.body).toMatchObject({
        items: [{ id: mine[0] }],
        nextCursor: null,
      });
    });

    it('rejects an invalid limit or cursor with 400', async () => {
      const user = ids.next();
      for (const qs of [
        'limit=0',
        'limit=51',
        'limit=abc',
        'cursor=not-a-uuid',
      ]) {
        const res = await http()
          .get(`/api/notifications/inbox?${qs}`)
          .set(bearer(user))
          .expect(400);
        expect(res.body.errors?.length).toBeGreaterThan(0);
      }
    });
  });

  describe('marking as read', () => {
    it('marks one notification as read, idempotently', async () => {
      const user = ids.next();
      const [id] = await seed(user, 2);

      await http()
        .post(`/api/notifications/inbox/${id}/read`)
        .set(bearer(user))
        .expect(204);
      await http()
        .post(`/api/notifications/inbox/${id}/read`)
        .set(bearer(user))
        .expect(204);

      const res = await http()
        .get('/api/notifications/inbox/unread-count')
        .set(bearer(user))
        .expect(200);
      expect(res.body).toEqual({ count: 1 });
    });

    it('answers 404 for someone else’s notification and leaves it unread', async () => {
      const owner = ids.next();
      const [id] = await seed(owner, 1);

      await http()
        .post(`/api/notifications/inbox/${id}/read`)
        .set(bearer(ids.next()))
        .expect(404);
      await expect(repository.countUnread(owner)).resolves.toBe(1);
    });

    it('answers 400 for an id that is not a UUID', async () => {
      await http()
        .post('/api/notifications/inbox/42/read')
        .set(bearer(ids.next()))
        .expect(400);
    });

    it('requires authentication to mark as read', async () => {
      const [id] = await seed(ids.next(), 1);
      await http().post(`/api/notifications/inbox/${id}/read`).expect(401);
      await http().post('/api/notifications/inbox/read-all').expect(401);
    });

    it('marks all of the caller’s notifications as read', async () => {
      const user = ids.next();
      const other = ids.next();
      await seed(user, 3);
      await seed(other, 1);

      const res = await http()
        .post('/api/notifications/inbox/read-all')
        .set(bearer(user))
        .expect(200);
      expect(res.body).toEqual({ count: 3 });
      await expect(repository.countUnread(other)).resolves.toBe(1);
    });
  });
});
