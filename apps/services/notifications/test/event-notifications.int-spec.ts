import type { EventEnvelope } from '@sidequest/messaging';

import { FakeClock } from '../src/common/clock.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
import { EventNotificationHandler } from '../src/events/event-notification.handler.js';
import { PrismaInbox } from '../src/inbox/prisma-inbox.js';
import { PrismaXpLedgerRepository } from '../src/leaderboards/prisma-xp-ledger.repository.js';
import type { Notification } from '../src/notifications/notification.js';
import { NotificationHub } from '../src/notifications/notification-hub.js';
import { PrismaNotificationRepository } from '../src/notifications/prisma-notification.repository.js';
import { createPrisma } from './prisma.js';

describe('EventNotificationHandler', () => {
  const prisma = createPrisma();
  const repository = new PrismaNotificationRepository(prisma);
  const xpLedger = new PrismaXpLedgerRepository();
  const hub = new NotificationHub();
  const ids = new UuidV7Generator();
  const clock = new FakeClock(new Date('2026-12-12T10:00:00.000Z'));
  const handler = new EventNotificationHandler(
    new PrismaInbox(prisma),
    repository,
    xpLedger,
    hub,
    clock,
    ids,
  );

  afterAll(() => prisma.$disconnect());

  const accepted = (authorId: string): EventEnvelope => ({
    eventId: ids.next(),
    type: 'quest.attempt.accepted.v1',
    occurredAt: clock.now().toISOString(),
    producer: 'quest',
    aggregateId: ids.next(),
    aggregateVersion: 0,
    payload: {
      attemptId: ids.next(),
      missionId: ids.next(),
      missionTitle: 'Torino by night',
      explorerId: ids.next(),
      authorId,
      acceptedAt: clock.now().toISOString(),
      deadline: null,
    },
  });

  it('stores the notification and pushes it to open streams once, even when redelivered', async () => {
    const authorId = ids.next();
    const pushed: Notification[] = [];
    const subscription = hub
      .forRecipient(authorId)
      .subscribe((n) => pushed.push(n));
    const event = accepted(authorId);

    await handler.handle(event);
    await handler.handle(event);
    subscription.unsubscribe();

    const page = await repository.listForRecipient(authorId, { limit: 10 });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      type: 'attempt.accepted',
      payload: {
        explorerId: (event.payload as { explorerId: string }).explorerId,
        missionTitle: 'Torino by night',
      },
      readAt: null,
    });
    expect(pushed.map((n) => n.id)).toEqual([page.items[0].id]);
  });

  it('records an event that notifies nobody, and drops a broken payload without retrying', async () => {
    const withdrawn: EventEnvelope = {
      ...accepted(ids.next()),
      type: 'quest.mission.withdrawn.v1',
      payload: {
        missionId: ids.next(),
        authorId: ids.next(),
        withdrawnAt: clock.now().toISOString(),
      },
    };
    await handler.handle(withdrawn);
    await expect(
      prisma.inboxEvent.count({ where: { eventId: withdrawn.eventId } }),
    ).resolves.toBe(1);

    const broken = { ...accepted(ids.next()), payload: { authorId: 'nope' } };
    await expect(handler.handle(broken)).resolves.toBeUndefined();
  });

  it('does not push anything when the transaction fails, so the retry can', async () => {
    const authorId = ids.next();
    const pushed: Notification[] = [];
    const subscription = hub
      .forRecipient(authorId)
      .subscribe((n) => pushed.push(n));
    const failing = new EventNotificationHandler(
      new PrismaInbox(prisma),
      { add: () => Promise.reject(new Error('db down')) } as never,
      xpLedger,
      hub,
      clock,
      ids,
    );
    const event = accepted(authorId);

    await expect(failing.handle(event)).rejects.toThrow('db down');
    expect(pushed).toEqual([]);

    await handler.handle(event);
    subscription.unsubscribe();
    expect(pushed).toHaveLength(1);
  });
});
