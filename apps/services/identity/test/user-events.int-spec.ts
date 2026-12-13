import { randomUUID } from 'node:crypto';
import { inject } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import {
  identityUserProfileChangedV1,
  identityUserRegisteredV1,
  identityUserStatusChangedV1,
} from '@sidequest/contracts';
import {
  type EventEnvelope,
  OutboxRelay,
  parseEnvelope,
  readEvent,
} from '@sidequest/messaging';

import { PrismaOutboxStore } from '../src/events/prisma-outbox.store.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { UsersRepository } from '../src/users/users.repository.js';

// identity.user.* events (manifesto §3): written to the outbox in the same transaction
// as the change, with only public fields, and published in order by the relay.
describe('identity.user.* events (outbox)', () => {
  const config = {
    getOrThrow: () => inject('databaseUrl'),
  } as unknown as ConfigService;
  const prisma = new PrismaService(config);
  const users = new UsersRepository(prisma);
  const store = new PrismaOutboxStore(prisma);

  beforeAll(() => prisma.$connect());
  afterAll(() => prisma.$disconnect());

  const unique = () => randomUUID().slice(0, 8);
  const newUser = (username = `ev_${unique()}`) =>
    users.create(`${username}@example.test`, {
      username,
      passwordHash: 'hash',
    });
  const eventsOf = (userId: string) =>
    prisma.outboxEvent.findMany({
      where: { aggregateId: userId },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });

  it('registration writes identity.user.registered with only public fields', async () => {
    const user = await newUser();

    const [event, ...rest] = await eventsOf(user.id);
    expect(rest).toHaveLength(0);
    expect(event).toMatchObject({
      eventType: 'identity.user.registered.v1',
      aggregateId: user.id,
      aggregateVersion: 0,
      publishedAt: null,
    });
    expect(Object.keys(event.payload as object).sort()).toEqual([
      'registeredAt',
      'userId',
      'username',
    ]);
    expect(JSON.stringify(event.payload)).not.toContain('@example.test');
    expect(identityUserRegisteredV1.payload.parse(event.payload)).toMatchObject(
      {
        userId: user.id,
        username: user.username,
      },
    );
  });

  it('a failed registration leaves no event behind (same transaction)', async () => {
    const user = await newUser();
    const before = await prisma.outboxEvent.count();

    await expect(newUser(user.username)).rejects.toMatchObject({
      code: 'P2002',
    });
    expect(await prisma.outboxEvent.count()).toBe(before);
  });

  it('a new nickname emits profile-changed; private names and an unchanged nickname do not', async () => {
    const user = await newUser();

    await users.updateProfile(user.id, {
      firstName: 'Ada',
      lastName: 'Lovelace',
    });
    await users.updateProfile(user.id, { username: user.username });
    const renamed = `ev_${unique()}`;
    await users.updateProfile(user.id, {
      username: renamed,
      firstName: 'Augusta',
    });

    const events = await eventsOf(user.id);
    expect(events.map((e) => [e.eventType, e.aggregateVersion])).toEqual([
      ['identity.user.registered.v1', 0],
      ['identity.user.profile-changed.v1', 1],
    ]);
    expect(
      identityUserProfileChangedV1.payload.parse(events[1].payload),
    ).toMatchObject({
      userId: user.id,
      username: renamed,
    });
    expect(JSON.stringify(events.map((e) => e.payload))).not.toMatch(
      /Ada|Lovelace|Augusta/,
    );
  });

  it('status changes emit status-changed once per real change, with increasing versions', async () => {
    const user = await newUser();

    await users.updateStatus(user.id, 'SUSPENDED');
    await users.updateStatus(user.id, 'SUSPENDED');
    await users.updateStatus(user.id, 'ACTIVE');

    const events = await eventsOf(user.id);
    expect(
      events.map((e) => [
        e.eventType,
        e.aggregateVersion,
        (e.payload as { status?: string }).status,
      ]),
    ).toEqual([
      ['identity.user.registered.v1', 0, undefined],
      ['identity.user.status-changed.v1', 1, 'SUSPENDED'],
      ['identity.user.status-changed.v1', 2, 'ACTIVE'],
    ]);
  });

  it('deleting the account emits status-changed DISABLED (RD-12)', async () => {
    const user = await newUser();
    await users.updateProfile(user.id, { username: `ev_${unique()}` });

    await users.deleteUserById(user.id);

    expect(await users.findById(user.id)).toBeNull();
    const last = (await eventsOf(user.id)).at(-1);
    expect(last).toMatchObject({
      eventType: 'identity.user.status-changed.v1',
      aggregateVersion: 2,
    });
    expect(
      identityUserStatusChangedV1.payload.parse(last?.payload),
    ).toMatchObject({ status: 'DISABLED' });
  });

  it('the relay publishes valid envelopes in order and marks them published', async () => {
    const user = await newUser();
    await users.updateStatus(user.id, 'SUSPENDED');

    const published: EventEnvelope[] = [];
    const relay = new OutboxRelay(
      store,
      { publish: async (event) => void published.push(event) },
      { now: () => new Date() },
    );
    while ((await relay.relayOnce()) > 0) {
      // drain everything pending, including other tests' events
    }

    const mine = published.filter((event) => event.aggregateId === user.id);
    expect(mine.map((event) => [event.type, event.aggregateVersion])).toEqual([
      ['identity.user.registered.v1', 0],
      ['identity.user.status-changed.v1', 1],
    ]);
    for (const event of mine) {
      const envelope = parseEnvelope(JSON.parse(JSON.stringify(event)));
      expect(envelope.producer).toBe('identity');
    }
    expect(readEvent(identityUserRegisteredV1, mine[0])?.payload.username).toBe(
      user.username,
    );

    expect(
      (await eventsOf(user.id)).every((event) => event.publishedAt !== null),
    ).toBe(true);
    expect(await store.pending(100)).toEqual([]);
  });
});
