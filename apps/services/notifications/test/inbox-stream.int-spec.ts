import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { inject } from 'vitest';

import { APP_OPTIONS, configureApp } from '../src/app.setup.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
import { PrismaInbox } from '../src/inbox/prisma-inbox.js';
import type { NewNotifiCATion } from '../src/notifications/notification.js';
import { NotifiCATionHub } from '../src/notifications/notification-hub.js';
import { PrismaNotifiCATionRepository } from '../src/notifications/prisma-notification.repository.js';
import { AUDIENCE, FakeIdentity, ISSUER } from './auth.js';
import { SseClient } from './sse.js';

describe('Inbox stream (GET /api/notifications/inbox/stream)', () => {
  let app: NestExpressApplication;
  let identity: FakeIdentity;
  let repository: PrismaNotifiCATionRepository;
  let inbox: PrismaInbox;
  let hub: NotifiCATionHub;
  let url: string;
  const ids = new UuidV7Generator();
  const clients: SseClient[] = [];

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
    }).compile();
    app = configureApp(
      moduleRef.createNestApplication<NestExpressApplication>(APP_OPTIONS),
    );
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${port}/api/notifications/inbox/stream`;
    repository = app.get(PrismaNotifiCATionRepository);
    inbox = app.get(PrismaInbox);
    hub = app.get(NotifiCATionHub);
  });

  afterEach(() => clients.splice(0).forEach((c) => c.close()));

  afterAll(async () => {
    await app?.close();
    await identity?.stop();
  });

  async function open(
    userId: string,
    headers: Record<string, string> = {},
    token?: string,
  ) {
    const client = await SseClient.open(url, {
      Cookie: `sq_access=${token ?? identity.token(userId)}`,
      ...headers,
    });
    clients.push(client);
    return client;
  }

  /** Stores notifiCATions as the event consumer will, then hands them to the hub. */
  async function deliver(recipientId: string, count = 1): Promise<string[]> {
    const createdAt = new Date();
    const items: NewNotifiCATion[] = Array.from({ length: count }, (_, i) => ({
      id: ids.next(),
      recipientId,
      type: 'quest.attempt.accepted',
      payload: { n: i },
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
    hub.publish(
      items.map(({ sourceEventId: _source, ...n }) => ({ ...n, readAt: null })),
    );
    return items.map((n) => n.id);
  }

  it('rejects a request without a token with 401, before any stream starts', async () => {
    const res = await fetch(url);
    expect(res.status).toBe(401);
    expect(res.headers.get('content-type')).toContain(
      'application/problem+json',
    );
  });

  it('streams the caller’s new notifiCATions, and only theirs', async () => {
    const me = ids.next();
    const client = await open(me);
    expect(client.response.status).toBe(200);
    expect(client.response.headers.get('content-type')).toContain(
      'text/event-stream',
    );

    await deliver(ids.next()); // someone else's
    const [mine] = await deliver(me);

    await client.waitFor((c) => c.notifications.length === 1);
    const [event] = client.notifications;
    expect(event.id).toBe(mine);
    const data = JSON.parse(event.data);
    expect(data).toMatchObject({
      id: mine,
      type: 'quest.attempt.accepted',
      readAt: null,
    });
    expect(data).not.toHaveProperty('recipientId');
    expect(data).not.toHaveProperty('sourceEventId');
  });

  it('replays what was missed after Last-Event-ID, in order, then continues live', async () => {
    const me = ids.next();
    const [first, ...missed] = await deliver(me, 3);

    const client = await open(me, { 'Last-Event-ID': first });
    await client.waitFor((c) => c.notifications.length === 2);
    const [live] = await deliver(me);
    await client.waitFor((c) => c.notifications.length === 3);

    expect(client.notifications.map((e) => e.id)).toEqual([...missed, live]);
  });

  it('accepts the last id as ?lastEventId= when the SPA opens a new EventSource', async () => {
    const me = ids.next();
    const [first, second] = await deliver(me, 2);
    const client = await SseClient.open(`${url}?lastEventId=${first}`, {
      Cookie: `sq_access=${identity.token(me)}`,
    });
    clients.push(client);

    await client.waitFor((c) => c.notifications.length === 1);
    expect(client.notifications[0].id).toBe(second);
  });

  it('ignores a malformed Last-Event-ID instead of failing the reconnection', async () => {
    const me = ids.next();
    await deliver(me);
    const client = await open(me, { 'Last-Event-ID': 'not-a-uuid' });
    expect(client.response.status).toBe(200);

    const [live] = await deliver(me);
    await client.waitFor((c) => c.notifications.length === 1);
    expect(client.notifications[0].id).toBe(live);
  });

  it('ends the stream when the access token expires', async () => {
    const me = ids.next();
    // A 10-minute token issued 9 minutes 59 seconds ago: one second left.
    const token = identity.token(me, {
      now: () => Date.now() - (10 * 60_000 - 1_000),
    });
    const client = await open(me, {}, token);
    expect(client.response.status).toBe(200);

    await client.waitFor((c) => c.ended, 5_000);
  });
});
