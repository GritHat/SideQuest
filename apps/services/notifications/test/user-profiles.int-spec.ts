import type { EventEnvelope } from '@sidequest/messaging';

import { FakeClock } from '../src/common/clock.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
import { PrismaUserProfileRepository } from '../src/user-profiles/prisma-user-profile.repository.js';
import { UserProfileProjection } from '../src/user-profiles/user-profile.projection.js';
import { createPrisma } from './prisma.js';

describe('user_profiles projection', () => {
  const prisma = createPrisma();
  const profiles = new PrismaUserProfileRepository(prisma);
  const clock = new FakeClock(new Date('2026-12-12T10:00:00.000Z'));
  const projection = new UserProfileProjection(profiles, clock);
  const ids = new UuidV7Generator();

  afterAll(() => prisma.$disconnect());

  const at = clock.now().toISOString();
  const event = (
    type: string,
    aggregateVersion: number,
    payload: Record<string, unknown>,
  ): EventEnvelope => ({
    eventId: ids.next(),
    type,
    occurredAt: at,
    producer: 'identity',
    aggregateId: payload.userId as string,
    aggregateVersion,
    payload,
  });
  const registered = (userId: string, username: string) =>
    event('identity.user.registered.v1', 0, {
      userId,
      username,
      registeredAt: at,
    });
  const renamed = (userId: string, username: string, version: number) =>
    event('identity.user.profile-changed.v1', version, {
      userId,
      username,
      changedAt: at,
    });
  const status = (userId: string, value: string, version: number) =>
    event('identity.user.status-changed.v1', version, {
      userId,
      status: value,
      changedAt: at,
    });

  it('follows registration and renames, and ignores redelivered or older events', async () => {
    const userId = ids.next();

    await projection.handle(registered(userId, 'esploratrice'));
    await projection.handle(renamed(userId, 'viandante', 2));
    await projection.handle(renamed(userId, 'vecchio_nome', 1)); // late
    await projection.handle(renamed(userId, 'viandante', 2)); // redelivered
    await projection.handle(registered(userId, 'esploratrice')); // redelivered

    expect((await profiles.nicknames([userId])).get(userId)).toBe('viandante');
  });

  it('keeps the nickname when a status change arrives before the registration', async () => {
    const userId = ids.next();

    await projection.handle(status(userId, 'SUSPENDED', 1));
    expect((await profiles.nicknames([userId])).get(userId)).toBeNull();
    await projection.handle(registered(userId, 'ritardataria'));

    const row = await prisma.userProfile.findUniqueOrThrow({
      where: { userId },
    });
    // The registration's ACTIVE (version 0) does not undo the newer SUSPENDED.
    expect(row).toMatchObject({
      username: 'ritardataria',
      status: 'SUSPENDED',
    });
    expect((await profiles.nicknames([userId])).get(userId)).toBe(
      'ritardataria',
    );
  });

  it('shows a deleted account as null (RD-12) and unknown users as null', async () => {
    const userId = ids.next();
    const stranger = ids.next();
    await projection.handle(registered(userId, 'di_passaggio'));
    await projection.handle(status(userId, 'DISABLED', 1));

    expect(await profiles.nicknames([userId, stranger, userId])).toEqual(
      new Map([
        [userId, null],
        [stranger, null],
      ]),
    );
  });

  it('drops a payload that breaks its contract instead of retrying it', async () => {
    const userId = ids.next();
    await expect(
      projection.handle(
        event('identity.user.registered.v1', 0, {
          userId,
          username: 'x',
          registeredAt: at,
          email: 'leak@example.test',
        }),
      ),
    ).resolves.toBeUndefined();
    expect(await prisma.userProfile.count({ where: { userId } })).toBe(0);
  });
});
