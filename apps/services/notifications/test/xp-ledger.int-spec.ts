import type { EventEnvelope } from '@sidequest/messaging';

import { FakeClock } from '../src/common/clock.js';
import { UuidV7Generator } from '../src/common/id-generator.js';
import { EventNotificationHandler } from '../src/events/event-notification.handler.js';
import { PrismaInbox } from '../src/inbox/prisma-inbox.js';
import { PrismaXpLedgerRepository } from '../src/leaderboards/prisma-xp-ledger.repository.js';
import { NotificationHub } from '../src/notifications/notification-hub.js';
import { PrismaNotificationRepository } from '../src/notifications/prisma-notification.repository.js';
import { createPrisma } from './prisma.js';

describe('XP ledger event projection (R16, RD-09)', () => {
  const prisma = createPrisma();
  const ids = new UuidV7Generator();
  const clock = new FakeClock(new Date('2026-12-15T10:00:00.000Z'));
  const handler = new EventNotificationHandler(
    new PrismaInbox(prisma),
    new PrismaNotificationRepository(prisma),
    new PrismaXpLedgerRepository(),
    new NotificationHub(),
    clock,
    ids,
  );

  afterAll(() => prisma.$disconnect());

  const finishedEvent = (
    explorerId: string,
    attemptId: string,
    missionId: string,
    outcome: 'SUCCEEDED' | 'ABANDONED' | 'EXPIRED',
    xp: number,
    finishedAt: string,
  ): EventEnvelope => ({
    eventId: ids.next(),
    type: 'quest.attempt.finished.v1',
    occurredAt: finishedAt,
    producer: 'quest',
    aggregateId: attemptId,
    aggregateVersion: 1,
    payload: {
      attemptId,
      missionId,
      missionTitle: 'Torino by night',
      explorerId,
      authorId: ids.next(),
      outcome,
      category: 'Urbana',
      mode: 'ORDINARY',
      xp,
      durationMs: 60_000,
      finishedAt,
    },
  });

  const invalidatedEvent = (
    explorerId: string,
    attemptId: string,
    missionId: string,
    revokedXp: number,
    invalidatedAt: string,
  ): EventEnvelope => ({
    eventId: ids.next(),
    type: 'quest.attempt.invalidated.v1',
    occurredAt: invalidatedAt,
    producer: 'quest',
    aggregateId: attemptId,
    aggregateVersion: 2,
    payload: {
      attemptId,
      missionId,
      explorerId,
      revokedXp,
      reason: 'Duplicate mission',
      invalidatedAt,
    },
  });

  it('appends a credit row once on SUCCEEDED and ignores redeliveries', async () => {
    const explorerId = ids.next();
    const attemptId = ids.next();
    const missionId = ids.next();
    const event = finishedEvent(
      explorerId,
      attemptId,
      missionId,
      'SUCCEEDED',
      120,
      '2026-12-15T09:00:00.000Z',
    );

    await handler.handle(event);
    await handler.handle(event);

    const rows = await prisma.xpLedgerEntry.findMany({
      where: { userId: explorerId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      eventId: event.eventId,
      userId: explorerId,
      attemptId,
      missionId,
      xpDelta: 120,
      missionsDelta: 1,
      occurredAt: new Date('2026-12-15T09:00:00.000Z'),
    });
  });

  it('does not append ledger rows for ABANDONED or EXPIRED attempts (A-05)', async () => {
    const explorerId = ids.next();

    await handler.handle(
      finishedEvent(
        explorerId,
        ids.next(),
        ids.next(),
        'ABANDONED',
        0,
        '2026-12-15T09:00:00.000Z',
      ),
    );
    await handler.handle(
      finishedEvent(
        explorerId,
        ids.next(),
        ids.next(),
        'EXPIRED',
        0,
        '2026-12-15T09:05:00.000Z',
      ),
    );

    await expect(
      prisma.xpLedgerEntry.count({ where: { userId: explorerId } }),
    ).resolves.toBe(0);
  });

  it('appends a negative compensation row aligned to the original credit period on invalidation (RD-09)', async () => {
    const explorerId = ids.next();
    const attemptId = ids.next();
    const missionId = ids.next();
    const creditAt = '2026-12-10T14:00:00.000Z';
    const invalidatedAt = '2026-12-17T18:00:00.000Z';

    const credit = finishedEvent(
      explorerId,
      attemptId,
      missionId,
      'SUCCEEDED',
      200,
      creditAt,
    );
    const compensation = invalidatedEvent(
      explorerId,
      attemptId,
      missionId,
      200,
      invalidatedAt,
    );

    await handler.handle(credit);
    await handler.handle(compensation);

    // Append-only: both rows remain, and the compensation aligns occurredAt with the credit.
    const rows = await prisma.xpLedgerEntry.findMany({
      where: { userId: explorerId },
      orderBy: { xpDelta: 'desc' },
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      eventId: credit.eventId,
      xpDelta: 200,
      missionsDelta: 1,
      occurredAt: new Date(creditAt),
    });
    expect(rows[1]).toMatchObject({
      eventId: compensation.eventId,
      xpDelta: -200,
      missionsDelta: -1,
      occurredAt: new Date(creditAt),
    });
  });

  it('rejects out-of-order invalidation before credit so JetStream redelivers after the credit arrives', async () => {
    const explorerId = ids.next();
    const attemptId = ids.next();
    const missionId = ids.next();
    const creditAt = '2026-12-10T14:00:00.000Z';
    const invalidatedAt = '2026-12-17T18:00:00.000Z';

    const credit = finishedEvent(
      explorerId,
      attemptId,
      missionId,
      'SUCCEEDED',
      200,
      creditAt,
    );
    const compensation = invalidatedEvent(
      explorerId,
      attemptId,
      missionId,
      200,
      invalidatedAt,
    );

    // Invalidation arrives first: fails and rolls back inbox/ledger so it will be redelivered.
    await expect(handler.handle(compensation)).rejects.toThrow(
      `Original XP credit for attempt ${attemptId} not found yet`,
    );
    await expect(
      prisma.xpLedgerEntry.count({ where: { userId: explorerId } }),
    ).resolves.toBe(0);
    await expect(
      prisma.inboxEvent.findUnique({
        where: { eventId: compensation.eventId },
      }),
    ).resolves.toBeNull();

    // Credit arrives, then JetStream redelivers the invalidation: both rows align to creditAt.
    await handler.handle(credit);
    await handler.handle(compensation);

    const rows = await prisma.xpLedgerEntry.findMany({
      where: { userId: explorerId },
      orderBy: { xpDelta: 'desc' },
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      eventId: credit.eventId,
      xpDelta: 200,
      missionsDelta: 1,
      occurredAt: new Date(creditAt),
    });
    expect(rows[1]).toMatchObject({
      eventId: compensation.eventId,
      xpDelta: -200,
      missionsDelta: -1,
      occurredAt: new Date(creditAt),
    });
  });
});
